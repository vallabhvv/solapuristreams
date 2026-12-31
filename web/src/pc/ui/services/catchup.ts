/**
 * What can be watched back on a channel: the provider's own archive list, completed with the
 * downloaded TV guide, and 1-hour slots wherever neither knows what was on.
 */
import { extractXtreamStreamId, XtreamClient } from '@solapuri/local-adapter';
import type { StoredChannel, StoredProgram } from '../db';
import { matchesSearch } from '../utils/searchNormalization';
import { channelsWithoutPastGuide, listPastPrograms, type ProgramHit } from './mediaSearch';
import { userAgentFor } from './user-agent';

const HOUR = 3_600_000;
const MAX_HOURS = 7 * 24;
/** Shorter holes between two shows are not worth a slot. */
const MIN_GAP = 5 * 60_000;
const PROVIDER_TIMEOUT = 10_000;
const CACHE_MS = 30 * 60_000;

/** 7 days, or less when the provider says it keeps less. */
export function archiveHours(channel: Pick<StoredChannel, 'tv_archive_duration' | 'catchup_days'>): number {
  return Math.min(MAX_HOURS, channel.tv_archive_duration || (channel.catchup_days ?? 0) * 24 || MAX_HOURS);
}

/** The provider's own number for a channel. */
export function rawStreamId(channel: StoredChannel): string {
  return (
    channel.xtream_stream_id ||
    extractXtreamStreamId(channel.direct_url) ||
    channel.stream_id.replace(`${channel.source_id}_`, '')
  );
}

interface SourceLogin {
  url?: string;
  username?: string;
  password?: string;
  xtream_catchup?: { url?: string; username?: string; password?: string };
}

/** Xtream login for catch-up: the playlist's catch-up login, its own, or the one inside the channel's address. */
export function xtreamAccess(source: SourceLogin, directUrl: string, streamId: string) {
  // A playlist without a login of its own: its address is a file, the server is the one in the channel's address.
  let baseUrl = source.xtream_catchup?.url || (source.username ? source.url : '') || '';
  let username = source.xtream_catchup?.username || source.username || '';
  let password = source.xtream_catchup?.password || source.password || '';
  let id = streamId;
  if ((!username || !password || !baseUrl) && directUrl.includes('://')) {
    const match = directUrl.match(/^(https?:\/\/[^/]+)(?:\/live)?\/([^/]+)\/([^/]+)\/(\d+)(?:\.(?:ts|m3u8|m3u))?/i);
    if (match) {
      baseUrl = baseUrl || match[1];
      username = username || match[2];
      password = password || match[3];
      id = id || match[4];
    }
  }
  return baseUrl && username && password && id ? { baseUrl, username, password, streamId: id } : null;
}

const listCache = new Map<string, { at: number; programs: StoredProgram[] }>();

/** The provider's archive list of one channel; empty when it has none. */
async function providerPrograms(channel: StoredChannel): Promise<StoredProgram[]> {
  const cached = listCache.get(channel.stream_id);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.programs;

  const source = (await window.storage.getSource(channel.source_id)).data;
  if (!source || source.type === 'stalker') return [];
  const access = xtreamAccess(source, channel.direct_url, rawStreamId(channel));
  if (!access) return [];
  const client = new XtreamClient({ ...access, userAgent: userAgentFor(source, access.baseUrl) }, source.id);
  const listings = await Promise.race([
    client.getArchiveListings(access.streamId),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), PROVIDER_TIMEOUT)),
  ]);
  const programs = listings.map((l) => ({
    id: `archive_${channel.stream_id}_${l.startMs}`,
    stream_id: channel.stream_id,
    title: l.title,
    description: l.description,
    start: new Date(l.startMs).toISOString(),
    end: new Date(l.endMs).toISOString(),
    source_id: channel.source_id,
  }));
  listCache.set(channel.stream_id, { at: Date.now(), programs });
  return programs;
}

const startOf = (p: StoredProgram) => new Date(p.start).getTime();
const endOf = (p: StoredProgram) => new Date(p.end).getTime();

/** Both lists on one time line, oldest first; where they overlap, `preferred` wins. */
export function mergePrograms(preferred: StoredProgram[], other: StoredProgram[]): StoredProgram[] {
  const taken = preferred.map((p) => [startOf(p), endOf(p)]);
  const extra = other.filter((o) => {
    const start = startOf(o) + 60_000;
    const end = endOf(o) - 60_000;
    return !taken.some(([from, to]) => from < end && to > start);
  });
  return [...preferred, ...extra].sort((a, b) => startOf(a) - startOf(b));
}

/** Adds slots of up to 1 hour, on the clock hour, wherever `programs` leaves `from`..`to` empty. An empty title marks them. */
export function fillGaps(channel: Pick<StoredChannel, 'stream_id' | 'source_id'>, programs: StoredProgram[], from: number, to: number): StoredProgram[] {
  const out: StoredProgram[] = [];
  const fill = (start: number, end: number) => {
    while (end - start >= MIN_GAP) {
      const next = new Date(start);
      next.setMinutes(60, 0, 0);
      const stop = Math.min(next.getTime(), end);
      if (stop - start >= MIN_GAP) {
        out.push({
          id: `slot_${channel.stream_id}_${start}`,
          stream_id: channel.stream_id,
          title: '',
          description: '',
          start: new Date(start).toISOString(),
          end: new Date(stop).toISOString(),
          source_id: channel.source_id,
        });
      }
      start = stop;
    }
  };
  let cursor = from;
  for (const p of programs) {
    fill(cursor, startOf(p));
    out.push(p);
    cursor = Math.max(cursor, endOf(p));
  }
  fill(cursor, to);
  return out;
}

const orEmpty = (what: string) => (err: unknown) => {
  console.error(`[Catchup] ${what} failed:`, err);
  return [] as StoredProgram[];
};

/** Everything that can be watched back on a channel, newest first. */
export async function loadPastPrograms(channel: StoredChannel): Promise<StoredProgram[]> {
  const [archive, guide] = await Promise.all([
    providerPrograms(channel).catch(orEmpty('Provider archive list')),
    listPastPrograms(channel.stream_id).catch(orEmpty('TV guide')),
  ]);
  const now = Date.now();
  // Up to the last full hour: the rest is still on air.
  const until = new Date(now).setMinutes(0, 0, 0);
  // An hour of margin: at the very edge the provider may already have deleted it.
  const from = new Date(now - (archiveHours(channel) - 1) * HOUR).setMinutes(60, 0, 0);
  const known = mergePrograms(archive, guide).filter((p) => startOf(p) >= from && endOf(p) <= now);
  return fillGaps(channel, known, from, until).reverse();
}

/**
 * Searches the shows of channels the downloaded TV guide knows nothing about, by asking their
 * provider. Reports hits as they come in, 4 channels at a time.
 */
export async function searchProviderArchives(
  query: string,
  channels: StoredChannel[],
  onHits: (hits: ProgramHit[]) => void,
  isStale: () => boolean
): Promise<void> {
  const missing = new Set(await channelsWithoutPastGuide());
  const queue = channels.filter((c) => missing.has(c.stream_id));
  // shortcut: a playlist whose first 5 channels have no list is skipped; revisit if a provider fills only some.
  const empty = new Map<string, number>();
  const work = async () => {
    for (let c = queue.shift(); c && !isStale(); c = queue.shift()) {
      const channel = c;
      if ((empty.get(channel.source_id) ?? 0) >= 5) continue;
      let miss = 1;
      const programs = await providerPrograms(channel).catch((err) => {
        miss = 0.5; // A failed request says less than an empty list, but an offline provider must end too.
        return orEmpty('Provider archive list')(err);
      });
      if (isStale()) return;
      empty.set(channel.source_id, programs.length ? -Infinity : (empty.get(channel.source_id) ?? 0) + miss);
      const since = Date.now() - archiveHours(channel) * HOUR;
      const hits = programs.filter((p) => startOf(p) >= since && endOf(p) <= Date.now() && matchesSearch(p.title, query));
      if (hits.length) onHits(hits.map((p) => ({ ...p, channel })));
    }
  };
  await Promise.all([work(), work(), work(), work()]);
}
