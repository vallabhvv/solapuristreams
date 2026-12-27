// The PIN question and the pop-up of a reminder (Android PinDialog, ReminderPopup).
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { unlock } from '../parental';
import { notifyOutside, takeDue, type Reminder } from '../reminders';
import { useLibrary } from './library';
import { clock, Sheet } from './ui';

export function PinDialog({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [pin, setPin] = useState('');
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin || busy) return;
    setBusy(true);
    const why = await unlock(pin);
    setBusy(false);
    if (!why) return onDone();
    setWrong(why);
    setPin('');
    input.current?.focus();
    return undefined;
  };
  return (
    <Sheet title="Enter PIN" subtitle="Enter the parental PIN to view it." onClose={onClose}>
      <form className="m-pin" onSubmit={(e) => void submit(e)}>
        <input ref={input} type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} aria-label="PIN" onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        {wrong && <p className="m-error" role="alert">{wrong}</p>}
        <button type="submit" className="m-primary" disabled={pin.length < 4 || busy}>{busy ? 'Checking…' : 'Unlock'}</button>
      </form>
    </Sheet>
  );
}

/** Shows what is due, one after the other. */
export function ReminderHost({ onWatch }: { onWatch: (r: Reminder) => void }) {
  const { settings } = useLibrary();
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
  if (!r) return null;
  const film = /^(MOVIE|SERIES):/.test(r.itemId);
  return (
    <Sheet
      title={r.title}
      subtitle={film ? `Time to watch · ${r.place}` : `${r.startMs <= Date.now() ? 'Started' : 'Starts'} at ${clock(r.startMs)} on ${r.place}`}
      items={[{ label: 'Watch', icon: Bell, onClick: () => onWatch(r) }, { label: 'Dismiss', onClick: () => {} }]}
      onClose={next}
    />
  );
}
