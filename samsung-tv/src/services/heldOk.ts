// Short and held OK on focusable tiles and rows (Android TV HeldOkRepeat parity).
// - A held OK opens the item's options after LONG_PRESS_MS, whether or not the remote sends key repeats.
// - A short OK acts on release, and only when the press started on the same element: an OK that moved the
//   highlight here (for example choosing a group) never opens or plays the item it lands on.
// - The time the key was really down decides: on a busy TV the timer can come later than the release.
// - The Magic Remote pointer click still acts at once.

export const LONG_PRESS_MS = 420;

let okHeld = false;
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      if (isOkKey(e)) okHeld = true;
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (isOkKey(e)) okHeld = false;
    },
    true,
  );
  window.addEventListener('blur', () => {
    okHeld = false;
  });
}

export function isOkKey(e: { keyCode: number }): boolean {
  return e.keyCode === 13 || e.keyCode === 23;
}

/** True while the remote's OK key is down (a menu opened by a held OK ignores it until it is released). */
export function isOkHeld(): boolean {
  return okHeld;
}

export interface HeldOkState {
  timer: number | null;
  fired: boolean;
  downEl: EventTarget | null;
  /** Event time of the press. */
  downAt: number;
}

export function createHeldOkState(): HeldOkState {
  return { timer: null, fired: false, downEl: null, downAt: 0 };
}

export function cancelHeldOk(state: HeldOkState): void {
  if (state.timer !== null) window.clearTimeout(state.timer);
  state.timer = null;
  state.downEl = null;
  state.fired = false;
}

/**
 * Handlers for one element. `state` can be shared by every item of a list (only one OK is down at a time).
 * Keys other than OK are left to the element's own `onOtherKey` (or to the page).
 */
export function heldOkHandlers(
  state: HeldOkState,
  onShort: () => void,
  onLong?: () => void,
  onOtherKey?: (e: React.KeyboardEvent<HTMLElement>) => void,
) {
  return {
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (!isOkKey(e)) {
        onOtherKey?.(e);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget;
      if (!e.repeat) {
        if (state.timer !== null) window.clearTimeout(state.timer);
        state.timer = null;
        state.downEl = el;
        state.downAt = e.timeStamp;
        state.fired = false;
        if (onLong) {
          state.timer = window.setTimeout(() => {
            state.timer = null;
            if (state.downEl !== el || state.fired) return;
            state.fired = true;
            onLong();
          }, LONG_PRESS_MS);
        }
        return;
      }
      // Remotes that do send repeats: the first repeat after the long-press time opens the options.
      if (onLong && state.downEl === el && !state.fired) {
        if (state.timer !== null) window.clearTimeout(state.timer);
        state.timer = null;
        state.fired = true;
        onLong();
      }
    },
    onKeyUp: (e: React.KeyboardEvent<HTMLElement>) => {
      if (!isOkKey(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const mine = state.downEl === e.currentTarget;
      const fired = state.fired;
      if (state.timer !== null) window.clearTimeout(state.timer);
      state.timer = null;
      state.downEl = null;
      state.fired = false;
      if (!mine || fired) return;
      if (onLong && e.timeStamp - state.downAt >= LONG_PRESS_MS) onLong();
      else onShort();
    },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      // Keyboard OK is handled above; this is the Magic Remote pointer.
      if (e.detail === 0) return;
      onShort();
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      if (state.downEl === e.currentTarget) {
        if (state.timer !== null) window.clearTimeout(state.timer);
        state.timer = null;
        state.downEl = null;
      }
    },
  };
}
