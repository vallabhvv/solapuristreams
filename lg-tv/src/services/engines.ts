// The built-in players. Each is loaded when the first stream needs it, not when the app starts.

export const loadHls = () => import('hls.js').then((m) => m.default);
export const loadMpegts = () => import('mpegts.js').then((m) => m.default);

export const hasMediaSource = typeof window !== 'undefined' && 'MediaSource' in window;

export interface DashTrack {
  lang?: string | null;
  labels?: Array<{ text?: string }>;
}

/** The part of dash.js used here. */
export interface DashPlayer {
  initialize(video: HTMLVideoElement, url: string, autoPlay: boolean): void;
  updateSettings(s: object): void;
  extend(name: string, factory: () => object, override: boolean): void;
  on(event: string, run: (e: { error?: { code?: number; message?: string; data?: { response?: { status?: number } } } }) => void): void;
  getBitrateInfoListFor(type: 'video'): Array<{ height?: number; bitrate?: number; qualityIndex: number }>;
  getQualityFor(type: 'video'): number;
  setQualityFor(type: 'video', index: number): void;
  getTracksFor(type: 'audio' | 'text'): DashTrack[];
  getCurrentTrackFor(type: 'audio'): DashTrack | null;
  setCurrentTrack(track: DashTrack): void;
  setTextTrack(index: number): void;
  destroy(): void;
}

/** DASH and SmoothStreaming: LG's own player does not list them, so dash.js plays them. */
export async function loadDash(): Promise<DashPlayer> {
  // The SmoothStreaming part registers itself with the player, so the order matters.
  const dash = await import('dashjs/dist/dash.mediaplayer.min.js');
  await import('dashjs/dist/dash.mss.min.js');
  return dash.default.MediaPlayer().create();
}
