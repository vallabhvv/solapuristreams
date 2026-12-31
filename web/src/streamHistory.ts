// The single streams that were played (Android StreamHistory), newest first. Kept encrypted where the browser can (https): an
// address is often a login. The key cannot leave this browser. Not part of backups for the same reason.
import { useSyncExternalStore } from 'react';

export interface StreamLink {
  url: string;
  playedAt: number;
}

const KEY = 'solapuri.streams.v1';
const MAX = 100;

/** The file or stream name in the address, for the player's title and the list. */
export function linkName(url: string): string {
  const [host, ...path] = url.trim().split(/[|?#]/)[0].replace(/^[a-z][\w+.-]*:\/\//i, '').split('/');
  const last = path.filter(Boolean).pop();
  return last ? `${last} · ${host}` : host;
}
/** Why it cannot be played as typed, or null. */
export function linkProblem(url: string): string | null {
  if (!url.trim()) return 'Enter the stream address.';
  if (/^(rtsps?|rtmps?|udp|rtp|mms):/i.test(url.trim())) return 'Browsers cannot play this kind of address. The Solapuri Streams app can.';
  return /^https?:\/\/[^\s/].*/i.test(url.trim()) ? null : 'The address must start with http:// or https://';
}

// ---- The key: made once, kept by the browser, never readable ---------------------------------------------------------------

function keyStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('solapuri_keys', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = run(open.result.transaction('keys', mode).objectStore('keys'));
      req.onsuccess = () => (resolve(req.result), open.result.close());
      req.onerror = () => (reject(req.error), open.result.close());
    };
  });
}
let secret: Promise<CryptoKey | null> | null = null;
const getKey = (): Promise<CryptoKey | null> =>
  (secret ??= (async () => {
    if (!crypto.subtle) return null; // the http page
    const saved = await keyStore<CryptoKey | undefined>('readonly', (s) => s.get('streams'));
    if (saved) return saved;
    const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await keyStore('readwrite', (s) => s.put(made, 'streams'));
    return made;
  })().catch(() => null));

const text = (b: Uint8Array): string => btoa(Array.from(b, (n) => String.fromCharCode(n)).join(''));
const bytes = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pack(links: StreamLink[]): Promise<string> {
  const plain = JSON.stringify(links);
  const key = await getKey();
  if (!key) return plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
  return `${text(iv)}.${text(data)}`;
}
async function unpack(saved: string): Promise<StreamLink[]> {
  if (saved.startsWith('[')) return JSON.parse(saved) as StreamLink[];
  const key = await getKey();
  if (!key) return [];
  const [iv, data] = saved.split('.');
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, key, bytes(data)))) as StreamLink[];
}

// ---- The list ----------------------------------------------------------------------------------------------------------------

let list: StreamLink[] = [];
const listeners = new Set<() => void>();
const show = (next: StreamLink[]): void => {
  list = next;
  listeners.forEach((l) => l());
};
let loaded: Promise<void> | null = null;
const load = (): Promise<void> =>
  (loaded ??= (async () => {
    const saved = localStorage.getItem(KEY);
    if (saved) show(await unpack(saved));
  })().catch(() => {}));

let turn: Promise<void> = Promise.resolve();
function change(edit: (l: StreamLink[]) => StreamLink[]): Promise<void> {
  turn = turn.then(load).then(async () => {
    show(edit(list));
    localStorage.setItem(KEY, await pack(list));
  }).catch(() => {});
  return turn;
}

export const addStream = (url: string): Promise<void> => change((l) => [{ url, playedAt: Date.now() }, ...l.filter((x) => x.url !== url)].slice(0, MAX));
export const removeStream = (url: string): Promise<void> => change((l) => l.filter((x) => x.url !== url));
export const clearStreams = (): Promise<void> => change(() => []);

export function useStreamHistory(): StreamLink[] {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    void load();
    return () => void listeners.delete(l);
  }, () => list);
}
