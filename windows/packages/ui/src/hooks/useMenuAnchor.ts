import { useLayoutEffect, useState, type CSSProperties } from 'react';

/** Share of the window a player menu may take. */
const MAX_HEIGHT = 0.6;
const EDGE = 12;

/**
 * Places a menu over the player button it was opened from (`data-menu="…"`), so it grows out of that button.
 * `undefined` when the button is not on screen (opened with a key): the menu stands in the middle then.
 */
export function useMenuAnchor(isOpen: boolean, menu: string): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties>();

  useLayoutEffect(() => {
    if (!isOpen) {
      setStyle(undefined);
      return;
    }
    const place = () => {
      const button = [...document.querySelectorAll<HTMLElement>(`[data-menu="${menu}"]`)].find((el) => el.offsetParent !== null);
      const rect = button?.getBoundingClientRect();
      if (!rect || rect.top > window.innerHeight || rect.top < window.innerHeight / 3) return setStyle(undefined);
      // The app is scaled as a whole: its own pixels are larger or smaller than those of the window.
      const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-zoom')) || 1;
      const right = Math.max(EDGE, window.innerWidth - rect.right - rect.width);
      setStyle({
        position: 'absolute',
        right: right / zoom,
        bottom: (window.innerHeight - rect.top + EDGE) / zoom,
        maxHeight: (Math.min(MAX_HEIGHT * window.innerHeight, rect.top - 2 * EDGE)) / zoom,
        maxWidth: (window.innerWidth - right - EDGE) / zoom,
        transformOrigin: `calc(100% - ${(window.innerWidth - right - rect.left - rect.width / 2) / zoom}px) 100%`,
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [isOpen, menu]);

  return style;
}
