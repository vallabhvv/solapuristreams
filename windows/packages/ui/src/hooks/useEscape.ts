import { useEffect, useRef } from 'react';

/** What is open, the newest last. */
const open: { current: () => void }[] = [];

function onKey(e: KeyboardEvent) {
  // The search box closes its own results.
  if (e.key !== 'Escape' || (e.target as HTMLElement | null)?.closest?.('.title-bar')) return;
  // The general shortcuts leave a key alone that was used already: nothing below closes too.
  e.preventDefault();
  open[open.length - 1].current();
}

/** Esc closes only what was opened last. `active`: whether this window, menu or page is open. */
export function useEscape(active: boolean, onEscape: () => void): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return;
    if (open.push(latest) === 1) window.addEventListener('keydown', onKey, true);
    return () => {
      open.splice(open.indexOf(latest), 1);
      if (open.length === 0) window.removeEventListener('keydown', onKey, true);
    };
  }, [active]);
}
