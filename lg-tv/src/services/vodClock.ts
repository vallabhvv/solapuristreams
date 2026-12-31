// Where the video is. It changes twice a second, so it is kept outside the app's state: only what shows it redraws.
import { useSyncExternalStore } from 'react';

export interface VodTime {
  positionMs: number;
  durationMs: number;
}

export interface VodClock {
  now: () => VodTime;
  set: (positionMs: number, durationMs: number) => void;
  subscribe: (run: () => void) => () => void;
}

export function createVodClock(): VodClock {
  let time: VodTime = { positionMs: 0, durationMs: 0 };
  const listeners = new Set<() => void>();
  return {
    now: () => time,
    set(positionMs, durationMs) {
      time = { positionMs, durationMs };
      listeners.forEach((run) => run());
    },
    subscribe(run) {
      listeners.add(run);
      return () => listeners.delete(run);
    },
  };
}

export const useVodClock = (clock: VodClock): VodTime => useSyncExternalStore(clock.subscribe, clock.now);
