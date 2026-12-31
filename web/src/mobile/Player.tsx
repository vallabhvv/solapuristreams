// One player for the whole phone layout: small above the channel list, full screen with touch controls for everything else.
import {
  ArrowLeft, AudioLines, CalendarDays, Captions, ChevronLeft, ChevronRight, Circle, CircleStop, Download, Gauge, Heart, History, LayoutGrid, List, Lock, LockOpen, Maximize, Moon,
  Pause, PictureInPicture2, Play, Proportions, Radio, RotateCcw, RotateCw, Settings, SkipBack, SkipForward, Sparkles, Sun, Volume2, type LucideIcon,
} from 'lucide-react';
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { download, record, recordingOf, stopSaving, useDownloads } from '../downloads';
import { openOutside } from '../externalPlayer';
import type { PlayerControlHandle, PlayerTrackItem, PlayerTrackState } from '../tv/components/LiveVideoPlayer';
import { catchupUrls } from '../tv/services/catchup';
import { canRecord, recordAddress } from '../shared';
import { linkName } from '../streamHistory';
import { saveable } from '../tv/services/streamAddress';
import type { Channel, DisplayMode, Episode, Programme, Series, VodPlaybackRequest } from '../tv/types';
import { Programmes } from './Catchup';
import { ALL, RECENT, schedule, useLibrary } from './library';
import { ChannelRow } from './Live';
import { CaptionButton, Card, clock, duration, Empty, IconButton, navigate, RowList, Sheet, useBack, useWide, type SheetItem } from './ui';

// The players are large: the first screen does not wait for them. They are fetched right after it.
const loadPlayer = () => import('../tv/components/LiveVideoPlayer');
const LiveVideoPlayer = lazy(() => loadPlayer().then((m) => ({ default: m.LiveVideoPlayer })));
const SettingsScreen = lazy(() => import('./Settings').then((m) => ({ default: m.SettingsScreen })));
const EMPTY_TRACKS: PlayerTrackState = { videoLevels: [], audioTracks: [], subtitleTracks: [] };

type Slot = 'live' | 'guide' | 'multi';

interface PlayerApi {
  channel: Channel | null;
  /** Shows the channel in the small player, or full screen. `order` is the list that next / previous go through. */
  watch: (channel: Channel, order: Channel[], full?: boolean) => void;
  playVod: (request: VodPlaybackRequest) => void;
  playEpisode: (series: Series, episode: Episode, all: Episode[]) => void;
  playCatchup: (channel: Channel, programme: Programme) => void;
  /** One stream by its address, without a playlist. */
  playSingle: (url: string) => void;
  step: (delta: number) => void;
  showFull: () => void;
  /** Ends whatever plays and gives the connection back. */
  leave: () => void;
  setSlot: (slot: Slot | null) => void;
  /** Multi-screen: the first window has no sound now. */
  muteSlot: (muted: boolean) => void;
  /** Multi-screen was opened from the full screen player. */
  fromFull: boolean;
  /** Where the first window of the multi-screen is. */
  setPlace: (place: DOMRect | null) => void;
}

const PlayerContext = createContext<PlayerApi | null>(null);

export function usePlayer(): PlayerApi {
  const player = useContext(PlayerContext);
  if (!player) throw new Error('No player');
  return player;
}

/** Is this screen the one on top? */
export const LayerActive = createContext(true);

/** The place of the small player on a screen; the player itself is drawn over it. */
export function PlayerSlot({ kind, children }: { kind: Slot; children?: ReactNode }) {
  const { setSlot, setPlace } = usePlayer();
  const active = useContext(LayerActive);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!active || kind !== 'multi' || !el) return;
    const measure = () => setPlace(el.getBoundingClientRect());
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => (ro.disconnect(), window.removeEventListener('resize', measure), setPlace(null));
  }, [active, kind, setPlace]);
  useEffect(() => {
    if (!active) return;
    setSlot(kind);
    return () => setSlot(null);
  }, [active, kind, setSlot]);
  return <div ref={box} className={`m-slot m-slot--${kind}`}>{children}</div>;
}

const SAVE_EVERY_MS = 4000;
const MODES: Array<[DisplayMode, string]> = [['normal', 'Normal'], ['full', 'Full'], ['zoom', 'Zoom'], ['zoom235', 'Zoom - 2.35:1'], ['reduced', 'Reduced'], ['r169', '16:9'], ['r43', '4:3'], ['r235', '2.35:1']];

/** Buttons of the player that can be left out (Settings > Appearance > Player > Menu). */
export const PHONE_MENU: Array<{ id: string; label: string }> = [
  { id: 'channels', label: 'Channels' }, { id: 'recent', label: 'Recently watched' }, { id: 'guide', label: 'TV guide' }, { id: 'multiview', label: 'Multiview' }, { id: 'catchup', label: 'Catch-up' },
  { id: 'record', label: 'Record' }, { id: 'download', label: 'Download' }, { id: 'video', label: 'Video quality' }, { id: 'audio', label: 'Audio tracks' }, { id: 'subtitles', label: 'Subtitles' },
  { id: 'picture', label: 'Display mode' }, { id: 'speed', label: 'Speed' }, { id: 'sleep', label: 'Sleep timer' }, { id: 'pip', label: 'Picture-in-picture' }, { id: 'reload', label: 'Reload' }, { id: 'lock', label: 'Lock' },
];

type OpenSheet = 'video' | 'audio' | 'subtitles' | 'display' | 'speed' | 'sleep' | 'channels' | 'recent' | 'catchup' | 'record' | 'settings' | null;

export function PlayerProvider({ children }: { children: ReactNode }) {
  const lib = useLibrary();
  const { settings, updateSettings, notify, playlist, progress, saveProgress } = lib;
  const wide = useWide();
  const saved = useDownloads();
  const [channel, setChannel] = useState<Channel | null>(null);
  const [vod, setVod] = useState<VodPlaybackRequest | null>(null);
  const [full, setFull] = useState(false);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [paused, setPaused] = useState(false);
  const [away, setAway] = useState(false);
  const [controls, setControls] = useState(true);
  const [locked, setLocked] = useState(false);
  const [sheet, setSheet] = useState<OpenSheet>(null);
  /** The button that opened it: its menu grows out of there. */
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [quiet, muteSlot] = useState(false);
  const [place, setPlace] = useState<DOMRect | null>(null);
  const [fromFull, setFromFull] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => void loadPlayer(), 1500);
    return () => window.clearTimeout(id);
  }, []);
  const [tracks, setTracks] = useState<PlayerTrackState>(EMPTY_TRACKS);
  const [position, setPosition] = useState({ at: 0, length: 0 });
  const [dragAt, setDragAt] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [sleepAt, setSleepAt] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  /** Swiping up and down: brightness at the left, volume at the right. */
  const [dim, setDim] = useState(0);
  const [level, setLevel] = useState<{ kind: 'light' | 'sound'; at: number } | null>(null);
  const [skipped, setSkipped] = useState<number | null>(null);
  const order = useRef<Channel[]>([]);
  const control = useRef<PlayerControlHandle | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const lastSave = useRef(0);

  const showFull = useCallback(() => {
    setFull(true);
    setControls(true);
    // Phones turn sideways for the picture where the browser allows it; iPhones simply fill the page.
    void document.documentElement
      .requestFullscreen?.()
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }, []);

  /** Where a film was stopped, not told to the screens yet. */
  const seen = useRef<Parameters<typeof saveProgress>[0] | null>(null);
  const flushSeen = useRef(() => {});
  flushSeen.current = () => {
    if (seen.current) saveProgress(seen.current, true);
    seen.current = null;
  };
  const slotNow = useRef(slot);
  slotNow.current = slot;

  const closeFull = useCallback((keepsPlaying = false) => {
    flushSeen.current();
    // Back to a page without a small player: nothing plays on.
    if (!keepsPlaying && slotNow.current === null) setChannel(null);
    setFull(false);
    setSheet(null);
    setLocked(false);
    setVod(null);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);
  const leave = useCallback(() => {
    setChannel(null);
    closeFull();
  }, [closeFull]);

  // Leaving full screen with the phone's own gesture is Back too.
  useEffect(() => {
    const changed = () => !document.fullscreenElement && fullNow.current && closeFull();
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, [closeFull]);
  const fullNow = useRef(full);
  fullNow.current = full;
  useBack(full, () => (locked ? notify('Controls are locked') : closeFull()));

  // A page in the background gives the provider's connection back (picture-in-picture keeps playing, and so does a recording).
  const recording = channel ? recordingOf(saved, recordAddress(channel)) : undefined;
  const keeps = useRef(false);
  keeps.current = Boolean(recording);
  useEffect(() => {
    const changed = () => setAway(document.hidden && !document.pictureInPictureElement && !keeps.current);
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);

  const watch = useCallback(
    (next: Channel, list: Channel[], goFull = false) => {
      if (goFull && settings.externalPlayer) {
        openOutside(next.streamUrl);
        lib.watched(next.id);
        return;
      }
      order.current = list;
      setVod(null);
      setPaused(false);
      setChannel(next);
      lib.watched(next.id);
      if (goFull) showFull();
    },
    [lib, settings.externalPlayer, showFull],
  );

  const step = useCallback(
    (delta: number) => {
      const list = order.current;
      const at = list.findIndex((c) => c.id === channel?.id);
      if (list.length === 0) return;
      const next = list[(at + delta + list.length) % list.length];
      setPaused(false);
      setChannel(next);
      lib.watched(next.id);
      setControls(true);
    },
    [channel?.id, lib],
  );

  const playVod = useCallback(
    (request: VodPlaybackRequest) => {
      if (settings.externalPlayer) {
        openOutside(request.streamUrl);
        return;
      }
      const seen = progress.get(request.id);
      const done = seen ? seen.positionMs / Math.max(1, seen.durationMs) > 0.92 : false;
      setPaused(false);
      setPosition({ at: 0, length: 0 });
      setVod({ ...request, startPositionMs: request.startPositionMs ?? (seen && !done ? seen.positionMs : 0) });
      showFull();
    },
    [progress, settings.externalPlayer, showFull],
  );

  const playEpisode = useCallback(
    (series: Series, ep: Episode, all: Episode[]) =>
      playVod({
        kind: 'episode', id: ep.id, playlistId: ep.playlistId, title: `S${ep.season} E${ep.number} · ${ep.title}`, subtitle: series.name,
        streamUrl: ep.streamUrl, seriesId: series.id, season: ep.season, number: ep.number, allEpisodes: all,
      }),
    [playVod],
  );

  const playCatchup = useCallback(
    (ch: Channel, p: Programme) => {
      if (!playlist) return;
      const { url, altUrl } = catchupUrls(playlist, ch, p.startMs, p.stopMs);
      const day = new Date(p.startMs).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
      playVod({
        kind: 'movie', id: p.id, playlistId: ch.playlistId, title: p.title, subtitle: `Catch-up · ${ch.name} · ${day}`, streamUrl: url, startPositionMs: 0,
        catchup: { channel: ch, startMs: p.startMs, endMs: p.stopMs, offsetMs: 0, skipMs: 0, altUrl, seq: 0 },
      });
    },
    [playVod, playlist],
  );

  const playSingle = useCallback(
    (url: string) => {
      const name = linkName(url);
      // A film has an end and a seek bar; everything else is played like a channel.
      if (/\.(mp4|m4v|mkv|webm|mov|avi|mp3|aac)$/i.test(url.split(/[?#]/)[0])) return playVod({ kind: 'movie', id: `single:${url}`, playlistId: '', title: name, streamUrl: url, single: true });
      order.current = [];
      setVod(null);
      setPaused(false);
      setChannel({ id: `single:${url}`, playlistId: '', groupId: '', number: 0, name, streamUrl: url });
      return showFull();
    },
    [playVod, showFull],
  );

  // A seek outside the loaded part of a recording: the archive is asked again from that minute.
  const seekCatchup = (targetMs: number) => {
    const c = vod?.catchup;
    if (!c || !playlist) return;
    const startMs = Math.max(c.startMs, Math.floor((c.startMs + targetMs) / 60_000) * 60_000);
    const { url, altUrl } = catchupUrls(playlist, c.channel, startMs, c.endMs);
    const offsetMs = startMs - c.startMs;
    setVod({ ...vod, streamUrl: url, catchup: { ...c, offsetMs, skipMs: targetMs - offsetMs, altUrl, seq: c.seq + 1 } });
  };

  const remember = (at: number, length: number, force = false) => {
    if (!vod || vod.catchup || vod.single || length <= 0 || (!force && Date.now() - lastSave.current < SAVE_EVERY_MS)) return;
    lastSave.current = Date.now();
    const { id, kind, playlistId, title, seriesId, season, number } = vod;
    seen.current = { id, kind, playlistId, title, seriesId, season, number, positionMs: at, durationMs: length, updatedAt: Date.now() };
    saveProgress(seen.current, force);
    if (force) seen.current = null;
  };

  const nextEpisode = vod?.allEpisodes?.[vod.allEpisodes.findIndex((e) => e.id === vod.id) + 1];
  const playNext = () => {
    if (!vod || !nextEpisode) return;
    setVod({ ...vod, id: nextEpisode.id, title: `S${nextEpisode.season} E${nextEpisode.number} · ${nextEpisode.title}`, streamUrl: nextEpisode.streamUrl, season: nextEpisode.season, number: nextEpisode.number, startPositionMs: 0 });
    setPosition({ at: 0, length: 0 });
  };
  const ended = () => {
    remember(position.length, position.length, true);
    if (nextEpisode && settings.showNextEpisodePrompt) playNext();
    else closeFull();
  };

  // ---- Controls ----

  const touched = useRef(0);
  const wake = () => {
    window.clearTimeout(touched.current);
    setControls(true);
    touched.current = window.setTimeout(() => setControls(false), Math.max(3, settings.panelsTimeoutSec) * 1000);
  };
  useEffect(() => {
    if (!full) return;
    wake();
    return () => window.clearTimeout(touched.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, channel?.id, vod?.id, sheet]);

  useEffect(() => {
    if (!sleepAt) return;
    const id = window.setTimeout(() => {
      setSleepAt(0);
      leave();
      notify('Sleep timer ended playback');
    }, sleepAt - Date.now());
    return () => window.clearTimeout(id);
  }, [leave, notify, sleepAt]);

  const shown = full || (slot !== null && channel !== null);
  const aspectKey = vod ? `vod/${vod.id}` : `live/${channel?.id}`;
  const mode = settings.aspectItems[aspectKey] ?? (vod ? settings.aspectVod : settings.displayMode);
  const plan = schedule(lib.guide, channel, lib.now);
  const onNow = plan.now;
  const favouriteId = vod?.catchup?.channel.id ?? vod?.seriesId ?? vod?.id ?? channel?.id ?? '';
  const skip = Math.max(5, settings.vodSkipSecs);
  const at = dragAt ?? position.at;

  const pip = () => {
    const video = host.current?.querySelector('video');
    void video?.requestPictureInPicture?.().then(() => document.fullscreenElement && document.exitFullscreen()).catch(() => notify('This browser has no picture-in-picture'));
  };
  const goTo = (screen: string) => {
    setFromFull(screen === 'multi');
    closeFull(true);
    navigate.to(screen);
  };
  const single = Boolean(vod?.single || channel?.id.startsWith('single:'));

  // ---- Touch: up and down for brightness and volume, two taps at a side to jump in a film ----

  const finger = useRef<{ x: number; y: number; kind: 'light' | 'sound'; from: number; moved: boolean } | null>(null);
  const lastTap = useRef({ at: 0, side: 0 });
  const tapTimer = useRef(0);
  const video = () => host.current?.querySelector('video') ?? null;
  const area = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.target !== e.currentTarget || locked) return;
      const { left, width } = e.currentTarget.getBoundingClientRect();
      const kind = e.clientX < left + width / 2 ? 'light' : 'sound';
      finger.current = { x: e.clientX, y: e.clientY, kind, from: kind === 'light' ? 1 - dim : (video()?.volume ?? 1), moved: false };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const f = finger.current;
      if (!f) return;
      const dy = f.y - e.clientY;
      if (!f.moved && (Math.abs(dy) < 14 || Math.abs(dy) < Math.abs(e.clientX - f.x))) return;
      if (!f.moved) e.currentTarget.setPointerCapture(e.pointerId);
      f.moved = true;
      const next = Math.max(f.kind === 'light' ? 0.1 : 0, Math.min(1, f.from + dy / (e.currentTarget.clientHeight * 0.7)));
      if (f.kind === 'light') setDim(1 - next);
      else if (video()) video()!.volume = next;
      setLevel({ kind: f.kind, at: next });
    },
    onPointerUp: () => {
      if (finger.current?.moved) window.setTimeout(() => setLevel(null), 500);
    },
    onPointerCancel: () => {
      finger.current = null;
      setLevel(null);
    },
    onClick: (e: React.MouseEvent) => {
      if (e.target !== e.currentTarget) return wake();
      if (finger.current?.moved) return void (finger.current = null);
      const { left, width } = e.currentTarget.getBoundingClientRect();
      const part = (e.clientX - left) / width;
      const side = part < 0.35 ? -1 : part > 0.65 ? 1 : 0;
      if (vod && side && lastTap.current.side === side && Date.now() - lastTap.current.at < 320) {
        window.clearTimeout(tapTimer.current);
        lastTap.current = { at: Date.now(), side };
        control.current?.seekBy(side * skip * 1000);
        setSkipped(side * skip);
        window.setTimeout(() => setSkipped(null), 700);
        return undefined;
      }
      lastTap.current = { at: Date.now(), side };
      const toggle = () => (controls ? setControls(false) : wake());
      window.clearTimeout(tapTimer.current);
      // Only a film has to wait for a second tap.
      if (vod && side) tapTimer.current = window.setTimeout(toggle, 320);
      else toggle();
      return undefined;
    },
  };

  // ---- Sheets ----

  const trackItems = (list: PlayerTrackItem[], pick: (i: number) => void): SheetItem[] =>
    list.map((t) => ({ label: t.label, detail: t.detail, active: t.active, onClick: () => pick(t.index) }));
  const canFile = vod ? saveable(vod) : false;
  const recordUntil = (until: number) => () => {
    if (channel) void record(recordAddress(channel), channel.name, onNow?.title, until).then(notify);
  };
  const minutes = (m: number) => Date.now() + m * 60_000;

  const sheets: Record<Exclude<OpenSheet, null>, { title: string; note?: string; items?: SheetItem[]; body?: ReactNode }> = {
    video: { title: 'Video quality', items: trackItems(tracks.videoLevels, (i) => control.current?.setVideoLevel(i)) },
    audio: { title: 'Audio', note: tracks.audioNote, items: trackItems(tracks.audioTracks, (i) => control.current?.setAudioTrack(i)) },
    subtitles: { title: 'Subtitles', items: trackItems(tracks.subtitleTracks, (i) => control.current?.setSubtitleTrack(i)) },
    display: {
      title: 'Display mode',
      items: [
        ...MODES.map(([id, label]) => ({ label, active: id === mode, onClick: () => updateSettings({ aspectItems: { ...settings.aspectItems, [aspectKey]: id } }) })),
        { label: vod ? 'Apply to all films and episodes' : 'Apply to all channels', icon: Proportions, onClick: () => updateSettings({ ...(vod ? { aspectVod: mode } : { displayMode: mode }), aspectItems: Object.fromEntries(Object.entries(settings.aspectItems).filter(([k]) => !k.startsWith(vod ? 'vod/' : 'live/'))) }) },
      ],
    },
    speed: { title: 'Speed', items: [0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => ({ label: s === 1 ? 'Normal' : `${s}×`, active: s === speed, onClick: () => setSpeed(s) })) },
    sleep: {
      title: 'Sleep timer',
      items: [0, 15, 30, 45, 60, 90, 120].map((m) => ({ label: m ? `${m} minutes` : 'Off', active: m === 0 && !sleepAt, onClick: () => setSleepAt(m ? minutes(m) : 0) })),
    },
    record: {
      title: 'Record',
      items: recording
        ? [{ label: 'Stop recording', icon: CircleStop, onClick: () => stopSaving(recording.id) }]
        : [
            ...(onNow ? [{ label: `Until ${clock(onNow.stopMs + settings.recordAfterMin * 60_000)}`, detail: onNow.title, icon: Circle, onClick: recordUntil(onNow.stopMs + settings.recordAfterMin * 60_000) }] : []),
            ...[30, 60, 120].map((m) => ({ label: m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? 's' : ''}`, icon: Circle, onClick: recordUntil(minutes(m)) })),
            { label: 'Until I stop it', detail: 'at most 12 hours', icon: Circle, onClick: recordUntil(minutes(720)) },
          ],
    },
    channels: { title: 'Channels', body: <ChannelList list={order.current.length ? order.current : lib.channelsIn(ALL)} playing={channel} onPick={(c) => (watch(c, order.current.length ? order.current : lib.channelsIn(ALL)), settings.listStay || setSheet(null))} /> },
    recent: { title: 'Recently watched', body: <ChannelList list={lib.channelsIn(RECENT)} playing={channel} onPick={(c) => (watch(c, lib.channelsIn(RECENT)), setSheet(null))} /> },
    catchup: { title: 'Catch-up', body: channel && <Programmes channel={channel} onPick={() => setSheet(null)} /> },
    settings: { title: 'Settings' },
  };

  const hidden = new Set(settings.menuHidden);
  const button = (id: string, icon: LucideIcon, label: string, onClick: (at: DOMRect) => void, on = true, active = false, caption?: string) => on && !hidden.has(id) && <CaptionButton key={id} icon={icon} label={label} caption={caption} active={active} onClick={onClick} />;
  const open = (s: OpenSheet) => (at: DOMRect) => (setAnchor(at), setSheet(s));
  const goLive = vod?.catchup?.channel;

  // The screens around the player are not drawn again because its position or a menu changed.
  const api = useMemo((): PlayerApi => ({ channel, watch, playVod, playEpisode, playCatchup, playSingle, step, showFull, leave, setSlot, muteSlot, fromFull, setPlace }), [channel, watch, playVod, playEpisode, playCatchup, playSingle, step, showFull, leave, fromFull]);
  const inWindow = !full && slot === 'multi';
  if (inWindow && !place) return <PlayerContext.Provider value={api}>{children}</PlayerContext.Provider>;
  return (
    <PlayerContext.Provider value={api}>
      {children}
      {shown && (
        <div ref={host} className={`m-player ${full ? 'm-player--full' : `m-player--${slot}${wide ? ' m-player--wide' : ''}`}`} style={inWindow ? { top: place!.top, left: place!.left, width: place!.width, height: place!.height } : undefined}>
          <Suspense fallback={<div className="m-page m-loading"><div className="spinner" /></div>}><LiveVideoPlayer
            channel={vod || away ? null : channel}
            vod={vod}
            displayMode={mode}
            fullscreen={full}
            muted={inWindow && quiet}
            paused={paused}
            speed={speed}
            bufferSize={settings.bufferSize}
            reloadKey={reloadKey}
            controlRef={control}
            onTracksChange={setTracks}
            onVodProgress={(ms, length) => {
              setPosition({ at: ms, length });
              remember(ms, length);
            }}
            onVodEnded={ended}
            onCatchupSeek={seekCatchup}
          /></Suspense>
          {full && dim > 0 && <div className="m-dimmer" style={{ opacity: dim }} />}

          {!full && channel && !inWindow && (
            <div className="m-mini">
              <button type="button" className="m-mini__open" aria-label="Full screen" onClick={() => (settings.externalPlayer ? watch(channel, order.current, true) : showFull())} />
              <span className="m-live">{recording ? '● REC' : 'Live'}</span>
              <div className="m-mini__bar">
                <div>
                  <b>{channel.name}</b>
                  {onNow && <small>{onNow.title}</small>}
                </div>
                <IconButton icon={ChevronLeft} label="Previous channel" onClick={() => step(-1)} />
                <IconButton icon={ChevronRight} label="Next channel" onClick={() => step(1)} />
                <IconButton icon={Maximize} label="Full screen" onClick={() => (settings.externalPlayer ? watch(channel, order.current, true) : showFull())} />
              </div>
            </div>
          )}

          {full && settings.cornerClock && !controls && <span className={`m-clock m-clock--${settings.cornerClock.toLowerCase()}`}>{clock(lib.now)}</span>}
          {full && (
            <div className={`m-controls${controls || locked ? ' is-shown' : ''}`} {...area}>
              {locked ? (
                controls && (
                  <button type="button" className="m-unlock" onClick={() => setLocked(false)}>
                    <LockOpen size={18} /> Unlock
                  </button>
                )
              ) : (
                <>
                  <div className="m-controls__top">
                    <IconButton icon={ArrowLeft} label="Back" onClick={() => closeFull()} />
                    <div className="m-controls__title">
                      <b>{vod ? vod.title : channel?.name}</b>
                      <small>
                        {vod ? vod.subtitle : [settings.infoGroup && lib.liveGroups.find((g) => g.id === channel?.groupId)?.name, settings.infoMedia && tracks.videoDetail].filter(Boolean).join(' · ')}
                      </small>
                    </div>
                    {settings.infoShowClock && <span className="m-controls__clock">{clock(lib.now)}</span>}
                    {!vod && <span className="m-live">{recording ? '● REC' : 'Live'}</span>}
                    {!single && <IconButton icon={Heart} label="My list" active={lib.favouriteSet.has(favouriteId)} onClick={() => lib.toggleFavourite(favouriteId)} />}
                  </div>

                  <div className="m-controls__middle">
                    {vod ? <IconButton icon={RotateCcw} label={`Back ${skip} seconds`} onClick={() => control.current?.seekBy(-skip * 1000)} /> : !single && <IconButton icon={SkipBack} label="Previous channel" onClick={() => step(-1)} />}
                    <button type="button" className="m-playpause" aria-label={paused ? 'Play' : 'Pause'} onClick={() => setPaused(!paused)}>
                      {paused ? <Play size={34} fill="currentColor" /> : <Pause size={34} fill="currentColor" />}
                    </button>
                    {vod ? <IconButton icon={RotateCw} label={`Forward ${skip} seconds`} onClick={() => control.current?.seekBy(skip * 1000)} /> : !single && <IconButton icon={SkipForward} label="Next channel" onClick={() => step(1)} />}
                  </div>

                  <div className="m-controls__bottom">
                    {!vod && onNow && (
                      <div className="m-info">
                        <b>{onNow.title}</b> <small>{clock(onNow.startMs)} – {clock(onNow.stopMs)}</small>
                        {settings.infoProgramText && onNow.description && <p>{onNow.description}</p>}
                        <span className="m-progress"><i style={{ width: `${((lib.now - onNow.startMs) / (onNow.stopMs - onNow.startMs)) * 100}%` }} /></span>
                        {settings.infoShowNext && plan.next[0] && <small>Next: {plan.next[0].title}, {clock(plan.next[0].startMs)}</small>}
                      </div>
                    )}
                    {vod && (
                      <div className="m-seek">
                        <span>{duration(at)}</span>
                        <input
                          type="range"
                          aria-label="Position"
                          min={0}
                          max={Math.max(1, position.length)}
                          value={at}
                          style={{ '--done': `${(at / Math.max(1, position.length)) * 100}%` } as React.CSSProperties}
                          onChange={(e) => setDragAt(Number(e.target.value))}
                          onPointerUp={() => {
                            if (dragAt === null) return;
                            control.current?.seekTo(dragAt);
                            setPosition((p) => ({ ...p, at: dragAt }));
                            setDragAt(null);
                          }}
                          onKeyUp={() => dragAt !== null && (control.current?.seekTo(dragAt), setDragAt(null))}
                        />
                        <span>{duration(position.length)}</span>
                      </div>
                    )}
                    <div className="m-controls__row">
                      {!vod && !single && (
                        <>
                          {button('channels', List, 'Channels', open('channels'))}
                          {button('recent', History, 'Recently watched', open('recent'), true, false, 'Recent')}
                          {button('guide', CalendarDays, 'TV Guide', () => goTo('guide'))}
                          {button('multiview', LayoutGrid, 'Multi-screen', () => goTo('multi'))}
                          {button('catchup', RotateCcw, 'Catch-up', open('catchup'), Boolean(channel?.catchupDays))}
                        </>
                      )}
                      {!vod && channel && button('record', recording ? CircleStop : Circle, recording ? 'Recording' : 'Record', open('record'), canRecord(channel), Boolean(recording))}
                      {vod && !vod.catchup && button('audio', AudioLines, 'Audio', open('audio'), true, false, tracks.audioTracks.length > 1 ? tracks.audioTracks.find((t) => t.active)?.label : undefined)}
                      {vod && canFile && button('download', Download, 'Download', () => notify(download(vod.streamUrl, vod.kind === 'episode' && vod.subtitle ? `${vod.subtitle} ${vod.title}` : vod.title, vod.catchup ? 'catchup' : vod.kind)))}
                      {button('video', Sparkles, 'Video quality', open('video'), tracks.videoLevels.length > 1)}
                      {button('audio', AudioLines, 'Audio', open('audio'), (!vod || Boolean(vod.catchup)) && tracks.audioTracks.length > 1)}
                      {button('subtitles', Captions, 'Subtitles', open('subtitles'), tracks.subtitleTracks.length > 0)}
                      {button('picture', Proportions, 'Display mode', open('display'))}
                      {button('speed', Gauge, 'Speed', open('speed'), Boolean(vod))}
                      {button('sleep', Moon, 'Sleep timer', open('sleep'), true, sleepAt > 0)}
                      {button('pip', PictureInPicture2, 'Picture in picture', pip, Boolean(document.pictureInPictureEnabled), false, 'Mini window')}
                      {button('reload', RotateCw, 'Reload', () => setReloadKey((k) => k + 1))}
                      {button('lock', Lock, 'Lock controls', () => setLocked(true), true, false, 'Lock')}
                      <CaptionButton icon={Settings} label="Settings" onClick={open('settings')} />
                      {goLive && <button type="button" className="m-chip" onClick={() => watch(goLive, order.current.length ? order.current : [goLive])}><Radio size={15} /> Go live</button>}
                      {nextEpisode && (
                        <button type="button" className="m-chip" onClick={playNext}>
                          Next episode
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          {full && level && (
            <div className={`m-level m-level--${level.kind}`}>
              <small>{Math.round(level.at * 100)}</small>
              <span><i style={{ height: `${level.at * 100}%` }} /></span>
              {level.kind === 'light' ? <Sun size={18} /> : <Volume2 size={18} />}
            </div>
          )}
          {full && skipped !== null && <span className={`m-skipped${skipped < 0 ? ' m-skipped--back' : ''}`}>{skipped > 0 ? '+' : '−'}{Math.abs(skipped)} s</span>}
          {full && sheet === 'settings' && <Suspense fallback={null}><SettingsScreen beside onClose={() => setSheet(null)} onAdd={() => goTo('add')} /></Suspense>}
          {full && sheet && sheets[sheet].body && <Sheet title={sheets[sheet].title} tall onClose={() => setSheet(null)}>{sheets[sheet].body}</Sheet>}
          {full && sheet && sheets[sheet].items && <Card key={sheet} title={sheets[sheet].title} note={sheets[sheet].note} items={sheets[sheet].items} anchor={anchor} onClose={() => setSheet(null)} />}
        </div>
      )}
    </PlayerContext.Provider>
  );
}

function ChannelList({ list, playing, onPick }: { list: Channel[]; playing: Channel | null; onPick: (c: Channel) => void }) {
  if (list.length === 0) return <Empty title="No channels" body="Channels you watch appear here." />;
  return <RowList items={list} rowHeight={66} keyOf={(c) => c.id} scrollToKey={playing?.id} render={(c) => <ChannelRow channel={c} playing={c.id === playing?.id} onTap={() => onPick(c)} />} />;
}
