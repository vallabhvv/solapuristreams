// Settings pages of the Android apps (SettingsTree.kt) that the TV app for LG does not have: parental controls, reminders, recording,
// catch-up of a playlist, back up and restore, account details. For the TV and the phone layout.
import { useEffect, useRef, useState } from 'react';
import { makeBackup, restoreBackup, saveText } from '../../backup';
import { canSave } from '../../downloads';
import { changePin, lockNow, setGrace, setLocked, unlock, useParental, type LockKind } from '../../parental';
import { isTv, WEB_VERSION } from '../../net';
import { removeReminder, useReminders } from '../../reminders';
import { clearStreams, useStreamHistory } from '../../streamHistory';
import { fetchAccount, type Account } from '../services/clients';
import type { AppSettings, Playlist } from '../types';
import { SettingActionRow, SettingHeader, SettingInfoRow, SettingLinkRow, SettingToggleRow } from './SettingsRows';

export interface MoreContext {
  settings: AppSettings;
  playlists: Playlist[];
  groups: { pid: string; live: Named[]; movie: Named[]; series: Named[] } | null;
  update: (patch: Partial<AppSettings>) => void;
  updatePlaylist: (pl: Playlist, patch: Partial<Playlist>) => void;
  push: (page: string) => void;
  choose: (c: { title: string; note?: string; selected: string; options: Array<{ value: string; label: string }>; onPick: (v: string) => void }) => void;
  ask: (t: { title: string; initialValue: string; hint?: string; secret?: boolean; onSave: (v: string) => void }) => void;
  tell: (text: string) => void;
  restored: () => void;
}
interface Named {
  id: string;
  name: string;
}

export const MORE_TITLES: Record<string, string> = {
  parental: 'Parental controls', 'parental/groups': 'Locked groups', 'other/reminders': 'Reminders', 'other/recording': 'Recording', 'other/single': 'Single stream',
};

const minutes = (list: number[], zero = '0') => list.map((n) => ({ value: String(n), label: n ? String(n) : zero }));

/** Asks for a PIN: once to unlock, twice for a new one. */
function askPin(ctx: MoreContext, title: string, then: (pin: string) => void): void {
  ctx.ask({ title, initialValue: '', hint: '4 to 8 digits', secret: true, onSave: then });
}
export function askUnlock(ctx: Pick<MoreContext, 'ask' | 'tell'>, then?: () => void): void {
  askPin(ctx as MoreContext, 'Enter PIN', (pin) => void unlock(pin).then((wrong) => (wrong ? ctx.tell(wrong) : then?.())));
}

function ParentalPage({ ctx }: { ctx: MoreContext }) {
  const p = useParental();
  const { settings, update, tell } = ctx;
  const newPin = (current: string | null) =>
    askPin(ctx, current === null ? 'Choose a PIN' : 'New PIN', (pin) => askPin(ctx, 'Enter the PIN again', (again) => (pin === again ? void changePin(current, pin).then((wrong) => tell(wrong ?? 'PIN saved')) : tell('The two PINs are not the same'))));
  if (!p.pinSet) return <SettingToggleRow title="Parental controls" subtitle="Off · set a PIN to turn on" checked={false} onToggle={() => newPin(null)} />;
  const pinFor = (id: string, title: string) => (
    <SettingToggleRow title={title} checked={settings.pinFor.includes(id)} onToggle={() => update({ pinFor: settings.pinFor.includes(id) ? settings.pinFor.filter((x) => x !== id) : [...settings.pinFor, id] })} />
  );
  return (
    <>
      <SettingToggleRow
        title="Parental controls"
        subtitle={p.unlocked ? 'On · unlocked' : 'On · locked groups are hidden'}
        checked
        onToggle={() => askPin(ctx, 'Enter the PIN to turn it off', (pin) => void changePin(pin, null).then((wrong) => tell(wrong ?? 'Parental controls are off')))}
      />
      <SettingActionRow title="Change PIN" onClick={() => askPin(ctx, 'Current PIN', (pin) => void unlock(pin).then((wrong) => (wrong ? tell(wrong) : newPin(pin))))} />
      <SettingActionRow
        title="Lock again when the page was left for"
        subtitle={settings.pinGraceMin ? `${settings.pinGraceMin} minutes` : 'Until the page is closed'}
        onClick={() =>
          ctx.choose({
            title: 'Lock again when the page was left for', selected: String(settings.pinGraceMin), options: [5, 15, 30, 60].map((n) => ({ value: String(n), label: `${n} minutes` })).concat({ value: '0', label: 'Until the page is closed' }),
            onPick: (v) => (setGrace(Number(v)), update({ pinGraceMin: Number(v) })),
          })
        }
      />
      <SettingLinkRow title="Locked groups" subtitle="Choose which groups need the PIN" linkPage="parental/groups" onClick={() => ctx.push('parental/groups')} />
      <SettingHeader text="Require PIN for" />
      {pinFor('settings', 'Settings')}
      {pinFor('playlists', 'Settings | Playlists')}
      {pinFor('epg', 'Settings | EPG')}
      {p.unlocked ? <SettingActionRow title="Lock now" onClick={lockNow} /> : <SettingActionRow title="Unlock now" subtitle="Shows the locked groups" onClick={() => askUnlock(ctx)} />}
    </>
  );
}

function LockedGroupsPage({ ctx }: { ctx: MoreContext }) {
  const p = useParental();
  const { groups } = ctx;
  if (p.pinSet && !p.unlocked) return <SettingActionRow title="Unlock to edit" subtitle="Enter the PIN" onClick={() => askUnlock(ctx)} />;
  if (!groups) return <SettingInfoRow title="Loading…" value="" />;
  const locked = new Set(p.locked[groups.pid]);
  const part = (title: string, kind: LockKind, list: Named[]) =>
    list.length > 0 && (
      <>
        <SettingHeader text={title} />
        {list.map((g) => <SettingToggleRow key={g.id} title={g.name} checked={locked.has(`${kind}:${g.id}`)} onToggle={() => setLocked(groups.pid, kind, g.id, !locked.has(`${kind}:${g.id}`))} />)}
      </>
    );
  return (
    <>
      {part('Live', 'LIVE', groups.live)}
      {part('Movies', 'MOVIE', groups.movie)}
      {part('Series', 'SERIES', groups.series)}
    </>
  );
}

function SingleStreamPage({ ctx: { settings, update, tell } }: { ctx: MoreContext }) {
  const history = useStreamHistory();
  return (
    <>
      <SettingToggleRow title="Save history" subtitle="Streams opened by their address are listed on the Single stream page" checked={settings.streamHistory} onToggle={() => update({ streamHistory: !settings.streamHistory })} />
      <SettingActionRow title="Clear history" subtitle={history.length ? `${history.length} stream${history.length === 1 ? '' : 's'}` : 'Empty'} onClick={() => void clearStreams().then(() => tell('History cleared'))} />
    </>
  );
}

function RemindersPage({ ctx: { settings, update, choose, tell } }: { ctx: MoreContext }) {
  const reminders = [...useReminders()].sort((a, b) => a.atMs - b.atMs);
  return (
    <>
      <SettingHeader text="Set reminders" />
      {reminders.length === 0 && <SettingInfoRow title="No reminders" value="Hold a channel or programme and choose Set reminder" />}
      {reminders.map((r) => (
        <SettingActionRow
          key={`${r.itemId}${r.startMs}`}
          title={r.title}
          subtitle={`${new Date(r.startMs).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ${r.place} · OK takes it back`}
          onClick={() => (removeReminder(r.itemId, r.startMs), tell('Reminder removed'))}
        />
      ))}
      <SettingHeader text="When it is time" />
      <SettingActionRow
        title="Popup timeout, sec"
        subtitle={settings.remindTimeoutSec ? String(settings.remindTimeoutSec) : 'None'}
        onClick={() => choose({ title: 'Popup timeout, sec', selected: String(settings.remindTimeoutSec), options: minutes([0, 5, 10, 15, 20, 30, 40, 50, 60], 'None'), onPick: (v) => update({ remindTimeoutSec: Number(v) }) })}
      />
      <SettingActionRow
        title="Default action"
        subtitle={settings.remindAction === 'watch' ? 'Watch' : 'Dismiss'}
        onClick={() =>
          choose({
            title: 'Default action', note: 'What happens when the reminder pop-up times out.', selected: settings.remindAction, options: [{ value: 'watch', label: 'Watch' }, { value: 'dismiss', label: 'Dismiss' }],
            onPick: (v) => update({ remindAction: v as 'watch' | 'dismiss' }),
          })
        }
      />
      <SettingInfoRow title="Good to know" value="Reminders work while this page is open, also in the background. A closed page cannot remind." />
    </>
  );
}

function RecordingPage({ ctx: { settings, update, choose } }: { ctx: MoreContext }) {
  const steps = minutes([0, 1, 2, 5, 10, 15, 30]);
  return (
    <>
      <SettingInfoRow title="Recordings folder" value={canSave() ? 'The download folder of your browser' : 'The download folder of your browser. On this http page a recording is saved when it ends.'} />
      <SettingActionRow
        title="Start recording before program start, min"
        subtitle={String(settings.recordBeforeMin)}
        onClick={() => choose({ title: 'Start recording before program start, min', note: 'For recordings scheduled from the TV guide. The page has to stay open.', selected: String(settings.recordBeforeMin), options: steps, onPick: (v) => update({ recordBeforeMin: Number(v) }) })}
      />
      <SettingActionRow
        title="Stop recording after program end, min"
        subtitle={String(settings.recordAfterMin)}
        onClick={() => choose({ title: 'Stop recording after program end, min', selected: String(settings.recordAfterMin), options: steps, onPick: (v) => update({ recordAfterMin: Number(v) }) })}
      />
    </>
  );
}

/** "h:min:sec", "min:sec" or minutes; may start with "-". null when not readable. */
export function parseOffset(text: string): number | null {
  const t = text.trim();
  if (!t) return 0;
  const parts = t.replace(/^[-+]/, '').split(':').map(Number);
  if (parts.length > 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  const seconds = parts.length === 1 ? parts[0] * 60 : parts.reduce((sum, n) => sum * 60 + n, 0);
  return t.startsWith('-') ? -seconds : seconds;
}
export function formatOffset(seconds: number): string {
  const s = Math.abs(seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${seconds < 0 ? '-' : ''}${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

export function CatchupSettings({ ctx, pl }: { ctx: MoreContext; pl: Playlist }) {
  const days = pl.catchupDays ?? 0;
  return (
    <>
      <SettingInfoRow title="Type" value={pl.kind === 'xtream' ? 'Xtream Codes' : 'From the playlist (catch-up attributes)'} />
      <SettingActionRow
        title="Duration, days"
        subtitle={days ? String(days) : 'As the provider says'}
        onClick={() =>
          ctx.choose({
            title: 'Duration, days', note: 'How far back catch-up is offered on channels that have an archive.', selected: String(days), options: minutes([0, 1, 2, 3, 5, 7, 14, 30], 'As the provider says'),
            onPick: (v) => ctx.updatePlaylist(pl, { catchupDays: Number(v) || undefined }),
          })
        }
      />
      <SettingActionRow
        title="Start time offset, h:min:sec"
        subtitle={formatOffset(pl.catchupOffsetSec ?? 0)}
        onClick={() =>
          ctx.ask({
            title: 'Start time offset, h:min:sec', initialValue: formatOffset(pl.catchupOffsetSec ?? 0), hint: '-0:30:00',
            onSave: (v) => {
              const seconds = parseOffset(v);
              if (seconds === null) ctx.tell('Use the form h:min:sec, for example 0:05:00 or -1:00:00');
              else ctx.updatePlaylist(pl, { catchupOffsetSec: seconds || undefined });
            },
          })
        }
      />
    </>
  );
}

export function BackupRows({ ctx }: { ctx: MoreContext }) {
  const file = useRef<HTMLInputElement>(null);
  // The browsers of LG and Samsung TVs neither save files nor let anybody pick one.
  const offered = !isTv() || canSave();
  const save = (withLogins: boolean) =>
    void makeBackup(withLogins, WEB_VERSION).then((text) => {
      saveText(text, `solapuri-streams-backup-${new Date().toISOString().slice(0, 10)}.json`);
      ctx.tell(withLogins ? 'Backup saved (includes logins: keep the file private).' : 'Backup saved.');
    });
  if (!offered) return null;
  return (
    <>
      <SettingActionRow
        title="Back up data"
        subtitle="Playlists, favourites, watch positions and settings"
        onClick={() =>
          ctx.choose({
            title: 'Back up data', note: 'The file can also be restored in the Solapuri Streams app for Android.', selected: '',
            options: [{ value: 'no', label: 'Without logins' }, { value: 'yes', label: 'Include logins (stored unencrypted in the file)' }],
            onPick: (v) => save(v === 'yes'),
          })
        }
      />
      <SettingActionRow title="Restore data" subtitle="From a backup, also from the Android app" onClick={() => file.current?.click()} />
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          void picked?.text().then(restoreBackup).then((r) => (ctx.tell(r.tell), ctx.restored()), (err: unknown) => ctx.tell(err instanceof Error ? err.message : 'The backup could not be restored'));
        }}
      />
    </>
  );
}

/** Account information, asked from the provider each time it opens. */
export function AccountPage({ pl }: { pl: Playlist }) {
  const [a, setA] = useState<Account | null | 'asking'>('asking');
  const [round, setRound] = useState(0);
  useEffect(() => {
    let on = true;
    setA('asking');
    fetchAccount(pl).then((x) => on && setA(x), () => on && setA(null));
    return () => void (on = false);
  }, [pl.id, round]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = a && a !== 'asking' ? a : null;
  const used = known?.active ?? pl.activeConnections;
  const allowed = known?.max ?? pl.maxConnections;
  return (
    <>
      {pl.kind === 'xtream' && <SettingActionRow title="Refresh" subtitle={a === 'asking' ? 'Asking the server…' : a ? 'Up to date' : 'The server did not answer: the saved details are shown'} onClick={() => setRound(round + 1)} />}
      <SettingInfoRow title="Connections" value={allowed ? (used ? `${used} / ${allowed} in use` : `${allowed} allowed`) : '–'} />
      {known?.status && <SettingInfoRow title="Status" value={known.status} />}
      <SettingInfoRow title="Expires" value={known ? (known.expires ?? 'Never (unlimited)') : (pl.expiresAt ?? '–')} />
      <SettingInfoRow title="Type" value={pl.kind === 'xtream' ? 'Xtream Codes' : 'M3U'} />
      <SettingInfoRow title="Server" value={pl.serverUrl} />
      {pl.username && <SettingInfoRow title="Username" value={pl.username} />}
      {known?.created && <SettingInfoRow title="Created" value={known.created} />}
      {(known?.formats ?? pl.allowedFormats)?.length ? <SettingInfoRow title="Allowed formats" value={(known?.formats ?? pl.allowedFormats)!.join(', ')} /> : null}
      {known?.zone && <SettingInfoRow title="Server time zone" value={known.zone} />}
      <SettingInfoRow title="Content" value={`${pl.channelCount} channels · ${pl.movieCount ?? 0} movies · ${pl.seriesCount ?? 0} series`} />
      <SettingInfoRow title="Last updated" value={pl.updatedAt ? new Date(pl.updatedAt).toLocaleString() : 'Not yet'} />
    </>
  );
}

/** One of the pages above, or null when the page is not from here. */
export function morePage(page: string, ctx: MoreContext) {
  switch (page) {
    case 'parental': return <ParentalPage ctx={ctx} />;
    case 'parental/groups': return <LockedGroupsPage ctx={ctx} />;
    case 'other/reminders': return <RemindersPage ctx={ctx} />;
    case 'other/recording': return <RecordingPage ctx={ctx} />;
    case 'other/single': return <SingleStreamPage ctx={ctx} />;
    default: return null;
  }
}
