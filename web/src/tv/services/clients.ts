import { beginLoading, endLoading, guideLoading, loadingBytes, loadingPart, megabytes, type PartId } from '../../loading';
import { isTv, openDirect } from '../../net';
import { archiveProgrammes, catchupZone, type ArchiveEntry } from './catchup';
import { parseStreamAddress, type PropLine } from './streamAddress';
import type {
  Channel,
  Episode,
  Group,
  Movie,
  MovieDetails,
  Playlist,
  PlaylistKind,
  Programme,
  Series,
  SeriesDetails,
  VodGroup,
} from '../types';

export interface SyncResult {
  playlist: Playlist;
  groups: Group[];
  channels: Channel[];
  vodGroups: VodGroup[];
  movies: Movie[];
  series: Series[];
  /** Parts the server did not answer for: an update keeps the saved ones (keepSaved). */
  failed?: { live?: boolean; movies?: boolean; series?: boolean };
}

export interface AddPlaylistInput {
  id?: string;
  name: string;
  kind: PlaylistKind;
  serverUrl: string;
  username?: string;
  password?: string;
  mac?: string;
  preferredFormat?: 'ts' | 'm3u8';
  includeLive?: boolean;
  includeVod?: boolean;
  customEpgUrl?: string;
  /** The text of a playlist file chosen on this device (serverUrl is then "file:<name>"). */
  m3uText?: string;
}

/** A playlist read from a file: it can only be updated by choosing the file again. */
export const isFilePlaylist = (pl: { serverUrl: string }): boolean => pl.serverUrl.startsWith('file:');

/** Guides are kept in memory; TVs have much less of it than phones and computers. */
const MAX_PROGRAMMES = isTv() ? 25_000 : 150_000;

const REQUEST_TIMEOUT_MS = 22_000;

/** XMLTV guides are often gzip files. */
async function readText(res: Response, came: (bytes: number) => void): Promise<string> {
  const reader = res.body?.getReader();
  const parts: BlobPart[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as BlobPart);
    came((size += value.length));
  }
  const bytes = new Uint8Array(await (reader ? new Response(new Blob(parts)) : res).arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed (.gz) TV guides.');
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

/** `timeoutMs` without anything coming, not for all of it: a big list needs minutes on a slow connection. */
async function fetchText(url: string, timeoutMs = REQUEST_TIMEOUT_MS, came: (bytes: number) => void = () => {}): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('No network connection. Please check your internet connection and try again.');
  }
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await openDirect(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    return await readText(res, (bytes) => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), timeoutMs);
      came(bytes);
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Timed out waiting for the playlist server.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson<T>(url: string, timeoutMs = REQUEST_TIMEOUT_MS, came?: (bytes: number) => void): Promise<T> {
  const text = await fetchText(url, timeoutMs, came);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('Unexpected response from server (invalid JSON).');
  }
}

export function normaliseBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

/** Reports how far it is (loading.ts). Whoever calls this ends that with endLoading() once the playlist is open. */
export async function syncPlaylist(input: AddPlaylistInput): Promise<SyncResult> {
  const id = input.id ?? `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const wanted: PartId[] = input.kind === 'xtream'
    ? ['login', ...(input.includeLive !== false ? ['channels' as const] : []), ...(input.includeVod !== false ? ['movies' as const, 'series' as const] : [])]
    : ['channels'];
  beginLoading(input.name.trim(), Boolean(input.id), [...wanted, 'saving', 'opening']);
  try {
    if (input.kind === 'xtream') return await syncXtream({ ...input, id });
    if (input.kind === 'm3u') return await syncM3u({ ...input, id });
    throw new Error('Unsupported playlist type. Please use Xtream Codes or an M3U playlist URL.');
  } catch (err) {
    endLoading();
    throw err;
  }
}

interface XtreamCategory {
  category_id?: string | number;
  category_name?: string;
}

interface XtreamStream {
  stream_id?: string | number;
  name?: string;
  stream_icon?: string;
  epg_channel_id?: string;
  category_id?: string | number;
  tv_archive?: string | number;
  tv_archive_duration?: string | number;
}

interface XtreamVodItem {
  stream_id?: string | number;
  name?: string;
  stream_icon?: string;
  rating?: string | number;
  added?: string | number;
  category_id?: string | number;
  container_extension?: string;
}

interface XtreamSeriesItem {
  series_id?: string | number;
  name?: string;
  cover?: string;
  plot?: string;
  genre?: string;
  releaseDate?: string;
  release_date?: string;
  rating?: string | number;
  category_id?: string | number;
}

function xtreamApiBase(base: string, username: string, password: string): string {
  const user = encodeURIComponent(username.trim());
  const pass = encodeURIComponent(password.trim());
  return `${base}/player_api.php?username=${user}&password=${pass}`;
}

function cleanStr(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  return s && s.toLowerCase() !== 'null' ? s : undefined;
}

function buildCategoryGroups(
  playlistId: string,
  prefix: string,
  rawCats: XtreamCategory[],
): { groups: Array<{ id: string; name: string; order: number }>; validIds: Set<string> } {
  const groups: Array<{ id: string; name: string; order: number }> = [];
  const validIds = new Set<string>();
  if (Array.isArray(rawCats)) {
    rawCats.forEach((cat, idx) => {
      const cid = String(cat.category_id ?? '').trim();
      const name = (cat.category_name ?? '').trim();
      if (!cid || !name) return;
      const gid = `${playlistId}:${prefix}:${cid}`;
      validIds.add(gid);
      groups.push({ id: gid, name, order: idx });
    });
  }
  return { groups, validIds };
}

async function syncXtream(input: AddPlaylistInput & { id: string }): Promise<SyncResult> {
  const base = normaliseBaseUrl(input.serverUrl);
  const rawUser = (input.username ?? '').trim();
  const rawPass = (input.password ?? '').trim();
  const user = encodeURIComponent(rawUser);
  const pass = encodeURIComponent(rawPass);
  if (!base || !rawUser || !rawPass) {
    throw new Error('Enter server URL, username, and password.');
  }

  const api = xtreamApiBase(base, rawUser, rawPass);
  loadingPart('login', { state: 'running' });
  const auth = await fetchJson<{
    user_info?: {
      auth?: number | string;
      status?: string;
      allowed_output_formats?: string[];
      exp_date?: string | number | null;
      max_connections?: string | number | null;
      active_cons?: string | number | null;
    };
    server_info?: { timezone?: string; time_now?: string };
  }>(api);
  if (String(auth.user_info?.auth) === '0') {
    throw new Error('Invalid Xtream username or password.');
  }
  loadingPart('login', { state: 'done' });

  const allowedFormats = Array.isArray(auth.user_info?.allowed_output_formats)
    ? auth.user_info.allowed_output_formats.map((f) => f.toLowerCase())
    : [];
  const wantLive = input.includeLive !== false;
  const wantVod = input.includeVod !== false;
  // Prefer explicit user choice, otherwise MPEG-TS like Android TV (falling back to m3u8 if unsupported).
  const streamExt = input.preferredFormat ?? (allowedFormats.length === 0 || allowedFormats.includes('ts') ? 'ts' : 'm3u8');

  // A part that fails or is not a list is remembered, so an update can keep what is saved instead of emptying it.
  const failed: NonNullable<SyncResult['failed']> = {};
  // `shown`: the part of the progress that this is.
  const part = async <T>(wanted: boolean, action: string, name: keyof typeof failed, timeoutMs?: number, shown?: PartId): Promise<T[]> => {
    if (!wanted) return [];
    if (shown) loadingPart(shown, { state: 'running' });
    const list = await fetchJson<T[]>(`${api}&action=${action}`, timeoutMs, shown && ((bytes) => loadingBytes(shown, bytes))).catch(() => null);
    const ok = Array.isArray(list);
    if (shown) loadingPart(shown, ok ? { state: 'done', detail: list.length.toLocaleString() } : { state: 'failed' });
    if (ok) return list;
    failed[name] = true;
    return [];
  };
  const live = async (): Promise<XtreamStream[]> => {
    loadingPart('channels', { state: 'running' });
    const list = await fetchJson<XtreamStream[]>(`${api}&action=get_live_streams`, 45_000, (bytes) => loadingBytes('channels', bytes));
    loadingPart('channels', Array.isArray(list) ? { state: 'done', detail: list.length.toLocaleString() } : { state: 'failed' });
    return list;
  };
  const [rawLiveCats, rawStreams, rawVodCats, rawVod, rawSeriesCats, rawSeries] = await Promise.all([
    part<XtreamCategory>(wantLive, 'get_live_categories', 'live'),
    wantLive ? live() : Promise.resolve([] as XtreamStream[]),
    part<XtreamCategory>(wantVod, 'get_vod_categories', 'movies'),
    part<XtreamVodItem>(wantVod, 'get_vod_streams', 'movies', 60_000, 'movies'),
    part<XtreamCategory>(wantVod, 'get_series_categories', 'series'),
    part<XtreamSeriesItem>(wantVod, 'get_series', 'series', 60_000, 'series'),
  ]);
  if (!Array.isArray(rawStreams)) failed.live = true;

  if (!Array.isArray(rawStreams) && rawVod.length === 0 && rawSeries.length === 0) {
    throw new Error('No channels, movies, or shows found on this Xtream account.');
  }

  // Live groups + channels
  const liveCat = buildCategoryGroups(input.id, 'g', rawLiveCats);
  const groups: Group[] = liveCat.groups.map((g) => ({ ...g, playlistId: input.id }));
  const ungroupedLiveId = `${input.id}:g:other`;
  let needsUngroupedLive = false;
  const channels: Channel[] = [];

  if (Array.isArray(rawStreams)) {
    rawStreams.forEach((s, index) => {
      const sid = String(s.stream_id ?? '').trim();
      if (!sid) return;
      const rawCat = String(s.category_id ?? '').trim();
      const cand = `${input.id}:g:${rawCat}`;
      const gid = rawCat && liveCat.validIds.has(cand) ? cand : ungroupedLiveId;
      if (gid === ungroupedLiveId) needsUngroupedLive = true;

      channels.push({
        id: `${input.id}:ch:${sid}`,
        playlistId: input.id,
        groupId: gid,
        number: index + 1,
        name: (s.name ?? `Channel ${index + 1}`).trim(),
        logo: cleanStr(s.stream_icon),
        streamUrl: `${base}/live/${user}/${pass}/${sid}.${streamExt}`,
        epgId: cleanStr(s.epg_channel_id),
        catchupDays: Number(s.tv_archive) === 1 ? Number(s.tv_archive_duration) || undefined : undefined,
      });
    });
  }
  if (needsUngroupedLive) {
    groups.push({ id: ungroupedLiveId, playlistId: input.id, name: 'Uncategorized', order: groups.length });
  }

  // Movie groups + movies
  const vodGroups: VodGroup[] = [];
  const mvCat = buildCategoryGroups(input.id, 'mg', rawVodCats);
  mvCat.groups.forEach((g) => vodGroups.push({ ...g, playlistId: input.id, kind: 'movie' }));
  const ungroupedMvId = `${input.id}:mg:other`;
  let needsUngroupedMv = false;
  const movies: Movie[] = [];

  if (Array.isArray(rawVod)) {
    rawVod.forEach((m) => {
      const sid = String(m.stream_id ?? '').trim();
      if (!sid) return;
      const rawCat = String(m.category_id ?? '').trim();
      const cand = `${input.id}:mg:${rawCat}`;
      const gid = rawCat && mvCat.validIds.has(cand) ? cand : ungroupedMvId;
      if (gid === ungroupedMvId) needsUngroupedMv = true;
      const ext = cleanStr(m.container_extension) ?? 'mp4';
      const title = (m.name ?? `Movie ${sid}`).trim();
      const yearMatch = /\((\d{4})\)/.exec(title);

      movies.push({
        id: `${input.id}:mv:${sid}`,
        streamId: sid,
        playlistId: input.id,
        groupId: gid,
        name: title,
        poster: cleanStr(m.stream_icon),
        rating: m.rating !== undefined && String(m.rating).trim() !== '' && String(m.rating) !== '0' ? String(m.rating).trim() : undefined,
        year: yearMatch?.[1],
        ext,
        streamUrl: `${base}/movie/${user}/${pass}/${sid}.${ext}`,
        added: Number(m.added) || undefined,
      });
    });
  }
  if (needsUngroupedMv) {
    vodGroups.push({ id: ungroupedMvId, playlistId: input.id, kind: 'movie', name: 'Uncategorized', order: vodGroups.length });
  }

  // Series groups + series
  const srCat = buildCategoryGroups(input.id, 'sg', rawSeriesCats);
  srCat.groups.forEach((g) => vodGroups.push({ ...g, playlistId: input.id, kind: 'series' }));
  const ungroupedSrId = `${input.id}:sg:other`;
  let needsUngroupedSr = false;
  const series: Series[] = [];

  if (Array.isArray(rawSeries)) {
    rawSeries.forEach((sr) => {
      const sid = String(sr.series_id ?? '').trim();
      if (!sid) return;
      const rawCat = String(sr.category_id ?? '').trim();
      const cand = `${input.id}:sg:${rawCat}`;
      const gid = rawCat && srCat.validIds.has(cand) ? cand : ungroupedSrId;
      if (gid === ungroupedSrId) needsUngroupedSr = true;

      series.push({
        id: `${input.id}:sr:${sid}`,
        seriesId: sid,
        playlistId: input.id,
        groupId: gid,
        name: (sr.name ?? `Series ${sid}`).trim(),
        cover: cleanStr(sr.cover),
        rating: sr.rating !== undefined && String(sr.rating).trim() !== '' && String(sr.rating) !== '0' ? String(sr.rating).trim() : undefined,
        genre: cleanStr(sr.genre),
        plot: cleanStr(sr.plot),
        releaseDate: cleanStr(sr.releaseDate) ?? cleanStr(sr.release_date),
      });
    });
  }
  if (needsUngroupedSr) {
    vodGroups.push({ id: ungroupedSrId, playlistId: input.id, kind: 'series', name: 'Uncategorized', order: vodGroups.length });
  }

  const expSec = Number(auth.user_info?.exp_date);
  const expiresAt = Number.isFinite(expSec) && expSec > 0 ? new Date(expSec * 1000).toLocaleDateString() : undefined;
  const maxConnections = cleanStr(auth.user_info?.max_connections);
  const activeConnections = cleanStr(auth.user_info?.active_cons);

  const label = input.name.trim() || new URL(base).hostname;
  return {
    playlist: {
      id: input.id,
      name: label,
      kind: 'xtream',
      serverUrl: base,
      username: rawUser,
      password: rawPass,
      allowedFormats,
      preferredFormat: streamExt,
      includeLive: wantLive,
      includeVod: wantVod,
      customEpgUrl: input.customEpgUrl,
      expiresAt,
      maxConnections,
      activeConnections,
      serverTimezone: catchupZone(cleanStr(auth.server_info?.timezone), cleanStr(auth.server_info?.time_now), Date.now()),
      updatedAt: Date.now(),
      channelCount: channels.length,
      movieCount: movies.length,
      seriesCount: series.length,
    },
    groups,
    channels,
    vodGroups,
    movies,
    series,
    failed,
  };
}

export interface Account {
  status?: string;
  /** Missing: it never ends. */
  expires?: string;
  active?: string;
  max?: string;
  created?: string;
  formats?: string[];
  zone?: string;
}
/** What the provider says about the account right now. */
export async function fetchAccount(playlist: Playlist): Promise<Account | null> {
  if (playlist.kind !== 'xtream') return null;
  const day = (v: unknown) => (Number(v) > 0 ? new Date(Number(v) * 1000).toLocaleDateString() : undefined);
  const text = (v: unknown) => (typeof v === 'number' ? String(v) : cleanStr(v));
  const { user_info: u, server_info: s } = await fetchJson<{ user_info?: Record<string, unknown>; server_info?: { timezone?: string } }>(xtreamApiBase(playlist.serverUrl, playlist.username ?? '', playlist.password ?? ''));
  if (!u) return null;
  return {
    status: text(u.status), expires: day(u.exp_date), active: text(u.active_cons), max: text(u.max_connections), created: day(u.created_at),
    formats: Array.isArray(u.allowed_output_formats) ? u.allowed_output_formats.map(String) : undefined, zone: cleanStr(s?.timezone),
  };
}

/** The channel's recordings, oldest first. When the server lists none, the archive is offered hour by hour. */
export async function fetchCatchup(playlist: Playlist, channel: Channel): Promise<Programme[]> {
  const api = xtreamApiBase(playlist.serverUrl, playlist.username ?? '', playlist.password ?? '');
  const sid = channel.id.slice(channel.id.lastIndexOf(':') + 1);
  const raw = await fetchJson<{ epg_listings?: ArchiveEntry[] }>(`${api}&action=get_simple_data_table&stream_id=${sid}`).catch(() => null);
  return archiveProgrammes(Array.isArray(raw?.epg_listings) ? raw.epg_listings : [], channel, Date.now());
}

export async function fetchMovieDetails(playlist: Playlist, movie: Movie): Promise<MovieDetails> {
  if (playlist.kind !== 'xtream' || !playlist.username || !playlist.password) {
    return { movie };
  }
  const api = xtreamApiBase(playlist.serverUrl, playlist.username, playlist.password);
  const raw = await fetchJson<{
    info?: {
      plot?: string;
      genre?: string;
      director?: string;
      cast?: string;
      actors?: string;
      releasedate?: string;
      duration_secs?: string | number;
      backdrop_path?: string[] | string;
      movie_image?: string;
      cover_big?: string;
    };
  }>(`${api}&action=get_vod_info&vod_id=${encodeURIComponent(movie.streamId)}`);

  const info = raw.info;
  const backdrop = Array.isArray(info?.backdrop_path)
    ? cleanStr(info?.backdrop_path[0])
    : cleanStr(info?.backdrop_path);

  return {
    movie: {
      ...movie,
      poster: movie.poster ?? cleanStr(info?.movie_image) ?? cleanStr(info?.cover_big),
    },
    plot: cleanStr(info?.plot),
    genre: cleanStr(info?.genre),
    director: cleanStr(info?.director),
    cast: cleanStr(info?.cast) ?? cleanStr(info?.actors),
    backdrop: backdrop ?? cleanStr(info?.cover_big) ?? movie.poster,
    durationSecs: Number(info?.duration_secs) || undefined,
    releaseDate: cleanStr(info?.releasedate) ?? movie.year,
  };
}

export async function fetchSeriesDetails(playlist: Playlist, sr: Series): Promise<SeriesDetails> {
  if (playlist.kind !== 'xtream' || !playlist.username || !playlist.password) {
    return { series: sr, plot: sr.plot, genre: sr.genre, backdrop: sr.cover, seasons: [], episodes: [] };
  }
  const user = encodeURIComponent(playlist.username.trim());
  const pass = encodeURIComponent(playlist.password.trim());
  const api = xtreamApiBase(playlist.serverUrl, playlist.username, playlist.password);

  const raw = await fetchJson<{
    info?: {
      name?: string;
      cover?: string;
      plot?: string;
      genre?: string;
      backdrop_path?: string[] | string;
    };
    episodes?: Record<string, Array<{
      id?: string | number;
      episode_num?: string | number;
      title?: string;
      container_extension?: string;
      season?: string | number;
      movie_image?: string;
      cover?: string;
      info?: {
        duration_secs?: string | number;
        plot?: string;
        movie_image?: string;
        cover_big?: string;
        cover?: string;
        image?: string;
      };
    }>>;
  }>(`${api}&action=get_series_info&series_id=${encodeURIComponent(sr.seriesId)}`);

  const info = raw.info;
  const backdrop = Array.isArray(info?.backdrop_path)
    ? cleanStr(info?.backdrop_path[0])
    : cleanStr(info?.backdrop_path);

  const episodes: Episode[] = [];
  const seasonSet = new Set<number>();

  if (raw.episodes && typeof raw.episodes === 'object') {
    for (const [seasonKey, list] of Object.entries(raw.episodes)) {
      if (!Array.isArray(list)) continue;
      for (const ep of list) {
        const epId = String(ep.id ?? '').trim();
        if (!epId) continue;
        const season = Number(ep.season ?? seasonKey) || 1;
        const number = Number(ep.episode_num) || episodes.length + 1;
        const ext = cleanStr(ep.container_extension) ?? 'mp4';
        seasonSet.add(season);

        const thumb =
          cleanStr(ep.info?.movie_image) ??
          cleanStr(ep.info?.cover_big) ??
          cleanStr(ep.info?.cover) ??
          cleanStr(ep.info?.image) ??
          cleanStr(ep.movie_image) ??
          cleanStr(ep.cover);

        episodes.push({
          id: `${sr.id}:ep:${epId}`,
          episodeId: epId,
          seriesId: sr.id,
          playlistId: playlist.id,
          season,
          number,
          title: cleanStr(ep.title) ?? `Episode ${number}`,
          image: thumb,
          ext,
          durationSecs: Number(ep.info?.duration_secs) || undefined,
          plot: cleanStr(ep.info?.plot),
          streamUrl: `${playlist.serverUrl}/series/${user}/${pass}/${epId}.${ext}`,
        });
      }
    }
  }

  episodes.sort((a, b) => (a.season !== b.season ? a.season - b.season : a.number - b.number));
  const seasons = Array.from(seasonSet).sort((a, b) => a - b);

  return {
    series: { ...sr, cover: sr.cover ?? cleanStr(info?.cover) },
    plot: cleanStr(info?.plot) ?? sr.plot,
    genre: cleanStr(info?.genre) ?? sr.genre,
    backdrop: backdrop ?? sr.cover,
    seasons,
    episodes,
  };
}

function parseXmltvTime(raw: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{2})(\d{2}))?/.exec(raw.trim());
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, tzH, tzM] = m;
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  if (!tzH) return utc;
  const sign = tzH.startsWith('-') ? -1 : 1;
  const offsetMin = sign * (Math.abs(Number(tzH)) * 60 + Number(tzM ?? '0'));
  return utc - offsetMin * 60_000;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export async function syncXmltvEpg(playlist: Playlist, activeEpgIds: Set<string>): Promise<Programme[]> {
  if (activeEpgIds.size === 0) return [];
  const customUrl = playlist.customEpgUrl?.trim();
  let url = customUrl;
  if (!url) {
    if (playlist.kind !== 'xtream' || !playlist.username || !playlist.password) return [];
    const user = encodeURIComponent(playlist.username.trim());
    const pass = encodeURIComponent(playlist.password.trim());
    url = `${playlist.serverUrl}/xmltv.php?username=${user}&password=${pass}`;
  }
  guideLoading('');
  const xml = await fetchText(url, 90_000, (bytes) => guideLoading(megabytes(bytes))).finally(() => guideLoading(null));

  const now = Date.now();
  const minMs = now - 4 * 3600_000;
  const maxMs = now + 24 * 3600_000;
  const programmes: Programme[] = [];

  const progRe = /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/gi;
  let match: RegExpExecArray | null;
  while ((match = progRe.exec(xml)) !== null) {
    const attrs = match[1];
    const body = match[2];
    const chMatch = /channel="([^"]+)"/i.exec(attrs);
    const channelEpgId = chMatch?.[1]?.trim();
    if (!channelEpgId || !activeEpgIds.has(channelEpgId)) continue;

    const startMatch = /start="([^"]+)"/i.exec(attrs);
    const stopMatch = /stop="([^"]+)"/i.exec(attrs);
    if (!startMatch || !stopMatch) continue;

    const startMs = parseXmltvTime(startMatch[1]);
    const stopMs = parseXmltvTime(stopMatch[1]);
    if (!startMs || !stopMs || stopMs < minMs || startMs > maxMs) continue;

    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
    const title = titleMatch ? decodeXmlEntities(titleMatch[1].trim()) : '';
    if (!title) continue;

    const descMatch = /<desc[^>]*>([\s\S]*?)<\/desc>/i.exec(body);
    const description = descMatch ? decodeXmlEntities(descMatch[1].trim()) : undefined;

    programmes.push({
      id: `${playlist.id}:epg:${channelEpgId}:${startMs}`,
      playlistId: playlist.id,
      channelEpgId,
      startMs,
      stopMs,
      title,
      description,
    });
    if (programmes.length >= MAX_PROGRAMMES) break;
  }

  return programmes;
}

function parseAttr(line: string, key: string): string | undefined {
  const re = new RegExp(`${key}="([^"]*)"`, 'i');
  const m = re.exec(line);
  return m?.[1]?.trim() || undefined;
}

/**
 * The display name of an #EXTINF line: the text after the first comma that is outside quoted attribute values, so
 * names that contain commas ("News, Weather & Sport") and attributes that contain commas both stay intact.
 */
function extinfDisplayName(meta: string): string {
  let inQuotes = false;
  for (let i = 0; i < meta.length; i++) {
    const ch = meta[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) return meta.slice(i + 1).trim();
  }
  return '';
}

async function syncM3u(input: AddPlaylistInput & { id: string }): Promise<SyncResult> {
  if (isFilePlaylist(input) && input.m3uText === undefined) {
    throw new Error('This playlist came from a file. Add it again with the newer file to update it.');
  }
  const url = input.m3uText === undefined ? normaliseBaseUrl(input.serverUrl) : input.serverUrl;
  loadingPart('channels', { state: 'running' });
  const body = input.m3uText ?? (await fetchText(url, 60_000, (bytes) => loadingBytes('channels', bytes)));
  const lines = body.split(/\r?\n/);
  // The playlist may name its own TV guide in the first line.
  const ownGuide = /^\uFEFF?#EXTM3U.*?(?:url-tvg|x-tvg-url)="([^",]+)/i.exec(lines[0])?.[1];

  const liveGroupMap = new Map<string, Group>();
  const movieGroupMap = new Map<string, VodGroup>();
  const channels: Channel[] = [];
  const movies: Movie[] = [];

  let pendingMeta: string | null = null;
  // Playback property lines between #EXTINF and the address (#EXTVLCOPT, #KODIPROP, #EXTHTTP).
  let pendingProps: PropLine[] = [];

  for (let n = 0; n < lines.length; n++) {
    // A huge playlist is read in steps, so the screen keeps answering.
    if (n % 5000 === 4999) {
      loadingPart('channels', { state: 'running', detail: `${(channels.length + movies.length).toLocaleString()} found`, share: n / lines.length });
      await new Promise((r) => setTimeout(r, 0));
    }
    const line = lines[n].trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      pendingMeta = line;
      pendingProps = [];
      continue;
    }
    const upper = line.slice(0, 11).toUpperCase();
    if (upper.startsWith('#EXTVLCOPT:')) {
      pendingProps.push(['vlc', line.slice(11)]);
      continue;
    }
    if (upper.startsWith('#KODIPROP:')) {
      pendingProps.push(['kodi', line.slice(10)]);
      continue;
    }
    if (upper.startsWith('#EXTHTTP:')) {
      pendingProps.push(['http', line.slice(9)]);
      continue;
    }
    if (line.startsWith('#')) continue;

    const meta = pendingMeta ?? '';
    pendingMeta = null;
    // A clean address plus its properties (url|Header=value, VLC/Kodi/HTTP lines).
    const stream = parseStreamAddress(line, pendingProps);
    pendingProps = [];
    const { url: streamUrl, ...streamExtras } = stream;
    const displayName = extinfDisplayName(meta);
    const name = displayName || parseAttr(meta, 'tvg-name') || `Item ${channels.length + movies.length + 1}`;
    const groupName = parseAttr(meta, 'group-title') || 'Channels';
    const logo = parseAttr(meta, 'tvg-logo');
    const epgId = parseAttr(meta, 'tvg-id');

    const lowerUrl = streamUrl.toLowerCase();
    const isVodFile = /\.(mp4|mkv|avi|mov)(\?|$)/i.test(lowerUrl) || /\/movie\//i.test(lowerUrl);

    if (isVodFile && input.includeVod !== false) {
      let vg = movieGroupMap.get(groupName);
      if (!vg) {
        vg = {
          id: `${input.id}:mg:${movieGroupMap.size}`,
          playlistId: input.id,
          kind: 'movie',
          name: groupName,
          order: movieGroupMap.size,
        };
        movieGroupMap.set(groupName, vg);
      }
      movies.push({
        id: `${input.id}:mv:${movies.length + 1}`,
        streamId: String(movies.length + 1),
        playlistId: input.id,
        groupId: vg.id,
        name,
        poster: logo,
        streamUrl,
        ...streamExtras,
      });
    } else if (!isVodFile && input.includeLive !== false) {
      let group = liveGroupMap.get(groupName);
      if (!group) {
        group = {
          id: `${input.id}:g:${liveGroupMap.size}`,
          playlistId: input.id,
          name: groupName,
          order: liveGroupMap.size,
        };
        liveGroupMap.set(groupName, group);
      }
      channels.push({
        id: `${input.id}:ch:${channels.length + 1}`,
        playlistId: input.id,
        groupId: group.id,
        number: channels.length + 1,
        name,
        logo,
        streamUrl,
        epgId,
        ...streamExtras,
      });
    }
  }

  if (channels.length === 0 && movies.length === 0) {
    throw new Error('No playable stream URLs were found in that M3U playlist.');
  }
  loadingPart('channels', { state: 'done', detail: `${channels.length.toLocaleString()} and ${movies.length.toLocaleString()} movies` });

  const label = input.name.trim() || (isFilePlaylist(input) ? url.slice(5) : new URL(url).hostname);
  return {
    playlist: {
      id: input.id,
      name: label,
      kind: 'm3u',
      serverUrl: url,
      includeLive: input.includeLive !== false,
      includeVod: input.includeVod !== false,
      customEpgUrl: input.customEpgUrl ?? ownGuide,
      updatedAt: Date.now(),
      channelCount: channels.length,
      movieCount: movies.length,
      seriesCount: 0,
    },
    groups: Array.from(liveGroupMap.values()),
    channels,
    vodGroups: Array.from(movieGroupMap.values()),
    movies,
    series: [],
  };
}
