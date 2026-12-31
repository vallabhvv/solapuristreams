import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AddPlaylistModal } from './components/AddPlaylistModal';
import { BrandIntro } from './components/BrandIntro';
import { CatchupPanel } from './components/CatchupPanel';
import { EMPTY_TRACKS, LiveVideoPlayer, type PlayerControlHandle, type PlayerTrackState } from './components/LiveVideoPlayer';
import { NumberEntryCard } from './components/NumberEntryCard';
import type { PlayerChoiceSheet } from './components/PlayerChoiceCard';
import { PlayerOverlay, type PlayerOverlayMode } from './components/PlayerOverlay';
import { TvGuideScreen, type GuideGroupItem } from './components/TvGuideScreen';
import { TvMyListScreen } from './components/TvMyListScreen';
import { TV_RAIL_EXPANDED, TvRail } from './components/TvRail';
import { TvSearchScreen } from './components/TvSearchScreen';
import { TvSettingsPanel } from './components/TvSettingsPanel';
import { TvSingleStreamScreen } from './components/TvSingleStreamScreen';
import { VodBrowse } from './components/VodBrowse';
import { MovieDetailsScreen, SeriesDetailsScreen } from './components/VodDetails';
import { VodPlayerOverlay } from './components/VodPlayerOverlay';
import { catchupUrls } from './services/catchup';
import { guideSources, syncGuide, syncPlaylist, type SyncResult } from './services/clients';
import { guideKey, indexGuide, nowNextAt } from './services/guide';
import { keepIds, keepSaved } from './services/keepSaved';
import { moveSpatialFocus } from './services/spatialNav';
import {
  deletePlaylist,
  deleteWatchProgress,
  getLastChannel,
  getLiveContent,
  getPlaylistContent,
  getPlaylists,
  getProgrammes,
  getVodContent,
  getWatchProgressMap,
  loadChannelRenames,
  loadFavourites,
  loadPlaylistGroupCustom,
  loadRecent,
  loadSettings,
  pushRecent,
  rewritePlaylistChannelUrls,
  saveChannelRename,
  saveFavourites,
  saveLastChannel,
  savePlaylistData,
  saveProgrammes,
  saveSettings,
  saveWatchProgress,
  updatePlaylistRecord,
} from './services/storage';
import { isOkKey, LONG_PRESS_MS } from './services/heldOk';
import { parseStreamAddress, streamName } from './services/streamAddress';
import { useStreamHistory } from './services/streamHistory';
import {
  closeTizenApp,
  isEditingInput,
  isImeCancelKey,
  isImeDoneKey,
  mapDigitKey,
  mapRemoteKey,
  registerTizenKeys,
  setTizenScreenSaver,
  subscribeTizenNetwork,
} from './services/tizen';
import { createVodClock } from './services/vodClock';
import type {
  AppSettings,
  Channel,
  DisplayMode,
  Episode,
  Group,
  GroupSortMode,
  Movie,
  Playlist,
  Programme,
  ScreenTab,
  Series,
  VodGroup,
  VodPlaybackRequest,
  WatchProgress,
} from './types';

/** Width of the canvas the screens are laid out on (the app is zoomed from it to the TV's page width). */
const DESIGN_WIDTH = 1280;

function formatClock(): string {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Keeps what is behind the player or a details page as it is: hidden things are not drawn again. */
const Frozen = memo(
  function Frozen({ children }: { frozen: boolean; children: React.ReactNode }) {
    return <>{children}</>;
  },
  (_before, now) => now.frozen,
);

/** A short name for an address (settings must not contain it: it may be a login). */
function shortHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** For so long after a channel change Up and Down go on changing channels. */
const ZAP_AGAIN_MS = 2500;

const NO_CHANNELS: Channel[] = [];

type DetailView = { kind: 'movie'; movie: Movie } | { kind: 'series'; series: Series } | null;

interface PreviewRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function findNextEpisode(vod: VodPlaybackRequest | null): { episode: Episode; label: string } | null {
  if (!vod || vod.kind !== 'episode' || !vod.allEpisodes || vod.allEpisodes.length === 0) return null;
  const idx = vod.allEpisodes.findIndex((e) => e.id === vod.id);
  if (idx < 0 || idx + 1 >= vod.allEpisodes.length) return null;
  const next = vod.allEpisodes[idx + 1];
  const sameSeason = vod.season !== undefined && next.season === vod.season;
  const label = sameSeason ? `Next episode - ${next.number}` : `Next S${next.season}: ep${next.number}`;
  return { episode: next, label };
}

function findChannelByNumber(num: number, groupChannels: Channel[], allChannels: Channel[]): Channel | null {
  if (!Number.isFinite(num) || num <= 0) return null;
  return groupChannels.find((c) => c.number === num) ?? allChannels.find((c) => c.number === num) ?? null;
}

function applyGroupCustomization<T extends { id: string; name: string; order: number }>(
  list: T[],
  hiddenIds: string[],
  sortMode: GroupSortMode,
  defaultSort: 'playlist' | 'name',
  manualOrder: string[],
): T[] {
  const hidden = new Set(hiddenIds);
  const visible = list.filter((g) => !hidden.has(g.id));
  const resolved = sortMode === 'default' ? defaultSort : sortMode;
  if (resolved === 'name') {
    return [...visible].sort((a, b) => a.name.localeCompare(b.name));
  }
  if (resolved === 'manual') {
    return [...visible].sort((a, b) => {
      const ia = manualOrder.indexOf(a.id);
      const ib = manualOrder.indexOf(b.id);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.order - b.order;
    });
  }
  return [...visible].sort((a, b) => a.order - b.order);
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [vodGroups, setVodGroups] = useState<VodGroup[]>([]);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [watchProgressMap, setWatchProgressMap] = useState<Map<string, WatchProgress>>(() => new Map());

  const [favourites, setFavourites] = useState<string[]>(() => loadFavourites());
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecent());
  const [channelRenames, setChannelRenames] = useState<Record<string, string>>(() => loadChannelRenames());

  // Navigation matching TvHomeScreen: Settings opens over [underlay] so Live TV preview keeps running.
  const [section, setSection] = useState<ScreenTab>('live');
  const [underlay, setUnderlay] = useState<ScreenTab>('live');
  const settingsOpen = section === 'settings';
  const shownSection: ScreenTab = settingsOpen ? underlay : section;

  // TV Guide drawer level (0 = full guide, 1 = groups, 2 = menu + groups).
  const [guideMenuLevel, setGuideMenuLevel] = useState<0 | 1 | 2>(0);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('__all__');
  const [searchQuery, setSearchQuery] = useState('');
  const [detailView, setDetailView] = useState<DetailView>(null);

  // Live playback state
  const [playingChannel, setPlayingChannel] = useState<Channel | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  // VOD playback state
  const [vodPlayback, setVodPlayback] = useState<VodPlaybackRequest | null>(null);
  // The position is kept outside the state: it changes twice a second and only the seek bar shows it.
  const [vodClock] = useState(createVodClock);
  /** The last seconds of an episode: the next one is offered. */
  const [nearEnd, setNearEnd] = useState(false);
  const [vodSpeed, setVodSpeed] = useState(1);
  const [nextDismissed, setNextDismissed] = useState(false);
  // The channel whose past programmes are listed over the guide (Catch-up).
  const [catchupChannel, setCatchupChannel] = useState<Channel | null>(null);

  const [overlayMode, setOverlayMode] = useState<PlayerOverlayMode>('none');
  // The info bar was opened by a channel switch (Info bar › Show description when switching channels only).
  const [infoBySwitch, setInfoBySwitch] = useState(false);
  // Corner clock (Appearance › Player › Clock): the time shown, kept current.
  const [clockText, setClockText] = useState(() => formatClock());
  const [activeChoice, setActiveChoice] = useState<PlayerChoiceSheet | null>(null);
  const [playerTracks, setPlayerTracks] = useState<PlayerTrackState>(EMPTY_TRACKS);
  const [playerLocked, setPlayerLocked] = useState(false);
  const [lockNoticeVisible, setLockNoticeVisible] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const [resolution, setResolution] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  // Samsung AVPlay is playing (the video is on a hardware layer under the page, so the page must be see-through).
  const [avPlayActive, setAvPlayActive] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [numberBuffer, setNumberBuffer] = useState('');

  const [showAddPlaylist, setShowAddPlaylist] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [epgSyncing, setEpgSyncing] = useState(false);
  const [groupCustomRev, setGroupCustomRev] = useState(0);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  // Start animation on each opening of the app (not when the app is brought back from the background).
  const [introShowing, setIntroShowing] = useState(true);
  const introShowingRef = useRef(true);

  const navRailRef = useRef<HTMLElement | null>(null);
  const railHasFocusRef = useRef(false);
  const previewSlotRef = useRef<HTMLDivElement | null>(null);
  const [previewRect, setPreviewRect] = useState<PreviewRect | null>(null);

  const exitCancelRef = useRef<HTMLButtonElement | null>(null);
  const overlayTimerRef = useRef<number | null>(null);
  const okHoldTimerRef = useRef<number | null>(null);
  const okHoldTriggeredRef = useRef(false);
  /** Event time of an OK press in the player that may become a held one. */
  const okDownAtRef = useRef<number | null>(null);
  /** The player button OK went down on: it acts on release, so holding OK for the options does not press it too. */
  const okButtonRef = useRef<HTMLButtonElement | null>(null);
  const numberTimerRef = useRef<number | null>(null);
  const numberBufferRef = useRef('');
  const previousChannelRef = useRef<Channel | null>(null);
  /** When Up / Down / CH last changed the channel. */
  const lastZapRef = useRef(0);
  const settingsWasOpenRef = useRef(false);
  const playerCtrlRef = useRef<PlayerControlHandle | null>(null);
  const lastSavedProgressRef = useRef<number>(0);
  /** Positions saved while a video plays; the lists hear about them when it closes. */
  const newProgressRef = useRef(new Map<string, WatchProgress>());
  /** The video was opened from full-screen TV: closing it returns there. */
  const returnToLiveRef = useRef(false);
  const sectionFocusRef = useRef<HTMLElement | null>(null);
  const detailFocusRef = useRef<HTMLElement | null>(null);
  const loadSeqRef = useRef(0);
  const epgSyncingRef = useRef(false);
  const syncingRef = useRef(false);
  const pausedBySuspendRef = useRef(false);
  const fullscreenRef = useRef(fullscreen);
  fullscreenRef.current = fullscreen;
  const playingChannelRef = useRef(playingChannel);
  playingChannelRef.current = playingChannel;
  const vodPlaybackRef = useRef(vodPlayback);
  vodPlaybackRef.current = vodPlayback;

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === settings.activePlaylistId) ?? playlists[0] ?? null,
    [playlists, settings.activePlaylistId],
  );

  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activePlaylist?.id ?? null;
  const streams = useStreamHistory(settings.streamHistory);

  const isGuideActive = shownSection === 'live' && !detailView && !vodPlayback;
  const isPlayerFullscreen = fullscreen || vodPlayback !== null;
  const catchupOpen = catchupChannel !== null && shownSection === 'live' && catchupChannel.playlistId === activePlaylist?.id;

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  // Apply Appearance > Color theme + Font size to CSS variables cleanly.
  useEffect(() => {
    const root = document.documentElement;
    const bgMap: Record<string, { bg: string; surface: string; raised: string }> = {
      brand: { bg: '#121115', surface: '#1A191E', raised: '#232228' },
      slate: { bg: '#0F131A', surface: '#171D27', raised: '#202836' },
      midnight: { bg: '#0B1020', surface: '#12192E', raised: '#1A2340' },
      black: { bg: '#000000', surface: '#0E0E11', raised: '#19191E' },
      charcoal: { bg: '#161414', surface: '#201D1D', raised: '#2B2727' },
    };
    const accMap: Record<string, { primary: string; accent: string; onPrimary: string }> = {
      brand: { primary: '#A48FD8', accent: '#C3B4EA', onPrimary: '#17131F' },
      blue: { primary: '#6BA4F8', accent: '#99C2FF', onPrimary: '#08182E' },
      indigo: { primary: '#838CF5', accent: '#ACB3FF', onPrimary: '#0E1236' },
      teal: { primary: '#4DB6AC', accent: '#80CBC4', onPrimary: '#04201D' },
      green: { primary: '#5CC689', accent: '#8DE0AE', onPrimary: '#082213' },
      amber: { primary: '#E2A545', accent: '#F2C374', onPrimary: '#241604' },
      rose: { primary: '#E6688B', accent: '#F499B2', onPrimary: '#290814' },
    };
    const scaleMap: Record<string, number> = {
      small: 0.9,
      normal: 1,
      medium: 1.08,
      large: 1.15,
      xlarge: 1.25,
    };
    const bg = bgMap[settings.themeBackground] ?? bgMap.brand;
    const acc = accMap[settings.themeAccent] ?? accMap.brand;
    root.style.setProperty('--bg', bg.bg);
    root.style.setProperty('--surface', bg.surface);
    root.style.setProperty('--raised', bg.raised);
    root.style.setProperty('--primary', settings.selectionWhite ? '#FFFFFF' : acc.primary);
    root.style.setProperty('--focus', settings.selectionWhite ? '#FFFFFF' : acc.accent);
    root.style.setProperty('--accent-text', acc.accent);
    root.style.setProperty('--on-primary', settings.selectionWhite ? '#111111' : acc.onPrimary);
    // The screens are laid out on a DESIGN_WIDTH-wide canvas; the TV page is 1920 px wide (appinfo resolution), so
    // the whole app is zoomed to fill the screen. Appearance › Font size scales it a little more or less.
    const scale = scaleMap[settings.fontSize] ?? 1;
    const applyZoom = () => {
      const width = window.innerWidth || DESIGN_WIDTH;
      root.style.setProperty('zoom', String((width / DESIGN_WIDTH) * scale));
    };
    applyZoom();
    window.addEventListener('resize', applyZoom);
    return () => window.removeEventListener('resize', applyZoom);
  }, [settings.fontSize, settings.selectionWhite, settings.themeAccent, settings.themeBackground]);

  const showToast = useCallback((msg: string) => {
    setStatusBanner(msg);
    window.setTimeout(() => setStatusBanner((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const runEpgSync = useCallback(
    async (pl: Playlist, chs: Channel[], notify = false) => {
      if (epgSyncingRef.current) return;
      if (guideSources(pl).length === 0) {
        if (notify) showToast('This playlist brings no TV guide. You can add a link in Settings › EPG.');
        return;
      }
      epgSyncingRef.current = true;
      setEpgSyncing(true);
      try {
        const progs = await syncGuide(pl, chs);
        // The playlist may have been changed or deleted meanwhile.
        const saved = (await getPlaylists()).find((p) => p.id === pl.id);
        if (!saved) return;
        if (progs.length > 0) {
          await saveProgrammes(pl.id, progs);
          if (activeIdRef.current === pl.id) setProgrammes(progs);
        }
        const updatedPl = { ...saved, epgUpdatedAt: Date.now() };
        await updatePlaylistRecord(updatedPl);
        setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? updatedPl : p)));
        if (notify) showToast(progs.length > 0 ? `TV Guide updated (${progs.length} programmes)` : 'The TV guide has nothing for these channels');
      } catch (err) {
        if (notify) showToast(err instanceof Error ? err.message : 'EPG update failed');
      } finally {
        epgSyncingRef.current = false;
        setEpgSyncing(false);
      }
    },
    [showToast],
  );

  /** Shows a playlist: its channels first, movies, shows and the guide right after. `fresh`: just downloaded and saved. */
  const loadAll = useCallback(
    async (
      preferredPlaylistId?: string | null,
      keepView = false,
      fresh?: SyncResult,
    ): Promise<{ playlist: Playlist; startedChannel: Channel | null } | null> => {
      const seq = ++loadSeqRef.current;
      const replaced = () => seq !== loadSeqRef.current;
      const pls = await getPlaylists();
      if (replaced()) return null;
      setPlaylists(pls);
      if (pls.length === 0) {
        setGroups([]);
        setChannels([]);
        setVodGroups([]);
        setMovies([]);
        setSeries([]);
        setProgrammes([]);
        setWatchProgressMap(new Map());
        setPlayingChannel(null);
        setShowAddPlaylist(true);
        return null;
      }

      const chosen =
        pls.find((p) => p.id === preferredPlaylistId && !p.disabled) ??
        pls.find((p) => !p.disabled) ??
        pls[0];
      const live = fresh ?? (await getLiveContent(chosen.id));
      if (replaced()) return null;

      const preferTsMigration = chosen.kind === 'xtream' && chosen.allowedFormats === undefined && !chosen.preferredFormat;
      const loadedChannels = preferTsMigration
        ? live.channels.map((c) =>
            c.streamUrl.endsWith('.m3u8') ? { ...c, streamUrl: c.streamUrl.slice(0, -5) + '.ts' } : c,
          )
        : live.channels;

      setGroups(live.groups);
      setChannels(loadedChannels);
      setVodGroups(live.vodGroups);
      const storedSettings = loadSettings();
      const firstGroup = storedSettings.showAllGroup ? '__all__' : (live.groups[0]?.id ?? '__all__');
      if (keepView) {
        // A background update: the screen stays where it is; a group that no longer exists falls back.
        setSelectedGroupId((cur) => (cur.startsWith('__') || live.groups.some((g) => g.id === cur) ? cur : firstGroup));
      } else {
        setMovies([]);
        setSeries([]);
        setProgrammes([]);
        setSelectedGroupId(firstGroup);
        setDetailView(null);
      }

      if (storedSettings.activePlaylistId !== chosen.id) {
        updateSettings({ activePlaylistId: chosen.id });
      }

      const lastCh =
        loadedChannels.find((c) => c.id === storedSettings.lastChannelId) ?? loadedChannels[0] ?? null;
      let startedChannel: Channel | null = null;
      if (keepView) {
        // Keep the channel that is playing (with its new address if it changed).
        setPlayingChannel((cur) => (cur ? (loadedChannels.find((c) => c.id === cur.id) ?? cur) : cur));
      } else if (lastCh && storedSettings.autoPlayLastChannel) {
        setPlayingChannel(lastCh);
        startedChannel = lastCh;
      } else {
        setPlayingChannel((cur) => (cur?.playlistId === chosen.id ? cur : null));
      }

      void (async () => {
        const [progs, progress] = await Promise.all([getProgrammes(chosen.id), getWatchProgressMap(chosen.id)]);
        if (replaced()) return;
        setProgrammes(progs);
        setWatchProgressMap(progress);
        const vod = fresh ?? (await getVodContent(chosen.id));
        if (replaced()) return;
        setMovies(vod.movies);
        setSeries(vod.series);
        const staleEpg = !chosen.epgUpdatedAt || Date.now() - chosen.epgUpdatedAt > storedSettings.epgUpdateHours * 3600_000;
        if (storedSettings.epgUpdateOnStart && staleEpg) void runEpgSync(chosen, loadedChannels, false);
      })();
      return { playlist: chosen, startedChannel };
    },
    [runEpgSync, updateSettings],
  );

  // App start: the last channel opens full screen (behind the start animation, so it is already playing when the
  // animation ends), and the playlist updates in the background when "Update on app start" is on or the update
  // interval has passed.
  useEffect(() => {
    registerTizenKeys();
    void (async () => {
      const stored = loadSettings();
      if (stored.autoPlayLastChannel && stored.activePlaylistId) {
        const last = await getLastChannel(stored.activePlaylistId).catch(() => null);
        if (last && last.id === stored.lastChannelId) {
          setPlayingChannel(last);
          setFullscreen(true);
        }
      }
      const started = await loadAll(stored.activePlaylistId);
      if (!started) return;
      if (started.startedChannel) {
        setFullscreen(true);
        if (!introShowingRef.current) {
          setOverlayMode('info');
          setInfoBySwitch(true);
        }
      }
      const pl = started.playlist;
      const intervalMs = (pl.updateIntervalHours ?? 24) * 3600_000;
      if (!pl.disabled && (pl.updateOnStart || Date.now() - pl.updatedAt > intervalMs)) {
        void handleRefreshPlaylist(pl, true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Measure the Guide top-left preview rectangle cleanly so single LiveVideoPlayer stays mounted across Preview <-> Fullscreen.
  const measurePreview = useCallback(() => {
    const el = previewSlotRef.current;
    if (!el || el.offsetWidth === 0 || el.offsetHeight === 0) return;
    // offsetLeft/offsetTop are pre-transform coordinates inside Main Guide Surface (position: relative),
    // keeping LiveVideoPlayer pixel-locked across Preview <-> Fullscreen and Menu/Groups animations.
    setPreviewRect({
      left: el.offsetLeft,
      top: el.offsetTop,
      width: el.offsetWidth,
      height: el.offsetHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!isGuideActive || fullscreen) return;
    measurePreview();
    const el = previewSlotRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measurePreview());
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullscreen, isGuideActive, measurePreview, settingsOpen]);

  useEffect(() => {
    const onResize = () => measurePreview();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [measurePreview]);

  // Outside Guide, closing Settings returns focus back to the left TvRail (exact TvHomeScreen.kt behaviour).
  useEffect(() => {
    if (!settingsOpen && settingsWasOpenRef.current && shownSection !== 'live') {
      const t = window.setTimeout(() => {
        const btn =
          navRailRef.current?.querySelector<HTMLElement>('[data-nav-id="settings"]') ??
          navRailRef.current?.querySelector<HTMLElement>(`[data-nav-id="${shownSection}"]`);
        btn?.focus();
      }, 80);
      settingsWasOpenRef.current = false;
      return () => window.clearTimeout(t);
    }
    settingsWasOpenRef.current = settingsOpen;
  }, [settingsOpen, shownSection]);

  // Sleep timer countdown during fullscreen playback.
  useEffect(() => {
    if (sleepMinutes <= 0) return;
    const t = window.setTimeout(() => {
      setSleepMinutes(0);
      setPaused(true);
      setOverlayMode('none');
      returnToLiveRef.current = false;
      closeVodRef.current();
      setFullscreen(false);
      showToast('Sleep timer ended playback');
    }, sleepMinutes * 60_000);
    return () => window.clearTimeout(t);
  }, [sleepMinutes, showToast]);

  // Info opened later with OK / Info is not "by a switch".
  useEffect(() => {
    if (overlayMode !== 'info') setInfoBySwitch(false);
  }, [overlayMode]);

  // The corner clock ticks while it is shown.
  const cornerClockShown = Boolean(settings.cornerClock) && (fullscreen || vodPlayback !== null);
  useEffect(() => {
    if (!cornerClockShown) return;
    setClockText(formatClock());
    const id = window.setInterval(() => setClockText(formatClock()), 5_000);
    return () => window.clearInterval(id);
  }, [cornerClockShown]);

  // Auto-hide lock notice badge after 2.5s.
  useEffect(() => {
    if (!lockNoticeVisible) return;
    const t = window.setTimeout(() => setLockNoticeVisible(false), 2500);
    return () => window.clearTimeout(t);
  }, [lockNoticeVisible]);

  const handleBackAtMenu = useCallback(() => {
    if (settings.confirmExit) {
      setShowExitConfirm(true);
    } else {
      closeTizenApp();
    }
  }, [settings.confirmExit]);

  const selectSection = useCallback(
    (next: ScreenTab) => {
      if (next === 'settings') {
        if (!settingsOpen) setUnderlay(shownSection);
        setSection('settings');
        return;
      }
      setDetailView(null);
      if (next === 'live') setGuideMenuLevel(0);
      setUnderlay(next);
      setSection(next);
      // VodBrowse, TvSearchScreen, and TvMyListScreen manage their own initial focus cleanly
      // (ensuring Movies and Shows always open on their Groups Categories list first).
    },
    [settingsOpen, shownSection],
  );

  // What is on now changes with the minute.
  const [nowMinuteTick, setNowMinuteTick] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const id = window.setInterval(() => setNowMinuteTick(Math.floor(Date.now() / 60_000)), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const guide = useMemo(() => indexGuide(programmes), [programmes]);
  const epgMap = useMemo(() => {
    void nowMinuteTick;
    return nowNextAt(guide, Date.now());
  }, [guide, nowMinuteTick]);

  // Auto-hide full-screen HUD after inactivity.
  const bumpOverlayTimer = useCallback(() => {
    if (overlayTimerRef.current !== null) window.clearTimeout(overlayTimerRef.current);
    if (!isPlayerFullscreen || overlayMode === 'none') return;
    const baseMs = Math.max(3, settings.panelsTimeoutSec) * 1000;
    // A card stays open after a choice, so it gets more time before it leaves the picture.
    const ms = activeChoice !== null ? Math.max(15_000, baseMs * 3) : overlayMode === 'channels' ? Math.max(10_000, baseMs * 2) : overlayMode === 'options' ? Math.max(8_000, baseMs) : baseMs;
    overlayTimerRef.current = window.setTimeout(() => {
      setOverlayMode('none');
      setActiveChoice(null);
    }, ms);
  }, [activeChoice, isPlayerFullscreen, overlayMode, settings.panelsTimeoutSec]);

  useEffect(() => {
    bumpOverlayTimer();
    return () => {
      if (overlayTimerRef.current !== null) window.clearTimeout(overlayTimerRef.current);
    };
  }, [bumpOverlayTimer]);

  useEffect(() => {
    if (showExitConfirm) {
      setTimeout(() => exitCancelRef.current?.focus(), 40);
    }
  }, [showExitConfirm]);

  // Samsung Tizen lifecycle & network state handling (pause media cleanly on suspend/background; notify on offline/online).
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        if (!paused) {
          pausedBySuspendRef.current = true;
          setPaused(true);
        }
        document.querySelectorAll('video').forEach((v) => {
          try {
            v.pause();
          } catch {
            // ignore
          }
        });
      } else if (pausedBySuspendRef.current) {
        pausedBySuspendRef.current = false;
        setPaused(false);
      }
    };
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      showToast('Network connection restored');
    };
    const unsubscribeTizenNet = subscribeTizenNetwork((online) => {
      if (!online) {
        setIsOffline(true);
      } else {
        setIsOffline((wasOffline) => {
          if (wasOffline) showToast('Network connection restored');
          return false;
        });
      }
    });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      unsubscribeTizenNet();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [paused, showToast]);

  // Suppress the Samsung TV screensaver during active video playback (Samsung self-check).
  useEffect(() => {
    const isPlayingVideo = (Boolean(vodPlayback) || Boolean(playingChannel)) && !paused && !isOffline;
    setTizenScreenSaver(isPlayingVideo);
    return () => setTizenScreenSaver(false);
  }, [isOffline, paused, playingChannel, vodPlayback]);

  const groupCustom = useMemo(() => {
    void groupCustomRev;
    return activePlaylist ? loadPlaylistGroupCustom(activePlaylist.id) : null;
  }, [activePlaylist, groupCustomRev]);

  const visibleLiveGroups = useMemo(() => {
    if (!groupCustom) return groups;
    return applyGroupCustomization(groups, groupCustom.hiddenLiveIds, groupCustom.liveSort, settings.groupSortDefault, groupCustom.liveOrder);
  }, [groupCustom, groups, settings.groupSortDefault]);

  const visibleVodGroups = useMemo(() => {
    if (!groupCustom) return vodGroups;
    const mov = applyGroupCustomization(
      vodGroups.filter((g) => g.kind === 'movie'),
      groupCustom.hiddenMovieIds,
      groupCustom.movieSort,
      settings.groupSortDefault,
      groupCustom.movieOrder,
    );
    const ser = applyGroupCustomization(
      vodGroups.filter((g) => g.kind === 'series'),
      groupCustom.hiddenSeriesIds,
      groupCustom.seriesSort,
      settings.groupSortDefault,
      groupCustom.seriesOrder,
    );
    return [...mov, ...ser];
  }, [groupCustom, settings.groupSortDefault, vodGroups]);

  const renamedChannels = useMemo(() => {
    if (Object.keys(channelRenames).length === 0) return channels;
    return channels.map((c) => (channelRenames[c.id] ? { ...c, name: channelRenames[c.id] } : c));
  }, [channelRenames, channels]);

  const sortedChannels = useMemo(() => {
    const hiddenLive = new Set(groupCustom?.hiddenLiveIds ?? []);
    const vis = renamedChannels.filter((c) => !hiddenLive.has(c.groupId));
    if (settings.guideSort === 'name') return [...vis].sort((a, b) => a.name.localeCompare(b.name));
    if (settings.guideSort === 'number') return [...vis].sort((a, b) => a.number - b.number);
    return vis;
  }, [groupCustom?.hiddenLiveIds, renamedChannels, settings.guideSort]);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);
  const favSet = useMemo(() => new Set(favourites), [favourites]);
  const favSorted = useMemo(() => (favSet.size === 0 ? NO_CHANNELS : sortedChannels.filter((c) => favSet.has(c.id))), [favSet, sortedChannels]);
  const channelsByGroup = useMemo(() => {
    const map = new Map<string, Channel[]>();
    for (const c of sortedChannels) {
      const list = map.get(c.groupId);
      if (list) list.push(c);
      else map.set(c.groupId, [c]);
    }
    return map;
  }, [sortedChannels]);
  const recentChannels = useMemo(() => {
    const wanted = new Set(recentIds);
    const byId = new Map(sortedChannels.filter((c) => wanted.has(c.id)).map((c) => [c.id, c]));
    return recentIds.map((id) => byId.get(id)).filter((c): c is Channel => Boolean(c));
  }, [recentIds, sortedChannels]);

  const liveGroupList: GuideGroupItem[] = useMemo(() => {
    const base: GuideGroupItem[] = [];
    if (settings.showAllGroup) base.push({ id: '__all__', name: 'All channels', count: sortedChannels.length });
    if (settings.showFavoritesGroup) base.push({ id: '__fav__', name: 'Favourites', count: favSorted.length });
    if (settings.showRecentGroup) base.push({ id: '__recent__', name: 'Recent', count: recentChannels.length });
    return [...base, ...visibleLiveGroups.map((g) => ({ id: g.id, name: g.name, count: channelsByGroup.get(g.id)?.length ?? 0 }))];
  }, [
    channelsByGroup,
    favSorted.length,
    recentChannels.length,
    settings.showAllGroup,
    settings.showFavoritesGroup,
    settings.showRecentGroup,
    sortedChannels.length,
    visibleLiveGroups,
  ]);

  const filteredChannels =
    selectedGroupId === '__all__'
      ? sortedChannels
      : selectedGroupId === '__fav__'
        ? favSorted
        : selectedGroupId === '__recent__'
          ? recentChannels
          : (channelsByGroup.get(selectedGroupId) ?? NO_CHANNELS);

  const startChannel = useCallback(
    (ch: Channel, goFullscreen: boolean, showInfo = settings.infoOnSwitch) => {
      returnToLiveRef.current = false;
      closeVodRef.current();
      if (playingChannel && playingChannel.id !== ch.id) {
        previousChannelRef.current = playingChannel;
      }
      if (selectedGroupId !== '__all__' && !filteredChannels.some((c) => c.id === ch.id)) {
        setSelectedGroupId(ch.groupId);
      }
      setPlayingChannel(ch);
      setPaused(false);
      updateSettings({ lastChannelId: ch.id });
      void saveLastChannel(ch).catch(() => {});
      setRecentIds(pushRecent(ch.id, settings.recentCount));
      if (goFullscreen) {
        setFullscreen(true);
        setOverlayMode(showInfo ? 'info' : 'none');
        setInfoBySwitch(showInfo);
        // Back from full screen returns to the guide with this channel highlighted (groups / menu closed).
        setGuideMenuLevel(0);
      }
    },
    [filteredChannels, playingChannel, selectedGroupId, settings.infoOnSwitch, settings.recentCount, updateSettings],
  );

  const saveProgress = useCallback((vod: VodPlaybackRequest, positionMs: number, durationMs: number) => {
    const entry: WatchProgress = {
      id: vod.id,
      kind: vod.kind,
      playlistId: vod.playlistId,
      title: vod.title,
      positionMs,
      durationMs,
      updatedAt: Date.now(),
      seriesId: vod.seriesId,
      season: vod.season,
      number: vod.number,
    };
    newProgressRef.current.set(entry.id, entry);
    void saveWatchProgress(entry);
  }, []);

  // Closing a video: the lists hear where it stopped, and the screen it came from is there again.
  const closeVod = () => {
    const open = vodPlaybackRef.current;
    const { positionMs, durationMs } = vodClock.now();
    if (open && !open.catchup && !open.single && positionMs > 0 && durationMs > 0) saveProgress(open, positionMs, durationMs);
    if (newProgressRef.current.size > 0) {
      const added = newProgressRef.current;
      newProgressRef.current = new Map();
      setWatchProgressMap((prev) => new Map([...prev, ...added]));
    }
    if (!vodPlaybackRef.current) return;
    setActiveChoice(null);
    setOverlayMode('none');
    setVodPlayback(null);
    if (returnToLiveRef.current) setFullscreen(true);
    returnToLiveRef.current = false;
  };
  const closeVodRef = useRef(closeVod);
  closeVodRef.current = closeVod;

  const startVod = useCallback(
    (req: VodPlaybackRequest) => {
      if (!vodPlaybackRef.current) returnToLiveRef.current = fullscreenRef.current;
      setFullscreen(false);
      setPaused(false);
      vodClock.set(req.startPositionMs ?? 0, 0);
      setNearEnd(false);
      setNextDismissed(false);
      setOverlayMode('info');
      setVodPlayback(req);
    },
    [vodClock],
  );

  /** Single stream: plays an address without a playlist. */
  const playSingle = (address: string) => {
    streams.add(address);
    const { url, ...props } = parseStreamAddress(address);
    startVod({ kind: 'movie', id: `stream:${shortHash(address)}`, playlistId: '', title: streamName(url), subtitle: 'Single stream', streamUrl: url, single: true, ...props });
  };

  const playCatchup = (channel: Channel, programme: Programme) => {
    if (!activePlaylist) return;
    const { url, altUrl } = catchupUrls(activePlaylist, channel, programme.startMs, programme.stopMs);
    const day = new Date(programme.startMs).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
    startVod({
      kind: 'movie',
      id: programme.id,
      playlistId: channel.playlistId,
      title: programme.title,
      subtitle: `Catch-up · ${channel.name} · ${day}`,
      streamUrl: url,
      headers: channel.headers,
      manifest: channel.manifest,
      catchup: { channel, startMs: programme.startMs, endMs: programme.stopMs, offsetMs: 0, skipMs: 0, altUrl, seq: 0 },
    });
  };

  // A seek outside the loaded part: the archive is asked again from that minute (it has no finer start times).
  const seekCatchup = (targetMs: number) => {
    const c = vodPlayback?.catchup;
    if (!vodPlayback || !c || !activePlaylist) return;
    const startMs = Math.max(c.startMs, Math.floor((c.startMs + targetMs) / 60_000) * 60_000);
    const { url, altUrl } = catchupUrls(activePlaylist, c.channel, startMs, c.endMs);
    const offsetMs = startMs - c.startMs;
    setPaused(false);
    setVodPlayback({ ...vodPlayback, streamUrl: url, catchup: { ...c, offsetMs, skipMs: targetMs - offsetMs, altUrl, seq: c.seq + 1 } });
  };

  const playSeriesEpisode = useCallback(
    (sr: Series, ep: Episode, allEpisodes: Episode[], startPositionMs: number) => {
      startVod({
        kind: 'episode',
        id: ep.id,
        playlistId: ep.playlistId,
        title: `S${ep.season} E${ep.number} · ${ep.title}`,
        subtitle: sr.name,
        streamUrl: ep.streamUrl,
        startPositionMs,
        seriesId: sr.id,
        season: ep.season,
        number: ep.number,
        allEpisodes,
      });
    },
    [startVod],
  );

  const nextEpisodeInfo = useMemo(() => findNextEpisode(vodPlayback), [vodPlayback]);

  const handleVodProgress = useCallback(
    (posMs: number, durMs: number) => {
      vodClock.set(posMs, durMs);
      setNearEnd(durMs > 0 && posMs > 0 && durMs - posMs <= 10_000);
      if (!vodPlayback || vodPlayback.catchup || vodPlayback.single) return;
      const now = Date.now();
      if (now - lastSavedProgressRef.current >= 4000) {
        lastSavedProgressRef.current = now;
        saveProgress(vodPlayback, posMs, durMs);
      }
    },
    [saveProgress, vodClock, vodPlayback],
  );

  const handleVodEnded = useCallback(() => {
    // Watched to the end; closing saves it.
    const { positionMs, durationMs } = vodClock.now();
    vodClock.set(durationMs || positionMs, durationMs || positionMs);
    closeVodRef.current();
  }, [vodClock]);

  const playNextEpisode = useCallback(() => {
    if (!vodPlayback || !nextEpisodeInfo) return;
    const next = nextEpisodeInfo.episode;
    startVod({
      kind: 'episode',
      id: next.id,
      playlistId: next.playlistId,
      title: `S${next.season} E${next.number} · ${next.title}`,
      subtitle: vodPlayback.subtitle,
      streamUrl: next.streamUrl,
      startPositionMs: 0,
      seriesId: vodPlayback.seriesId,
      season: next.season,
      number: next.number,
      allEpisodes: vodPlayback.allEpisodes,
    });
  }, [nextEpisodeInfo, startVod, vodPlayback]);

  const toggleFavourite = useCallback(
    (itemId: string) => {
      setFavourites((prev) => {
        const exists = prev.includes(itemId);
        const next = exists ? prev.filter((id) => id !== itemId) : [itemId, ...prev];
        saveFavourites(next);
        showToast(exists ? 'Removed from favourites' : 'Added to favourites');
        return next;
      });
    },
    [showToast],
  );

  // Long press › Remove from Continue watching: a movie forgets where it stopped; a show, all its episodes.
  const removeFromContinue = useCallback(
    (kind: 'movie' | 'series', itemId: string) => {
      const ids =
        kind === 'movie'
          ? [itemId]
          : [...watchProgressMap.values()].filter((w) => w.seriesId === itemId).map((w) => w.id);
      setWatchProgressMap((prev) => {
        const next = new Map(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      void deleteWatchProgress(ids);
      showToast('Removed from Continue watching');
    },
    [showToast, watchProgressMap],
  );

  const activeAspectKey = vodPlayback
    ? `vod/${vodPlayback.id}`
    : playingChannel
      ? `live/${playingChannel.id}`
      : '';
  const activeDisplayMode: DisplayMode =
    (activeAspectKey && settings.aspectItems[activeAspectKey]) ||
    (vodPlayback ? settings.aspectVod : settings.displayMode);

  const selectDisplayMode = useCallback(
    (mode: DisplayMode) => {
      if (!activeAspectKey) {
        updateSettings({ [vodPlayback ? 'aspectVod' : 'displayMode']: mode } as Partial<AppSettings>);
      } else {
        const nextItems = { ...settings.aspectItems, [activeAspectKey]: mode };
        updateSettings({ aspectItems: nextItems });
      }
      showToast(`Display: ${mode}`);
    },
    [activeAspectKey, settings.aspectItems, showToast, updateSettings, vodPlayback],
  );

  const applyDisplayModeToAll = useCallback(
    (mode: DisplayMode) => {
      const prefix = vodPlayback ? 'vod/' : 'live/';
      const nextItems: Record<string, DisplayMode> = {};
      for (const [k, v] of Object.entries(settings.aspectItems)) {
        if (!k.startsWith(prefix)) nextItems[k] = v;
      }
      updateSettings({
        [vodPlayback ? 'aspectVod' : 'displayMode']: mode,
        aspectItems: nextItems,
      } as Partial<AppSettings>);
      showToast(vodPlayback ? 'Display mode applied to all movies and episodes' : 'Display mode applied to all channels');
    },
    [settings.aspectItems, showToast, updateSettings, vodPlayback],
  );

  const changeAudioDelay = useCallback(
    (nextMs: number) => {
      const clamped = Math.max(-2000, Math.min(2000, nextMs));
      updateSettings({ audioDelayMs: clamped });
    },
    [updateSettings],
  );

  const handleRenameChannel = useCallback(
    (ch: Channel, newName: string) => {
      setChannelRenames(saveChannelRename(ch.id, newName));
      showToast(newName.trim() ? `Renamed to "${newName.trim()}"` : 'Channel name restored');
    },
    [showToast],
  );

  const selectVodSpeed = useCallback(
    (spd: number) => {
      setVodSpeed(spd);
      showToast(`Speed: ${spd === 1 ? 'Normal' : `${spd}×`}`);
    },
    [showToast],
  );

  const selectSleepMinutes = useCallback(
    (mins: number) => {
      setSleepMinutes(mins);
      showToast(mins === 0 ? 'Sleep timer off' : `Sleep timer: ${mins} min`);
    },
    [showToast],
  );

  const clearNumberEntry = useCallback(() => {
    if (numberTimerRef.current !== null) {
      window.clearTimeout(numberTimerRef.current);
      numberTimerRef.current = null;
    }
    numberBufferRef.current = '';
    setNumberBuffer('');
  }, []);

  const commitNumberJump = useCallback(
    (rawDigits: string) => {
      clearNumberEntry();
      const num = Number.parseInt(rawDigits, 10);
      if (!Number.isFinite(num)) return;
      const target = findChannelByNumber(num, filteredChannels, channels);
      if (target) {
        startChannel(target, true, true);
      } else {
        showToast(`No channel ${num} in this playlist`);
      }
    },
    [channels, clearNumberEntry, filteredChannels, showToast, startChannel],
  );

  const handleDigitInput = useCallback(
    (digit: number, delayMs: number) => {
      if (numberBufferRef.current.length >= 7) return;
      const next = `${numberBufferRef.current}${digit}`;
      numberBufferRef.current = next;
      setNumberBuffer(next);
      if (numberTimerRef.current !== null) window.clearTimeout(numberTimerRef.current);
      numberTimerRef.current = window.setTimeout(() => {
        commitNumberJump(next);
      }, delayMs);
    },
    [commitNumberJump],
  );

  // OK after typing a channel number jumps to it at once (before the highlighted row or player sees the OK).
  useEffect(() => {
    const onCapture = (e: KeyboardEvent) => {
      if (!isOkKey(e) || !numberBufferRef.current || e.repeat) return;
      if (!((fullscreen && !vodPlayback) || isGuideActive)) return;
      e.preventDefault();
      e.stopPropagation();
      commitNumberJump(numberBufferRef.current);
    };
    window.addEventListener('keydown', onCapture, true);
    return () => window.removeEventListener('keydown', onCapture, true);
  }, [commitNumberJump, fullscreen, isGuideActive, vodPlayback]);

  const zapChannel = useCallback(
    (delta: number) => {
      lastZapRef.current = Date.now();
      const list = filteredChannels.length > 0 ? filteredChannels : channels;
      if (list.length === 0) return;
      const curIdx = list.findIndex((c) => c.id === playingChannel?.id);
      const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
      const nextCh = list[nextIdx];
      startChannel(nextCh, fullscreen, fullscreen);
    },
    [channels, filteredChannels, fullscreen, playingChannel?.id, startChannel],
  );

  // The information shown by a channel change does not take the keys at once: pressing Up again goes to the next channel.
  useEffect(() => {
    if (!fullscreen || vodPlayback || overlayMode !== 'info' || !infoBySwitch || activeChoice) return;
    const onCapture = (e: KeyboardEvent) => {
      if ((e.keyCode !== 38 && e.keyCode !== 40) || Date.now() - lastZapRef.current > ZAP_AGAIN_MS) return;
      e.preventDefault();
      e.stopPropagation();
      zapChannel(e.keyCode === 38 ? 1 : -1);
    };
    window.addEventListener('keydown', onCapture, true);
    return () => window.removeEventListener('keydown', onCapture, true);
  }, [activeChoice, fullscreen, infoBySwitch, overlayMode, vodPlayback, zapChannel]);

  const nextBubbleVisible = Boolean(
    vodPlayback &&
      settings.showNextEpisodePrompt &&
      !nextDismissed &&
      nextEpisodeInfo &&
      nearEnd,
  );

  // Global Samsung Tizen TV Remote & Keyboard navigation handler.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const digit = mapDigitKey(e);
      const action = mapRemoteKey(e);
      const imeDone = isImeDoneKey(e);
      const imeCancel = isImeCancelKey(e);
      if (digit === null && action === 'NONE' && !imeDone && !imeCancel) return;

      // Samsung Exit key: leave the app at once, from every screen, even while typing (Samsung requirement).
      if (action === 'EXIT') {
        e.preventDefault();
        closeTizenApp();
        return;
      }

      if (isEditingInput(e.target)) {
        // Samsung on-screen keyboard Done / Cancel, Return (10009) and Esc leave the text box (Backspace deletes).
        if (imeDone || imeCancel || (action === 'BACK' && e.keyCode !== 8)) {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        } else if (action === 'UP' || action === 'DOWN') {
          e.preventDefault();
          moveSpatialFocus(action);
        }
        return;
      }

      if (showExitConfirm) {
        if (action === 'BACK') {
          e.preventDefault();
          setShowExitConfirm(false);
          return;
        }
        if (action === 'LEFT' || action === 'RIGHT' || action === 'UP' || action === 'DOWN') {
          e.preventDefault();
          moveSpatialFocus(action, document.querySelector<HTMLElement>('[data-modal-scope="exit-confirm"]'));
        }
        return;
      }

      if (showAddPlaylist) {
        if (action === 'BACK') {
          e.preventDefault();
          if (playlists.length > 0) setShowAddPlaylist(false);
          else handleBackAtMenu();
          return;
        }
        if (action === 'LEFT' || action === 'RIGHT' || action === 'UP' || action === 'DOWN') {
          e.preventDefault();
          moveSpatialFocus(action, document.querySelector<HTMLElement>('[data-modal-scope="add-playlist"]'));
        }
        return;
      }

      // Catch-up list (its own keys are handled in the panel; this is for when nothing in it has the highlight).
      if (catchupOpen && !isPlayerFullscreen && !settingsOpen) {
        e.preventDefault();
        if (action === 'BACK') setCatchupChannel(null);
        else if (action === 'LEFT' || action === 'RIGHT' || action === 'UP' || action === 'DOWN') {
          moveSpatialFocus(action, document.querySelector<HTMLElement>('[data-modal-scope="catch-up"]'));
        } else if (action === 'OK' && !e.repeat && document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
        return;
      }

      if (settingsOpen) {
        if (action === 'BACK') {
          e.preventDefault();
          setSection(underlay);
          return;
        }
        if (action === 'LEFT' || action === 'RIGHT' || action === 'UP' || action === 'DOWN') {
          e.preventDefault();
          moveSpatialFocus(action, document.querySelector<HTMLElement>('aside[aria-label="Settings panel"]'));
        }
        return;
      }

      if (e.keyCode === 449 || e.keyCode === 173) {
        setMuted((m) => !m);
      }

      // Direct channel number input in Fullscreen Live TV (1.6s settle) & TV Guide (1.4s settle) — exact Android TV.
      if (digit !== null && !playerLocked && ((fullscreen && !vodPlayback) || isGuideActive)) {
        e.preventDefault();
        handleDigitInput(digit, fullscreen ? 1600 : 1400);
        return;
      }
      if (action === 'NONE') return;

      // Locked controls mode in Fullscreen: ignore everything except Back / Info / OK (shows Unlock pill).
      if (isPlayerFullscreen && playerLocked) {
        e.preventDefault();
        setLockNoticeVisible(true);
        return;
      }

      if (isPlayerFullscreen && action === 'OK') {
        if (okHoldTriggeredRef.current) {
          e.preventDefault();
          return;
        }
        if (e.repeat) {
          if (overlayMode !== 'options' && overlayMode !== 'channels' && !activeChoice && !numberBufferRef.current) {
            if (okHoldTimerRef.current !== null) {
              window.clearTimeout(okHoldTimerRef.current);
              okHoldTimerRef.current = null;
            }
            okHoldTriggeredRef.current = true;
            setActiveChoice(null);
            setOverlayMode('options');
            e.preventDefault();
            return;
          }
        } else if (overlayMode !== 'options' && overlayMode !== 'channels' && !activeChoice && !numberBufferRef.current) {
          okHoldTriggeredRef.current = false;
          okDownAtRef.current = e.timeStamp;
          if (okHoldTimerRef.current !== null) window.clearTimeout(okHoldTimerRef.current);
          okHoldTimerRef.current = window.setTimeout(() => {
            okHoldTimerRef.current = null;
            okHoldTriggeredRef.current = true;
            setActiveChoice(null);
            setOverlayMode('options');
          }, LONG_PRESS_MS);
          if (overlayMode === 'none') {
            e.preventDefault();
            return;
          }
          if (document.activeElement instanceof HTMLButtonElement) {
            okButtonRef.current = document.activeElement;
            bumpOverlayTimer();
            e.preventDefault();
            return;
          }
        }
      }

      // VOD Fullscreen Controls
      if (vodPlayback) {
        bumpOverlayTimer();
        if (action === 'BACK') {
          e.preventDefault();
          if (activeChoice) {
            setActiveChoice(null);
          } else if (overlayMode !== 'none') {
            setOverlayMode('none');
          } else if (nextBubbleVisible) {
            setNextDismissed(true);
          } else {
            closeVodRef.current();
          }
          return;
        }
        if (action === 'INFO') {
          e.preventDefault();
          setActiveChoice(null);
          setOverlayMode((cur) => (cur === 'info' ? 'none' : 'info'));
          return;
        }
        if (action === 'MENU') {
          e.preventDefault();
          setActiveChoice(null);
          setOverlayMode((cur) => (cur === 'options' ? 'none' : 'options'));
          return;
        }
        if (overlayMode === 'none' && (action === 'LEFT' || action === 'RIGHT')) {
          e.preventDefault();
          const skipMs = Math.max(5, settings.vodSkipSecs) * 1000;
          playerCtrlRef.current?.seekBy(action === 'RIGHT' ? skipMs : -skipMs);
          return;
        }
        if (action === 'PLAY_PAUSE') {
          e.preventDefault();
          setPaused((p) => !p);
          return;
        }
        // Samsung remotes with separate Play / Pause / Fast-forward / Rewind keys.
        if (action === 'PLAY') {
          e.preventDefault();
          setPaused(false);
          return;
        }
        if (action === 'PAUSE') {
          e.preventDefault();
          setPaused(true);
          return;
        }
        if (action === 'FF' || action === 'RW') {
          e.preventDefault();
          const skipMs = Math.max(5, settings.vodSkipSecs) * 1000;
          playerCtrlRef.current?.seekBy(action === 'FF' ? skipMs : -skipMs);
          return;
        }
        if (action === 'STOP') {
          e.preventDefault();
          closeVodRef.current();
          return;
        }
        if (action === 'UP' || action === 'DOWN' || action === 'LEFT' || action === 'RIGHT') {
          e.preventDefault();
          moveSpatialFocus(action);
        }
        return;
      }

      // Live TV Fullscreen Controls (matching RemoteMap.playerDefault in Android TV)
      if (fullscreen) {
        bumpOverlayTimer();
        if (action === 'BACK') {
          e.preventDefault();
          if (numberBufferRef.current) {
            clearNumberEntry();
          } else if (activeChoice) {
            setActiveChoice(null);
          } else if (overlayMode !== 'none') {
            setOverlayMode('none');
          } else {
            setFullscreen(false);
            if (shownSection === 'search' && !settings.searchStay) {
              setUnderlay('live');
              setSection('live');
            }
          }
          return;
        }
        if (action === 'LEFT' && overlayMode === 'none') {
          e.preventDefault();
          setOverlayMode('channels');
          return;
        }
        if (action === 'RIGHT' && overlayMode === 'none') {
          e.preventDefault();
          const prev = previousChannelRef.current;
          if (prev && prev.id !== playingChannel?.id) {
            startChannel(prev, true, true);
          } else {
            showToast('No previous channel');
          }
          return;
        }
        if (action === 'INFO') {
          e.preventDefault();
          setActiveChoice(null);
          setOverlayMode((cur) => (cur === 'info' ? 'none' : 'info'));
          return;
        }
        if (action === 'MENU') {
          e.preventDefault();
          setActiveChoice(null);
          setOverlayMode((cur) => (cur === 'options' ? 'none' : 'options'));
          return;
        }
        if (action === 'CH_UP' || (overlayMode === 'none' && action === 'UP')) {
          e.preventDefault();
          zapChannel(1);
          return;
        }
        if (action === 'CH_DOWN' || (overlayMode === 'none' && action === 'DOWN')) {
          e.preventDefault();
          zapChannel(-1);
          return;
        }
        if (action === 'PLAY_PAUSE') {
          e.preventDefault();
          setPaused((p) => !p);
          return;
        }
        if (action === 'PLAY') {
          e.preventDefault();
          setPaused(false);
          return;
        }
        if (action === 'PAUSE') {
          e.preventDefault();
          setPaused(true);
          return;
        }
        if (action === 'STOP') {
          e.preventDefault();
          setActiveChoice(null);
          setFullscreen(false);
          return;
        }
        if (action === 'UP' || action === 'DOWN' || action === 'LEFT' || action === 'RIGHT') {
          e.preventDefault();
          moveSpatialFocus(action);
        }
        return;
      }

      // Details view Back
      if (detailView && action === 'BACK') {
        e.preventDefault();
        setDetailView(null);
        return;
      }

      // Guide view navigation (handled locally by TvGuideScreen when menuLevel == 0/1)
      if (isGuideActive) {
        if (action === 'BACK') {
          e.preventDefault();
          if (numberBufferRef.current) clearNumberEntry();
          else if (guideMenuLevel < 2) setGuideMenuLevel((m) => (m === 0 ? 1 : 2));
          else handleBackAtMenu();
          return;
        }
        if (action === 'OK' && numberBufferRef.current) {
          e.preventDefault();
          commitNumberJump(numberBufferRef.current);
          return;
        }
        if (action === 'CH_UP') {
          e.preventDefault();
          zapChannel(1);
          return;
        }
        if (action === 'CH_DOWN') {
          e.preventDefault();
          zapChannel(-1);
          return;
        }
        if (action === 'UP' || action === 'DOWN' || action === 'LEFT' || action === 'RIGHT') {
          e.preventDefault();
          moveSpatialFocus(action);
        }
        return;
      }

      // Outside Guide: Back moves to left TvRail; Back on TvRail arms/exits app.
      if (action === 'BACK') {
        e.preventDefault();
        if (playlists.length === 0) {
          setShowAddPlaylist(true);
        } else if (railHasFocusRef.current) {
          handleBackAtMenu();
        } else {
          const btn = navRailRef.current?.querySelector<HTMLElement>(`[data-nav-id="${shownSection}"]`);
          btn?.focus();
        }
        return;
      }
      if (action === 'UP' || action === 'DOWN' || action === 'LEFT' || action === 'RIGHT') {
        e.preventDefault();
        moveSpatialFocus(action);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (mapRemoteKey(e) !== 'OK') return;
      const downAt = okDownAtRef.current;
      okDownAtRef.current = null;
      const button = okButtonRef.current;
      okButtonRef.current = null;
      if (okHoldTimerRef.current !== null) {
        window.clearTimeout(okHoldTimerRef.current);
        okHoldTimerRef.current = null;
      }
      if (!isPlayerFullscreen) return;
      if (okHoldTriggeredRef.current) {
        okHoldTriggeredRef.current = false;
        e.preventDefault();
        return;
      }
      if (playerLocked) {
        e.preventDefault();
        setLockNoticeVisible(true);
        return;
      }
      if (numberBufferRef.current) {
        e.preventDefault();
        commitNumberJump(numberBufferRef.current);
        return;
      }
      // Held long enough, but the busy TV had no time for the timer yet.
      if (downAt !== null && e.timeStamp - downAt >= LONG_PRESS_MS) {
        e.preventDefault();
        setActiveChoice(null);
        setOverlayMode('options');
        return;
      }
      if (button) {
        e.preventDefault();
        if (button === document.activeElement) button.click();
        return;
      }
      if (overlayMode === 'none') {
        e.preventDefault();
        if (vodPlayback && nextBubbleVisible) {
          playNextEpisode();
        } else {
          setOverlayMode('info');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (okHoldTimerRef.current !== null) {
        window.clearTimeout(okHoldTimerRef.current);
        okHoldTimerRef.current = null;
      }
    };
  }, [
    activeChoice,
    bumpOverlayTimer,
    catchupOpen,
    clearNumberEntry,
    commitNumberJump,
    detailView,
    fullscreen,
    guideMenuLevel,
    handleBackAtMenu,
    handleDigitInput,
    isGuideActive,
    isPlayerFullscreen,
    nextBubbleVisible,
    overlayMode,
    playerLocked,
    playNextEpisode,
    playingChannel?.id,
    playlists.length,
    settings.searchStay,
    settings.vodSkipSecs,
    settingsOpen,
    showAddPlaylist,
    showExitConfirm,
    shownSection,
    showToast,
    startChannel,
    underlay,
    vodPlayback,
    zapChannel,
  ]);

  const favChannels = useMemo(() => (favSet.size === 0 ? [] : renamedChannels.filter((c) => favSet.has(c.id))), [renamedChannels, favSet]);
  const favMovies = useMemo(() => (favSet.size === 0 ? [] : movies.filter((m) => favSet.has(m.id))), [favSet, movies]);
  const favSeries = useMemo(() => (favSet.size === 0 ? [] : series.filter((s) => favSet.has(s.id))), [favSet, series]);

  const numberMatchChannel = useMemo(() => {
    if (!numberBuffer) return null;
    const parsed = Number.parseInt(numberBuffer, 10);
    return findChannelByNumber(parsed, filteredChannels, channels);
  }, [channels, filteredChannels, numberBuffer]);

  const handleRefreshPlaylist = async (pl: Playlist, background = false) => {
    if (syncingRef.current) {
      if (!background) showToast('A playlist is being updated. Try again when it is done.');
      return;
    }
    syncingRef.current = true;
    setSyncingId(pl.id);
    try {
      const synced = await syncPlaylist({
        id: pl.id,
        name: pl.name,
        kind: pl.kind,
        serverUrl: pl.serverUrl,
        username: pl.username,
        password: pl.password,
        mac: pl.mac,
        preferredFormat: pl.preferredFormat,
        includeLive: pl.includeLive,
        includeVod: pl.includeVod,
        customEpgUrl: pl.customEpgUrl,
      });
      const incomplete = Object.keys(synced.failed ?? {}).length > 0;
      const saved = incomplete || pl.kind === 'm3u' ? await getPlaylistContent(pl.id) : null;
      const { result: whole, kept } = incomplete && saved ? keepSaved(synced, saved) : { result: synced, kept: [] };
      const result = pl.kind === 'm3u' && saved ? await keepIds(whole, saved) : whole;
      // Deleted while it was updating: it stays deleted.
      if (!(await getPlaylists()).some((p) => p.id === pl.id)) return;
      await savePlaylistData(
        {
          ...result.playlist,
          updateIntervalHours: pl.updateIntervalHours,
          updateOnStart: pl.updateOnStart,
          disabled: pl.disabled,
        },
        result.groups,
        result.channels,
        result.vodGroups,
        result.movies,
        result.series,
      );
      // Updating another playlist does not switch to it, and the screen stays where it is.
      if (activeIdRef.current === pl.id || activeIdRef.current === null) await loadAll(pl.id, true, result);
      else setPlaylists(await getPlaylists());
      showToast(
        `${background ? `${pl.name} updated: ` : 'Loaded '}${result.channels.length} channels · ${result.movies.length} movies · ${result.series.length} shows${kept.length > 0 ? ` · the server did not send the ${kept.join(' and ')}, the saved ones were kept` : ''}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Playlist refresh failed';
      showToast(background ? `Playlist update failed: ${msg}` : msg);
    } finally {
      syncingRef.current = false;
      setSyncingId(null);
    }
  };

  const handleRenamePlaylist = async (plId: string, name: string) => {
    const target = playlists.find((p) => p.id === plId);
    if (!target) return;
    const updated = { ...target, name };
    await updatePlaylistRecord(updated);
    setPlaylists((prev) => prev.map((p) => (p.id === plId ? updated : p)));
    showToast(`Renamed to "${name}"`);
  };

  const handleUpdatePlaylistOptions = async (pl: Playlist, patch: Partial<Playlist>, resync = false) => {
    const updated: Playlist = { ...pl, ...patch };
    if (resync && ['serverUrl', 'username', 'password', 'mac'].some((k) => k in patch)) {
      // A wrong new address must not replace the one that works: it is saved with the lists it brings.
      await handleRefreshPlaylist(updated);
      return;
    }
    await updatePlaylistRecord(updated);
    setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? updated : p)));
    if (patch.preferredFormat && !resync) {
      await rewritePlaylistChannelUrls(pl.id, patch.preferredFormat);
      if (activePlaylist?.id === pl.id) await loadAll(pl.id);
    }
    if (resync) {
      await handleRefreshPlaylist(updated);
    } else if (patch.customEpgUrl !== undefined && activePlaylist?.id === pl.id) {
      void runEpgSync(updated, channels, true);
    } else {
      showToast('Playlist settings updated');
    }
  };

  const handleRefreshAllPlaylists = async () => {
    for (const pl of playlists.filter((p) => !p.disabled)) {
      await handleRefreshPlaylist(pl);
    }
  };

  const handleClearEpg = async () => {
    if (!activePlaylist) return;
    await saveProgrammes(activePlaylist.id, []);
    setProgrammes([]);
    showToast('TV guide cleared');
  };

  const handleDeletePlaylist = async (plId: string) => {
    const active = activeIdRef.current;
    await deletePlaylist(plId);
    setFavourites(loadFavourites());
    setRecentIds(loadRecent());
    setChannelRenames(loadChannelRenames());
    setSettings(loadSettings());
    if (previousChannelRef.current?.playlistId === plId) previousChannelRef.current = null;
    await loadAll(active === plId ? null : active, active !== plId);
    showToast('Playlist removed');
  };

  const activeEpg = playingChannel ? epgMap.get(guideKey(playingChannel)) : undefined;
  // Favourite in the player: a recording means its channel, an episode its show.
  const activeVodId = vodPlayback?.catchup?.channel.id ?? vodPlayback?.seriesId ?? vodPlayback?.id ?? '';

  const playPast = (channel: Channel, programme: Programme) => {
    setOverlayMode('none');
    playCatchup(channel, programme);
  };
  const openCatchup = (channel: Channel) => {
    setActiveChoice(null);
    setOverlayMode('none');
    setFullscreen(false);
    setUnderlay('live');
    setSection('live');
    setCatchupChannel(channel);
  };
  const guidePrefs = useMemo(
    () => ({
      showPreview: settings.guideShowPreview,
      namesEditor: settings.guideNamesEditor,
      showNumbers: settings.guideShowNumbers,
      showNames: settings.guideShowNames,
      twoLineNames: settings.guideTwoLineNames,
      highlightChannel: settings.guideHighlightChannel,
      twoLineTitles: settings.guideTwoLineTitles,
      highlightNow: settings.guideHighlightNow,
      progressOnly: settings.guideProgressOnly,
      dimPast: settings.guideDimPast,
      showNowLine: settings.guideShowNowLine,
    }),
    [settings],
  );

  // Back from the player or a details page: the highlight is on the item it was opened from. And nothing highlighted
  // (an empty page): the menu item of the page, so the remote always has a place.
  const browsing = !isPlayerFullscreen && shownSection !== 'live' && !settingsOpen && !showAddPlaylist;
  useEffect(() => {
    if (!browsing) return;
    const lost = () => !document.activeElement || document.activeElement === document.body;
    const back = window.setTimeout(() => {
      const el = detailView ? detailFocusRef.current : sectionFocusRef.current;
      if (lost() && el?.isConnected) el.focus();
    }, 60);
    const menu = window.setTimeout(() => {
      if (lost()) navRailRef.current?.querySelector<HTMLElement>(`[data-nav-id="${shownSection}"]`)?.focus();
    }, 420);
    return () => {
      window.clearTimeout(back);
      window.clearTimeout(menu);
    };
  }, [browsing, detailView, shownSection]);

  // Single player visibility: shown in top-left Guide preview (when enabled) OR fullscreen Live/VOD.
  const showSinglePlayer =
    Boolean(vodPlayback) || fullscreen || (isGuideActive && settings.guideShowPreview && previewRect !== null && playingChannel !== null);
  const guideShiftPx =
    guideMenuLevel === 2 ? TV_RAIL_EXPANDED + 224 : guideMenuLevel === 1 ? 224 : 0;

  return (
    <div style={{ width: '100%', height: '100%', background: avPlayActive ? 'transparent' : 'var(--bg)', color: 'var(--text)', position: 'relative' }}>
      {/* Fullscreen TiviMate-Style TV Guide (TV Section) */}
      {!isPlayerFullscreen && !detailView && shownSection === 'live' && (
        <TvGuideScreen
          active={!settingsOpen && !showAddPlaylist && !showExitConfirm && !catchupOpen}
          avPlayActive={avPlayActive}
          playlist={activePlaylist}
          groups={liveGroupList}
          selectedGroupId={selectedGroupId}
          channels={filteredChannels}
          guide={guide}
          epgMap={epgMap}
          favourites={favourites}
          playingChannel={playingChannel}
          menuLevel={guideMenuLevel}
          resolution={resolution}
          prefs={guidePrefs}
          previewSlotRef={previewSlotRef}
          onMenuLevelChange={setGuideMenuLevel}
          onSelectGroup={setSelectedGroupId}
          onSelectSection={selectSection}
          onPreviewChannel={(ch) => startChannel(ch, false)}
          onOpenFullscreen={(ch) => startChannel(ch, true)}
          onToggleFavourite={toggleFavourite}
          onRenameChannel={handleRenameChannel}
          onOpenCatchup={setCatchupChannel}
          onPlayPast={playPast}
          onBackAtMenu={handleBackAtMenu}
          onOpenAddPlaylist={() => setShowAddPlaylist(true)}
        />
      )}

      {/* Catch-up: the channel's past programmes (over the guide; stays loaded while one plays) */}
      {catchupOpen && catchupChannel && activePlaylist && (
        <CatchupPanel
          key={catchupChannel.id}
          playlist={activePlaylist}
          channel={catchupChannel}
          guide={guide}
          hidden={isPlayerFullscreen}
          onPlay={(p) => playCatchup(catchupChannel, p)}
          onClose={() => setCatchupChannel(null)}
        />
      )}

      {/* Non-Guide Sections with Collapsible Left TvRail. They stay as they are behind the player and details pages, so
          Back returns to the same group, place and item. */}
      {shownSection !== 'live' && (
        <div style={{ display: isPlayerFullscreen ? 'none' : 'flex', width: '100%', height: '100%' }}>
          <Frozen frozen={isPlayerFullscreen}>
            <TvRail
              selected={section}
              syncing={epgSyncing}
              railRef={navRailRef}
              onSelect={selectSection}
              onHasFocus={(f) => {
                railHasFocusRef.current = f;
              }}
              onRight={() => {
                moveSpatialFocus('RIGHT');
              }}
            />

            <main style={{ flex: 1, minWidth: 0, height: '100%', overflow: 'hidden' }}>
              <div
                style={{ height: '100%', display: detailView ? 'none' : 'block' }}
                onFocusCapture={(e) => {
                  sectionFocusRef.current = e.target as HTMLElement;
                }}
              >
                <Frozen frozen={detailView !== null}>
                {shownSection === 'movies' && (
                  <VodBrowse
                    mode="movie"
                    playlist={activePlaylist}
                    groups={visibleVodGroups}
                    movies={movies}
                    series={series}
                    favourites={favourites}
                    progressMap={watchProgressMap}
                    onOpenMovie={(movie) => setDetailView({ kind: 'movie', movie })}
                    onOpenSeries={(sr) => setDetailView({ kind: 'series', series: sr })}
                    onToggleFavourite={toggleFavourite}
                    onRemoveContinue={removeFromContinue}
                    onReturnToRail={() => {
                      const btn = navRailRef.current?.querySelector<HTMLElement>('[data-nav-id="movies"]');
                      btn?.focus();
                    }}
                  />
                )}
    
                {shownSection === 'shows' && (
                  <VodBrowse
                    mode="series"
                    playlist={activePlaylist}
                    groups={visibleVodGroups}
                    movies={movies}
                    series={series}
                    favourites={favourites}
                    progressMap={watchProgressMap}
                    onOpenMovie={(movie) => setDetailView({ kind: 'movie', movie })}
                    onOpenSeries={(sr) => setDetailView({ kind: 'series', series: sr })}
                    onToggleFavourite={toggleFavourite}
                    onRemoveContinue={removeFromContinue}
                    onReturnToRail={() => {
                      const btn = navRailRef.current?.querySelector<HTMLElement>('[data-nav-id="shows"]');
                      btn?.focus();
                    }}
                  />
                )}
    
                {shownSection === 'search' && (
                  <TvSearchScreen
                    query={searchQuery}
                    channels={sortedChannels}
                    movies={movies}
                    series={series}
                    favourites={favourites}
                    showHistory={settings.searchShowHistory}
                    favoritesFirst={settings.searchFavoritesFirst}
                    onQueryChange={setSearchQuery}
                    onPlayChannel={(ch) => startChannel(ch, true)}
                    onOpenMovie={(movie) => setDetailView({ kind: 'movie', movie })}
                    onOpenSeries={(sr) => setDetailView({ kind: 'series', series: sr })}
                    onToggleFavourite={toggleFavourite}
                  />
                )}
    
                {shownSection === 'mylist' && (
                  <TvMyListScreen
                    channels={favChannels}
                    movies={favMovies}
                    series={favSeries}
                    onPlayChannel={(ch) => startChannel(ch, true)}
                    onOpenMovie={(movie) => setDetailView({ kind: 'movie', movie })}
                    onOpenSeries={(sr) => setDetailView({ kind: 'series', series: sr })}
                    onToggleFavourite={toggleFavourite}
                  />
                )}

                {shownSection === 'stream' && (
                  <TvSingleStreamScreen
                    history={streams.list}
                    showHistory={settings.streamHistory}
                    onPlay={playSingle}
                    onRemove={streams.remove}
                    onClear={streams.clear}
                  />
                )}
                </Frozen>
              </div>

              {detailView && activePlaylist && (
                <div
                  key={detailView.kind === 'movie' ? detailView.movie.id : detailView.series.id}
                  style={{ height: '100%' }}
                  onFocusCapture={(e) => {
                    detailFocusRef.current = e.target as HTMLElement;
                  }}
                >
                  {detailView.kind === 'movie' ? (
                    <MovieDetailsScreen
                      playlist={activePlaylist}
                      movie={detailView.movie}
                      favourite={favSet.has(detailView.movie.id)}
                      progress={watchProgressMap.get(detailView.movie.id)}
                      onToggleFavourite={() => toggleFavourite(detailView.movie.id)}
                      onPlay={startVod}
                    />
                  ) : (
                    <SeriesDetailsScreen
                      playlist={activePlaylist}
                      series={detailView.series}
                      favourite={favSet.has(detailView.series.id)}
                      progressMap={watchProgressMap}
                      onToggleFavourite={() => toggleFavourite(detailView.series.id)}
                      onPlayEpisode={(ep, allEps, startMs) => playSeriesEpisode(detailView.series, ep, allEps, startMs)}
                    />
                  )}
                </div>
              )}
            </main>
          </Frozen>
        </div>
      )}

      {/* Single Persistent Player Instance (Seamless Preview in Guide <-> Full Screen Handoff with 0 Reload!) */}
      {showSinglePlayer && (
        <div
          style={{
            position: 'fixed',
            zIndex: isPlayerFullscreen ? 30 : 20,
            left: isPlayerFullscreen ? 0 : (previewRect?.left ?? 20),
            top: isPlayerFullscreen ? 0 : (previewRect?.top ?? 14),
            width: isPlayerFullscreen ? '100%' : (previewRect?.width ?? 360),
            height: isPlayerFullscreen ? '100%' : (previewRect?.height ?? 202),
            transform: isPlayerFullscreen ? 'translateX(0px)' : `translateX(${guideShiftPx}px)`,
            transition: 'transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)',
            pointerEvents: isPlayerFullscreen ? 'auto' : 'none',
            borderRadius: isPlayerFullscreen ? 0 : 10,
            overflow: 'hidden',
            background: avPlayActive ? 'transparent' : '#000',
          }}
        >
          <LiveVideoPlayer
            channel={vodPlayback ? null : isPlayerFullscreen || isGuideActive ? playingChannel : null}
            vod={vodPlayback}
            displayMode={activeDisplayMode}
            fullscreen={isPlayerFullscreen}
            muted={muted || introShowing}
            // Samsung AVPlay cannot be muted by the app: the last channel waits (opened, ready) until the start
            // animation ends, then starts at once.
            paused={paused || introShowing}
            speed={vodSpeed}
            bufferSize={settings.bufferSize}
            reloadKey={reloadKey}
            showBuffer={activeChoice === 'stream_options'}
            controlRef={playerCtrlRef}
            onResolution={setResolution}
            onTracksChange={setPlayerTracks}
            onVodProgress={handleVodProgress}
            onVodEnded={handleVodEnded}
            userAgent={settings.userAgent}
            onAvPlayActiveChange={setAvPlayActive}
            onCatchupSeek={seekCatchup}
          />
        </div>
      )}

      {/* Locked Player Controls Unlock Pill (tap / OK while locked reveals Unlock pill) */}
      {isPlayerFullscreen && playerLocked && (
        <div
          style={{
            position: 'fixed',
            top: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 65,
            opacity: lockNoticeVisible ? 1 : 0.72,
            transition: 'opacity 180ms ease',
          }}
        >
          <button
            type="button"
            onClick={() => {
              setPlayerLocked(false);
              setLockNoticeVisible(false);
              showToast('Controls unlocked');
            }}
            className="tv-focusable tv-pill-focus"
            style={{
              background: 'rgba(26, 25, 30, 0.92)',
              border: '1.5px solid var(--primary)',
              borderRadius: 999,
              padding: '9px 20px',
              fontSize: 14,
              fontWeight: 600,
              color: '#fff',
            }}
          >
            Locked · Click to Unlock
          </button>
        </div>
      )}

      {/* Fullscreen Overlays */}
      {isPlayerFullscreen && !playerLocked && !settingsOpen && vodPlayback && (
        <VodPlayerOverlay
          vod={vodPlayback}
          mode={overlayMode}
          clock={vodClock}
          skipSecs={settings.vodSkipSecs}
          paused={paused}
          speed={vodSpeed}
          displayMode={activeDisplayMode}
          avPlay={avPlayActive}
          audioDelayMs={settings.audioDelayMs}
          sleepMinutes={sleepMinutes}
          favourite={vodPlayback.single ? null : favSet.has(activeVodId)}
          menuHidden={settings.menuHidden}
          infoShowClock={settings.infoShowClock}
          infoMedia={settings.infoMedia}
          resolution={resolution}
          tracks={playerTracks}
          activeChoice={activeChoice}
          nextEpisodeLabel={nextEpisodeInfo?.label ?? null}
          nextBubbleVisible={nextBubbleVisible}
          onModeChange={(next) => {
            setActiveChoice(null);
            setOverlayMode(next);
          }}
          onActiveChoiceChange={setActiveChoice}
          onBack={() => closeVodRef.current()}
          onTogglePause={() => setPaused((p) => !p)}
          onSeekBy={(delta) => playerCtrlRef.current?.seekBy(delta)}
          onSelectVideoLevel={(idx) => {
            playerCtrlRef.current?.setVideoLevel(idx);
            showToast('Video quality updated');
          }}
          onSelectAudioTrack={(idx) => {
            playerCtrlRef.current?.setAudioTrack(idx);
            showToast('Audio track switched');
          }}
          onSelectSubtitleTrack={(idx) => {
            playerCtrlRef.current?.setSubtitleTrack(idx);
            showToast(idx < 0 ? 'Subtitles off' : 'Subtitles updated');
          }}
          onChangeAudioDelay={changeAudioDelay}
          onSelectSpeed={selectVodSpeed}
          onSelectDisplayMode={selectDisplayMode}
          onApplyDisplayModeToAll={applyDisplayModeToAll}
          onSelectSleepMinutes={selectSleepMinutes}
          onLockControls={() => {
            setActiveChoice(null);
            setOverlayMode('none');
            setPlayerLocked(true);
            setLockNoticeVisible(true);
          }}
          onToggleFavourite={() => toggleFavourite(activeVodId)}
          onReload={() => setReloadKey((k) => k + 1)}
          onOpenSettings={() => {
            setActiveChoice(null);
            setOverlayMode('none');
            setUnderlay(shownSection);
            setSection('settings');
          }}
          onPlayNextEpisode={playNextEpisode}
          onDismissNextBubble={() => setNextDismissed(true)}
          onInteraction={bumpOverlayTimer}
        />
      )}

      {isPlayerFullscreen && !playerLocked && !settingsOpen && !vodPlayback && playingChannel && (
        <PlayerOverlay
          mode={overlayMode}
          channel={playingChannel}
          channels={filteredChannels}
          groups={liveGroupList}
          selectedGroupId={selectedGroupId}
          guide={guide}
          epgMap={epgMap}
          playlistName={activePlaylist?.name ?? ''}
          groupName={groupMap.get(playingChannel.groupId) ?? 'Live TV'}
          epg={activeEpg}
          resolution={resolution}
          tracks={playerTracks}
          activeChoice={activeChoice}
          displayMode={activeDisplayMode}
          avPlay={avPlayActive}
          audioDelayMs={settings.audioDelayMs}
          sleepMinutes={sleepMinutes}
          favourite={favSet.has(playingChannel.id)}
          paused={paused}
          menuHidden={settings.menuHidden}
          infoCard={settings.infoCard}
          infoGroup={settings.infoGroup}
          infoShowClock={settings.infoShowClock}
          infoProgramText={settings.infoProgramText && (!settings.infoTextOnSwitchOnly || infoBySwitch)}
          infoShowNext={settings.infoShowNext}
          infoMedia={settings.infoMedia}
          listShowPrograms={settings.listShowPrograms}
          listAutoplay={settings.listAutoplay}
          listStay={settings.listStay}
          onModeChange={(next) => {
            setActiveChoice(null);
            setOverlayMode(next);
          }}
          onActiveChoiceChange={setActiveChoice}
          onSelectGroup={setSelectedGroupId}
          onSelectChannel={(ch) => startChannel(ch, true)}
          onOpenCatchup={openCatchup}
          onPlayPast={playPast}
          onSelectSection={(sec) => {
            setActiveChoice(null);
            setOverlayMode('none');
            setFullscreen(false);
            selectSection(sec);
          }}
          onSelectVideoLevel={(idx) => {
            playerCtrlRef.current?.setVideoLevel(idx);
            showToast('Video quality updated');
          }}
          onSelectAudioTrack={(idx) => {
            playerCtrlRef.current?.setAudioTrack(idx);
            showToast('Audio track switched');
          }}
          onSelectSubtitleTrack={(idx) => {
            playerCtrlRef.current?.setSubtitleTrack(idx);
            showToast(idx < 0 ? 'Subtitles off' : 'Subtitles updated');
          }}
          onChangeAudioDelay={changeAudioDelay}
          onSelectDisplayMode={selectDisplayMode}
          onApplyDisplayModeToAll={applyDisplayModeToAll}
          onSelectSleepMinutes={selectSleepMinutes}
          onToggleFavourite={() => toggleFavourite(playingChannel.id)}
          onTogglePause={() => setPaused((p) => !p)}
          onLockControls={() => {
            setActiveChoice(null);
            setOverlayMode('none');
            setPlayerLocked(true);
            setLockNoticeVisible(true);
          }}
          onReloadStream={() => setReloadKey((k) => k + 1)}
          onOpenGuide={() => {
            setActiveChoice(null);
            setOverlayMode('none');
            setFullscreen(false);
          }}
          onOpenSettings={() => {
            setActiveChoice(null);
            setOverlayMode('none');
            setUnderlay(shownSection);
            setSection('settings');
          }}
          onInteraction={bumpOverlayTimer}
        />
      )}

      {/* Direct Channel Number Entry Card (Fullscreen Live TV & TV Guide) */}
      {numberBuffer && ((fullscreen && !vodPlayback) || isGuideActive) && !settingsOpen && !showAddPlaylist && (
        <NumberEntryCard
          digits={numberBuffer}
          target={numberMatchChannel}
          epg={numberMatchChannel ? epgMap.get(guideKey(numberMatchChannel)) : undefined}
          hasChannels={channels.length > 0}
        />
      )}

      {/* Always-on Corner Clock in Fullscreen Playback (Appearance > Player > Clock) */}
      {isPlayerFullscreen && settings.cornerClock && !settingsOpen && (
        <div
          style={{
            position: 'fixed',
            zIndex: 35,
            top: settings.cornerClock.startsWith('top') ? 16 : undefined,
            bottom: settings.cornerClock.startsWith('bottom') ? 16 : undefined,
            left: settings.cornerClock.endsWith('left') ? 24 : undefined,
            right: settings.cornerClock.endsWith('right') ? 24 : undefined,
            background: 'rgba(0, 0, 0, 0.6)',
            borderRadius: 6,
            padding: '4px 10px',
            fontSize: 15,
            fontWeight: 600,
            color: '#fff',
            pointerEvents: 'none',
          }}
        >
          {clockText}
        </div>
      )}

      {/* Floating Right-Side Settings Panel (Live TV preview & fullscreen keep running underneath!) */}
      <TvSettingsPanel
        open={settingsOpen}
        playlists={playlists}
        activePlaylist={activePlaylist}
        settings={settings}
        programmeCount={programmes.length}
        syncingId={syncingId}
        epgSyncing={epgSyncing}
        onClose={() => setSection(underlay)}
        onAddPlaylist={() => setShowAddPlaylist(true)}
        onUsePlaylist={(id) => void loadAll(id)}
        onRenamePlaylist={handleRenamePlaylist}
        onUpdatePlaylistOptions={handleUpdatePlaylistOptions}
        onRefreshPlaylist={handleRefreshPlaylist}
        onRefreshAllPlaylists={handleRefreshAllPlaylists}
        onDeletePlaylist={handleDeletePlaylist}
        onUpdateSettings={updateSettings}
        onGroupCustomChanged={() => setGroupCustomRev((v) => v + 1)}
        onRefreshEpg={() => activePlaylist && void runEpgSync(activePlaylist, channels, true)}
        onClearEpg={() => void handleClearEpg()}
        onClearStreams={streams.clear}
        onNotify={showToast}
      />

      {/* Network Offline Banner */}
      {isOffline && (
        <div
          style={{
            position: 'fixed',
            top: 22,
            right: 28,
            zIndex: 82,
            background: 'rgba(130, 28, 34, 0.94)',
            border: '1px solid rgba(255, 130, 135, 0.55)',
            borderRadius: 10,
            padding: '10px 18px',
            fontSize: 14,
            fontWeight: 600,
            color: '#fff',
          }}
        >
          No internet connection. Check the network settings of your TV.
        </div>
      )}

      {/* Status Toast */}
      {statusBanner && (
        <div
          style={{
            position: 'fixed',
            top: 26,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 80,
            background: 'rgba(35, 34, 40, 0.96)',
            border: '1px solid var(--divider)',
            borderRadius: 999,
            padding: '10px 22px',
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {statusBanner}
        </div>
      )}

      {/* Add Playlist Modal */}
      <AddPlaylistModal
        open={showAddPlaylist}
        canClose={playlists.length > 0}
        onClose={() => setShowAddPlaylist(false)}
        onSingleStream={() => {
          setShowAddPlaylist(false);
          selectSection('stream');
        }}
        onSynced={(pl) => {
          setShowAddPlaylist(false);
          void loadAll(pl.id);
          showToast(`Loaded ${pl.channelCount} channels · ${pl.movieCount ?? 0} movies · ${pl.seriesCount ?? 0} shows`);
        }}
      />

      {/* Start animation (each opening of the app) */}
      {introShowing && (
        <BrandIntro
          onContentGone={() => {
            introShowingRef.current = false;
            if (fullscreenRef.current && playingChannelRef.current && !vodPlaybackRef.current) {
              // The last channel is already playing underneath: show its info as the animation leaves.
              setOverlayMode('info');
              setInfoBySwitch(true);
              return 900;
            }
            return 0;
          }}
          onFinished={() => {
            introShowingRef.current = false;
            setIntroShowing(false);
          }}
        />
      )}

      {/* Exit Confirmation Dialog */}
      {showExitConfirm && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: 90,
            background: 'rgba(10, 9, 13, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            data-modal-scope="exit-confirm"
            style={{
              width: 480,
              background: 'var(--surface)',
              border: '1px solid var(--divider)',
              borderRadius: 18,
              padding: 32,
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
            }}
          >
            <h2 style={{ fontSize: 24, fontWeight: 700 }}>Exit Solapuri Streams?</h2>
            <p style={{ fontSize: 15, color: 'var(--text2)' }}>
              Your playlists and favourite channels are saved on this TV.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
              <button
                ref={exitCancelRef}
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="tv-focusable tv-pill-focus"
                style={{
                  background: 'var(--raised)',
                  border: '1px solid var(--divider)',
                  borderRadius: 999,
                  padding: '11px 24px',
                  fontSize: 15,
                  fontWeight: 600,
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => closeTizenApp()}
                className="tv-focusable tv-pill-focus"
                style={{
                  background: 'var(--raised)',
                  border: '1px solid rgba(229, 72, 77, 0.45)',
                  color: '#ff9ca0',
                  borderRadius: 999,
                  padding: '11px 24px',
                  fontSize: 15,
                  fontWeight: 700,
                }}
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
