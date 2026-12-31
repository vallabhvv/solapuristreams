import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A long list of rows of the same height: only the ones in view (and a few around them) are drawn, while the list scrolls like any
 * other. Give `list` to the scrolling element, make its content `count * height` high, and draw the rows `from`..`to` at their place.
 */
export function useRows(count: number, height: number) {
  const el = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ first: 0, shown: 16 });
  const look = useCallback(() => {
    const e = el.current;
    if (!e) return;
    const first = Math.max(0, Math.floor(e.scrollTop / height));
    const shown = Math.ceil(e.clientHeight / height) + 1;
    setView((v) => (v.first === first && v.shown === shown ? v : { first, shown }));
  }, [height]);
  const list = useCallback((e: HTMLDivElement | null) => {
    el.current?.removeEventListener('scroll', look);
    el.current = e;
    e?.addEventListener('scroll', look, { passive: true });
    look();
  }, [look]);
  useEffect(() => {
    window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  }, [look]);

  /** Moves the list just enough to show a row; `center`: to the middle, `glide`: smoothly, when it is near. */
  const show = useCallback((index: number, { center = false, glide = false } = {}) => {
    const e = el.current;
    if (!e) return;
    const from = e.scrollTop;
    const room = e.clientHeight;
    const top = index * height;
    const to = center ? top - (room - height) / 2 : top < from ? top : top + height > from + room ? top + height - room : from;
    const target = Math.max(0, to);
    if (Math.abs(target - from) < 1) return;
    if (glide && Math.abs(target - from) < room) e.scrollTo({ top: target, behavior: 'smooth' });
    else e.scrollTop = target;
    look();
  }, [height, look]);

  return { list, show, from: Math.max(0, view.first - 4), to: Math.min(count, view.first + view.shown + 4), page: Math.max(1, view.shown - 2) };
}
