// In the browser of an LG or Samsung TV the remote moves a pointer, and the page gets no arrow keys. Here the pointer does what the
// arrow keys do in the Android TV app: the highlight follows it, a held OK opens the options, and a list moves while the pointer
// rests on the arrow at its edge. With the first arrow key everything works by keys again.
import { useSyncExternalStore } from 'react';

const HELD_MS = 500;
/** The hand never rests: only a longer way brings the player's buttons back. */
const WAY_PX = 14;

let on = false;
let x = -1;
let y = -1;
const changed = new Set<() => void>();
const movers = new Set<() => void>();

function set(next: boolean): void {
  if (on === next) return;
  on = next;
  document.documentElement.classList.toggle('by-pointer', on);
  if (!on) hideArrows();
  changed.forEach((f) => f());
}

/** True while the TV is used with the pointer. */
export const byPointer = (): boolean => on;
export const usePointer = (): boolean =>
  useSyncExternalStore((f) => {
    changed.add(f);
    return () => changed.delete(f);
  }, byPointer);

/** Runs `f` when the pointer was really moved (not when the page moved under it). */
export function onPointerMoved(f: () => void): () => void {
  movers.add(f);
  return () => movers.delete(f);
}

const zoomed = (): number => Number(document.documentElement.style.getPropertyValue('zoom')) || 1;
/** Where a click was (its clientX), in the px of pageRect. */
export const pageX = (clientX: number): number => clientX / zoomed();

/** The page is zoomed to the screen. Rectangles come in px of the zoomed page (before Chrome 128) or of the screen: here always the first. */
export function pageRect(el: Element): { left: number; top: number; right: number; bottom: number } {
  const f = Math.abs(document.documentElement.getBoundingClientRect().width - window.innerWidth) < 2 ? zoomed() : 1;
  const r = el.getBoundingClientRect();
  return { left: r.left / f, top: r.top / f, right: r.right / f, bottom: r.bottom / f };
}

// ---- The highlight follows the pointer ---------------------------------------------------------------------------------

const typing = (el: Element | null): boolean => Boolean(el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function follow(under: Element): void {
  const el = under.closest<HTMLElement>('.tv-focusable');
  // A text box would open the TV's keyboard, and one that is being typed in keeps it.
  if (!el || el === document.activeElement || typing(el) || typing(document.activeElement) || (el as HTMLButtonElement).disabled) return;
  el.focus({ preventScroll: true });
}

// ---- Arrows at the edges of lists ----------------------------------------------------------------------------------------

type Side = 'up' | 'down' | 'left' | 'right';
const THICK = 30;
const arrows = new Map<Side, HTMLDivElement>();
const lists: { up?: Element; left?: Element } = {};
let running = 0;

function hideArrows(): void {
  cancelAnimationFrame(running);
  running = 0;
  arrows.forEach((a) => (a.style.display = 'none'));
}

function arrow(side: Side): HTMLDivElement {
  const made = arrows.get(side);
  if (made) return made;
  const a = document.createElement('div');
  a.className = `tv-arrow tv-arrow--${side}`;
  a.setAttribute('aria-hidden', 'true');
  a.innerHTML = '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>';
  const across = side === 'left' || side === 'right';
  const forward = side === 'down' || side === 'right' ? 1 : -1;
  const list = () => (across ? lists.left : lists.up);
  // Whole px only: browsers forget the rest.
  let rest = 0;
  const by = (px: number) => {
    const el = list();
    rest += px;
    const whole = Math.floor(rest);
    if (!el || whole < 1) return;
    rest -= whole;
    el[across ? 'scrollLeft' : 'scrollTop'] += whole * forward;
  };
  const stop = () => {
    cancelAnimationFrame(running);
    running = 0;
  };
  a.addEventListener('mouseenter', () => {
    stop();
    let last = performance.now();
    const from = last;
    const step = (now: number) => {
      // Slow at first, so one row can be aimed at; faster the longer the pointer stays, for lists of thousands.
      const t = now - from;
      by((Math.min(900, 180 + t * 0.4) + Math.min(9000, Math.max(0, t - 3000) * 1.5)) * Math.min(0.1, Math.max(0, now - last) / 1000));
      last = now;
      running = requestAnimationFrame(step);
    };
    running = requestAnimationFrame(step);
  });
  a.addEventListener('mouseleave', stop);
  a.addEventListener('click', () => {
    const el = list();
    if (el) by((across ? el.clientWidth : el.clientHeight) * 0.8);
  });
  document.body.append(a);
  arrows.set(side, a);
  return a;
}

function scrolls(el: Element, across: boolean): boolean {
  if ((across ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight) < 6) return false;
  const s = getComputedStyle(el);
  return /auto|scroll/.test(across ? s.overflowX : s.overflowY);
}

function place(): void {
  for (const across of [false, true]) {
    const el = across ? lists.left : lists.up;
    const [back, on_] = across ? (['left', 'right'] as const) : (['up', 'down'] as const);
    const live = on && el?.isConnected ? el : undefined;
    const at = live ? (across ? live.scrollLeft : live.scrollTop) : 0;
    const end = live ? (across ? live.scrollWidth - live.clientWidth : live.scrollHeight - live.clientHeight) : 0;
    const r = live && pageRect(live);
    for (const [side, show] of [[back, at > 2], [on_, at < end - 2]] as const) {
      if (!r || !show) {
        const a = arrows.get(side);
        if (a && a.style.display !== 'none') {
          a.style.display = 'none';
          a.dispatchEvent(new Event('mouseleave'));
        }
        continue;
      }
      const s = arrow(side).style;
      s.display = 'flex';
      s.left = `${side === 'right' ? r.right - THICK : r.left}px`;
      s.top = `${side === 'down' ? r.bottom - THICK : r.top}px`;
      s.width = `${across ? THICK : r.right - r.left}px`;
      s.height = `${across ? r.bottom - r.top : THICK}px`;
    }
  }
}

function findLists(under: Element): void {
  if (under.closest('.tv-arrow')) return;
  lists.up = undefined;
  lists.left = undefined;
  for (let el: Element | null = under; el && el !== document.body; el = el.parentElement) {
    if (!lists.up && scrolls(el, false)) lists.up = el;
    if (!lists.left && scrolls(el, true)) lists.left = el;
  }
  place();
}

// ---- Start -----------------------------------------------------------------------------------------------------------------

/** An OK key as the screens know it; true when a screen used it. */
function okKey(type: 'keydown' | 'keyup', repeat = false): boolean {
  const e = new KeyboardEvent(type, { key: 'Enter', bubbles: true, cancelable: true, repeat });
  Object.defineProperty(e, 'keyCode', { get: () => 13 });
  return !(document.activeElement ?? document.body).dispatchEvent(e);
}

export function installPointer(): void {
  let restX = 0;
  let restY = 0;
  let restAt = 0;
  window.addEventListener('mousemove', (e) => {
    // Browsers also send this when the page moved under a pointer at rest.
    if (e.clientX === x && e.clientY === y) return;
    const first = x < 0;
    x = e.clientX;
    y = e.clientY;
    set(true);
    if (e.target instanceof Element) {
      follow(e.target);
      findLists(e.target);
    }
    if (e.timeStamp - restAt > 1500) {
      restX = x;
      restY = y;
    }
    restAt = e.timeStamp;
    if (first || Math.abs(x - restX) + Math.abs(y - restY) >= WAY_PX) movers.forEach((f) => f());
  }, true);

  // Lists that moved or changed: the arrows follow.
  let waiting = false;
  const later = () => {
    if (waiting || !on) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      const under = document.elementFromPoint(x, y);
      if (under && !running) findLists(under);
      else place();
    });
  };
  document.addEventListener('scroll', later, true);
  window.addEventListener('resize', later);
  new MutationObserver(later).observe(document.body, { childList: true, subtree: true });

  // A held OK is a held button here.
  let timer = 0;
  let downAt = 0;
  let held = false;
  const hold = () => {
    timer = 0;
    okKey('keydown');
    held = okKey('keydown', true);
    if (!held) okKey('keyup');
  };
  const release = (e: MouseEvent) => {
    window.clearTimeout(timer);
    // The time the button was really down decides: on a busy TV the timer comes later than the release.
    if (timer && e.type === 'mouseup' && e.timeStamp - downAt >= HELD_MS) hold();
    timer = 0;
    if (held) okKey('keyup');
  };
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    release(e);
    held = false;
    downAt = e.timeStamp;
    if (!(e.target instanceof Element) || typing(e.target) || e.target.closest('.tv-arrow')) return;
    timer = window.setTimeout(hold, HELD_MS);
  }, true);
  // Its click can come much later on a busy TV: `held` stays until then (or until the next press).
  window.addEventListener('mouseup', release, true);
  window.addEventListener('click', (e) => {
    if (!held) return;
    held = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  // Some TVs open their own menu for a held OK, others only send this.
  window.addEventListener('contextmenu', (e) => {
    if (typing(e.target as Element)) return;
    e.preventDefault();
    if (held || !on) return;
    window.clearTimeout(timer);
    okKey('keydown');
    okKey('keydown', true);
    okKey('keyup');
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.isTrusted && e.keyCode >= 37 && e.keyCode <= 40) set(false);
  }, true);
}

// ---- The whole screen --------------------------------------------------------------------------------------------------------

type OldDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
const doc = (): OldDocument => document;
export const canFillScreen = (): boolean => Boolean(document.fullscreenEnabled || doc().webkitFullscreenEnabled);
export const fillsScreen = (): boolean => Boolean(document.fullscreenElement || doc().webkitFullscreenElement);

/** Hides the browser's own bars. Browsers only allow it right after a click. */
export function fillScreen(fill: boolean): void {
  if (fill === fillsScreen() || !canFillScreen()) return;
  const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    const done = fill ? (root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen?.()) : document.exitFullscreen ? document.exitFullscreen() : doc().webkitExitFullscreen?.();
    (done as Promise<void> | undefined)?.catch?.(() => {});
  } catch {
    // Not allowed here: the bars stay.
  }
}

/** Runs `f` when the screen is filled or left, also by the TV's own Back key. */
export function onFillChange(f: () => void): () => void {
  const names = ['fullscreenchange', 'webkitfullscreenchange'];
  names.forEach((n) => document.addEventListener(n, f));
  return () => names.forEach((n) => document.removeEventListener(n, f));
}
