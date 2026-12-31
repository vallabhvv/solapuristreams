// Reminders (Android ReminderRepository): for a programme, or to watch a film later. While the page is in front they show in it;
// in the background the browser shows them, if the viewer allowed that. A closed page cannot remind.
import { useSyncExternalStore } from 'react';
import { canSave } from './downloads';

export interface Reminder {
  playlistId: string;
  /** A channel, or "MOVIE:<id>" / "SERIES:<id>". */
  itemId: string;
  /** The channel's name, or "Movies" / "Shows". */
  place: string;
  title: string;
  startMs: number;
  atMs: number;
}

const KEY = 'solapuri.reminders.v1';
function load(): Reminder[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Reminder[];
  } catch {
    return [];
  }
}
let list = load();
const listeners = new Set<() => void>();
function save(next: Reminder[]): void {
  list = next;
  localStorage.setItem(KEY, JSON.stringify(list));
  listeners.forEach((l) => l());
}

const same = (r: Reminder, itemId: string, startMs: number): boolean => r.itemId === itemId && r.startMs === startMs;
export const getReminders = (): Reminder[] => list;
export const useReminders = (): Reminder[] =>
  useSyncExternalStore((l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  }, () => list);
export const hasReminder = (all: Reminder[], itemId: string, startMs: number): boolean => all.some((r) => same(r, itemId, startMs));

export function setReminder(r: Omit<Reminder, 'atMs'>, minutesBefore: number): string {
  const atMs = Math.max(Date.now(), r.startMs - minutesBefore * 60_000);
  save([...list.filter((x) => !same(x, r.itemId, r.startMs)), { ...r, atMs }]);
  if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => {});
  return `Reminder set for ${new Date(atMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}
export function removeReminder(itemId: string, startMs: number): void {
  save(list.filter((r) => !same(r, itemId, startMs)));
}

export const dropReminders = (which: (r: Reminder) => boolean): void => void (list.some(which) && save(list.filter((r) => !which(r))));

/** Takes what is due now; each one is shown once. */
export function takeDue(now = Date.now()): Reminder[] {
  const due = list.filter((r) => r.atMs <= now);
  if (due.length) save(list.filter((r) => r.atMs > now));
  return due.filter((r) => r.startMs > now - 6 * 3600_000);
}

export async function notifyOutside(title: string, body: string): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const options = { body, icon: '/brand_logo.png' };
  if (canSave()) await (await navigator.serviceWorker.register('/sw.js', { scope: '/save/' })).showNotification(title, options);
  else new Notification(title, options);
}
