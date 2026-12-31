import type {
  AppSettings,
  Channel,
  Group,
  Movie,
  Playlist,
  PlaylistGroupCustomization,
  Programme,
  Series,
  VodGroup,
  WatchProgress,
} from '../types';

const DB_NAME = 'solapuri_streams_tv';
const DB_VERSION = 3;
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
  epgUpdateOnStart: true,
  searchShowHistory: true,
  searchFavoritesFirst: false,
  searchStay: true,
  streamHistory: true,
  rev: 1,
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
      // Since 1.0.3 the long lists are kept here in packs; the stores above are read until the playlist's next update.
      if (!db.objectStoreNames.contains('lists')) db.createObjectStore('lists');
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

/** Rows in one saved pack. One by one, 100,000 channels took over a minute on a slow TV; in packs, a few seconds. */
const PACK = 500;
/** Packs written or read before the app gets a moment to draw and answer the remote. */
const STEP = 4;

type ListName = 'groups' | 'channels' | 'vodGroups' | 'movies' | 'series' | 'programmes';
const CONTENT: ListName[] = ['groups', 'channels', 'vodGroups', 'movies', 'series'];

/** Every key that starts with "<prefix>:". */
function keysUnder(prefix: string): IDBKeyRange {
  return IDBKeyRange.bound(`${prefix}:`, `${prefix};`, false, true);
}

/** Replaces a playlist's list. `tx` covers 'lists' and the list's old store. */
async function writeList(tx: IDBTransaction, name: ListName, playlistId: string, rows: unknown[]): Promise<void> {
  tx.objectStore(name).delete(keysUnder(playlistId));
  const store = tx.objectStore('lists');
  store.delete(keysUnder(`${playlistId}:${name}`));
  for (let i = 0, n = 0; i < rows.length; i += PACK, n++) {
    const req = store.put(rows.slice(i, i + PACK), `${playlistId}:${name}:${String(n).padStart(6, '0')}`);
    if (n % STEP === STEP - 1) await reqToPromise(req);
  }
}

/** All values under a key range, read in steps: everything at once stops the picture and the remote. */
async function readSteps<T>(db: IDBDatabase, store: string, range: IDBKeyRange, step: number, take: (values: T[]) => void): Promise<void> {
  let from: IDBKeyRange = range;
  for (;;) {
    const os = db.transaction(store, 'readonly').objectStore(store);
    const [values, keys] = await Promise.all([reqToPromise(os.getAll(from, step)) as Promise<T[]>, reqToPromise(os.getAllKeys(from, step))]);
    take(values);
    if (values.length < step) return;
    from = IDBKeyRange.bound(keys[keys.length - 1], range.upper, true, true);
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function readList<T>(name: ListName, playlistId: string): Promise<T[]> {
  const db = await openDb();
  const all: T[] = [];
  const add = (rows: T[]) => {
    for (const r of rows) all.push(r);
  };
  await readSteps<T[]>(db, 'lists', keysUnder(`${playlistId}:${name}`), STEP * 2, (packs) => packs.forEach(add));
  // Saved by 1.0.2 or older and not updated since.
  if (all.length === 0) await readSteps<T>(db, name, keysUnder(playlistId), PACK * STEP * 2, add);
  return all;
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
  const tx = db.transaction(['playlists', 'lists', ...CONTENT], 'readwrite');

  // One transaction: if anything fails, the saved playlist stays as it was.
  const done = txDone(tx);
  done.catch(() => {}); // a failed write is reported by the write itself
  tx.objectStore('playlists').put(playlist);
  await writeList(tx, 'groups', playlist.id, groups);
  await writeList(tx, 'channels', playlist.id, channels);
  await writeList(tx, 'vodGroups', playlist.id, vodGroups);
  await writeList(tx, 'movies', playlist.id, movies);
  await writeList(tx, 'series', playlist.id, series);
  await done;
}

export async function updatePlaylistRecord(playlist: Playlist): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('playlists', 'readwrite');
  tx.objectStore('playlists').put(playlist);
  await txDone(tx);
}

export async function deletePlaylist(playlistId: string): Promise<void> {
  const db = await openDb();
  const stores = ['lists', ...CONTENT, 'programmes', 'watchProgress'];
  const tx = db.transaction(['playlists', ...stores], 'readwrite');
  tx.objectStore('playlists').delete(playlistId);
  for (const name of stores) tx.objectStore(name).delete(keysUnder(playlistId));
  await txDone(tx);
  forgetPlaylistSettings(playlistId);
}

/** A deleted playlist takes its own settings with it: groups, favourites, recent channels, own names, display modes. */
function forgetPlaylistSettings(playlistId: string): void {
  const mine = `${playlistId}:`;
  localStorage.removeItem(GROUP_CUSTOM_PREFIX + playlistId);
  saveFavourites(loadFavourites().filter((id) => !id.startsWith(mine)));
  localStorage.setItem(RECENT_KEY, JSON.stringify(loadRecent().filter((id) => !id.startsWith(mine))));
  localStorage.setItem(CHANNEL_RENAMES_KEY, JSON.stringify(Object.fromEntries(Object.entries(loadChannelRenames()).filter(([id]) => !id.startsWith(mine)))));
  const settings = loadSettings();
  const aspectItems = Object.fromEntries(Object.entries(settings.aspectItems).filter(([k]) => !k.slice(k.indexOf('/') + 1).startsWith(mine)));
  saveSettings({ ...settings, aspectItems });
}

export type LiveContent = { groups: Group[]; channels: Channel[]; vodGroups: VodGroup[] };
export type VodContent = { movies: Movie[]; series: Series[] };

export async function getPlaylistGroups(playlistId: string): Promise<{ groups: Group[]; vodGroups: VodGroup[] }> {
  const [groups, vodGroups] = await Promise.all([readList<Group>('groups', playlistId), readList<VodGroup>('vodGroups', playlistId)]);
  groups.sort((a, b) => a.order - b.order);
  vodGroups.sort((a, b) => a.order - b.order);
  return { groups, vodGroups };
}

export async function getLiveContent(playlistId: string): Promise<LiveContent> {
  const groups = await getPlaylistGroups(playlistId);
  const channels = await readList<Channel>('channels', playlistId);
  channels.sort((a, b) => a.number - b.number);
  return { ...groups, channels };
}

export async function getVodContent(playlistId: string): Promise<VodContent> {
  const movies = await readList<Movie>('movies', playlistId);
  return { movies, series: await readList<Series>('series', playlistId) };
}

export async function getPlaylistContent(playlistId: string): Promise<LiveContent & VodContent> {
  return { ...(await getLiveContent(playlistId)), ...(await getVodContent(playlistId)) };
}

/** The channel watched last, on its own: at the next start it plays before the whole list is read. */
export async function saveLastChannel(ch: Channel): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('lists', 'readwrite');
  tx.objectStore('lists').put(ch, `${ch.playlistId}:last`);
  await txDone(tx);
}

export async function getLastChannel(playlistId: string): Promise<Channel | null> {
  const db = await openDb();
  return ((await reqToPromise(db.transaction('lists', 'readonly').objectStore('lists').get(`${playlistId}:last`))) as Channel | undefined) ?? null;
}

export async function saveProgrammes(playlistId: string, programmes: Programme[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['lists', 'programmes'], 'readwrite');
  const done = txDone(tx);
  done.catch(() => {}); // a failed write is reported by the write itself
  await writeList(tx, 'programmes', playlistId, programmes);
  await done;
}

export async function getProgrammes(playlistId: string): Promise<Programme[]> {
  return readList<Programme>('programmes', playlistId);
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
      // Until 1.0.2 "Stay on search screen" was off without anybody having chosen it; turned on once.
      searchStay: parsed.rev === undefined ? true : Boolean(parsed.searchStay),
      rev: 1,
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

/** Another output format: the same channels with .ts or .m3u8 addresses. */
export async function rewritePlaylistChannelUrls(playlistId: string, format: 'ts' | 'm3u8'): Promise<void> {
  const channels = (await readList<Channel>('channels', playlistId)).map((ch) => ({ ...ch, streamUrl: ch.streamUrl.replace(/\.(ts|m3u8)(\?|$)/i, `.${format}$2`) }));
  const db = await openDb();
  const tx = db.transaction(['lists', 'channels'], 'readwrite');
  const done = txDone(tx);
  done.catch(() => {});
  await writeList(tx, 'channels', playlistId, channels);
  await done;
}
