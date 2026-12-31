import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredChannel, StoredProgram } from '../../db';

const guide = vi.fn<() => Promise<StoredProgram[]>>();
const listings = vi.fn<() => Promise<{ title: string; description: string; startMs: number; endMs: number }[]>>();
vi.mock('../mediaSearch', () => ({ listPastPrograms: () => guide(), channelsWithoutPastGuide: async () => ['ch', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', ...[1, 2, 3, 4, 5, 6, 7].map((n) => `busy${n}`)] }));
vi.mock('@solapuri/local-adapter', async (original) => {
  const real = await original<typeof import('@solapuri/local-adapter')>();
  return { ...real, XtreamClient: class { getArchiveListings = listings; } };
});
const { archiveHours, fillGaps, loadPastPrograms, mergePrograms, searchProviderArchives, xtreamAccess } = await import('../catchup');

const NOW = new Date(2026, 11, 26, 16, 20).getTime();
const HOUR = 3_600_000;
const at = (h: number, m = 0, day = 26) => new Date(2026, 11, day, h, m).getTime();
const show = (title: string, start: number, end: number): StoredProgram =>
  ({ id: title, stream_id: 'ch', title, description: '', start: new Date(start).toISOString(), end: new Date(end).toISOString(), source_id: 's' });
const channel = (over: Partial<StoredChannel> = {}) =>
  ({ stream_id: 'ch', source_id: 's', name: 'One', direct_url: '', tv_archive: 1, ...over }) as StoredChannel;
const brief = (list: StoredProgram[]) => list.map((p) => `${p.title || '-'} ${new Date(p.start).getHours()}:${new Date(p.start).getMinutes()}`);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  (window as any).storage = { getSource: async (id: string) => ({ data: { id, name: 'P', type: 'xtream', url: 'http://x', username: 'u', password: 'p' } }) };
});
afterEach(() => vi.useRealTimers());

describe('catch-up list', () => {
  it('shows 7 days, or what the provider keeps', () => {
    expect(archiveHours({})).toBe(168);
    expect(archiveHours({ tv_archive_duration: 72 })).toBe(72);
    expect(archiveHours({ catchup_days: 2 })).toBe(48);
    expect(archiveHours({ catchup_days: 30 })).toBe(168);
  });

  it('fills holes with slots on the clock hour', () => {
    const list = fillGaps(channel(), [show('A', at(10, 20), at(11)), show('B', at(11, 3), at(12, 30))], at(9), at(14));
    expect(brief(list)).toEqual(['- 9:0', '- 10:0', 'A 10:20', 'B 11:3', '- 12:30', '- 13:0']);
  });

  it('prefers the provider where both know the time', () => {
    const list = mergePrograms([show('Provider', at(10), at(11))], [show('Guide', at(10, 5), at(11, 5)), show('Later', at(11), at(12))]);
    expect(brief(list)).toEqual(['Provider 10:0', 'Later 11:0']);
  });

  it('gives a full week of 1-hour slots when nobody knows the programme', async () => {
    guide.mockResolvedValue([]);
    listings.mockResolvedValue([]);
    const list = await loadPastPrograms(channel({ stream_id: 'none' }));
    expect(list).toHaveLength(166);
    expect(list.every((p) => p.title === '' && +new Date(p.end) - +new Date(p.start) === HOUR)).toBe(true);
    expect(+new Date(list[0].end)).toBe(at(16));
  });

  it('still lists the provider when the guide fails, and slots when both fail', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    guide.mockRejectedValue(new Error('db'));
    listings.mockResolvedValueOnce([{ title: 'Movie', description: '', startMs: at(12), endMs: at(15) }]);
    expect(brief(await loadPastPrograms(channel({ stream_id: 'p1' }))).slice(0, 3)).toEqual(['- 15:0', 'Movie 12:0', '- 11:0']);
    listings.mockRejectedValueOnce(new Error('offline'));
    expect(await loadPastPrograms(channel({ stream_id: 'p2', tv_archive_duration: 24 }))).toHaveLength(22);
    quiet.mockRestore();
  });

  it('searches channels without a guide and gives up on playlists without lists', async () => {
    listings.mockReset();
    listings.mockResolvedValue([]);
    listings.mockResolvedValueOnce([{ title: 'Big Match', description: '', startMs: at(12), endMs: at(13) }, { title: 'News', description: '', startMs: at(13), endMs: at(14) }]);
    const hits: string[] = [];
    const others = [1, 2, 3, 4, 5, 6, 7].map((n) => channel({ stream_id: `b${n}`, source_id: 'empty' }));
    await searchProviderArchives('match', [channel(), ...others, channel({ stream_id: 'hasguide' })], (h) => hits.push(...h.map((x) => `${x.title}@${x.channel.name}`)), () => false);
    expect(hits).toEqual(['Big Match@One']);
    expect(listings.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it('keeps searching a playlist after a few failed requests, but not an offline one', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const busy = [1, 2, 3, 4, 5, 6, 7].map((n) => channel({ stream_id: `busy${n}`, source_id: 'busy' }));
    const hits: string[] = [];
    listings.mockReset();
    listings.mockResolvedValue([{ title: 'Big Match', description: '', startMs: at(12), endMs: at(13) }]);
    for (let i = 0; i < 6; i++) listings.mockRejectedValueOnce(new Error('timeout'));
    await searchProviderArchives('match', busy, (h) => hits.push(...h.map((x) => x.channel.stream_id)), () => false);
    expect(hits).toEqual(['busy7']);

    listings.mockReset();
    listings.mockRejectedValue(new Error('offline'));
    await searchProviderArchives('match', Array.from({ length: 40 }, () => busy[0]), () => {}, () => false);
    expect(listings.mock.calls.length).toBeLessThanOrEqual(13);
    quiet.mockRestore();
  });

  it('finds the login in the playlist or the channel address', () => {
    expect(xtreamAccess({ url: 'http://x', username: 'u', password: 'p' }, '', '5')).toEqual({ baseUrl: 'http://x', username: 'u', password: 'p', streamId: '5' });
    expect(xtreamAccess({ url: '' }, 'http://h:80/live/me/pw/77.ts', '')).toEqual({ baseUrl: 'http://h:80', username: 'me', password: 'pw', streamId: '77' });
    expect(xtreamAccess({ url: 'http://x/list.m3u' }, 'http://h/channel.m3u8', '9')).toBeNull();
  });
});
