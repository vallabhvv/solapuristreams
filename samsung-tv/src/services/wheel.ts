import { useEffect, useRef, useState } from 'react';

/**
 * Magic Remote wheel over a list that only draws the rows near the highlight (guide, player channel list): each wheel
 * notch moves the highlight one row, so the wheel reaches every channel (LG Self-check #30). The listener is not passive,
 * so the page itself does not scroll as well. Returns a ref callback for the list element.
 */
export function useWheelSteps(onStep: (delta: 1 | -1) => void, enabled = true): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  useEffect(() => {
    if (!el || !enabled) return;
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return;
      // One wheel notch (Magic Remote / mouse: about 100 px, or 1+ lines) = one row. Small deltas (touchpads) add up.
      const big = e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50;
      if (big) {
        acc = 0;
        stepRef.current(e.deltaY > 0 ? 1 : -1);
        return;
      }
      acc += e.deltaY;
      if (Math.abs(acc) >= 50) {
        stepRef.current(acc > 0 ? 1 : -1);
        acc = 0;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [el, enabled]);
  return setEl;
}
