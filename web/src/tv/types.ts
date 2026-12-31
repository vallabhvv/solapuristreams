import type { CatchupRule } from '../catchupAddress';
import type { Manifest } from './services/streamAddress';

export type PlaylistKind = 'xtream' | 'm3u' | 'stalker';

export interface Playlist {
  id: string;
  name: string;
  kind: PlaylistKind;
  serverUrl: string;
  username?: string;
  password?: string;
  mac?: string;
  allowedFormats?: string[];
  preferredFormat?: 'ts' | 'm3u8';
  includeLive?: boolean;
  includeVod?: boolean;
  customEpgUrl?: string;
  /** M3U: the guide links in the file itself. */
  guideUrls?: string[];
  updateIntervalHours?: number;
  updateOnStart?: boolean;
  disabled?: boolean;
  expiresAt?: string;
  maxConnections?: string;
  activeConnections?: string;
  updatedAt: number;
  channelCount: number;
  movieCount?: number;
  seriesCount?: number;
  epgUpdatedAt?: number;
  /** Catch-up set by the viewer: days instead of the provider's, and seconds added to the start times. */
  catchupDays?: number;
  catchupOffsetSec?: number;
  /** Xtream: the zone the server's clock runs in; catch-up start times are written in it. */
  serverTimezone?: string;
}

export interface Group {
  id: string;
  playlistId: string;
  name: string;
  order: number;
}

export interface VodGroup {
  id: string;
  playlistId: string;
  kind: 'movie' | 'series';
  name: string;
  order: number;
}

export interface Channel {
  id: string;
  playlistId: string;
  groupId: string;
  number: number;
  name: string;
  logo?: string;
  streamUrl: string;
  epgId?: string;
  /** How many days back the channel's recordings go (catch-up); none when missing. */
  catchupDays?: number;
  /** M3U: how the archive is played. */
  catchup?: CatchupRule;
  /** Playlist playback properties (headers, DASH/HLS hint, DRM marker) — M3U only. */
  headers?: Record<string, string>;
  manifest?: Manifest;
  drm?: boolean;
}

export interface Movie {
  id: string;
  streamId: string;
  playlistId: string;
  groupId: string;
  name: string;
  poster?: string;
  rating?: string;
  year?: string;
  ext?: string;
  streamUrl: string;
  added?: number;
  /** Playlist playback properties (headers, DASH/HLS hint, DRM marker) — M3U only. */
  headers?: Record<string, string>;
  manifest?: Manifest;
  drm?: boolean;
}

export interface MovieDetails {
  movie: Movie;
  plot?: string;
  genre?: string;
  director?: string;
  cast?: string;
  backdrop?: string;
  durationSecs?: number;
  releaseDate?: string;
}

export interface Series {
  id: string;
  seriesId: string;
  playlistId: string;
  groupId: string;
  name: string;
  cover?: string;
  rating?: string;
  genre?: string;
  plot?: string;
  releaseDate?: string;
}

export interface Episode {
  id: string;
  episodeId: string;
  seriesId: string;
  playlistId: string;
  season: number;
  number: number;
  title: string;
  image?: string;
  ext?: string;
  durationSecs?: number;
  plot?: string;
  streamUrl: string;
}

export interface SeriesDetails {
  series: Series;
  plot?: string;
  genre?: string;
  backdrop?: string;
  seasons: number[];
  episodes: Episode[];
}

export interface Programme {
  id: string;
  playlistId: string;
  channelEpgId: string;
  startMs: number;
  stopMs: number;
  title: string;
  description?: string;
}

export interface NowNextEpg {
  now?: Programme;
  next?: Programme;
}

export interface WatchProgress {
  id: string;
  kind: 'movie' | 'episode';
  playlistId: string;
  title: string;
  positionMs: number;
  durationMs: number;
  updatedAt: number;
  seriesId?: string;
  season?: number;
  number?: number;
}

export interface VodPlaybackRequest {
  kind: 'movie' | 'episode';
  id: string;
  playlistId: string;
  title: string;
  subtitle?: string;
  streamUrl: string;
  startPositionMs?: number;
  seriesId?: string;
  season?: number;
  number?: number;
  allEpisodes?: Episode[];
  /** A past programme from the channel's archive. The seek bar covers the whole programme. */
  catchup?: {
    channel: Channel;
    startMs: number;
    endMs: number;
    /** Where the stream that is open now starts in the programme (a far seek opens a new one). */
    offsetMs: number;
    /** The archive starts at a whole minute: skip this much once it is loaded. */
    skipMs: number;
    /** The same recording at the panel's other address. */
    altUrl: string;
    /** Counts the seeks, so asking for the same minute again still reopens the stream. */
    seq: number;
  };
  /** A single stream (Single stream page): it may be live, and is not in any playlist. */
  single?: boolean;
  /** Playlist playback properties (headers, DASH/HLS hint, DRM marker) — M3U only. */
  headers?: Record<string, string>;
  manifest?: Manifest;
  drm?: boolean;
}

export type ScreenTab = 'search' | 'live' | 'movies' | 'shows' | 'downloads' | 'mylist' | 'single' | 'multi' | 'settings';

export type DisplayMode =
  | 'normal'
  | 'full'
  | 'zoom'
  | 'zoom235'
  | 'reduced'
  | 'r43'
  | 'r169'
  | 'r235';
export type GuideSortMode = 'playlist' | 'name' | 'number';
export type GroupSortMode = 'default' | 'playlist' | 'name' | 'manual';
export type CornerClockPos = '' | 'top_right' | 'top_left' | 'bottom_right' | 'bottom_left';
export type FontSizeOption = 'small' | 'normal' | 'medium' | 'large' | 'xlarge';
export type BufferSizeOption = 'none' | 'small' | 'normal' | 'large' | 'very_large';

export interface PlaylistGroupCustomization {
  hiddenLiveIds: string[];
  hiddenMovieIds: string[];
  hiddenSeriesIds: string[];
  liveSort: GroupSortMode;
  movieSort: GroupSortMode;
  seriesSort: GroupSortMode;
  liveOrder: string[];
  movieOrder: string[];
  seriesOrder: string[];
}

export interface AppSettings {
  activePlaylistId: string | null;
  lastChannelId: string | null;
  displayMode: DisplayMode;
  aspectVod: DisplayMode;
  aspectItems: Record<string, DisplayMode>;
  audioDelayMs: number;
  menuHidden: string[];
  autoPlayLastChannel: boolean;
  showNextEpisodePrompt: boolean;
  confirmExit: boolean;
  userAgent: string;
  sleepMinutes: number;
  guideSort: GuideSortMode;
  guideShowPreview: boolean;
  guideNamesEditor: boolean;
  guideShowNumbers: boolean;
  guideShowNames: boolean;
  guideTwoLineNames: boolean;
  guideHighlightChannel: boolean;
  guideTwoLineTitles: boolean;
  guideHighlightNow: boolean;
  guideProgressOnly: boolean;
  guideDimPast: boolean;
  guideShowNowLine: boolean;
  listShowPrograms: boolean;
  listAutoplay: boolean;
  listStay: boolean;
  infoCard: boolean;
  infoOnSwitch: boolean;
  infoGroup: boolean;
  infoShowClock: boolean;
  infoProgramText: boolean;
  infoTextOnSwitchOnly: boolean;
  infoShowNext: boolean;
  infoMedia: boolean;
  infoResolutionLabels: boolean;
  blackOnSwitch: boolean;
  recentCount: number;
  panelsTimeoutSec: number;
  cornerClock: CornerClockPos;
  groupSortDefault: 'playlist' | 'name';
  showFavoritesGroup: boolean;
  showAllGroup: boolean;
  showRecentGroup: boolean;
  fontSize: FontSizeOption;
  themeBackground: string;
  themeAccent: string;
  selectionWhite: boolean;
  uiOpacity: number;
  bufferSize: BufferSizeOption;
  vodSkipSecs: number;
  epgUpdateHours: number;
  epgUpdateOnStart: boolean;
  searchShowHistory: boolean;
  searchFavoritesFirst: boolean;
  searchStay: boolean;
  /** Single stream: what was played is listed. */
  streamHistory: boolean;
  /** Parts of the settings that need the PIN: settings, playlists, epg. */
  pinFor: string[];
  /** Minutes away from the page until it locks again; 0: not before it is closed. */
  pinGraceMin: number;
  remindTimeoutSec: number;
  remindAction: 'watch' | 'dismiss';
  recordBeforeMin: number;
  recordAfterMin: number;
  /** Phones: films and full-screen channels open in another app. */
  externalPlayer: boolean;
}
