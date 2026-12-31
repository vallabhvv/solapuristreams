// What the Android TV app has and the TV app for LG does not: multi-screen, recordings and downloads, reminders from the menus.
import { Bell, BellOff, Circle, CircleStop, Download, Pencil, RotateCw, Trash2, Volume2, X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { canSave, download, getDownloads, record, recordingOf, removeSaved, saveAgain, stopSaving, useDownloads, type Saved } from '../../downloads';
import { loadingLine, percent, useGuideLoading, useLoading } from '../../loading';
import { getReminders, hasReminder, removeReminder, setReminder } from '../../reminders';
import { canRecord, clockTime, downloadSeries, MAX_WINDOWS, overLimit, recordAddress, remindLater, SAVED_PARTS, savedText, useWindows, WINDOW_COUNTS } from '../../shared';
import { saveable } from '../services/streamAddress';
import { createHeldOkState, heldOkHandlers } from '../services/heldOk';
import type { AppSettings, Channel, Movie, NowNextEpg, Playlist, Programme, Series } from '../types';
import { ChannelsSheet } from './ChannelsSheet';
import { LiveVideoPlayer } from './LazyPlayer';
import type { PlayerChoiceOption } from './PlayerChoiceCard';
import type { GuideGroupItem } from './TvGuideScreen';
import { TvOptionsMenu, type TvMenuItem } from './TvOptionsMenu';

/** Set by the app: the line at the bottom of the screen, and the playlist that is open. */
export const tv = { tell: (_text: string): void => {}, playlist: null as Playlist | null, recordAfterMin: 0 };

// ---- Menu entries ------------------------------------------------------------------------------------------------------

/** Record and Set reminder, for the menu of a channel. */
export function channelExtras(channel: Channel, epg?: NowNextEpg, notNow = false): TvMenuItem[] {
  const items: TvMenuItem[] = [];
  if (canSave() && !notNow && canRecord(channel)) {
    const url = recordAddress(channel);
    const running = recordingOf(getDownloads(), url);
    const until = epg?.now ? epg.now.stopMs + tv.recordAfterMin * 60_000 : Date.now() + 3600_000;
    items.push(running
      ? { id: 'record', label: 'Stop recording', icon: CircleStop, onClick: () => stopSaving(running.id) }
      : { id: 'record', label: `Record until ${clockTime(until)}`, icon: Circle, onClick: () => void record(url, channel.name, epg?.now?.title, until).then(tv.tell) });
  }
  const next = epg?.next;
  if (next) {
    items.push(hasReminder(getReminders(), channel.id, next.startMs)
      ? { id: 'remind', label: 'Remove reminder', icon: BellOff, onClick: () => removeReminder(channel.id, next.startMs) }
      : { id: 'remind', label: `Set reminder · ${clockTime(next.startMs)} ${next.title}`, icon: Bell, onClick: () => tv.tell(setReminder({ playlistId: channel.playlistId, itemId: channel.id, place: channel.name, title: next.title, startMs: next.startMs }, 0)) });
  }
  return items;
}

/** Set reminder and Download, for the menu of a film or show. */
export function vodExtras(kind: 'movie' | 'series', item: Movie | Series): TvMenuItem[] {
  const items: TvMenuItem[] = [
    { id: 'remind', label: 'Set reminder', icon: Bell, items: remindLater(kind, item).map((r) => ({ id: r.label, label: r.label, icon: Bell, onClick: () => tv.tell(r.set()) })), onClick: () => {} },
  ];
  if (canSave() && (kind === 'series' || saveable(item as Movie))) {
    items.push(kind === 'movie'
      ? { id: 'download', label: 'Download', icon: Download, onClick: () => tv.tell(download((item as Movie).streamUrl, item.name)) }
      : { id: 'download', label: 'Download all episodes', icon: Download, onClick: () => tv.playlist && void downloadSeries(tv.playlist, item as Series, tv.tell) });
  }
  return items;
}

/** The Record card of the player. */
export function recordOptions(channel: Channel, epg?: NowNextEpg): PlayerChoiceOption[] {
  const url = recordAddress(channel);
  const running = recordingOf(getDownloads(), url);
  if (running) return [{ value: 'stop', label: 'Stop recording', detail: savedText(running), selected: true, onPick: () => stopSaving(running.id) }];
  const start = (until: number) => () => void record(url, channel.name, epg?.now?.title, until).then(tv.tell);
  const end = epg?.now && epg.now.stopMs + tv.recordAfterMin * 60_000;
  return [
    ...(end ? [{ value: 'programme', label: `Until ${clockTime(end)}`, detail: epg?.now?.title, selected: false, onPick: start(end) }] : []),
    ...[30, 60, 120].map((m) => ({ value: String(m), label: m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? 's' : ''}`, selected: false, onPick: start(Date.now() + m * 60_000) })),
    { value: 'open', label: 'Until I stop it', detail: 'At most 12 hours', selected: false, onPick: start(Date.now() + 720 * 60_000) },
  ];
}

// ---- Update that runs (TvSyncLine) -------------------------------------------------------------------------------------

export function TvLoadingLine() {
  const loading = useLoading();
  const guide = useGuideLoading();
  if (!loading && guide === null) return null;
  const done = loading ? percent(loading) : null;
  return (
    <div role="status" style={{ position: 'fixed', right: 28, bottom: 22, zIndex: 58, minWidth: 300, maxWidth: 520, overflow: 'hidden', borderRadius: 10, padding: '10px 16px 13px', background: 'var(--raised)', border: '1px solid var(--divider)', fontSize: 14, color: 'var(--text2)', pointerEvents: 'none' }}>
      <div style={{ color: 'var(--text)', fontWeight: 600 }}>{loading ? `${loading.update ? 'Updating' : 'Adding'} ${loading.name || 'your playlist'} · ${done}%` : 'Updating the TV guide'}</div>
      {loading ? loadingLine(loading) : guide || 'Connecting…'}
      {done !== null && <div style={{ position: 'absolute', left: 0, bottom: 0, height: 3, width: `${done}%`, background: 'var(--primary)', transition: 'width 300ms' }} />}
    </div>
  );
}

// ---- Multi-screen (TvMultiScreen.kt) -------------------------------------------------------------------------------------

export function TvMultiScreen({ first, onSound, settings, playlist, allChannels, channels, groups, selectedGroupId, programmes, epgMap, onSelectGroup }: {
  /** The channel that was playing: it becomes window 1. */
  first: Channel | null;
  /** The channel with the sound: the guide goes on with it. */
  onSound: (c: Channel | null) => void;
  settings: AppSettings;
  playlist: Playlist | null;
  allChannels: Channel[];
  /** The list to choose from: the channels of the selected group. */
  channels: Channel[];
  groups: GuideGroupItem[];
  selectedGroupId: string;
  programmes: Programme[];
  epgMap: Map<string, NowNextEpg>;
  onSelectGroup: (id: string) => void;
}) {
  const w = useWindows(allChannels);
  const [picking, setPicking] = useState<number | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (first) w.put(0, first);
    w.setSound(0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const heard = w.shown[w.sound];
  useEffect(() => onSound(heard ?? null), [heard?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const held = useRef(createHeldOkState());
  const slots = useRef<Array<HTMLButtonElement | null>>([]);
  const focus = (i: number) => window.setTimeout(() => slots.current[i]?.focus(), 60);
  useEffect(() => void focus(0), []);
  const limit = overLimit(playlist, w.active);
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '18px 24px 22px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, fontSize: 14, color: 'var(--text2)' }}>
        Windows
        {WINDOW_COUNTS.filter((n) => n <= MAX_WINDOWS).map((n) => (
          <button key={n} type="button" aria-pressed={w.count === n} className="tv-focusable tv-pill-focus" onClick={() => w.setCount(n)} style={{ width: 44, height: 34, borderRadius: 999, border: '1px solid var(--divider)', background: w.count === n ? 'var(--selected-bg)' : 'var(--raised)', color: w.count === n ? 'var(--accent-text)' : 'var(--text2)', fontWeight: 600 }}>
            {n}
          </button>
        ))}
        <span style={{ marginLeft: 8, color: limit ? 'var(--live)' : undefined }}>{limit ?? 'OK: sound on this window · Hold OK: change channel'}</span>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'grid', gap: 8, gridTemplateColumns: `repeat(${w.count > 4 ? 3 : 2}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.ceil(w.count / (w.count > 4 ? 3 : 2))}, minmax(0, 1fr))` }}>
        {w.shown.map((c, i) => (
          <div key={i} style={{ position: 'relative', minHeight: 0, borderRadius: 10, overflow: 'hidden', background: '#000' }}>
            {c && <Suspense fallback={null}><LiveVideoPlayer channel={w.away ? null : c} displayMode="normal" fullscreen muted={w.sound !== i} paused={false} bufferSize={settings.bufferSize} reloadKey={again} /></Suspense>}
            <button
              ref={(el) => void (slots.current[i] = el)}
              type="button"
              aria-label={c ? `Sound on ${c.name}` : 'Add channel'}
              className="tv-focusable tv-window"
              {...heldOkHandlers(held.current, () => (c ? w.setSound(i) : setPicking(i)), () => (c ? setMenu(i) : setPicking(i)))}
            >
              {!c && '+  Add channel'}
            </button>
            {c && (
              <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '6px 12px', background: 'rgba(0,0,0,0.55)', color: '#fff', fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, pointerEvents: 'none' }}>
                {w.sound === i && w.active > 1 && <Volume2 size={16} aria-label="Sound" />}
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      {menu !== null && w.shown[menu] && (
        <TvOptionsMenu
          title={w.shown[menu]!.name}
          items={[
            { id: 'change', label: 'Change channel', icon: Pencil, onClick: () => setPicking(menu) },
            { id: 'again', label: 'Load again', icon: RotateCw, onClick: () => setAgain((n) => n + 1) },
            { id: 'remove', label: 'Remove from this window', icon: X, danger: true, onClick: () => w.put(menu, null) },
          ]}
          onDismiss={() => (focus(menu), setMenu(null))}
        />
      )}
      {picking !== null && (channels[0] ?? allChannels[0]) && (
        <ChannelsSheet
          playingChannel={w.shown[picking] ?? channels[0] ?? allChannels[0]}
          channels={channels}
          groups={groups}
          selectedGroupId={selectedGroupId}
          programmes={programmes}
          epgMap={epgMap}
          onSelectGroup={onSelectGroup}
          onSelectChannel={(c) => {
            w.put(picking, c);
            focus(picking);
            setPicking(null);
          }}
          onSelectSection={() => {}}
          onClose={() => (focus(picking), setPicking(null))}
          onInteraction={() => {}}
        />
      )}
    </div>
  );
}

// ---- Recordings and downloads (TvDownloadsScreen.kt) -----------------------------------------------------------------------

export function TvDownloadsScreen() {
  const all = useDownloads();
  const [menu, setMenu] = useState<Saved | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => root.current?.querySelector<HTMLElement>('.tv-focusable')?.focus(), 120);
    return () => window.clearTimeout(t);
  }, []);
  const items = (s: Saved): TvMenuItem[] =>
    s.state === 'saving' || s.state === 'waiting'
      ? [{ id: 'stop', label: s.kind === 'recording' ? (s.state === 'saving' ? 'Stop recording' : 'Remove from the plan') : 'Cancel download', icon: CircleStop, danger: true, onClick: () => (s.kind === 'recording' && s.state === 'waiting' ? removeSaved(s.id) : stopSaving(s.id)) }]
      : [
          ...(s.kind !== 'recording' && s.url ? [{ id: 'again', label: 'Download again', icon: RotateCw, onClick: () => tv.tell(saveAgain(s.id) ?? '') }] : []),
          { id: 'remove', label: 'Remove from the list', icon: Trash2, danger: true, onClick: () => removeSaved(s.id) },
        ];
  const parts = [SAVED_PARTS[3], ...SAVED_PARTS.slice(0, 3)];
  return (
    <div ref={root} className="no-scrollbar" style={{ height: '100%', overflowY: 'auto', padding: '22px 48px 32px 28px' }}>
      <h1 style={{ fontSize: 28, fontWeight: 800 }}>Downloads</h1>
      <p style={{ fontSize: 13, color: 'var(--text2)', margin: '2px 0 18px' }}>Recordings and saved videos. The files are in the download folder of this browser.</p>
      {parts.map(([name, mine, hint]) => {
        const list = all.filter(mine);
        return (
          <section key={name} style={{ marginBottom: 18 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 8 }}>{name}</div>
            {list.length === 0 && <div style={{ fontSize: 14, color: 'var(--text3)' }}>{hint}</div>}
            {list.map((s) => (
              <button
                key={s.id}
                type="button"
                className="tv-focusable tv-row-focus"
                onClick={(e) => {
                  last.current = e.currentTarget;
                  setMenu(s);
                }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 16px', marginBottom: 6, borderRadius: 10, border: 'none', background: 'var(--surface)', color: 'var(--text)' }}
              >
                <div style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.title}</div>
                <div className="tv-row-dim" style={{ fontSize: 13, color: s.state === 'failed' ? 'var(--live)' : 'var(--text2)' }}>{savedText(s)}</div>
              </button>
            ))}
          </section>
        );
      })}
      {menu && <TvOptionsMenu title={menu.title} subtitle={savedText(menu)} items={items(menu)} onDismiss={() => (setMenu(null), window.setTimeout(() => (last.current?.isConnected ? last.current : root.current?.querySelector<HTMLElement>('.tv-focusable'))?.focus(), 60))} />}
    </div>
  );
}
