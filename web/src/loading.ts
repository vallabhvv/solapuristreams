// What is going on while a playlist is added or updated, for the screens of the TV and the phone layout: which part is being
// downloaded, how much has come, how much is saved. clients.ts and storage.ts report here.
import { useSyncExternalStore } from 'react';

export type PartId = 'login' | 'channels' | 'movies' | 'series' | 'saving' | 'opening';
export interface LoadingPart {
  id: PartId;
  label: string;
  state: 'waiting' | 'running' | 'done' | 'failed';
  detail: string;
  /** 0 to 1. */
  share: number;
}
export interface Loading {
  /** Empty while a new playlist has no name yet. */
  name: string;
  update: boolean;
  parts: LoadingPart[];
}

const LABELS: Record<PartId, string> = { login: 'Signing in', channels: 'Channels', movies: 'Movies', series: 'Series', saving: 'Saving on this device', opening: 'Opening' };
/** How long each part usually takes, for the bar. */
const WEIGHT: Record<PartId, number> = { login: 5, channels: 15, movies: 32, series: 18, saving: 22, opening: 8 };
/** Megabytes that a big playlist has: servers do not tell the length, so the bar slows down towards the end. */
const USUAL_MB: Partial<Record<PartId, number>> = { channels: 5, movies: 18, series: 12 };

let now: Loading | null = null;
/** Text while the TV guide is being downloaded. */
let guide: string | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useLoading = (): Loading | null => useSyncExternalStore(subscribe, () => now);
export const useGuideLoading = (): string | null => useSyncExternalStore(subscribe, () => guide);

export function beginLoading(name: string, update: boolean, ids: PartId[]): void {
  now = { name, update, parts: ids.map((id) => ({ id, label: LABELS[id], state: 'waiting', detail: '', share: 0 })) };
  tell();
}
export function endLoading(): void {
  now = null;
  tell();
}
export function loadingPart(id: PartId, patch: Partial<LoadingPart>): void {
  if (!now) return;
  now = { ...now, parts: now.parts.map((p) => (p.id === id ? { ...p, ...(patch.state === 'done' ? { share: 1 } : {}), ...patch } : p)) };
  tell();
}

export const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;
const told = new Map<string, number>();
/** At most five times a second. */
function often(key: string): boolean {
  const at = Date.now();
  if (at - (told.get(key) ?? 0) < 200) return false;
  told.set(key, at);
  return true;
}
export function loadingBytes(id: PartId, bytes: number): void {
  if (often(id)) loadingPart(id, { state: 'running', detail: megabytes(bytes), share: 0.95 * (1 - Math.exp(-bytes / 1e6 / ((USUAL_MB[id] ?? 5) / 2))) });
}
export function loadingRows(done: number, total: number): void {
  if (done === total || often('saving')) loadingPart('saving', { state: 'running', detail: `${done.toLocaleString()} of ${total.toLocaleString()}`, share: total ? done / total : 1 });
}
export function guideLoading(text: string | null): void {
  if (text !== null && guide !== null && !often('guide')) return;
  guide = text;
  tell();
}

/** 0 to 100. */
export function percent({ parts }: Loading): number {
  const all = parts.reduce((n, p) => n + WEIGHT[p.id], 0);
  return Math.round((parts.reduce((n, p) => n + WEIGHT[p.id] * (p.state === 'failed' ? 1 : p.share), 0) / all) * 100);
}
/** One line for small places. */
export function loadingLine(l: Loading): string {
  const running = l.parts.filter((p) => p.state === 'running');
  return running.map((p) => [p.label, p.detail].filter(Boolean).join(' ')).join(' · ') || 'Connecting…';
}
