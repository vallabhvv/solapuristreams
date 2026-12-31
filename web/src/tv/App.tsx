import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AddPlaylistModal } from './components/AddPlaylistModal';
import { BrandIntro } from './components/BrandIntro';
import { CatchupPanel } from './components/CatchupPanel';
import { LiveVideoPlayer } from './components/LazyPlayer';
import type { PlayerControlHandle, PlayerTrackState } from './components/LiveVideoPlayer';
import { NumberEntryCard } from './components/NumberEntryCard';
import type { PlayerChoiceSheet } from './components/PlayerChoiceCard';
import { PlayerOverlay, type PlayerOverlayMode } from './components/PlayerOverlay';
import { GROUPS_WIDTH } from './components/TvGroups';
import { TvGuideScreen, type GuideGroupItem } from './components/TvGuideScreen';
import { TvMyListScreen } from './components/TvMyListScreen';
import { PlayerPointerBar } from './components/PlayerPointerBar';
import { TV_RAIL_COLLAPSED, TV_RAIL_EXPANDED, TvRail } from './components/TvRail';
import { TvSearchScreen } from './components/TvSearchScreen';
import { TvSettingsPanel } from './components/TvSettingsPanel';
import { VodBrowse } from './components/VodBrowse';
import { MovieDetailsScreen, SeriesDetailsScreen } from './components/VodDetails';
import { VodPlayerOverlay } from './components/VodPlayerOverlay';
import { oneConnection } from '../film';
import { hiddenByPin, setGrace, useParental } from '../parental';
import type { Reminder } from '../reminders';
import { appPlaylistsReady } from '../sharedPlaylists';
import { endLoading } from '../loading';
import { linkName } from '../streamHistory';
import { TvDownloadsScreen, TvLoadingLine, TvMultiScreen, tv } from './components/TvExtras';
import { TvSingleStream } from './components/TvSingleStream';
import { TvReminder } from './components/TvReminder';
import { catchupUrls } from './services/catchup';
import { guideSources, isFilePlaylist, syncPlaylist, syncXmltvEpg } from './services/clients';
import { applyGroupCustomization } from './services/groups';
import { keepSaved } from './services/keepSaved';
import { byPointer, fillScreen, fillsScreen, onFillChange, onPointerMoved, usePointer } from './services/pointer';
import { moveSpatialFocus } from './services/spatialNav';
import {
  buildNowNextMap,
  deletePlaylist,
  deleteWatchProgress,
  getPlaylistContent,
  getPlaylistLive,
  getPlaylistVod,
  getPlaylists,
  getProgrammes,
  getWatchProgressMap,
  loadChannelOrder,
  loadChannelRenames,
  loadFavourites,
  loadPlaylistGroupCustom,
  loadRecent,
  loadSettings,
  ownSettings,
  pushRecent,
  rewritePlaylistChannelUrls,
  saveChannelOrder,
  saveChannelRename,
  saveFavourites,
  savePlaylistData,
  saveProgrammes,
  saveSettings,
  saveWatchProgress,
  updatePlaylistRecord,
} from './services/storage';
import { applyTheme } from './services/theme';
import { isOkKey, LONG_PRESS_MS } from './services/heldOk';
import { closeWebOSApp, isEditingInput, mapDigitKey, mapRemoteKey, platformExit } from './services/webos';
import type {
  AppSettings,
  Channel,
  DisplayMode,
  Episode,
  Group,
  Movie,
  NowNextEpg,
  Playlist,
  Programme,
  ScreenTab,
  Series,
  VodGroup,
  VodPlaybackRequest,
  WatchProgress,
} from './types';

/** Width of the canvas the screens are laid out on, in the dp of the Android TV app: its sizes can be used as they are. */
const DESIGN_WIDTH = 960;

function formatClock(): string {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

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

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [allGroups, setGroups] = useState<Group[]>([]);
  const [allChannels, setChannels] = useState<Channel[]>([]);
  const [allVodGroups, setVodGroups] = useState<VodGroup[]>([]);
  const [allMovies, setMovies] = useState<Movie[]>([]);
  const [allSeries, setSeries] = useState<Series[]>([]);
  // Parental controls: locked groups and what is in them are not there until the PIN was entered.
  const parental = useParental();
  const { groups, channels, vodGroups, movies, series } = useMemo(() => {
    const pid = allGroups[0]?.playlistId ?? allVodGroups[0]?.playlistId;
    const [live, mv, sr] = (['LIVE', 'MOVIE', 'SERIES'] as const).map((k) => hiddenByPin(parental, pid, k));
    return {
      groups: live.size ? allGroups.filter((g) => !live.has(g.id)) : allGroups,
      channels: live.size ? allChannels.filter((c) => !live.has(c.groupId)) : allChannels,
      vodGroups: mv.size || sr.size ? allVodGroups.filter((g) => !mv.has(g.id) && !sr.has(g.id)) : allVodGroups,
      movies: mv.size ? allMovies.filter((m) => !mv.has(m.groupId)) : allMovies,
      series: sr.size ? allSeries.filter((s) => !sr.has(s.groupId)) : allSeries,
    };
  }, [allChannels, allGroups, allMovies, allSeries, allVodGroups, parental]);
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
  const [vodPositionMs, setVodPositionMs] = useState(0);
  const [vodDurationMs, setVodDurationMs] = useState(0);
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
  const [playerTracks, setPlayerTracks] = useState<PlayerTrackState>({ videoLevels: [], audioTracks: [], subtitleTracks: [] });
  const [playerLocked, setPlayerLocked] = useState(false);
  const [lockNoticeVisible, setLockNoticeVisible] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const [resolution, setResolution] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const pointer = usePointer();
  /** What Back does in the guide (programmes, name, groups, menu). */
  const guideBackRef = useRef<(() => void) | null>(null);
  /** The player hid the browser's bars by itself, and shows them again when it closes. */
  const filledRef = useRef(false);
  const [orderRev, setOrderRev] = useState(0);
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
  /** The menu beside a film's page, over the other one. */
  const detailRailRef = useRef<HTMLElement | null>(null);
  const railHasFocusRef = useRef(false);
  const previewSlotRef = useRef<HTMLDivElement | null>(null);
  const [previewRect, setPreviewRect] = useState<PreviewRect | null>(null);

  const exitCancelRef = useRef<HTMLButtonElement | null>(null);
  const overlayTimerRef = useRef<number | null>(null);
  const okHoldTimerRef = useRef<number | null>(null);
  const okHoldTriggeredRef = useRef(false);
  /** Event time of an OK press in the player that may become a held one. */
  const okDownAtRef = useRef<number | null>(null);
  const numberTimerRef = useRef<number | null>(null);
  const numberBufferRef = useRef('');
  const previousChannelRef = useRef<Channel | null>(null);
  const settingsWasOpenRef = useRef(false);
  const playerCtrlRef = useRef<PlayerControlHandle | null>(null);
  const lastSavedProgressRef = useRef<number>(0);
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

  /** Settings, favourites and more were changed in the storage: by a backup, an update or a deleted playlist. */
  const readOwn = () => {
    setSettings(loadSettings());
    setFavourites(loadFavourites());
    setRecentIds(loadRecent());
    setChannelRenames(loadChannelRenames());
  };

  // Apply Appearance > Color theme + Font size to CSS variables cleanly.
  useEffect(() => {
    const root = document.documentElement;
    // The screens are laid out on a DESIGN_WIDTH-wide canvas; the TV page is 1920 px wide (appinfo resolution), so
    // the whole app is zoomed to fill the screen. Appearance › Font size scales it a little more or less.
    const scale = applyTheme(settings);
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
      if (epgSyncing) return;
      if (guideSources(pl).length === 0) {
        if (notify) showToast('This playlist has no TV guide');
        return;
      }
      setEpgSyncing(true);
      try {
        const progs = await syncXmltvEpg(pl, chs);
        await saveProgrammes(pl.id, progs);
        setProgrammes(progs);
        const updatedPl = { ...pl, epgUpdatedAt: Date.now() };
        await updatePlaylistRecord(updatedPl);
        setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? updatedPl : p)));
        if (notify) showToast(`TV Guide updated (${progs.length} programmes)`);
      } catch (err) {
        if (notify) showToast(err instanceof Error ? err.message : 'EPG update failed');
      } finally {
        setEpgSyncing(false);
      }
    },
    [epgSyncing, showToast],
  );

  const vodTurn = useRef(0);
  const [vodLoading, setVodLoading] = useState(false);
  const loadAll = useCallback(
    async (
      preferredPlaylistId?: string | null,
      keepView = false,
    ): Promise<{ playlist: Playlist; startedChannel: Channel | null } | null> => {
      const pls = await getPlaylists();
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
      const [content, progs, progress] = await Promise.all([
        getPlaylistLive(chosen.id),
        getProgrammes(chosen.id),
        getWatchProgressMap(chosen.id),
      ]);

      const preferTsMigration = chosen.kind === 'xtream' && chosen.allowedFormats === undefined && !chosen.preferredFormat;
      const loadedChannels = preferTsMigration
        ? content.channels.map((c) =>
            c.streamUrl.endsWith('.m3u8') ? { ...c, streamUrl: c.streamUrl.slice(0, -5) + '.ts' } : c,
          )
        : content.channels;

      setGroups(content.groups);
      setChannels(loadedChannels);
      // The channels show at once; the films follow. A background update leaves the old ones until then.
      const turn = ++vodTurn.current;
      if (!keepView) {
        setVodGroups([]);
        setMovies([]);
        setSeries([]);
        setVodLoading(true);
      }
      void getPlaylistVod(chosen.id).then((vod) => {
        if (turn !== vodTurn.current) return;
        setVodGroups(vod.vodGroups);
        setMovies(vod.movies);
        setSeries(vod.series);
      }).finally(() => turn === vodTurn.current && setVodLoading(false));
      setProgrammes(progs);
      setWatchProgressMap(progress);
      const storedSettings = loadSettings();
      if (keepView) {
        // A background update: the screen stays where it is; a group that no longer exists falls back.
        setSelectedGroupId((cur) =>
          cur.startsWith('__') || content.groups.some((g) => g.id === cur)
            ? cur
            : storedSettings.showAllGroup
              ? '__all__'
              : (content.groups[0]?.id ?? '__all__'),
        );
      } else {
        setSelectedGroupId(storedSettings.showAllGroup ? '__all__' : (content.groups[0]?.id ?? '__all__'));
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
      }

      const staleEpg = !chosen.epgUpdatedAt || Date.now() - chosen.epgUpdatedAt > storedSettings.epgUpdateHours * 3600_000;
      if (storedSettings.epgUpdateOnStart && staleEpg) {
        void runEpgSync(chosen, loadedChannels, false);
      }
      return { playlist: chosen, startedChannel };
    },
    [runEpgSync, updateSettings],
  );

  // App start: the last channel opens full screen (behind the start animation, so it is already playing when the
  // animation ends), and the playlist updates in the background when "Update on app start" is on or the update
  // interval has passed.
  useEffect(() => {
    void (async () => {
      await appPlaylistsReady();
      const started = await loadAll(loadSettings().activePlaylistId);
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
      if (!pl.disabled && !isFilePlaylist(pl) && (pl.updateOnStart || Date.now() - pl.updatedAt > intervalMs)) {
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
          (detailRailRef.current ?? navRailRef.current)?.querySelector<HTMLElement>('[data-nav-id="settings"]') ??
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
      setActiveChoice(null);
      setVodPlayback(null);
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

  // Back on the entry page (the guide, or the first-launch Add Playlist window): webOS's own exit behaviour
  // (its "exit?" pop-up, or the Home screen) as LG requires; the app's own dialog only outside webOS.
  const handleBackAtMenu = useCallback(() => {
    if (!platformExit()) setShowExitConfirm(true);
  }, []);

  const selectSection = useCallback(
    (next: ScreenTab) => {
      if (next !== 'multi') multiRef.current.fromPlayer = false;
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

  // Recompute EPG map every minute.
  const [nowMinuteTick, setNowMinuteTick] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const id = window.setInterval(() => setNowMinuteTick(Math.floor(Date.now() / 60_000)), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const epgMap: Map<string, NowNextEpg> = useMemo(() => {
    void nowMinuteTick;
    return buildNowNextMap(programmes, Date.now());
  }, [programmes, nowMinuteTick]);

  // Auto-hide full-screen HUD after inactivity (paused while a ChoiceCard sheet is open).
  const bumpOverlayTimer = useCallback(() => {
    if (overlayTimerRef.current !== null) window.clearTimeout(overlayTimerRef.current);
    if (!isPlayerFullscreen || overlayMode === 'none' || activeChoice !== null) return;
    const baseMs = Math.max(3, settings.panelsTimeoutSec) * 1000;
    const ms = overlayMode === 'channels' ? Math.max(10_000, baseMs * 2) : overlayMode === 'options' ? Math.max(8_000, baseMs) : baseMs;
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

  // webOS lifecycle & network state handling (pause media cleanly on suspend/background; notify on offline/online).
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
    const onRelaunch = () => {
      pausedBySuspendRef.current = false;
      setPaused(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('webOSRelaunch', onRelaunch);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('webOSRelaunch', onRelaunch);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [paused, showToast]);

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
    const vis = hiddenLive.size ? renamedChannels.filter((c) => !hiddenLive.has(c.groupId)) : renamedChannels;
    if (settings.guideSort === 'name') return [...vis].sort((a, b) => a.name.localeCompare(b.name));
    if (settings.guideSort === 'number') return [...vis].sort((a, b) => a.number - b.number);
    return vis;
  }, [groupCustom?.hiddenLiveIds, renamedChannels, settings.guideSort]);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);

  const favouriteSet = useMemo(() => new Set(favourites), [favourites]);
  // The list of recent channels is one for all playlists.
  const recentHere = recentIds.filter((id) => id.startsWith(`${activePlaylist?.id}:`)).length;
  const liveGroupList: GuideGroupItem[] = useMemo(() => {
    const base: GuideGroupItem[] = [];
    if (settings.showAllGroup) base.push({ id: '__all__', name: 'All channels', count: sortedChannels.length });
    if (settings.showFavoritesGroup) {
      base.push({ id: '__fav__', name: 'Favourites', count: favouriteSet.size ? sortedChannels.filter((c) => favouriteSet.has(c.id)).length : 0 });
    }
    if (settings.showRecentGroup) base.push({ id: '__recent__', name: 'Recent', count: recentHere });
    const counts = new Map<string, number>();
    for (const c of sortedChannels) counts.set(c.groupId, (counts.get(c.groupId) ?? 0) + 1);
    return [...base, ...visibleLiveGroups.map((g) => ({ id: g.id, name: g.name, count: counts.get(g.id) ?? 0 }))];
  }, [
    favouriteSet,
    recentHere,
    settings.showAllGroup,
    settings.showFavoritesGroup,
    settings.showRecentGroup,
    sortedChannels,
    visibleLiveGroups,
  ]);

  const groupChannels = useMemo(() => {
    if (selectedGroupId === '__all__') return sortedChannels;
    if (selectedGroupId === '__fav__') return sortedChannels.filter((c) => favouriteSet.has(c.id));
    if (selectedGroupId === '__recent__') {
      const byId = new Map(sortedChannels.map((c) => [c.id, c]));
      return recentIds.map((id) => byId.get(id)).filter((c): c is Channel => Boolean(c));
    }
    return sortedChannels.filter((c) => c.groupId === selectedGroupId);
  }, [favouriteSet, recentIds, selectedGroupId, sortedChannels]);
  const filteredChannels = useMemo(() => {
    void orderRev;
    const mine = activePlaylist ? loadChannelOrder(activePlaylist.id, selectedGroupId) : [];
    if (mine.length === 0) return groupChannels;
    const place = new Map(mine.map((id, i) => [id, i]));
    return [...groupChannels].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || 0);
  }, [activePlaylist?.id, groupChannels, orderRev, selectedGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  const startChannel = useCallback(
    (ch: Channel, goFullscreen: boolean, showInfo = settings.infoOnSwitch) => {
      setVodPlayback(null);
      if (playingChannel && playingChannel.id !== ch.id) {
        previousChannelRef.current = playingChannel;
      }
      if (selectedGroupId !== '__all__' && !filteredChannels.some((c) => c.id === ch.id)) {
        setSelectedGroupId(ch.groupId);
      }
      setPlayingChannel(ch);
      setPaused(false);
      updateSettings({ lastChannelId: ch.id });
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

  /** One stream by its address: not in any playlist, so nothing about it is kept but the history of that page. */
  const playSingle = (url: string) => {
    const name = linkName(url);
    if (/\.(mp4|m4v|mkv|webm|mov|avi|mp3|aac)$/i.test(url.split(/[?#]/)[0])) return startVod({ kind: 'movie', id: `single:${url}`, playlistId: '', title: name, streamUrl: url, single: true });
    setPlayingChannel({ id: `single:${url}`, playlistId: '', groupId: '', number: 0, name, streamUrl: url });
    setPaused(false);
    setOverlayMode('info');
    return setFullscreen(true);
  };
  const single = Boolean(playingChannel?.id.startsWith('single:'));
  useEffect(() => {
    if (single && !fullscreen) setPlayingChannel(null);
  }, [fullscreen, single]);
  const single_ = useRef(single);
  single_.current = single;

  /** Multi-screen was opened from the full screen player: Back returns there, with the channel that has the sound. */
  const multiRef = useRef<{ fromPlayer: boolean; heard: Channel | null }>({ fromPlayer: false, heard: null });
  const leaveMulti = () => {
    const { fromPlayer, heard } = multiRef.current;
    selectSection('live');
    if (heard) startChannel(heard, fromPlayer);
  };

  const startVod = useCallback((req: VodPlaybackRequest) => {
    setFullscreen(false);
    setPaused(false);
    setVodPositionMs(req.startPositionMs ?? 0);
    setVodDurationMs(0);
    setNextDismissed(false);
    setOverlayMode('info');
    setVodPlayback(req);
  }, []);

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

  // The position is only drawn while something shows it (or the next episode comes up): a film does not redraw the app twice a second.
  const positionRef = useRef({ pos: 0, dur: 0 });
  const drawsPosition = overlayMode !== 'none';
  useEffect(() => {
    if (!drawsPosition || !vodPlayback) return;
    setVodPositionMs(positionRef.current.pos);
    setVodDurationMs(positionRef.current.dur);
  }, [drawsPosition, vodPlayback?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Watch positions of the film that plays; the screens learn them when it closes. */
  const seenRef = useRef<WatchProgress | null>(null);
  useEffect(() => () => {
    const entry = seenRef.current;
    seenRef.current = null;
    if (entry) setWatchProgressMap((prev) => new Map(prev).set(entry.id, entry));
  }, [vodPlayback?.id]);

  const handleVodProgress = useCallback(
    (posMs: number, durMs: number) => {
      const first = positionRef.current.dur !== durMs;
      positionRef.current = { pos: posMs, dur: durMs };
      if (first || drawsPosition || durMs - posMs <= 11_000) {
        setVodPositionMs(posMs);
        setVodDurationMs(durMs);
      }
      if (!vodPlayback || vodPlayback.catchup || vodPlayback.single) return;
      const now = Date.now();
      if (now - lastSavedProgressRef.current >= 4000) {
        lastSavedProgressRef.current = now;
        const entry: WatchProgress = {
          id: vodPlayback.id,
          kind: vodPlayback.kind,
          playlistId: vodPlayback.playlistId,
          title: vodPlayback.title,
          positionMs: posMs,
          durationMs: durMs,
          updatedAt: now,
          seriesId: vodPlayback.seriesId,
          season: vodPlayback.season,
          number: vodPlayback.number,
        };
        seenRef.current = entry;
        void saveWatchProgress(entry);
      }
    },
    [drawsPosition, vodPlayback],
  );

  const handleVodEnded = useCallback(() => {
    if (!vodPlayback) return;
    if (vodPlayback.catchup || vodPlayback.single) {
      setOverlayMode('none');
      setVodPlayback(null);
      return;
    }
    const entry: WatchProgress = {
      id: vodPlayback.id,
      kind: vodPlayback.kind,
      playlistId: vodPlayback.playlistId,
      title: vodPlayback.title,
      positionMs: vodDurationMs > 0 ? vodDurationMs : vodPositionMs,
      durationMs: vodDurationMs > 0 ? vodDurationMs : vodPositionMs,
      updatedAt: Date.now(),
      seriesId: vodPlayback.seriesId,
      season: vodPlayback.season,
      number: vodPlayback.number,
    };
    seenRef.current = entry;
    void saveWatchProgress(entry);
    setOverlayMode('none');
    setVodPlayback(null);
  }, [vodDurationMs, vodPlayback, vodPositionMs]);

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

  // From 1.0.2 on, Back from a channel that was opened in Search returns to Search, unless it is switched off after that.
  useEffect(() => {
    if (localStorage.getItem('solapuri.search-stay')) return;
    localStorage.setItem('solapuri.search-stay', '1');
    updateSettings({ searchStay: true });
  }, [updateSettings]);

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
      if (numberBufferRef.current.length >= 5) return;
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
      const list = filteredChannels.length > 0 ? filteredChannels : channels;
      if (list.length === 0) return;
      const curIdx = list.findIndex((c) => c.id === playingChannel?.id);
      const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
      const nextCh = list[nextIdx];
      startChannel(nextCh, fullscreen, fullscreen);
    },
    [channels, filteredChannels, fullscreen, playingChannel?.id, startChannel],
  );

  const nextBubbleVisible = Boolean(
    vodPlayback &&
      settings.showNextEpisodePrompt &&
      !nextDismissed &&
      nextEpisodeInfo &&
      vodDurationMs > 0 &&
      vodPositionMs > 0 &&
      vodDurationMs - vodPositionMs <= 10_000,
  );

  // Global LG TV Remote & Keyboard navigation handler.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const digit = mapDigitKey(e);
      const action = mapRemoteKey(e);
      if (digit === null && action === 'NONE') return;

      if (isEditingInput(e.target)) {
        const box = e.target as HTMLInputElement;
        // Left and Right leave the box where its text ends.
        const leaves = action === 'UP' || action === 'DOWN' || (action === 'LEFT' && box.selectionEnd === 0) || (action === 'RIGHT' && box.selectionStart === box.value.length);
        if (leaves) {
          e.preventDefault();
          moveSpatialFocus(action, box.closest<HTMLElement>('[data-modal-scope]'));
        } else if (action === 'BACK' && e.keyCode !== 8) {
          e.preventDefault();
          (e.target as HTMLElement).blur();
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

      if (showAddPlaylist && !isPlayerFullscreen) {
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
            setVodPlayback(null);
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
        // Remote media keys (Self-check #45): Play plays, Pause pauses, Play/Pause toggles, FF/REW seek, Stop closes.
        if (action === 'PLAY_PAUSE' || action === 'PLAY' || action === 'PAUSE') {
          e.preventDefault();
          setPaused((p) => (action === 'PLAY' ? false : action === 'PAUSE' ? true : !p));
          if (overlayMode === 'none') setOverlayMode('info');
          return;
        }
        if (action === 'FAST_FORWARD' || action === 'REWIND') {
          e.preventDefault();
          const skipMs = Math.max(5, settings.vodSkipSecs) * 1000;
          playerCtrlRef.current?.seekBy(action === 'FAST_FORWARD' ? skipMs : -skipMs);
          if (overlayMode === 'none') setOverlayMode('info');
          return;
        }
        if (action === 'STOP') {
          e.preventDefault();
          setActiveChoice(null);
          setVodPlayback(null);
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
        // A single stream has no channels beside it: the arrows show what is playing.
        if (single_.current && (action === 'CH_UP' || action === 'CH_DOWN' || (overlayMode === 'none' && /^(UP|DOWN|LEFT|RIGHT)$/.test(action)))) {
          e.preventDefault();
          setOverlayMode('info');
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
        if (action === 'PLAY_PAUSE' || action === 'PLAY' || action === 'PAUSE') {
          e.preventDefault();
          setPaused((p) => (action === 'PLAY' ? false : action === 'PAUSE' ? true : !p));
          return;
        }
        if (action === 'FAST_FORWARD' || action === 'REWIND') {
          // Live TV cannot seek: the keys do nothing (and are not passed on).
          e.preventDefault();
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
          else if (guideBackRef.current) guideBackRef.current();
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

      // Outside the guide: Back moves to the left menu; Back on the menu returns to the guide (where the app starts).
      if (action === 'BACK') {
        e.preventDefault();
        if (shownSection === 'multi') leaveMulti();
        else if (railHasFocusRef.current) {
          selectSection('live');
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
    selectSection,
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

  // Used with a pointer: moving it shows the player's buttons, as OK does with the keys.
  const closePlayer = useCallback(() => {
    setActiveChoice(null);
    setOverlayMode('none');
    setVodPlayback(null);
    setFullscreen(false);
  }, []);
  const pointerMoved = () => {
    if (!isPlayerFullscreen || settingsOpen) return;
    if (playerLocked) setLockNoticeVisible(true);
    else if (overlayMode === 'none') setOverlayMode('info');
    else bumpOverlayTimer();
  };
  const pointerMovedRef = useRef(pointerMoved);
  pointerMovedRef.current = pointerMoved;
  useEffect(() => onPointerMoved(() => pointerMovedRef.current()), []);
  // The player takes the whole screen, without the browser's bars. The TV's Back key then only brings the bars back: that is Back here.
  useEffect(() => {
    if (isPlayerFullscreen && byPointer() && !fillsScreen()) {
      filledRef.current = true;
      fillScreen(true);
    } else if (!isPlayerFullscreen && filledRef.current) {
      filledRef.current = false;
      fillScreen(false);
    }
  }, [isPlayerFullscreen]);
  const leftFullRef = useRef(closePlayer);
  leftFullRef.current = () => (activeChoice ? setActiveChoice(null) : closePlayer());
  useEffect(() => onFillChange(() => {
    if (fillsScreen() || !filledRef.current) return;
    filledRef.current = false;
    leftFullRef.current();
  }), []);

  const onReminder = (r: Reminder) => {
    const id = r.itemId.replace(/^(MOVIE|SERIES):/, '');
    const channel = channels.find((c) => c.id === id);
    const movie = movies.find((m) => m.id === id);
    const show = series.find((s) => s.id === id);
    if (channel) startChannel(channel, true);
    else if (movie) setDetailView({ kind: 'movie', movie });
    else if (show) setDetailView({ kind: 'series', series: show });
    else showToast('It is not in this playlist');
  };
  useEffect(() => setGrace(settings.pinGraceMin), [settings.pinGraceMin]);
  tv.tell = showToast;
  tv.playlist = activePlaylist;
  oneConnection.on = Number(activePlaylist?.maxConnections) === 1;
  tv.recordAfterMin = settings.recordAfterMin;

  // Only for the page that shows them.
  const wantsFavourites = shownSection === 'mylist' && favouriteSet.size > 0;
  const favChannels = useMemo(() => (wantsFavourites ? channels.filter((c) => favouriteSet.has(c.id)) : []), [channels, favouriteSet, wantsFavourites]);
  const favMovies = useMemo(() => (wantsFavourites ? movies.filter((m) => favouriteSet.has(m.id)) : []), [favouriteSet, movies, wantsFavourites]);
  const favSeries = useMemo(() => (wantsFavourites ? series.filter((s) => favouriteSet.has(s.id)) : []), [favouriteSet, series, wantsFavourites]);

  const numberMatchChannel = useMemo(() => {
    if (!numberBuffer) return null;
    const parsed = Number.parseInt(numberBuffer, 10);
    return findChannelByNumber(parsed, filteredChannels, channels);
  }, [channels, filteredChannels, numberBuffer]);

  /** Opens a playlist; one that came from a back-up is empty and is loaded first. */
  const openPlaylist = async (id: string | null) => {
    const opened = await loadAll(id);
    if (opened && !opened.playlist.updatedAt) await handleRefreshPlaylist(opened.playlist);
  };

  const handleRefreshPlaylist = async (pl: Playlist, background = false) => {
    if (syncingId) return;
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
      const { result, kept } = incomplete ? keepSaved(synced, await getPlaylistContent(pl.id)) : { result: synced, kept: [] };
      await savePlaylistData(
        {
          ...result.playlist,
          ...ownSettings(pl),
        },
        result.groups,
        result.channels,
        result.vodGroups,
        result.movies,
        result.series,
      );
      readOwn();
      // The playlist in use stays in use when another one is updated.
      await loadAll(loadSettings().activePlaylistId ?? result.playlist.id, background);
      showToast(
        `${background ? `${pl.name} updated: ` : 'Loaded '}${result.channels.length} channels · ${result.movies.length} movies · ${result.series.length} shows${kept.length > 0 ? ` · the server did not send the ${kept.join(' and ')}, the saved ones were kept` : ''}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Playlist refresh failed';
      showToast(background ? `Playlist update failed: ${msg}` : msg);
    } finally {
      endLoading();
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
    for (const pl of playlists.filter((p) => !p.disabled && !isFilePlaylist(p))) {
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
    await deletePlaylist(plId);
    readOwn();
    await loadAll(activePlaylist?.id === plId ? null : activePlaylist?.id);
    showToast('Playlist removed');
  };

  const activeEpg = playingChannel?.epgId ? epgMap.get(playingChannel.epgId) : undefined;
  // Favourite in the player: a recording means its channel, an episode its show.
  const activeVodId = vodPlayback?.catchup?.channel.id ?? vodPlayback?.seriesId ?? vodPlayback?.id ?? '';

  // Movies, Shows, Search ... stay as they are under a film's page and the player; then the same poster has the highlight again.
  const covered = isPlayerFullscreen || detailView !== null;
  const sectionRef = useRef<HTMLDivElement>(null);
  const lastInSection = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const keep = (e: FocusEvent) => {
      if (sectionRef.current?.contains(e.target as Node)) lastInSection.current = e.target as HTMLElement;
    };
    document.addEventListener('focusin', keep);
    return () => document.removeEventListener('focusin', keep);
  }, []);
  const wasCovered = useRef(false);
  useEffect(() => {
    const back = wasCovered.current && !covered;
    wasCovered.current = covered;
    if (back && lastInSection.current?.isConnected) lastInSection.current.focus();
  }, [covered]);

  // Single player visibility: shown in top-left Guide preview (when enabled) OR fullscreen Live/VOD.
  const showSinglePlayer =
    Boolean(vodPlayback) || fullscreen || (isGuideActive && settings.guideShowPreview && previewRect !== null && playingChannel !== null);
  const guideShiftPx =
    guideMenuLevel === 2 ? TV_RAIL_EXPANDED + GROUPS_WIDTH : guideMenuLevel === 1 ? TV_RAIL_COLLAPSED + GROUPS_WIDTH : 0;

  return (
    <div style={{ width: '100%', height: '100%', background: 'var(--bg)', color: 'var(--text)', position: 'relative' }}>
      {/* Details Views (full screen over section) */}
      {!isPlayerFullscreen && detailView && (
        <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 15, display: 'flex' }}>
          <TvRail
            selected={shownSection}
            syncing={epgSyncing}
            railRef={detailRailRef}
            onSelect={selectSection}
            onHasFocus={(f) => {
              railHasFocusRef.current = f;
            }}
          />
          <div style={{ flex: 1, minWidth: 0, height: '100%' }}>
            {detailView.kind === 'movie' && activePlaylist ? (
              <MovieDetailsScreen
                playlist={activePlaylist}
                movie={detailView.movie}
                favourite={favourites.includes(detailView.movie.id)}
                progress={watchProgressMap.get(detailView.movie.id)}
                onToggleFavourite={() => toggleFavourite(detailView.movie.id)}
                onPlay={startVod}
              />
            ) : detailView.kind === 'series' && activePlaylist ? (
              <SeriesDetailsScreen
                playlist={activePlaylist}
                series={detailView.series}
                favourite={favourites.includes(detailView.series.id)}
                progressMap={watchProgressMap}
                onToggleFavourite={() => toggleFavourite(detailView.series.id)}
                onPlayEpisode={(ep, allEps, startMs) => playSeriesEpisode(detailView.series, ep, allEps, startMs)}
              />
            ) : null}
          </div>
        </div>
      )}

      {/* Fullscreen TiviMate-Style TV Guide (TV Section) */}
      {!isPlayerFullscreen && !detailView && shownSection === 'live' && (
        <TvGuideScreen
          active={!settingsOpen && !showAddPlaylist && !showExitConfirm && !catchupOpen}
          playlists={playlists}
          playlist={activePlaylist}
          groups={liveGroupList}
          selectedGroupId={selectedGroupId}
          channels={filteredChannels}
          programmes={programmes}
          epgMap={epgMap}
          favourites={favourites}
          playingChannel={playingChannel}
          menuLevel={guideMenuLevel}
          backRef={guideBackRef}
          prefs={{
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
          }}
          previewSlotRef={previewSlotRef}
          onMenuLevelChange={setGuideMenuLevel}
          onSelectGroup={setSelectedGroupId}
          onUsePlaylist={(id) => void openPlaylist(id)}
          onSelectSection={selectSection}
          onPreviewChannel={(ch) => startChannel(ch, false)}
          onOpenFullscreen={(ch) => startChannel(ch, true)}
          onPlayCatchup={playCatchup}
          onTell={showToast}
          onReorder={(ids) => {
            if (!activePlaylist) return;
            saveChannelOrder(activePlaylist.id, selectedGroupId, ids);
            setOrderRev((n) => n + 1);
          }}
          onToggleFavourite={toggleFavourite}
          onRenameChannel={handleRenameChannel}
          onOpenCatchup={setCatchupChannel}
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
          guide={programmes}
          hidden={isPlayerFullscreen}
          onPlay={(p) => playCatchup(catchupChannel, p)}
          onClose={() => setCatchupChannel(null)}
        />
      )}

      {/* Non-Guide Sections (Search, Movies, Shows, My list) with Collapsible Left TvRail */}
      {shownSection !== 'live' && (
        <div ref={sectionRef} style={{ display: covered ? 'none' : 'flex', width: '100%', height: '100%' }}>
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
            {shownSection === 'movies' && (
              <VodBrowse
                mode="movie"
                loading={vodLoading}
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
                playlists={playlists}
                onUsePlaylist={(id) => void openPlaylist(id)}
                onReturnToRail={() => {
                  const btn = navRailRef.current?.querySelector<HTMLElement>('[data-nav-id="movies"]');
                  btn?.focus();
                }}
              />
            )}

            {shownSection === 'shows' && (
              <VodBrowse
                mode="series"
                loading={vodLoading}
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
                playlists={playlists}
                onUsePlaylist={(id) => void openPlaylist(id)}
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
                epgMap={epgMap}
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
                epgMap={epgMap}
              />
            )}

            {shownSection === 'downloads' && <TvDownloadsScreen />}
            {shownSection === 'single' && <TvSingleStream saves={settings.streamHistory} onPlay={playSingle} />}
            {shownSection === 'multi' && (
              <TvMultiScreen
                first={playingChannel}
                onSound={(c) => void (multiRef.current.heard = c)}
                settings={settings}
                playlist={activePlaylist}
                allChannels={sortedChannels}
                channels={filteredChannels}
                groups={liveGroupList}
                selectedGroupId={selectedGroupId}
                programmes={programmes}
                epgMap={epgMap}
                onSelectGroup={setSelectedGroupId}
              />
            )}
          </main>
        </div>
      )}

      {/* Single Persistent Player Instance (Seamless Preview in Guide <-> Full Screen Handoff with 0 Reload!) */}
      {showSinglePlayer && (
        <div
          onClick={() => {
            if (!isPlayerFullscreen) return;
            if (playerLocked) setLockNoticeVisible(true);
            else setOverlayMode((m) => (m === 'none' ? 'info' : 'none'));
          }}
          style={{
            cursor: pointer && isPlayerFullscreen && overlayMode === 'none' ? 'none' : undefined,
            position: 'fixed',
            zIndex: isPlayerFullscreen ? 30 : 20,
            left: isPlayerFullscreen ? 0 : (previewRect?.left ?? 20),
            top: isPlayerFullscreen ? 0 : (previewRect?.top ?? 14),
            width: isPlayerFullscreen ? '100%' : (previewRect?.width ?? 360),
            height: isPlayerFullscreen ? '100%' : (previewRect?.height ?? 202),
            transform: isPlayerFullscreen ? 'translateX(0px)' : `translateX(${guideShiftPx}px)`,
            transition: 'transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)',
            pointerEvents: isPlayerFullscreen ? 'auto' : 'none',
            borderRadius: isPlayerFullscreen ? 0 : 6,
            overflow: 'hidden',
            background: '#000',
          }}
        >
          <Suspense fallback={null}><LiveVideoPlayer
            channel={vodPlayback ? null : isPlayerFullscreen || isGuideActive ? playingChannel : null}
            vod={vodPlayback}
            displayMode={activeDisplayMode}
            fullscreen={isPlayerFullscreen}
            muted={muted || introShowing}
            paused={paused}
            speed={vodSpeed}
            bufferSize={settings.bufferSize}
            reloadKey={reloadKey}
            controlRef={playerCtrlRef}
            onResolution={setResolution}
            onTracksChange={setPlayerTracks}
            onVodProgress={handleVodProgress}
            onVodEnded={handleVodEnded}
            onCatchupSeek={seekCatchup}
          /></Suspense>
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
          positionMs={vodPositionMs}
          durationMs={vodDurationMs}
          skipSecs={settings.vodSkipSecs}
          paused={paused}
          speed={vodSpeed}
          displayMode={activeDisplayMode}
          audioDelayMs={settings.audioDelayMs}
          sleepMinutes={sleepMinutes}
          favourite={favourites.includes(activeVodId)}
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
          onBack={() => {
            setActiveChoice(null);
            setVodPlayback(null);
          }}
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
          channels={single ? [playingChannel] : filteredChannels}
          groups={liveGroupList}
          selectedGroupId={selectedGroupId}
          programmes={programmes}
          epgMap={epgMap}
          playlistName={single ? '' : (activePlaylist?.name ?? '')}
          groupName={single ? 'Single stream' : (groupMap.get(playingChannel.groupId) ?? 'Live TV')}
          epg={activeEpg}
          resolution={resolution}
          tracks={playerTracks}
          activeChoice={activeChoice}
          displayMode={activeDisplayMode}
          audioDelayMs={settings.audioDelayMs}
          sleepMinutes={sleepMinutes}
          favourite={favourites.includes(playingChannel.id)}
          paused={paused}
          menuHidden={single ? [...settings.menuHidden, 'guide', 'recent', 'multiview', 'favourite'] : settings.menuHidden}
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
          onSelectSection={(sec) => {
            multiRef.current.fromPlayer = sec === 'multi';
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
          onOpenCatchup={() => {
            closePlayer();
            setUnderlay('live');
            setSection('live');
            setCatchupChannel(playingChannel);
          }}
          onPlayCatchup={playCatchup}
          onOpenSettings={() => {
            setActiveChoice(null);
            setOverlayMode('none');
            setUnderlay(shownSection);
            setSection('settings');
          }}
          onInteraction={bumpOverlayTimer}
        />
      )}

      {pointer && fullscreen && !single && !vodPlayback && !playerLocked && !settingsOpen && !activeChoice && (overlayMode === 'info' || overlayMode === 'options') && (
        <PlayerPointerBar
          onBack={closePlayer}
          onChannels={() => setOverlayMode('channels')}
          onZap={zapChannel}
          onOptions={() => setOverlayMode((m) => (m === 'options' ? 'info' : 'options'))}
        />
      )}

      {/* Direct Channel Number Entry Card (Fullscreen Live TV & TV Guide) */}
      {numberBuffer && ((fullscreen && !vodPlayback) || isGuideActive) && !settingsOpen && !showAddPlaylist && (
        <NumberEntryCard
          digits={numberBuffer}
          target={numberMatchChannel}
          epg={numberMatchChannel?.epgId ? epgMap.get(numberMatchChannel.epgId) : undefined}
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
        onUsePlaylist={(id) => void openPlaylist(id)}
        onRenamePlaylist={handleRenamePlaylist}
        onUpdatePlaylistOptions={handleUpdatePlaylistOptions}
        onRefreshPlaylist={handleRefreshPlaylist}
        onRefreshAllPlaylists={handleRefreshAllPlaylists}
        onDeletePlaylist={handleDeletePlaylist}
        onUpdateSettings={updateSettings}
        onGroupCustomChanged={() => setGroupCustomRev((v) => v + 1)}
        onRefreshEpg={() => activePlaylist && void runEpgSync(activePlaylist, allChannels, true)}
        onClearEpg={() => void handleClearEpg()}
        onNotify={showToast}
        onRestored={() => {
          readOwn();
          void openPlaylist(activePlaylist?.id ?? null);
        }}
      />
      <TvReminder settings={settings} onWatch={onReminder} />
      {!isPlayerFullscreen && !showAddPlaylist && <TvLoadingLine />}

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
          No internet connection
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
        open={showAddPlaylist && !isPlayerFullscreen}
        onPlaySingle={playSingle}
        savesStreams={settings.streamHistory}
        canClose={playlists.length > 0}
        onClose={() => setShowAddPlaylist(false)}
        onSynced={(pl) => {
          setShowAddPlaylist(false);
          void loadAll(pl.id).finally(endLoading);
          showToast(`Loaded ${pl.channelCount} channels · ${pl.movieCount ?? 0} movies · ${pl.seriesCount ?? 0} shows`);
        }}
        onRestored={(tell) => {
          setShowAddPlaylist(false);
          readOwn();
          void openPlaylist(null);
          showToast(tell);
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

      {/* Exit Confirmation Dialog (fallback for non-webOS desktop preview) */}
      {showExitConfirm && (
        <div
          style={{
            position: 'fixed',
            top: 0, right: 0, bottom: 0, left: 0,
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
              Your playlists and favourite channels stay saved in this browser.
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
                onClick={() => closeWebOSApp()}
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
