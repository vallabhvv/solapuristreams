// The pop-up of a reminder on a TV (Android ReminderPopupHost).
import { useEffect, useRef, useState } from 'react';
import { notifyOutside, takeDue, type Reminder } from '../../reminders';
import type { AppSettings } from '../types';
import { SettingsConfirmDialog } from './SettingsRows';

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function TvReminder({ settings, onWatch }: { settings: AppSettings; onWatch: (r: Reminder) => void }) {
  const [queue, setQueue] = useState<Reminder[]>([]);
  const r = queue[0];
  const next = () => setQueue((q) => q.slice(1));
  useEffect(() => {
    const look = () => {
      const due = takeDue();
      if (due.length === 0) return;
      setQueue((q) => [...q, ...due]);
      if (document.hidden) for (const d of due) void notifyOutside(d.title, `${clock(d.startMs)} · ${d.place}`).catch(() => {});
    };
    look();
    const id = window.setInterval(look, 10_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (!r || !settings.remindTimeoutSec) return;
    const id = window.setTimeout(() => {
      if (settings.remindAction === 'watch') onWatch(r);
      next();
    }, settings.remindTimeoutSec * 1000);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r]);
  // The keys belong to the pop-up, also over the player, whose controls take the focus when they appear.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!r) return;
    const before = document.activeElement as HTMLElement | null;
    const watch = () => [...(box.current?.querySelectorAll('button') ?? [])].pop()?.focus();
    const first = window.setTimeout(watch, 80);
    const id = window.setInterval(() => box.current?.contains(document.activeElement) || watch(), 200);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
      if (before?.isConnected) before.focus();
    };
  }, [r]);
  if (!r) return null;
  return (
    <div ref={box} onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
    <SettingsConfirmDialog
      title={r.title}
      message={/^(MOVIE|SERIES):/.test(r.itemId) ? `Time to watch · ${r.place}` : `${r.startMs <= Date.now() ? 'Started' : 'Starts'} at ${clock(r.startMs)} on ${r.place}`}
      confirmLabel="Watch"
      onCancel={next}
      onConfirm={() => (onWatch(r), next())}
    />
    </div>
  );
}
