// Parental controls (Android ParentalRepository): a PIN, locked groups per playlist, and an unlock that ends by itself. The PIN is
// kept as in the app, only as a salted hash. It keeps children out of a group; it is no protection against someone who can use
// the browser's own tools.
import { useSyncExternalStore } from 'react';

export type LockKind = 'LIVE' | 'MOVIE' | 'SERIES';
const PIN_KEY = 'solapuri.pin.v1';
const LOCKED_KEY = 'solapuri.locked.v1';
const ITERATIONS = 40_000;

export interface Parental {
  pinSet: boolean;
  unlocked: boolean;
  /** "LIVE:<group id>" per playlist. */
  locked: Record<string, string[]>;
}

function read<T>(key: string, otherwise: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? otherwise;
  } catch {
    return otherwise;
  }
}

let state: Parental = { pinSet: Boolean(read<string | null>(PIN_KEY, null)), unlocked: false, locked: read(LOCKED_KEY, {}) };
const listeners = new Set<() => void>();
function set(patch: Partial<Parental>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const useParental = (): Parental =>
  useSyncExternalStore((l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  }, () => state);
export const getParental = (): Parental => state;

/** The groups that must not be shown now. */
export function hiddenByPin(p: Parental, playlistId: string | undefined, kind: LockKind): Set<string> {
  if (!p.pinSet || p.unlocked || !playlistId) return new Set();
  return new Set((p.locked[playlistId] ?? []).filter((k) => k.startsWith(`${kind}:`)).map((k) => k.slice(kind.length + 1)));
}

export function setLocked(playlistId: string, kind: LockKind, groupId: string, on: boolean): void {
  const key = `${kind}:${groupId}`;
  const others = (state.locked[playlistId] ?? []).filter((k) => k !== key);
  replaceLocked({ ...state.locked, [playlistId]: on ? [...others, key] : others });
}
export function replaceLocked(locked: Record<string, string[]>): void {
  localStorage.setItem(LOCKED_KEY, JSON.stringify(locked));
  set({ locked });
}

// ---- PIN ---------------------------------------------------------------------------------------------------------------

const hex = (b: Uint8Array): string => Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
const bytes = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  // An http page has no crypto.subtle.
  if (crypto.subtle) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-1', salt: salt as BufferSource, iterations }, key, 256)));
  }
  const { default: CryptoJS } = await import('crypto-js');
  return CryptoJS.PBKDF2(pin, CryptoJS.enc.Hex.parse(hex(salt)), { keySize: 8, iterations, hasher: CryptoJS.algo.SHA1 }).toString();
}

export async function hashPin(pin: string, salt = crypto.getRandomValues(new Uint8Array(16)), iterations = ITERATIONS): Promise<string> {
  return `v1:${iterations}:${hex(salt)}:${await derive(pin, salt, iterations)}`;
}
export async function checkPin(pin: string, record: string): Promise<boolean> {
  const [version, iterations, salt, wanted] = record.split(':');
  return version === 'v1' && (await derive(pin, bytes(salt), Number(iterations))) === wanted;
}

export const isPin = (pin: string): boolean => /^\d{4,8}$/.test(pin);
let failures = 0;
let waitUntil = 0;

/** null: right. Otherwise what to tell. */
export async function unlock(pin: string): Promise<string | null> {
  if (Date.now() < waitUntil) return `Too many tries. Wait ${Math.ceil((waitUntil - Date.now()) / 1000)} seconds.`;
  const record = read<string | null>(PIN_KEY, null);
  if (record && !(await checkPin(pin, record))) {
    failures++;
    if (failures >= 5) {
      failures = 0;
      waitUntil = Date.now() + 30_000;
    }
    return 'Wrong PIN';
  }
  failures = 0;
  set({ unlocked: true });
  return null;
}
export const lockNow = (): void => set({ unlocked: false });

/** Sets, changes (with the current one) or removes (`next` null) the PIN. */
export async function changePin(current: string | null, next: string | null): Promise<string | null> {
  if (next !== null && !isPin(next)) return 'Use 4 to 8 digits';
  const record = read<string | null>(PIN_KEY, null);
  if (record && !(current && (await checkPin(current, record)))) return 'Wrong PIN';
  if (next === null) localStorage.removeItem(PIN_KEY);
  else localStorage.setItem(PIN_KEY, JSON.stringify(await hashPin(next)));
  set({ pinSet: next !== null, unlocked: next !== null });
  return null;
}

// Left alone for a while, it locks again.
let grace = 5;
export const setGrace = (minutes: number): void => void (grace = minutes);
let hiddenSince = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenSince = Date.now();
    else if (hiddenSince && grace && Date.now() - hiddenSince >= grace * 60_000) lockNow();
  });
}
