// Samsung Tizen Smart TV platform, remote key, IME, and AVPlay bridge
// (works seamlessly on Samsung Tizen TVs 2018+, Tizen Emulator, and desktop Chromium/Edge).

export interface TizenKeyInfo {
  name: string;
  code: number;
}

export interface AVPlayListener {
  onbufferingstart?: () => void;
  onbufferingprogress?: (percent: number) => void;
  onbufferingcomplete?: () => void;
  oncurrentplaytime?: (currentTimeMs: number) => void;
  onstreamcompleted?: () => void;
  onerror?: (eventType: string) => void;
  onevent?: (eventType: string, eventData: string) => void;
  onsubtitlechange?: (duration: number, text: string, data3: string, data4: string) => void;
}

export interface AVPlayTrackInfo {
  type: 'VIDEO' | 'AUDIO' | 'TEXT' | string;
  index: number;
  extra_info?: string;
}

export interface WebApisAVPlay {
  open: (url: string) => void;
  close: () => void;
  prepareAsync: (onSuccess: () => void, onError?: (err: unknown) => void) => void;
  prepare: () => void;
  play: () => void;
  pause: () => void;
  stop: () => void;
  suspend: () => void;
  restore: (url?: string, resumeTime?: number, prepare?: boolean) => void;
  seekTo: (ms: number, onSuccess?: () => void, onError?: (err: unknown) => void) => void;
  jumpForward: (ms: number, onSuccess?: () => void, onError?: (err: unknown) => void) => void;
  jumpBackward: (ms: number, onSuccess?: () => void, onError?: (err: unknown) => void) => void;
  setSpeed: (speed: number) => void;
  setDisplayRect: (x: number, y: number, w: number, h: number) => void;
  setDisplayMethod: (mode: string) => void;
  setStreamingProperty: (type: string, param: string) => void;
  setListener: (listener: AVPlayListener) => void;
  setTimeoutForBuffering?: (seconds: number) => void;
  setSilentSubtitle?: (silent: boolean) => void;
  setSelectTrack: (type: 'VIDEO' | 'AUDIO' | 'TEXT', index: number) => void;
  getTotalTrackInfo: () => AVPlayTrackInfo[];
  getCurrentStreamInfo: () => AVPlayTrackInfo[];
  getDuration: () => number;
  getCurrentTime: () => number;
  getState: () => string;
}

interface TizenGlobal {
  application?: {
    getCurrentApplication?: () => {
      exit?: () => void;
    };
  };
  tvinputdevice?: {
    getSupportedKeys?: () => TizenKeyInfo[];
    registerKey?: (name: string) => void;
    registerKeyBatch?: (keys: string[], onSuccess?: () => void, onError?: (err: unknown) => void) => void;
    unregisterKey?: (name: string) => void;
  };
}

interface WebApisGlobal {
  avplay?: WebApisAVPlay;
  appcommon?: {
    AppCommonScreenSaverState?: {
      SCREEN_SAVER_OFF: number;
      SCREEN_SAVER_ON: number;
    };
    setScreenSaver?: (state: number, onSuccess?: () => void, onError?: (err: unknown) => void) => void;
  };
  network?: {
    NetworkState?: {
      GATEWAY_DISCONNECTED: number;
      GATEWAY_CONNECTED: number;
    };
    isConnectedToGateway?: () => boolean;
    addNetworkStateChangeListener?: (cb: (state: number) => void) => number;
    removeNetworkStateChangeListener?: (listenerId: number) => void;
  };
  tvinfo?: {
    getVersion?: () => string;
  };
}

declare global {
  interface Window {
    tizen?: TizenGlobal;
    webapis?: WebApisGlobal;
  }
}

export type RemoteAction =
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'OK'
  | 'BACK'
  | 'EXIT'
  | 'CH_UP'
  | 'CH_DOWN'
  | 'PLAY_PAUSE'
  | 'PLAY'
  | 'PAUSE'
  | 'STOP'
  | 'FF'
  | 'RW'
  | 'INFO'
  | 'MENU'
  | 'NONE';

const TIZEN_OPTIONAL_KEYS = [
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  'ChannelUp',
  'ChannelDown',
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaRewind',
  'MediaFastForward',
  'Info',
  'Tools',
  'Menu',
  'ColorF0Red',
  'ColorF1Green',
  'ColorF2Yellow',
  'ColorF3Blue',
  'Exit',
];

let keysRegistered = false;

/** Registers non-mandatory Samsung TV remote keys cleanly (never registers mandatory Arrow/Enter/Back). */
export function registerTizenKeys(): void {
  if (keysRegistered) return;
  const tvInput = window.tizen?.tvinputdevice;
  if (!tvInput) return;
  keysRegistered = true;

  try {
    let keysToRegister = TIZEN_OPTIONAL_KEYS;
    if (typeof tvInput.getSupportedKeys === 'function') {
      const supported = new Set(tvInput.getSupportedKeys().map((k) => k.name));
      keysToRegister = TIZEN_OPTIONAL_KEYS.filter((k) => supported.has(k));
    }
    if (keysToRegister.length === 0) return;

    if (typeof tvInput.registerKeyBatch === 'function') {
      tvInput.registerKeyBatch(
        keysToRegister,
        () => {},
        () => {
          for (const key of keysToRegister) {
            try {
              tvInput.registerKey?.(key);
            } catch {
              // Ignore individual unsupported key.
            }
          }
        },
      );
    } else if (typeof tvInput.registerKey === 'function') {
      for (const key of keysToRegister) {
        try {
          tvInput.registerKey(key);
        } catch {
          // Ignore individual unsupported key.
        }
      }
    }
  } catch {
    // No-op in desktop browser preview.
  }
}

/** True for Samsung Return (10009), Esc (27), Backspace (8), or legacy 461. */
export function isBackKey(e: { keyCode: number; key?: string }, allowBackspace = true): boolean {
  if (e.keyCode === 10009 || e.keyCode === 27 || e.keyCode === 461 || e.key === 'Escape') return true;
  if (allowBackspace && e.keyCode === 8) return true;
  return false;
}

export function isOkKey(e: { keyCode: number }): boolean {
  return e.keyCode === 13 || e.keyCode === 23;
}

export function isImeDoneKey(e: { keyCode: number }): boolean {
  return e.keyCode === 65376;
}

export function isImeCancelKey(e: { keyCode: number }): boolean {
  return e.keyCode === 65385;
}

/** Maps Samsung Tizen TV remote keyCodes + desktop keyboard keys for Simulator & PC testing. */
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
    case 23:
      return 'OK';
    case 10009: // Samsung Tizen Return / Back key
    case 27: // Escape
    case 8: // Backspace (when not typing in an input)
    case 461: // Legacy webOS simulator fallback
      return 'BACK';
    case 10182: // Samsung Exit key
      return 'EXIT';
    case 427: // Channel Up
    case 33: // PageUp
      return 'CH_UP';
    case 428: // Channel Down
    case 34: // PageDown
      return 'CH_DOWN';
    case 10252: // Samsung MediaPlayPause
    case 402:
      return 'PLAY_PAUSE';
    case 415: // MediaPlay
      return 'PLAY';
    case 19: // MediaPause
      return 'PAUSE';
    case 413: // MediaStop
      return 'STOP';
    case 417: // MediaFastForward
      return 'FF';
    case 412: // MediaRewind
      return 'RW';
    case 457: // Info
    case 73: // 'I' key in desktop preview
      return 'INFO';
    case 10133: // Samsung Tools / Menu
    case 18: // Menu / Alt
    case 403: // ColorF0Red shortcut -> Options
    case 77: // 'M' key in desktop preview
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

export function closeTizenApp(): void {
  try {
    window.tizen?.application?.getCurrentApplication?.()?.exit?.();
    window.close();
  } catch {
    // No-op in desktop browser preview.
  }
}

export function isRunningOnTizen(): boolean {
  return Boolean(window.tizen || (typeof navigator !== 'undefined' && /Tizen/i.test(navigator.userAgent)));
}

export function hasAvPlaySupport(): boolean {
  return Boolean(isRunningOnTizen() && window.webapis?.avplay);
}

/** Suppresses Samsung TV screensaver during active playback and restores it when paused/stopped. */
export function setTizenScreenSaver(suppress: boolean): void {
  try {
    const appcommon = window.webapis?.appcommon;
    if (!appcommon?.setScreenSaver) return;
    const states = appcommon.AppCommonScreenSaverState;
    const state = suppress ? (states?.SCREEN_SAVER_OFF ?? 0) : (states?.SCREEN_SAVER_ON ?? 1);
    appcommon.setScreenSaver(state);
  } catch {
    // No-op in desktop browser preview.
  }
}

/** Subscribes to Samsung TV hardware network gateway connect/disconnect events; returns cleanup fn. */
export function subscribeTizenNetwork(onChange: (online: boolean) => void): () => void {
  try {
    const net = window.webapis?.network;
    if (!net?.addNetworkStateChangeListener) return () => {};
    if (typeof net.isConnectedToGateway === 'function') {
      onChange(net.isConnectedToGateway());
    }
    const states = net.NetworkState;
    const disconnectedVal = states?.GATEWAY_DISCONNECTED ?? 2;
    const listenerId = net.addNetworkStateChangeListener((val) => {
      onChange(val !== disconnectedVal);
    });
    return () => {
      try {
        net.removeNetworkStateChangeListener?.(listenerId);
      } catch {
        // ignore
      }
    };
  } catch {
    return () => {};
  }
}
