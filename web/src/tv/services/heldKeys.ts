// Held arrow keys (Android heldStep / HeldKeyRepeat parity): faster steps while Up/Down is held, and an action for a
// held Left/Right. A key counts as held while it is not released and its events keep coming.
import { LONG_PRESS_MS } from './heldOk';

/** A longer silence means the release was missed (for example the TV took the focus away): the next press is a new one. */
const MISSED_RELEASE_MS = 900;

// Event times (when the remote was pressed), not the time the busy app got round to them.
let downKey = 0;
let downAt = 0;
let lastAt = 0;
let repeated = false;
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      const now = e.timeStamp;
      repeated = e.keyCode === downKey && now - lastAt < MISSED_RELEASE_MS;
      if (!repeated) {
        downKey = e.keyCode;
        downAt = now;
      }
      lastAt = now;
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      lastAt = e.timeStamp;
      downKey = 0;
      repeated = false;
    },
    true,
  );
}

/** True while the key event being handled is a repeat of a key that is still down. */
export function isKeyRepeat(): boolean {
  return repeated;
}

/** How many rows a held Up/Down moves in a list of `size` rows: more the longer it is held; short lists stay slow. */
export function heldStep(size: number, heldMs = repeated ? lastAt - downAt : 0): number {
  const step = heldMs < 1_500 ? 1 : heldMs < 3_000 ? 2 : heldMs < 5_000 ? 4 : heldMs < 8_000 ? 8 : 16;
  return Math.min(step, 1 + Math.floor(size / 40));
}

export interface HeldKey {
  /** On keydown. `onHeld` runs once if the key stays down (with or without repeats), `onShort` on an earlier release. */
  press: (onHeld: () => void, onShort?: () => void) => void;
  /** On keyup. */
  release: () => void;
  /** Leaving the element or the screen: nothing runs any more. */
  cancel: () => void;
  /** True for the rest of a press whose `onHeld` has run: its repeats must do nothing. */
  done: () => boolean;
}

export function createHeldKey(): HeldKey {
  let timer: number | null = null;
  let held: (() => void) | null = null;
  let short: (() => void) | undefined;
  let fired = false;
  let pressedAt = 0;
  const clear = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    held = null;
    short = undefined;
  };
  const fire = () => {
    const run = held;
    clear();
    if (!run) return;
    fired = true;
    run();
  };
  return {
    press(onHeld, onShort) {
      if (repeated) {
        fire();
        return;
      }
      clear();
      fired = false;
      held = onHeld;
      short = onShort;
      pressedAt = lastAt;
      timer = window.setTimeout(fire, LONG_PRESS_MS);
    },
    release() {
      const run = held && lastAt - pressedAt >= LONG_PRESS_MS ? held : held ? short : undefined;
      clear();
      fired = false;
      run?.();
    },
    cancel: clear,
    done: () => fired && repeated,
  };
}
