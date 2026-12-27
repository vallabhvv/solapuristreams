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
