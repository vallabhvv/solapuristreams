import type { SyncResult } from './clients';

type Saved = Pick<SyncResult, 'groups' | 'channels' | 'vodGroups' | 'movies' | 'series'>;

/**
 * An update whose channels, movies or shows could not be read keeps the saved ones: a busy server must never empty
 * them. Returns the lists to save and the names of the kept parts (for the message).
 */
export function keepSaved(result: SyncResult, saved: Saved): { result: SyncResult; kept: string[] } {
  const next = { ...result, playlist: { ...result.playlist } };
  const kept: string[] = [];
  const failed = result.failed ?? {};
  if (failed.live && saved.channels.length > 0) {
    next.groups = saved.groups;
    next.channels = saved.channels;
    next.playlist.channelCount = saved.channels.length;
    kept.push('channels');
  }
  if (failed.movies && saved.movies.length > 0) {
    next.movies = saved.movies;
    next.vodGroups = [...saved.vodGroups.filter((g) => g.kind === 'movie'), ...next.vodGroups.filter((g) => g.kind !== 'movie')];
    next.playlist.movieCount = saved.movies.length;
    kept.push('movies');
  }
  if (failed.series && saved.series.length > 0) {
    next.series = saved.series;
    next.vodGroups = [...next.vodGroups.filter((g) => g.kind !== 'series'), ...saved.vodGroups.filter((g) => g.kind === 'series')];
    next.playlist.seriesCount = saved.series.length;
    kept.push('shows');
  }
  return { result: next, kept };
}

type Row = { id: string; name: string; groupId?: string; streamUrl?: string };

/** Rows looked at before the app gets a moment to answer the remote. */
const STEP = 3000;

async function inSteps<T>(rows: T[], run: (row: T, i: number) => void): Promise<void> {
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && i % STEP === 0) await new Promise((r) => setTimeout(r, 0));
    run(rows[i], i);
  }
}

/** The id each row had before; new rows get numbers nobody had. Returns new id -> id in use, without the ones that stay. */
async function idsToReuse(rows: Row[], saved: Row[], sameAs: Array<(r: Row) => string | undefined>): Promise<Map<string, string>> {
  const taken = new Set<string>();
  const found: Array<string | undefined> = new Array(rows.length);
  // Most updates change little: the row in the same place is looked at first.
  await inSteps(rows, (r, i) => {
    const s = saved[i];
    if (!s || s.name !== r.name || sameAs[0](s) !== sameAs[0](r)) return;
    found[i] = s.id;
    taken.add(s.id);
  });
  for (const key of taken.size === rows.length ? [] : sameAs) {
    const byKey = new Map<string, string[]>();
    await inSteps(saved, (s) => {
      const k = taken.has(s.id) ? undefined : key(s);
      if (!k) return;
      const list = byKey.get(k);
      if (list) list.push(s.id);
      else byKey.set(k, [s.id]);
    });
    if (byKey.size === 0) break;
    await inSteps(rows, (r, i) => {
      const k = found[i] ? undefined : key(r);
      const id = k ? byKey.get(k)?.shift() : undefined;
      if (!id) return;
      found[i] = id;
      taken.add(id);
    });
  }
  let next = 0;
  await inSteps(saved, (s) => {
    next = Math.max(next, Number(s.id.slice(s.id.lastIndexOf(':') + 1)) || 0);
  });
  const ids = new Map<string, string>();
  await inSteps(rows, (r, i) => {
    const id = found[i] ?? `${r.id.slice(0, r.id.lastIndexOf(':'))}:${++next}`;
    if (id !== r.id) ids.set(r.id, id);
  });
  return ids;
}

/**
 * M3U files give no ids, so rows are numbered. After an update the same channel, film or group keeps its number
 * (found by its address, then by its name): favourites, own names, positions and hidden groups hang on it.
 */
export async function keepIds(fresh: SyncResult, saved: Saved): Promise<SyncResult> {
  const byName = (r: Row) => r.name;
  const rename = async <T extends Row>(rows: T[], old: Row[], sameAs: Array<(r: Row) => string | undefined>) => {
    const ids = await idsToReuse(rows, old, sameAs);
    if (ids.size > 0) {
      await inSteps(rows, (r) => {
        r.id = ids.get(r.id) ?? r.id;
      });
    }
    return ids;
  };
  // The rows were just made from the file and belong to nobody else yet: they are changed in place.
  const items = async (rows: Array<Row & { groupId: string }>, old: Row[], groupIds: Map<string, string>) => {
    if (groupIds.size > 0) {
      await inSteps(rows, (r) => {
        r.groupId = groupIds.get(r.groupId) ?? r.groupId;
      });
    }
    await rename(rows, old, [(r) => r.streamUrl, (r) => `${r.groupId}|${r.name}`, byName]);
  };
  await items(fresh.channels, saved.channels, await rename(fresh.groups, saved.groups, [byName]));
  await items(fresh.movies, saved.movies, await rename(fresh.vodGroups, saved.vodGroups, [byName]));
  return fresh;
}
