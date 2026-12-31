// Downloads and recordings, for every layout. The browser saves the files in its own download folder; here is only the list with
// how far each one is. Films go through public/sw.js, one after the other, because many accounts allow only one connection.
import { useSyncExternalStore } from 'react';
import { openFile, report } from './net';

export type SavedKind = 'movie' | 'episode' | 'catchup' | 'recording';
export interface Saved {
  id: string;
  kind: SavedKind;
  title: string;
  file: string;
  url?: string;
  at: number;
  state: 'waiting' | 'saving' | 'saved' | 'stopped' | 'failed';
  done: number;
  /** 0: not known. */
  size: number;
  note?: string;
  poster?: string;
  /** A recording that starts later, and when a recording ends. */
  from?: number;
  until?: number;
  /** From the playlist, what a browser may send. */
  headers?: Record<string, string>;
  /** For the name of its file. */
  channel?: string;
  programme?: string;
}

const KEY = 'solapuri.downloads.v1';
const KEEP = 200;

function load(): Saved[] {
  try {
    // What was running when the page was closed ended there.
    return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as Saved[]).map((s) => ((s.state === 'waiting' && !(s.until && s.until > Date.now())) || s.state === 'saving' ? { ...s, state: 'failed', note: 'The page was closed' } : s));
  } catch {
    return [];
  }
}

let list: Saved[] = load();
const listeners = new Set<() => void>();
const stops = new Map<string, () => void>();

function show(next: Saved[], keep = true): void {
  list = next;
  if (keep) {
    try {
      localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP)));
    } catch {
      // no storage: the list lives as long as the page
    }
  }
  listeners.forEach((l) => l());
}
const change = (id: string, patch: Partial<Saved>, keep = true): void => show(list.map((s) => (s.id === id ? { ...s, ...patch } : s)), keep);
const isRunning = (s: Saved): boolean => s.state === 'waiting' || s.state === 'saving';

export const getDownloads = (): Saved[] => list;
export function onDownloads(run: () => void): () => void {
  listeners.add(run);
  return () => void listeners.delete(run);
}
export const useDownloads = (): Saved[] => useSyncExternalStore(onDownloads, getDownloads);

/** Files can be saved with their progress here: only on https, not in every private window, and not by the browsers of LG and Samsung TVs, which save nothing. */
export const canSave = (): boolean => 'serviceWorker' in navigator && isSecureContext && !/Web0S|webOS|Tizen|NetCast/i.test(navigator.userAgent);

let awake = 0;
async function helper(): Promise<ServiceWorker | null> {
  if (!canSave()) return null;
  const { installing, waiting, active } = await navigator.serviceWorker.register('/sw.js', { scope: '/save/' });
  return active ?? waiting ?? installing;
}
/** A browser ends the helper when it seems to have nothing to do. */
function keepAwake(worker: ServiceWorker): void {
  if (awake) return;
  awake = window.setInterval(() => {
    if (list.some(isRunning)) worker.postMessage({});
    else {
      window.clearInterval(awake);
      awake = 0;
    }
  }, 10_000);
}

function takeFile(id: string): void {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.src = `/save/${id}`;
  document.body.append(frame);
  window.setTimeout(() => frame.remove(), 60_000);
}

const fileName = (title: string, ending: string): string => `${title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 150) || 'Video'}.${ending}`;
const endingOf = (url: string): string => /\.(\w{2,4})$/.exec(url.split(/[?#]/)[0])?.[1] ?? 'mp4';

let busy = false;
async function runNext(): Promise<void> {
  const next = [...list].reverse().find((s) => s.state === 'waiting' && s.kind !== 'recording');
  if (busy || !next?.url) return;
  busy = true;
  const { id, url, file, headers } = next;
  change(id, { state: 'saving' });
  try {
    const worker = await helper();
    if (!worker) throw new Error('This browser cannot save it here');
    keepAwake(worker);
    await new Promise<void>((finished) => {
      const { port1, port2 } = new MessageChannel();
      const fail = (note: string) => {
        change(id, { state: 'failed', note });
        finished();
      };
      const noAnswer = window.setTimeout(() => fail('The provider did not answer'), 30_000);
      stops.set(id, () => worker.postMessage({ type: 'stop', id }));
      port1.onmessage = ({ data }: MessageEvent<{ status?: number | 'page' | 'empty'; size?: number; done?: number; waiting?: boolean; end?: 'saved' | 'stopped' | 'failed' }>) => {
        if (data.status !== undefined) {
          window.clearTimeout(noAnswer);
          if (data.status !== 200) {
            fail(data.status === 'page' ? 'The provider sent a message instead of the file' : data.status === 'empty' ? 'The provider sent an empty file' : data.status ? `The provider refused it (HTTP ${data.status}). Often the account is in use on another device.` : 'The provider does not allow websites to save its files');
            return;
          }
          change(id, { size: data.size ?? 0 });
          takeFile(id);
        } else if (data.end) {
          change(id, { state: data.end, done: data.done ?? 0, note: data.end === 'failed' ? 'The connection was lost' : undefined });
          finished();
        } else change(id, { done: data.done ?? 0, note: data.waiting ? 'the connection broke, going on by itself…' : undefined }, false);
      };
      worker.postMessage({ type: 'film', id, url, name: file, headers }, [port2]);
    });
  } catch (err) {
    change(id, { state: 'failed', note: err instanceof Error ? err.message : String(err) });
  }
  stops.delete(id);
  busy = false;
  void runNext();
}

/** Saves a film or episode on the viewer's device, straight from the provider. Gives what to tell the viewer. */
export function download(url: string, title: string, kind: SavedKind = 'movie', poster?: string, headers?: Record<string, string>): string {
  if (!canSave()) {
    openFile(url);
    return 'Opened in a new tab. If it starts playing, choose Download in the menu of the video.';
  }
  if (list.some((s) => s.url === url && isRunning(s))) return 'Already downloading';
  const waits = list.some((s) => s.kind !== 'recording' && isRunning(s));
  show([{ id: crypto.randomUUID(), kind, title, file: fileName(title, endingOf(url)), url, at: Date.now(), state: 'waiting', done: 0, size: 0, poster, headers }, ...list]);
  void runNext();
  return waits ? 'Added to Downloads: it starts after the one before it' : 'Downloading. Keep this page open until it is finished.';
}

export function stopSaving(id: string): void {
  const s = list.find((x) => x.id === id);
  if (s?.state === 'waiting') change(id, { state: 'stopped' });
  else stops.get(id)?.();
}
export function removeSaved(id: string): void {
  stopSaving(id);
  show(list.filter((s) => s.id !== id));
}
export function saveAgain(id: string): string | null {
  const s = list.find((x) => x.id === id);
  if (!s?.url) return null;
  show(list.filter((x) => x.id !== id));
  return download(s.url, s.title, s.kind, s.poster, s.headers);
}

// ---- Recording ---------------------------------------------------------------------------------------------------------

type Taker = (part: Uint8Array) => void;
/** Channels that are played right now: their data can be recorded without a second connection (loaders.ts). */
const playing = new Map<string, Set<Taker>>();
export function tapFor(url: string): { give: Taker; over: () => void } {
  const takers = playing.get(url) ?? new Set<Taker>();
  playing.set(url, takers);
  return {
    give: (part) => takers.forEach((t) => t(part)),
    over: () => {
      if (playing.get(url) !== takers) return;
      playing.delete(url);
      ends.get(url)?.();
    },
  };
}
const ends = new Map<string, () => void>();

/** Records later, when the programme starts. The page has to be open then. */
export function schedule(url: string, channel: string, programme: string, from: number, until: number): string {
  show([{ id: crypto.randomUUID(), kind: 'recording', title: [programme, channel].join(' \u00b7 '), file: '', url, at: from, state: 'waiting', done: 0, size: 0, from, until, channel, programme }, ...list]);
  return `Recording starts at ${new Date(from).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Keep this page open.`;
}
export const scheduledOf = (all: Saved[], url: string, programme: string): Saved | undefined => all.find((s) => s.kind === 'recording' && s.state === 'waiting' && s.url === url && s.programme === programme);
window.setInterval(() => {
  const now = Date.now();
  for (const s of list) {
    if (s.kind !== 'recording' || s.state !== 'waiting' || !s.from || s.from > now || !s.url || !s.until) continue;
    show(list.filter((x) => x.id !== s.id));
    if (s.until > now) void record(s.url, s.channel ?? '', s.programme, s.until);
  }
}, 10_000);

export const recordingOf = (all: Saved[], url: string): Saved | undefined => all.find((s) => s.kind === 'recording' && s.url === url && s.state === 'saving');

/**
 * Records a live channel until `until`. The channel that is watched is recorded from what the player receives; it ends when
 * another channel is opened. Any other channel needs a connection of its own.
 */
export async function record(url: string, channel: string, programme: string | undefined, until: number): Promise<string> {
  if (recordingOf(list, url)) return 'This channel is already being recorded';
  const day = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())} ${two(day.getHours())}-${two(day.getMinutes())}`;
  const id = crypto.randomUUID();
  const file = fileName([channel, programme, stamp].filter(Boolean).join(' - '), 'ts');
  show([{ id, kind: 'recording', title: [programme, channel].filter(Boolean).join(' \u00b7 '), file, url, at: Date.now(), state: 'saving', done: 0, size: 0, note: 'waiting for the channel' }, ...list]);

  // Where it goes: straight to the disk where the browser can, otherwise it is saved at the end.
  const worker = await helper().catch(() => null);
  const pieces: Blob[] = [];
  let port: MessagePort | null = null;
  if (worker) {
    keepAwake(worker);
    const channelPorts = new MessageChannel();
    port = channelPorts.port1;
    const ok = await new Promise<boolean>((res) => {
      port!.onmessage = ({ data }) => (data.status === 200 ? res(true) : data.end === 'stopped' && finish('stopped'));
      worker.postMessage({ type: 'recording', id, name: file }, [channelPorts.port2]);
      window.setTimeout(() => res(false), 5000);
    });
    if (ok) takeFile(id);
    else port = null;
  }

  const stop = new AbortController();
  let done = 0;
  let told = 0;
  let over = false;
  /** Said to be recording only once something came. */
  let tellStart: (text: string) => void = () => {};
  const started = new Promise<string>((r) => (tellStart = r));
  const take: Taker = (part) => {
    if (over) return;
    if (!done) tellStart('Recording. Keep this page open until it is finished.');
    done += part.length;
    if (port) {
      const copy = part.slice();
      port.postMessage(copy.buffer, [copy.buffer]);
    } else pieces.push(new Blob([part as BlobPart]));
    if (Date.now() - told > 1000) {
      told = Date.now();
      change(id, { done, note: undefined }, false);
    }
    if (Date.now() >= until) finish('saved');
  };
  const timer = window.setTimeout(() => finish('saved'), Math.max(0, until - Date.now()) + 2000);
  function finish(state: 'saved' | 'stopped' | 'failed', note?: string): void {
    if (over) return;
    over = true;
    tellStart(done ? '' : `Not recorded: ${note ?? 'nothing was received'}`);
    window.clearTimeout(timer);
    stop.abort();
    playing.get(url)?.delete(take);
    ends.delete(url);
    stops.delete(id);
    port?.postMessage(null);
    if (!port && done) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(pieces, { type: 'video/mp2t' }));
      a.download = file;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    }
    // What was recorded is a complete file, also when it ended early.
    change(id, { state: done ? (state === 'failed' ? 'saved' : state === 'stopped' && !port ? 'saved' : state) : 'failed', done, note: done ? note : (note ?? 'Nothing was received') });
  }
  stops.set(id, () => finish('saved'));

  const watched = playing.get(url);
  if (watched) {
    watched.add(take);
    ends.set(url, () => finish('saved', 'Ended when the channel was closed'));
  } else {
    void (async () => {
      const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal });
      if (!res.ok || !res.body) throw new Error(`The provider refused it (HTTP ${res.status})`);
      if (/text\/html/i.test(res.headers.get('content-type') ?? '')) throw new Error('The provider sent a message instead of the channel (HTTP 200)');
      if (/mpegurl/i.test(res.headers.get('content-type') ?? '')) throw new Error('This channel comes in pieces (HLS) and cannot be recorded here');
      const reader = res.body.getReader();
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        take(part.value);
      }
      finish('saved', 'The channel ended');
    })().catch((err: unknown) => {
      report(`recording failed: ${err instanceof Error ? err.message : err}`);
      finish('failed', err instanceof Error && /HTTP|HLS/.test(err.message) ? err.message : 'The connection was lost');
    });
  }
  return Promise.race([started, new Promise<string>((r) => window.setTimeout(() => r('Waiting for the channel. The Downloads list shows when it records.'), 15_000))]);
}
