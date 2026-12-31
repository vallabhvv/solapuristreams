// The single streams played, newest first. Kept encrypted (an address is often a login) with a key that cannot be read
// out of the browser; TVs without that feature keep it as text.
import { useCallback, useEffect, useState } from 'react';

export interface StreamLink {
  url: string;
  playedAt: number;
}

const STORE_KEY = 'solapuri.streams.v1';
const MAX = 100;

async function vaultKey(): Promise<CryptoKey | null> {
  if (!window.crypto?.subtle) return null;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('solapuri_keys', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const ask = <T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      const req = run(db.transaction('keys', mode).objectStore('keys'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  try {
    const saved = await ask<CryptoKey | undefined>('readonly', (s) => s.get('streams'));
    if (saved) return saved;
    const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await ask('readwrite', (s) => s.put(made, 'streams'));
    return made;
  } finally {
    db.close();
  }
}

async function load(): Promise<StreamLink[]> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    if (raw[0] === '[') return JSON.parse(raw) as StreamLink[];
    const key = await vaultKey();
    if (!key) return [];
    const data = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12));
    return JSON.parse(new TextDecoder().decode(text)) as StreamLink[];
  } catch {
    return [];
  }
}

async function save(list: StreamLink[]): Promise<void> {
  if (list.length === 0) {
    localStorage.removeItem(STORE_KEY);
    return;
  }
  const text = JSON.stringify(list);
  const key = await vaultKey().catch(() => null);
  if (!key) {
    localStorage.setItem(STORE_KEY, text);
    return;
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  localStorage.setItem(STORE_KEY, btoa(Array.from([...iv, ...data], (b) => String.fromCharCode(b)).join('')));
}

// Saves run one after the other, so the newest list is the one that stays.
let saving: Promise<void> = Promise.resolve();

export function useStreamHistory(keep: boolean) {
  const [list, setList] = useState<StreamLink[]>([]);
  useEffect(() => {
    let open = true;
    void load().then((l) => open && setList((played) => [...played, ...l.filter((x) => !played.some((p) => p.url === x.url))]));
    return () => {
      open = false;
    };
  }, []);
  const change = useCallback((edit: (l: StreamLink[]) => StreamLink[]) => {
    setList((cur) => {
      const next = edit(cur).slice(0, MAX);
      saving = saving.then(() => save(next)).catch(() => {});
      return next;
    });
  }, []);
  const add = useCallback((url: string) => keep && change((l) => [{ url, playedAt: Date.now() }, ...l.filter((x) => x.url !== url)]), [change, keep]);
  const remove = useCallback((url: string) => change((l) => l.filter((x) => x.url !== url)), [change]);
  const clear = useCallback(() => change(() => []), [change]);
  return { list, add, remove, clear };
}
