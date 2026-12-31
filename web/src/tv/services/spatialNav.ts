export type NavDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

function isVisible(el: HTMLElement): boolean {
  if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
  if ((el as HTMLButtonElement).disabled) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * Spatial focus finder across `[data-nav]` elements inside the highest active modal or given container.
 */
export function moveSpatialFocus(dir: NavDirection, scope?: HTMLElement | null): boolean {
  const root = scope ?? document.body;
  const candidates = Array.from(root.querySelectorAll<HTMLElement>('.tv-focusable')).filter(isVisible);
  if (candidates.length === 0) return false;

  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!active || !candidates.includes(active)) {
    candidates[0].focus({ preventScroll: false });
    candidates[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }

  const cur = active.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  // A form (data-nav-rows): Up and Down go to the next row, whatever stands in it.
  let row = candidates;
  if (scope?.dataset.navRows && (dir === 'UP' || dir === 'DOWN')) {
    const away = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return dir === 'DOWN' ? r.top - cur.bottom : cur.top - r.bottom;
    };
    const next = Math.min(...candidates.map(away).filter((d) => d > -4));
    row = candidates.filter((el) => away(el) > -4 && away(el) < next + cur.height / 2);
  }

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of row) {
    if (el === active) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;

    const dx = tx - cx;
    const dy = ty - cy;

    let primary = 0;
    let secondary = 0;
    let overlap = false;

    if (dir === 'RIGHT') {
      if (dx <= 4) continue;
      primary = dx;
      secondary = Math.abs(dy);
      overlap = r.bottom > cur.top + 4 && r.top < cur.bottom - 4;
    } else if (dir === 'LEFT') {
      if (dx >= -4) continue;
      primary = -dx;
      secondary = Math.abs(dy);
      overlap = r.bottom > cur.top + 4 && r.top < cur.bottom - 4;
    } else if (dir === 'DOWN') {
      if (dy <= 4) continue;
      primary = dy;
      secondary = Math.abs(dx);
      overlap = r.right > cur.left + 4 && r.left < cur.right - 4;
    } else {
      if (dy >= -4) continue;
      primary = -dy;
      secondary = Math.abs(dx);
      overlap = r.right > cur.left + 4 && r.left < cur.right - 4;
    }

    // Strongly favour aligned elements in the same row/column before drifting diagonally.
    const score = primary + secondary * (overlap ? 1.15 : 3.2);
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (!best) return false;
  best.focus({ preventScroll: false });
  best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

/**
 * Moves focus strictly up or down within a vertical list container (clamped to first/last item)
 * so focus never escapes horizontally into adjacent panels.
 */
export function moveFocusInList(
  container: HTMLElement | null,
  dir: 'UP' | 'DOWN',
  selector = '.tv-focusable',
): boolean {
  if (!container) return false;
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(isVisible);
  if (items.length === 0) return false;
  const idx = items.indexOf(document.activeElement as HTMLElement);
  const delta = dir === 'DOWN' ? 1 : -1;
  const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(items.length - 1, idx + delta));
  const next = items[nextIdx];
  next.focus({ preventScroll: false });
  next.scrollIntoView({ block: 'nearest' });
  return true;
}
