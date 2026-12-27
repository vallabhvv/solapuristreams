import { loadingPart, loadingRows } from '../../loading';
import type {
  AppSettings,
  Channel,
  Group,
  Movie,
  NowNextEpg,
  Playlist,
  PlaylistGroupCustomization,
  Programme,
  Series,
  VodGroup,
  WatchProgress,
} from '../types';

const DB_NAME = 'solapuri_streams_tv';
const DB_VERSION = 2;
const SETTINGS_KEY = 'solapuri.settings.v1';
const FAVOURITES_KEY = 'solapuri.favourites.v1';
const RECENT_KEY = 'solapuri.recent.v1';
const GROUP_CUSTOM_PREFIX = 'solapuri.groupcustom.v1.';
const CHANNEL_RENAMES_KEY = 'solapuri.renames.v1';

export const DEFAULT_SETTINGS: AppSettings = {
  activePlaylistId: null,
  lastChannelId: null,
  displayMode: 'normal',
  aspectVod: 'normal',
  aspectItems: {},
  audioDelayMs: 0,
  menuHidden: [],
  autoPlayLastChannel: true,
  showNextEpisodePrompt: true,
  confirmExit: true,
  userAgent: '',
  sleepMinutes: 0,
  guideSort: 'playlist',
  guideShowPreview: true,
  guideNamesEditor: true,
  guideShowNumbers: true,
  guideShowNames: true,
  guideTwoLineNames: false,
  guideHighlightChannel: true,
  guideTwoLineTitles: false,
  guideHighlightNow: true,
  guideProgressOnly: false,
  guideDimPast: true,
  guideShowNowLine: true,
  listShowPrograms: true,
  listAutoplay: false,
  listStay: false,
  infoCard: false,
  infoOnSwitch: true,
  infoGroup: true,
  infoShowClock: true,
  infoProgramText: true,
  infoTextOnSwitchOnly: false,
  infoShowNext: true,
  infoMedia: true,
  infoResolutionLabels: false,
  blackOnSwitch: false,
  recentCount: 20,
  panelsTimeoutSec: 5,
  cornerClock: '',
  groupSortDefault: 'playlist',
  showFavoritesGroup: true,
  showAllGroup: true,
  showRecentGroup: true,
  fontSize: 'normal',
  themeBackground: 'brand',
  themeAccent: 'brand',
  selectionWhite: false,
  uiOpacity: 96,
  bufferSize: 'normal',
  vodSkipSecs: 10,
  epgUpdateHours: 24,
  pinFor: ['playlists'],
  pinGraceMin: 5,
  remindTimeoutSec: 30,
  remindAction: 'dismiss',
  recordBeforeMin: 0,
  recordAfterMin: 0,
  externalPlayer: false,
  epgUpdateOnStart: true,
  searchShowHistory: true,
  searchFavoritesFirst: false,
  searchStay: false,
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('playlists')) {
        db.createObjectStore('playlists', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('groups')) {
        const groups = db.createObjectStore('groups', { keyPath: 'id' });
        groups.createIndex('byPlaylist', 'playlistId', { unique: false });
      }
      if (!db.objectStoreNames.contains('channels')) {
        const channels = db.createObjectStore('channels', { keyPath: 'id' });
        channels.createIndex('byPlaylist', 'playlistId', { unique: false });
      }
      if (!db.objectStoreNames.contains('vodGroups')) {
        const vg = db.createObjectStore('vodGroups', { keyPath: 'id' });
        vg.createIndex('byPlaylist', 'playlistId', { unique: false });
      }
      if (!db.objectStoreNames.contains('movies')) {
        const mv = db.createObjectStore('movies', { keyPath: 'id' });
        mv.createIndex('byPlaylist', 'playlistId', { unique: false });
      }
      if (!db.objectStoreNames.contains('series')) {
        const sr = db.createObjectStore('series', { keyPath: 'id' });
        sr.createIndex('byPlaylist', 'playlistId', { unique: false });
      }
      if (!db.objectStoreNames.contains('programmes')) {
        const pr = db.createObjectStore('programmes', { keyPath: 'id' });
        pr.createIndex('byPlaylist', 'playlistId', { unique: false });
      }
      if (!db.objectStoreNames.contains('watchProgress')) {
        const wp = db.createObjectStore('watchProgress', { keyPath: 'id' });
        wp.createIndex('byPlaylist', 'playlistId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Rows written before the app gets a moment to draw and answer the remote. */
const SAVE_STEP = 1000;

/** Saves many rows in one transaction, in steps, so a huge playlist does not freeze the screen. */
async function putAll<T>(store: IDBObjectStore, rows: T[], saved: (rows: number) => void = () => {}): Promise<void> {
  for (let i = 0; i < rows.length; i += SAVE_STEP) {
    const end = Math.min(rows.length, i + SAVE_STEP);
    for (let k = i; k < end - 1; k++) store.put(rows[k]);
    await reqToPromise(store.put(rows[end - 1]));
    saved(end);
  }
}

/** Every row of a playlist in a store whose ids start with "<playlist id>:" (all lists made by clients.ts). */
function playlistRows(playlistId: string): IDBKeyRange {
  return IDBKeyRange.bound(`${playlistId}:`, `${playlistId};`, false, true);
}

async function deleteByIndex(index: IDBIndex, key: string, store: IDBObjectStore): Promise<void> {
  const keys = await reqToPromise(index.getAllKeys(key));
  for (const k of keys) store.delete(k);
}

export async function getPlaylists(): Promise<Playlist[]> {
  const db = await openDb();
  const tx = db.transaction('playlists', 'readonly');
  const items = await reqToPromise(tx.objectStore('playlists').getAll());
  return (items as Playlist[]).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function savePlaylistData(
  playlist: Playlist,
  groups: Group[],
  channels: Channel[],
  vodGroups: VodGroup[] = [],
  movies: Movie[] = [],
  series: Series[] = [],
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(
    ['playlists', 'groups', 'channels', 'vodGroups', 'movies', 'series'],
    'readwrite',
  );

  // One transaction: if anything fails, the saved playlist stays as it was.
  const done = txDone(tx);
  done.catch(() => {}); // a failed write is reported by the write itself
  const lists: Array<[string, unknown[]]> = [
    ['groups', groups],
    ['channels', channels],
    ['vodGroups', vodGroups],
    ['movies', movies],
    ['series', series],
  ];
  const total = lists.reduce((n, [, rows]) => n + rows.length, 0);
  let before = 0;
  loadingRows(0, total);
  tx.objectStore('playlists').put(playlist);
  for (const [name, rows] of lists) {
    const store = tx.objectStore(name);
    store.delete(playlistRows(playlist.id));
    await putAll(store, rows, (n) => loadingRows(before + n, total));
    before += rows.length;
  }
  await done;
  loadingPart('saving', { state: 'done', detail: total.toLocaleString() });
  loadingPart('opening', { state: 'running' });
}

export async function updatePlaylistRecord(playlist: Playlist): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('playlists', 'readwrite');
  tx.objectStore('playlists').put(playlist);
  await txDone(tx);
}

export async function deletePlaylist(playlistId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(
    ['playlists', 'groups', 'channels', 'vodGroups', 'movies', 'series', 'programmes', 'watchProgress'],
    'readwrite',
  );
  tx.objectStore('playlists').delete(playlistId);
  await Promise.all([
    deleteByIndex(tx.objectStore('groups').index('byPlaylist'), playlistId, tx.objectStore('groups')),
    deleteByIndex(tx.objectStore('channels').index('byPlaylist'), playlistId, tx.objectStore('channels')),
    deleteByIndex(tx.objectStore('vodGroups').index('byPlaylist'), playlistId, tx.objectStore('vodGroups')),
    deleteByIndex(tx.objectStore('movies').index('byPlaylist'), playlistId, tx.objectStore('movies')),
    deleteByIndex(tx.objectStore('series').index('byPlaylist'), playlistId, tx.objectStore('series')),
    deleteByIndex(tx.objectStore('programmes').index('byPlaylist'), playlistId, tx.objectStore('programmes')),
    deleteByIndex(tx.objectStore('watchProgress').index('byPlaylist'), playlistId, tx.objectStore('watchProgress')),
  ]);
  await txDone(tx);
}

export async function getPlaylistContent(playlistId: string): Promise<{
  groups: Group[];
  channels: Channel[];
  vodGroups: VodGroup[];
  movies: Movie[];
  series: Series[];
}> {
  const db = await openDb();
  const tx = db.transaction(['groups', 'channels', 'vodGroups', 'movies', 'series'], 'readonly');
  const [groups, channels, vodGroups, movies, series] = await Promise.all([
    reqToPromise(tx.objectStore('groups').index('byPlaylist').getAll(playlistId)) as Promise<Group[]>,
    reqToPromise(tx.objectStore('channels').index('byPlaylist').getAll(playlistId)) as Promise<Channel[]>,
    reqToPromise(tx.objectStore('vodGroups').index('byPlaylist').getAll(playlistId)) as Promise<VodGroup[]>,
    reqToPromise(tx.objectStore('movies').index('byPlaylist').getAll(playlistId)) as Promise<Movie[]>,
    reqToPromise(tx.objectStore('series').index('byPlaylist').getAll(playlistId)) as Promise<Series[]>,
  ]);
  groups.sort((a, b) => a.order - b.order);
  channels.sort((a, b) => a.number - b.number);
  vodGroups.sort((a, b) => a.order - b.order);
  return { groups, channels, vodGroups, movies, series };
}

export async function saveProgrammes(playlistId: string, programmes: Programme[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('programmes', 'readwrite');
  const store = tx.objectStore('programmes');
  const done = txDone(tx);
  done.catch(() => {}); // a failed write is reported by the write itself
  store.delete(playlistRows(playlistId));
  await putAll(store, programmes);
  await done;
}

export async function getProgrammes(playlistId: string): Promise<Programme[]> {
  const db = await openDb();
  const tx = db.transaction('programmes', 'readonly');
  return (await reqToPromise(tx.objectStore('programmes').index('byPlaylist').getAll(playlistId))) as Programme[];
}

export function buildNowNextMap(programmes: Programme[], nowMs = Date.now()): Map<string, NowNextEpg> {
  const byCh = new Map<string, Programme[]>();
  for (const p of programmes) {
    if (p.stopMs < nowMs) continue;
    const list = byCh.get(p.channelEpgId);
    if (list) list.push(p);
    else byCh.set(p.channelEpgId, [p]);
  }
  const map = new Map<string, NowNextEpg>();
  for (const [epgId, list] of byCh) {
    list.sort((a, b) => a.startMs - b.startMs);
    const now = list.find((p) => p.startMs <= nowMs && p.stopMs > nowMs);
    const next = list.find((p) => p.startMs > nowMs);
    if (now || next) map.set(epgId, { now, next });
  }
  return map;
}

export async function getWatchProgressMap(playlistId: string): Promise<Map<string, WatchProgress>> {
  const db = await openDb();
  const tx = db.transaction('watchProgress', 'readonly');
  const items = (await reqToPromise(tx.objectStore('watchProgress').index('byPlaylist').getAll(playlistId))) as WatchProgress[];
  return new Map(items.map((w) => [w.id, w]));
}

export async function saveWatchProgress(entry: WatchProgress): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('watchProgress', 'readwrite');
  tx.objectStore('watchProgress').put(entry);
  await txDone(tx);
}

/** Remove from Continue watching: forgets where these movies / episodes were stopped. */
export async function deleteWatchProgress(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  const tx = db.transaction('watchProgress', 'readwrite');
  const store = tx.objectStore('watchProgress');
  for (const id of ids) store.delete(id);
  await txDone(tx);
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings> & { displayMode?: string; aspectVod?: string };
    const normalizeMode = (m?: string): AppSettings['displayMode'] => {
      if (!m || m === 'fit') return 'normal';
      return m as AppSettings['displayMode'];
    };
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      displayMode: normalizeMode(parsed.displayMode),
      aspectVod: normalizeMode(parsed.aspectVod),
      aspectItems: parsed.aspectItems ?? {},
      menuHidden: Array.isArray(parsed.menuHidden) ? parsed.menuHidden : [],
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(next: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
}

export function loadChannelRenames(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CHANNEL_RENAMES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveChannelRename(channelId: string, newName: string): Record<string, string> {
  const cur = loadChannelRenames();
  const trimmed = newName.trim();
  if (!trimmed) delete cur[channelId];
  else cur[channelId] = trimmed;
  localStorage.setItem(CHANNEL_RENAMES_KEY, JSON.stringify(cur));
  return cur;
}

export function loadFavourites(): string[] {
  try {
    const raw = localStorage.getItem(FAVOURITES_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function saveFavourites(ids: string[]): void {
  localStorage.setItem(FAVOURITES_KEY, JSON.stringify(ids));
}

export function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function pushRecent(channelId: string, maxCount = 20): string[] {
  const next = [channelId, ...loadRecent().filter((id) => id !== channelId)].slice(0, Math.max(5, maxCount));
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  return next;
}

const DEFAULT_GROUP_CUSTOM: PlaylistGroupCustomization = {
  hiddenLiveIds: [],
  hiddenMovieIds: [],
  hiddenSeriesIds: [],
  liveSort: 'default',
  movieSort: 'default',
  seriesSort: 'default',
  liveOrder: [],
  movieOrder: [],
  seriesOrder: [],
};

export function loadPlaylistGroupCustom(playlistId: string): PlaylistGroupCustomization {
  try {
    const raw = localStorage.getItem(GROUP_CUSTOM_PREFIX + playlistId);
    if (!raw) return DEFAULT_GROUP_CUSTOM;
    return { ...DEFAULT_GROUP_CUSTOM, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_GROUP_CUSTOM;
  }
}

export function savePlaylistGroupCustom(playlistId: string, next: PlaylistGroupCustomization): void {
  localStorage.setItem(GROUP_CUSTOM_PREFIX + playlistId, JSON.stringify(next));
}

export async function clearAllWatchProgress(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('watchProgress', 'readwrite');
  tx.objectStore('watchProgress').clear();
  await txDone(tx);
}

export async function rewritePlaylistChannelUrls(playlistId: string, format: 'ts' | 'm3u8'): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('channels', 'readwrite');
  const store = tx.objectStore('channels');
  const list = (await reqToPromise(store.index('byPlaylist').getAll(playlistId))) as Channel[];
  for (const ch of list) {
    const updatedUrl = ch.streamUrl.replace(/\.(ts|m3u8)(\?|$)/i, `.${format}$2`);
    if (updatedUrl !== ch.streamUrl) {
      store.put({ ...ch, streamUrl: updatedUrl });
    }
  }
  await txDone(tx);
}
