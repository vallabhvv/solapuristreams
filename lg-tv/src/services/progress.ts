// What counts as watched to the end, and what "Continue watching" shows (Android: started and not finished).
import type { WatchProgress } from '../types';

const STARTED_MS = 10_000;
const FINISHED = 0.92;

export function isUnfinished(w: WatchProgress | undefined): w is WatchProgress {
  return w !== undefined && w.positionMs > STARTED_MS && !(w.durationMs > 0 && w.positionMs >= w.durationMs * FINISHED);
}

/** Ids of the movies (or shows, by their episodes) that were started and not finished, newest first. */
export function continueWatching(all: Iterable<WatchProgress>, mode: 'movie' | 'series'): string[] {
  const open = [...all].filter((w) => isUnfinished(w) && (mode === 'movie' ? w.kind === 'movie' : w.kind === 'episode' && Boolean(w.seriesId)));
  open.sort((a, b) => b.updatedAt - a.updatedAt);
  return [...new Set(open.map((w) => (mode === 'movie' ? w.id : (w.seriesId as string))))];
}
