// Playlists, their content, the guide, favourites and settings for the phone layout (saved where the TV layout saves them).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { guideSources, isFilePlaylist, syncPlaylist, syncXmltvEpg } from '../tv/services/clients';
import { applyGroupCustomization } from '../tv/services/groups';
import { keepSaved } from '../tv/services/keepSaved';
import {
  deletePlaylist, deleteWatchProgress, getPlaylistContent, getPlaylistLive, getPlaylists, getPlaylistVod, getProgrammes, getWatchProgressMap, loadChannelRenames, loadFavourites,
  loadPlaylistGroupCustom, loadRecent, loadSettings, ownSettings, saveChannelRename, pushRecent, rewritePlaylistChannelUrls, saveFavourites, savePlaylistData, saveProgrammes,
  saveSettings, saveWatchProgress, updatePlaylistRecord,
} from '../tv/services/storage';
import { oneConnection } from '../film';
import { endLoading } from '../loading';
import { hiddenByPin, setGrace, useParental } from '../parental';
import { appPlaylistsReady } from '../sharedPlaylists';
import { applyTheme } from '../tv/services/theme';
import type { AppSettings, Channel, Group, Movie, Playlist, Programme, Series, VodGroup, WatchProgress } from '../tv/types';

export const ALL = '__all__';
export const FAVOURITES = '__fav__';
export const RECENT = '__recent__';

export interface GroupItem {
  id: string;
  name: string;
  count: number;
  /** Needs the PIN. */
  locked?: boolean;
}

interface Content {
  groups: Group[];
  channels: Channel[];
  vodGroups: VodGroup[];
  movies: Movie[];
  series: Series[];
  /** The films and series are still being read. */
  vodLoading: boolean;
}

const EMPTY: Content = { groups: [], channels: [], vodGroups: [], movies: [], series: [], vodLoading: false };

function useLibraryState() {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [content, setContent] = useState<Content>(EMPTY);
  const opened = useRef<{ id: string; turn: number }>({ id: '', turn: 0 });
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [progress, setProgress] = useState<Map<string, WatchProgress>>(new Map());
  const [favourites, setFavourites] = useState<string[]>(loadFavourites);
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [renames, setRenames] = useState(loadChannelRenames);
  const parental = useParental();
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [epgSyncing, setEpgSyncing] = useState(false);
  const [groupsRev, setGroupsRev] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(false);
  const guideBusy = useRef(false);

  const notify = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 3200);
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  /** Settings, favourites and more were changed in the storage: by a backup, an update or a deleted playlist. */
  const readOwn = useCallback(() => {
    setSettings(loadSettings());
    setFavourites(loadFavourites());
    setRecent(loadRecent());
    setRenames(loadChannelRenames());
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty('zoom', String(applyTheme(settings)));
    setGrace(settings.pinGraceMin);
  }, [settings]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const playlist = playlists.find((p) => p.id === settings.activePlaylistId) ?? playlists[0] ?? null;
  oneConnection.on = Number(playlist?.maxConnections) === 1;

  const refreshGuide = useCallback(
    async (pl: Playlist, channels: Channel[], tell = false) => {
      if (guideBusy.current) return;
      if (guideSources(pl).length === 0) {
        if (tell) notify('This playlist has no TV guide');
        return;
      }
      guideBusy.current = true;
      setEpgSyncing(true);
      try {
        const list = await syncXmltvEpg(pl, channels);
        await saveProgrammes(pl.id, list);
        const updated = { ...pl, epgUpdatedAt: Date.now() };
        await updatePlaylistRecord(updated);
        setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? updated : p)));
        setProgrammes(list);
        if (tell) notify(`TV guide updated (${list.length} programmes)`);
      } catch (err) {
        if (tell) notify(err instanceof Error ? err.message : 'The TV guide could not be updated');
      } finally {
        guideBusy.current = false;
        setEpgSyncing(false);
      }
    },
    [notify],
  );

  /** Opens a playlist (the given one, or the one used last). */
  const open = useCallback(
    async (id?: string | null) => {
      const list = await getPlaylists();
      setPlaylists(list);
      const chosen = list.find((p) => p.id === id && !p.disabled) ?? list.find((p) => !p.disabled) ?? list[0];
      if (!chosen) {
        opened.current = { id: '', turn: opened.current.turn + 1 };
        setContent(EMPTY);
        setProgrammes([]);
        setProgress(new Map());
        setReady(true);
        return null;
      }
      const [next, guide, seen] = await Promise.all([getPlaylistLive(chosen.id), getProgrammes(chosen.id), getWatchProgressMap(chosen.id)]);
      // The channels show at once; the films follow. After an update the old ones stay until then.
      const same = opened.current.id === chosen.id;
      const turn = opened.current.turn + 1;
      opened.current = { id: chosen.id, turn };
      setContent((cur) => (same ? { ...cur, ...next } : { ...EMPTY, ...next, vodLoading: true }));
      void getPlaylistVod(chosen.id).catch(() => ({})).then((vod) => turn === opened.current.turn && setContent((cur) => ({ ...cur, ...vod, vodLoading: false })));
      setProgrammes(guide);
      setProgress(seen);
      const saved = loadSettings();
      if (saved.activePlaylistId !== chosen.id) updateSettings({ activePlaylistId: chosen.id });
      setReady(true);
      if (saved.epgUpdateOnStart && Date.now() - (chosen.epgUpdatedAt ?? 0) > saved.epgUpdateHours * 3600_000) void refreshGuide(chosen, next.channels);
      return chosen;
    },
    [refreshGuide, updateSettings],
  );

  const refreshPlaylist = useCallback(
    async (pl: Playlist, background = false) => {
      if (busy.current) return;
      busy.current = true;
      setSyncingId(pl.id);
      try {
        const synced = await syncPlaylist(pl);
        const incomplete = Object.keys(synced.failed ?? {}).length > 0;
        const { result, kept } = incomplete ? keepSaved(synced, await getPlaylistContent(pl.id)) : { result: synced, kept: [] };
        await savePlaylistData({ ...result.playlist, ...ownSettings(pl) }, result.groups, result.channels, result.vodGroups, result.movies, result.series);
        readOwn();
        await open(loadSettings().activePlaylistId ?? pl.id);
        const note = kept.length > 0 ? ` · the server did not send the ${kept.join(' and ')}, the saved ones were kept` : '';
        if (!background || note) notify(`${pl.name} updated${note}`);
      } catch (err) {
        notify(`${pl.name} could not be updated: ${err instanceof Error ? err.message : 'unknown error'}`);
      } finally {
        endLoading();
        busy.current = false;
        setSyncingId(null);
      }
    },
    [notify, open, readOwn],
  );

  useEffect(() => {
    void appPlaylistsReady().then(() => open(loadSettings().activePlaylistId)).then((pl) => {
      if (!pl || pl.disabled || isFilePlaylist(pl)) return;
      if (pl.updateOnStart || Date.now() - pl.updatedAt > (pl.updateIntervalHours ?? 24) * 3600_000) void refreshPlaylist(pl, true);
    });
  }, [open, refreshPlaylist]);

  /** Opens a playlist; one that came from a back-up is empty and is loaded first. */
  const openPlaylist = useCallback(
    async (id: string) => {
      const pl = await open(id);
      if (pl && !pl.updatedAt) await refreshPlaylist(pl);
      return pl;
    },
    [open, refreshPlaylist],
  );

  // ---- What the screens show ----

  const custom = useMemo(() => {
    void groupsRev;
    return playlist ? loadPlaylistGroupCustom(playlist.id) : null;
  }, [playlist, groupsRev]);

  const lockedLive = useMemo(() => hiddenByPin(parental, playlist?.id, 'LIVE'), [parental, playlist?.id]);
  const lockedMovies = useMemo(() => hiddenByPin(parental, playlist?.id, 'MOVIE'), [parental, playlist?.id]);
  const lockedSeries = useMemo(() => hiddenByPin(parental, playlist?.id, 'SERIES'), [parental, playlist?.id]);
  const movies = useMemo(() => (lockedMovies.size ? content.movies.filter((m) => !lockedMovies.has(m.groupId)) : content.movies), [content.movies, lockedMovies]);
  const series = useMemo(() => (lockedSeries.size ? content.series.filter((m) => !lockedSeries.has(m.groupId)) : content.series), [content.series, lockedSeries]);

  const channels = useMemo(() => {
    const hidden = new Set([...(custom?.hiddenLiveIds ?? []), ...lockedLive]);
    const days = playlist?.catchupDays;
    // With 100,000 channels only what is needed.
    const shown = hidden.size ? content.channels.filter((c) => !hidden.has(c.groupId)) : content.channels;
    const list = days || Object.keys(renames).length
      ? shown.map((c) => (renames[c.id] || (days && c.catchupDays) ? { ...c, name: renames[c.id] ?? c.name, catchupDays: c.catchupDays && (days ?? c.catchupDays) } : c))
      : shown;
    if (settings.guideSort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [content.channels, custom, lockedLive, playlist?.catchupDays, renames, settings.guideSort]);

  const favouriteSet = useMemo(() => new Set(favourites), [favourites]);

  const liveGroups = useMemo((): GroupItem[] => {
    const counts = new Map<string, number>();
    for (const c of channels) counts.set(c.groupId, (counts.get(c.groupId) ?? 0) + 1);
    const own = custom ? applyGroupCustomization(content.groups, custom.hiddenLiveIds, custom.liveSort, settings.groupSortDefault, custom.liveOrder) : content.groups;
    const list: GroupItem[] = [];
    if (settings.showFavoritesGroup) list.push({ id: FAVOURITES, name: 'Favourites', count: favouriteSet.size ? channels.filter((c) => favouriteSet.has(c.id)).length : 0 });
    if (settings.showRecentGroup) list.push({ id: RECENT, name: 'Recent', count: recent.length });
    if (settings.showAllGroup) list.push({ id: ALL, name: 'All channels', count: channels.length });
    return [...list, ...own.map((g) => ({ id: g.id, name: g.name, count: counts.get(g.id) ?? 0, locked: lockedLive.has(g.id) }))];
  }, [channels, content.groups, custom, favouriteSet, lockedLive, recent.length, settings]);

  const vodGroups = useCallback(
    (kind: 'movie' | 'series'): GroupItem[] => {
      const items: Array<{ id: string; groupId: string }> = kind === 'movie' ? movies : series;
      const locked = kind === 'movie' ? lockedMovies : lockedSeries;
      const counts = new Map<string, number>();
      for (const m of items) counts.set(m.groupId, (counts.get(m.groupId) ?? 0) + 1);
      const own = content.vodGroups.filter((g) => g.kind === kind);
      const sorted = !custom
        ? own
        : kind === 'movie'
          ? applyGroupCustomization(own, custom.hiddenMovieIds, custom.movieSort, settings.groupSortDefault, custom.movieOrder)
          : applyGroupCustomization(own, custom.hiddenSeriesIds, custom.seriesSort, settings.groupSortDefault, custom.seriesOrder);
      return [
        { id: ALL, name: 'All', count: items.length },
        { id: FAVOURITES, name: 'Favourites', count: favouriteSet.size ? items.filter((m) => favouriteSet.has(m.id)).length : 0 },
        { id: RECENT, name: 'Continue watching', count: 0 },
        ...sorted.map((g) => ({ id: g.id, name: g.name, count: counts.get(g.id) ?? 0, locked: locked.has(g.id) })),
      ];
    },
    [content, custom, favouriteSet, lockedMovies, lockedSeries, movies, series, settings.groupSortDefault],
  );

  const guide = useMemo(() => {
    const map = new Map<string, Programme[]>();
    for (const p of programmes) {
      const list = map.get(p.channelEpgId);
      if (list) list.push(p);
      else map.set(p.channelEpgId, [p]);
    }
    for (const list of map.values()) list.sort((a, b) => a.startMs - b.startMs);
    return map;
  }, [programmes]);

  const channelsIn = useCallback(
    (groupId: string): Channel[] => {
      if (groupId === ALL) return channels;
      if (groupId === FAVOURITES) return channels.filter((c) => favouriteSet.has(c.id));
      if (groupId === RECENT) {
        const byId = new Map(channels.map((c) => [c.id, c]));
        return recent.map((id) => byId.get(id)).filter((c): c is Channel => Boolean(c));
      }
      return channels.filter((c) => c.groupId === groupId);
    },
    [channels, favouriteSet, recent],
  );

  return {
    ready, settings, updateSettings, playlists, playlist, ...content, movies, series, channels, channelsIn, liveGroups, vodGroups, programmes, guide, progress, favouriteSet,
    now, syncingId, epgSyncing, toast, notify, open: openPlaylist, refreshPlaylist,
    refreshAll: async () => {
      for (const p of playlists) if (!p.disabled && !isFilePlaylist(p)) await refreshPlaylist(p);
    },
    refreshGuide: () => (playlist ? refreshGuide(playlist, content.channels, true) : undefined),
    clearGuide: async () => {
      if (!playlist) return;
      await saveProgrammes(playlist.id, []);
      setProgrammes([]);
      notify('TV guide cleared');
    },
    renameChannel: (id: string, name: string) => setRenames({ ...saveChannelRename(id, name) }),
    restored: async () => {
      readOwn();
      await openPlaylist(loadSettings().activePlaylistId ?? '');
    },
    groupsChanged: () => setGroupsRev((v) => v + 1),
    renamePlaylist: async (id: string, name: string) => {
      const target = playlists.find((p) => p.id === id);
      if (!target) return;
      await updatePlaylistRecord({ ...target, name });
      setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
    },
    changePlaylist: async (pl: Playlist, patch: Partial<Playlist>, resync = false) => {
      const updated = { ...pl, ...patch };
      await updatePlaylistRecord(updated);
      setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? updated : p)));
      if (resync) return refreshPlaylist(updated);
      if (patch.preferredFormat) {
        await rewritePlaylistChannelUrls(pl.id, patch.preferredFormat);
        await open(playlist?.id);
      }
      if (patch.customEpgUrl !== undefined && pl.id === playlist?.id) void refreshGuide(updated, content.channels, true);
      return undefined;
    },
    removePlaylist: async (id: string) => {
      await deletePlaylist(id);
      readOwn();
      await open(playlist?.id === id ? null : playlist?.id);
      notify('Playlist removed');
    },
    toggleFavourite: (id: string) => {
      const next = favouriteSet.has(id) ? favourites.filter((f) => f !== id) : [id, ...favourites];
      saveFavourites(next);
      setFavourites(next);
      notify(favouriteSet.has(id) ? 'Removed from My list' : 'Added to My list');
    },
    watched: (id: string) => {
      setRecent(pushRecent(id, settings.recentCount));
      updateSettings({ lastChannelId: id });
    },
    /** Saved while a film runs; the screens learn it when the player closes (`tell`), so that they are not drawn again and again. */
    saveProgress: (entry: WatchProgress, tell: boolean) => {
      if (tell) setProgress((prev) => new Map(prev).set(entry.id, entry));
      void saveWatchProgress(entry);
    },
    forgetProgress: (ids: string[]) => {
      setProgress((prev) => {
        const next = new Map(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      void deleteWatchProgress(ids);
      notify('Removed from Continue watching');
    },
  };
}

export type Library = ReturnType<typeof useLibraryState>;

const LibraryContext = createContext<Library | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  return <LibraryContext.Provider value={useLibraryState()}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): Library {
  const library = useContext(LibraryContext);
  if (!library) throw new Error('No library');
  return library;
}

/** What is on now and next, and what was on before. */
export function schedule(guide: Map<string, Programme[]>, channel: Channel | null, now: number) {
  const list = (channel?.epgId && guide.get(channel.epgId)) || [];
  const at = list.findIndex((p) => p.startMs <= now && p.stopMs > now);
  return {
    now: at >= 0 ? list[at] : undefined,
    next: list.filter((p) => p.startMs > now).slice(0, 5),
    earlier: list.filter((p) => p.stopMs <= now).slice(-5).reverse(),
  };
}
