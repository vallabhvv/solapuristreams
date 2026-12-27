// Remote keys of TV browsers (LG, Samsung, Android TV, Fire TV) and PC keyboards.
import { leaveApp } from '../../backButton';

interface WebOSSystem {
  platformBack?: () => void;
  close?: () => void;
  PmLogString?: (level: number, msgId: string, kv: string, message: string) => void;
}

declare global {
  interface Window {
    webOSSystem?: WebOSSystem;
    PalmSystem?: WebOSSystem;
  }
}

export type RemoteAction =
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'OK'
  | 'BACK'
  | 'CH_UP'
  | 'CH_DOWN'
  | 'PLAY_PAUSE'
  | 'PLAY'
  | 'PAUSE'
  | 'FAST_FORWARD'
  | 'REWIND'
  | 'STOP'
  | 'INFO'
  | 'MENU'
  | 'NONE';

/** Maps LG webOS TV remote keyCodes + desktop keyboard keys for Simulator & PC testing. */
export function mapRemoteKey(e: KeyboardEvent): RemoteAction {
  const code = e.keyCode;
  switch (code) {
    case 38:
      return 'UP';
    case 40:
      return 'DOWN';
    case 37:
      return 'LEFT';
    case 39:
      return 'RIGHT';
    case 13:
      return 'OK';
    case 461: // webOS Back key (also sent by backButton.ts)
    case 10009: // Samsung Back key
    case 166: // BrowserBack
    case 27:  // Escape
    case 8:   // Backspace (when not typing in an input)
      return 'BACK';
    case 427: // Channel Up (LG, Samsung)
    case 33:  // PageUp
      return 'CH_UP';
    case 428: // webOS Channel Down
    case 34:  // PageDown
      return 'CH_DOWN';
    case 415: // Play (LG remote): plays
      return 'PLAY';
    case 19:  // Pause (LG remote): pauses
      return 'PAUSE';
    case 402: // Play/Pause (one key on some remotes)
    case 10252: // Samsung Play/Pause
    case 179: // MediaPlayPause (desktop keyboards)
      return 'PLAY_PAUSE';
    case 413: // Stop
      return 'STOP';
    case 417: // Fast forward
      return 'FAST_FORWARD';
    case 412: // Rewind
      return 'REWIND';
    case 457: // Info
    case 73:  // 'I' key in desktop simulator
      return 'INFO';
    case 18:  // Menu / Alt on webOS
    case 403: // Red button shortcut -> Options
    case 77:  // 'M' key in desktop simulator
      return 'MENU';
    default:
      return 'NONE';
  }
}

/** Maps remote / keyboard numeric 0–9 keys (top row + numpad) to a digit, or null. */
export function mapDigitKey(e: KeyboardEvent): number | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.keyCode >= 48 && e.keyCode <= 57) return e.keyCode - 48;
  if (e.keyCode >= 96 && e.keyCode <= 105) return e.keyCode - 96;
  if (e.key >= '0' && e.key <= '9') return Number(e.key);
  return null;
}

export function isEditingInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || target.isContentEditable;
}

/**
 * Back on the app's entry page (LG back-button guide): lets webOS do what each TV version expects — its own "exit the
 * app?" pop-up (webOS 6.0+) or the Home screen. Returns false outside webOS (desktop preview), where the app shows its
 * own exit dialog instead.
 */
export function platformExit(): boolean {
  const sys = window.webOSSystem ?? window.PalmSystem;
  if (sys && typeof sys.platformBack === 'function') {
    try {
      sys.platformBack();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function closeWebOSApp(): void {
  try {
    leaveApp();
  } catch {
    // No-op in desktop browser preview.
  }
}

export function isRunningOnWebOS(): boolean {
  return Boolean(window.webOSSystem || window.PalmSystem);
}
