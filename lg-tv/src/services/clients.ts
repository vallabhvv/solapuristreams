import { archiveProgrammes, catchupZone, withSlots, type ArchiveEntry } from './catchup';
import { guideKey, readGuide, type GuideIndex } from './guide';
import { readM3u } from './m3u';
import { isSingleStream, ONE_STREAM } from './streamAddress';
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
}

const REQUEST_TIMEOUT_MS = 22_000;

async function request<T>(url: string, timeoutMs: number, read: (res: Response) => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('No internet connection. Check the network settings of your TV.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(refused(res.status));
    return await read(res);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Timed out waiting for the playlist server.');
    }
    if (err instanceof TypeError) {
      throw new Error('Unable to reach the playlist server. Check your internet connection and URL.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Why a server refused, in plain words. */
export function refused(status: number): string {
  if (status === 401 || status === 403) return `The provider refused the connection (${status}). The account may have expired or be in use on another device.`;
  if (status === 404 || status === 410) return `The provider does not have this address any more (${status}).`;
  if (status === 429 || status >= 500) return `The provider is too busy right now (${status}). Try again in a moment.`;
  return `The provider answered with an error (${status}).`;
}

const fetchText = (url: string, timeoutMs = REQUEST_TIMEOUT_MS) => request(url, timeoutMs, (res) => res.text());

async function fetchJson<T>(url: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const text = await fetchText(url, timeoutMs);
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

export async function syncPlaylist(input: AddPlaylistInput): Promise<SyncResult> {
  const id = input.id ?? `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  if (input.kind === 'xtream') return syncXtream({ ...input, id });
  if (input.kind === 'm3u') return syncM3u({ ...input, id });
  throw new Error('Unsupported playlist type. Please use Xtream Codes or an M3U playlist URL.');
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

  const allowedFormats = Array.isArray(auth.user_info?.allowed_output_formats)
    ? auth.user_info.allowed_output_formats.map((f) => f.toLowerCase())
    : [];
  const wantLive = input.includeLive !== false;
  const wantVod = input.includeVod !== false;
  // Prefer explicit user choice, otherwise MPEG-TS like Android TV (falling back to m3u8 if unsupported).
  const streamExt = input.preferredFormat ?? (allowedFormats.length === 0 || allowedFormats.includes('ts') ? 'ts' : 'm3u8');

  // A part that fails or is not a list is remembered, so an update can keep what is saved instead of emptying it.
  const failed: NonNullable<SyncResult['failed']> = {};
  const part = async <T>(wanted: boolean, action: string, name: keyof typeof failed, timeoutMs?: number): Promise<T[]> => {
    if (!wanted) return [];
    const list = await fetchJson<T[]>(`${api}&action=${action}`, timeoutMs).catch(() => null);
    if (Array.isArray(list)) return list;
    failed[name] = true;
    return [];
  };
  const [rawLiveCats, rawStreams, rawVodCats, rawVod, rawSeriesCats, rawSeries] = await Promise.all([
    part<XtreamCategory>(wantLive, 'get_live_categories', 'live'),
    wantLive ? fetchJson<XtreamStream[]>(`${api}&action=get_live_streams`) : Promise.resolve([] as XtreamStream[]),
    part<XtreamCategory>(wantVod, 'get_vod_categories', 'movies'),
    part<XtreamVodItem>(wantVod, 'get_vod_streams', 'movies', 30_000),
    part<XtreamCategory>(wantVod, 'get_series_categories', 'series'),
    part<XtreamSeriesItem>(wantVod, 'get_series', 'series', 30_000),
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
      expiresMs: expiresAt ? expSec * 1000 : undefined,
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

/** The channel's recordings, oldest first. When the server lists none, the archive is offered hour by hour. */
export async function fetchCatchup(playlist: Playlist, channel: Channel, guide: GuideIndex): Promise<Programme[]> {
  if (playlist.kind === 'm3u') {
    const now = Date.now();
    const from = now - (channel.catchupDays ?? 0) * 86_400_000;
    const known = guide.get(guideKey(channel)) ?? [];
    // The programme on air is not over yet: it is no slot without a name.
    const onAir = known.find((p) => p.startMs <= now && p.stopMs > now);
    return withSlots(known.filter((p) => p.stopMs <= now && p.startMs >= from), channel, now, onAir?.startMs);
  }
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

/** The text of a guide file, unpacked when it is a .gz. */
async function fetchGuide(url: string): Promise<string> {
  const res = await request(url, 60_000, (r) => r.arrayBuffer());
  const head = new Uint8Array(res, 0, Math.min(2, res.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new TextDecoder().decode(res);
  return new Response(new Blob([res]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

/** Where the playlist's TV guide comes from; none is not an error (many M3U playlists have no guide). */
export function guideSources(playlist: Playlist): string[] {
  const custom = playlist.customEpgUrl?.trim();
  if (custom) return [custom];
  if (playlist.kind === 'm3u') return playlist.guideUrls ?? [];
  if (!playlist.username || !playlist.password) return [];
  const user = encodeURIComponent(playlist.username.trim());
  const pass = encodeURIComponent(playlist.password.trim());
  return [`${playlist.serverUrl}/xmltv.php?username=${user}&password=${pass}`];
}

export async function syncGuide(playlist: Playlist, channels: Channel[]): Promise<Programme[]> {
  const files: string[] = [];
  let problem: unknown = null;
  // One after the other: some providers count each download as a connection.
  for (const url of guideSources(playlist)) {
    try {
      files.push(await fetchGuide(url));
    } catch (err) {
      problem = err;
    }
  }
  if (files.length === 0 && problem) throw problem;
  return readGuide(files, channels, playlist.id, Date.now());
}

async function syncM3u(input: AddPlaylistInput & { id: string }): Promise<SyncResult> {
  const url = normaliseBaseUrl(input.serverUrl);
  if (isSingleStream(url)) throw new Error(ONE_STREAM);
  const body = await fetchText(url);
  if (body.slice(0, 4096).includes('#EXT-X-')) throw new Error(ONE_STREAM);
  const { entries, guideUrls } = await readM3u(body);

  const liveGroups = new Map<string, Group>();
  const movieGroups = new Map<string, VodGroup>();
  const channels: Channel[] = [];
  const movies: Movie[] = [];
  for (const e of entries) {
    const { url: streamUrl, ...extras } = e.stream;
    const groupName = e.group ?? 'Channels';
    const isVodFile = /\.(mp4|mkv|avi|mov)(\?|$)/i.test(streamUrl) || /\/movie\//i.test(streamUrl);
    if (isVodFile && input.includeVod !== false) {
      let group = movieGroups.get(groupName);
      if (!group) {
        group = { id: `${input.id}:mg:${movieGroups.size}`, playlistId: input.id, kind: 'movie', name: groupName, order: movieGroups.size };
        movieGroups.set(groupName, group);
      }
      const n = movies.length + 1;
      movies.push({ id: `${input.id}:mv:${n}`, streamId: String(n), playlistId: input.id, groupId: group.id, name: e.name, poster: e.logo, streamUrl, ...extras });
    } else if (!isVodFile && input.includeLive !== false) {
      let group = liveGroups.get(groupName);
      if (!group) {
        group = { id: `${input.id}:g:${liveGroups.size}`, playlistId: input.id, name: groupName, order: liveGroups.size };
        liveGroups.set(groupName, group);
      }
      const n = channels.length + 1;
      channels.push({
        id: `${input.id}:ch:${n}`,
        playlistId: input.id,
        groupId: group.id,
        number: n,
        name: e.name,
        logo: e.logo,
        streamUrl,
        epgId: e.epgId,
        ...(e.catchupDays && !extras.drm ? { catchup: e.catchup, catchupDays: e.catchupDays } : {}),
        ...extras,
      });
    }
  }

  if (channels.length === 0 && movies.length === 0) {
    throw new Error('No playable stream URLs were found in that M3U playlist.');
  }

  return {
    playlist: {
      id: input.id,
      name: input.name.trim() || new URL(url).hostname,
      kind: 'm3u',
      serverUrl: url,
      includeLive: input.includeLive !== false,
      includeVod: input.includeVod !== false,
      customEpgUrl: input.customEpgUrl,
      guideUrls,
      updatedAt: Date.now(),
      channelCount: channels.length,
      movieCount: movies.length,
      seriesCount: 0,
    },
    groups: Array.from(liveGroups.values()),
    channels,
    vodGroups: Array.from(movieGroups.values()),
    movies,
    series: [],
  };
}