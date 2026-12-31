import { describe, expect, it } from 'vitest';
import { parseStreamAddress } from '@solapuri/local-adapter';
import { CUSTOM, EMPTY_LINK, linkAddress, linkName, linkProblem, sortHistory, USER_AGENTS, withPlayed, type StreamLink } from '../streamLink';

const link = (more: Partial<StreamLink>): StreamLink => ({ ...EMPTY_LINK, ...more });
const KEYS = '00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100';

describe('single stream', () => {
  it('sends every field to the player; typed ones win over the address', () => {
    const address = linkAddress(link({ url: ' http://a.example/1.ts|User-Agent=Box&Referer=http://old/ ', cookie: 'a=1; b=2', referer: 'http://new/', agent: 'iPhone' }));
    expect(parseStreamAddress(address)).toEqual({
      url: 'http://a.example/1.ts',
      props: { 'User-Agent': USER_AGENTS.iPhone, Referer: 'http://new/', Cookie: 'a=1; b=2' },
    });
    expect(linkAddress(link({ url: ' http://a.example/1.ts ' }))).toBe('http://a.example/1.ts');
  });

  it('says what is wrong before playing', () => {
    expect(linkProblem(link({}))).toBe('errEmpty');
    expect(linkProblem(link({ url: 'example.com/a.mpd' }))).toBe('errAddress');
    expect(linkProblem(link({ url: 'http://a/1', agent: CUSTOM }))).toBe('errAgent');
    expect(linkProblem(link({ url: 'http://a/1.mpd', keys: 'nonsense' }))).toBe('errKeys');
    expect(linkProblem(link({ url: 'http://a/1.mpd', keys: KEYS }))).toBeNull();
    expect(linkProblem(link({ url: 'rtmp://a/live/1' }))).toBeNull();
  });

  it('has readable names', () => {
    expect(linkName(link({ url: 'https://cdn.example/x/index.mpd?token=1' }))).toBe('index.mpd · cdn.example');
    expect(linkName(link({ url: 'http://cdn.example:8080/' }))).toBe('cdn.example:8080');
  });

  it('keeps each stream once, newest first', () => {
    const first = withPlayed([], link({ url: 'http://b/2' }), 1);
    const both = withPlayed(first, link({ url: 'http://a/1' }), 2);
    expect(withPlayed(both, link({ url: 'http://b/2' }), 3).map((l) => [l.url, l.playedAt])).toEqual([['http://b/2', 3], ['http://a/1', 2]]);
    expect(sortHistory(both, 'name').map((l) => l.url)).toEqual(['http://a/1', 'http://b/2']);
    expect(sortHistory(both, 'oldest')[0].url).toBe('http://b/2');
  });
});
