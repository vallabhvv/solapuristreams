import { useEffect, useRef } from 'react';

const EVENT = 'solapuri:multiview-sound';

/** Window `slotId` has the sound now (1 is the main window). */
export const takeSound = (slotId: number) => window.dispatchEvent(new CustomEvent(EVENT, { detail: slotId }));

/** Calls `onLost` when another window takes the sound. */
export function useOtherSound(slotId: number, onLost: () => void) {
  const latest = useRef(onLost);
  latest.current = onLost;
  useEffect(() => {
    const listener = (e: Event) => {
      if ((e as CustomEvent<number>).detail !== slotId) latest.current();
    };
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, [slotId]);
}
