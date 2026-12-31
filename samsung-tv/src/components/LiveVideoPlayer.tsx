import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type Hls from 'hls.js';
import type mpegts from 'mpegts.js';
import { refused } from '../services/clients';
import { avBox, avDisplayMethod, plainSubtitle, wholeSpeed } from '../services/avplay';
import { hasMediaSource, loadHls, loadMpegts } from '../services/engines';
import { isUnsupportedProtocol, kindOfAddress, kindOfAnswer, sendableHeaders, type StreamKind } from '../services/streamAddress';
import { hasAvPlaySupport, subscribeTizenNetwork } from '../services/tizen';
import type { BufferSizeOption, Channel, DisplayMode, VodPlaybackRequest } from '../types';

export interface PlayerTrackItem {
  index: number;
  label: string;
  detail?: string;
  active: boolean;
}

export interface PlayerTrackState {
  videoLevels: PlayerTrackItem[];
  audioTracks: PlayerTrackItem[];
  subtitleTracks: PlayerTrackItem[];
  videoDetail?: string;
  audioDetail?: string;
  bufferAheadSec?: number;
}

export const EMPTY_TRACKS: PlayerTrackState = {
  videoLevels: [],
  audioTracks: [],
  subtitleTracks: [],
};

export interface PlayerControlHandle {
  seekBy: (deltaMs: number) => void;
  seekTo: (posMs: number) => void;
  setVideoLevel: (levelIdx: number) => void;
  setAudioTrack: (trackIdx: number) => void;
  setSubtitleTrack: (trackIdx: number) => void;
}

interface Props {
  channel: Channel | null;
  vod?: VodPlaybackRequest | null;
  displayMode: DisplayMode;
  fullscreen: boolean;
  muted: boolean;
  paused: boolean;
  speed?: number;
  bufferSize?: BufferSizeOption;
  userAgent?: string;
  reloadKey: number;
  /** The stream details are on screen: how much is loaded is measured every second. */
  showBuffer?: boolean;
  controlRef?: React.Ref<PlayerControlHandle>;
  onResolution?: (label: string | null) => void;
  onVodProgress?: (positionMs: number, durationMs: number) => void;
  onVodEnded?: () => void;
  /** Catch-up: a seek outside what is loaded; the archive is opened again from there. */
  onCatchupSeek?: (targetMs: number) => void;
  onTracksChange?: (tracks: PlayerTrackState) => void;
  onAvPlayActiveChange?: (active: boolean) => void;
}

// The TV screen is always 16:9: shares of it stand in for the CSS aspect-ratio that 2022 TVs do not know.
function getVideoLayoutStyle(mode: DisplayMode): React.CSSProperties {
  switch (mode) {
    case 'full':
      return { width: '100%', height: '100%', objectFit: 'fill' };
    case 'zoom':
      return { width: '100%', height: '100%', objectFit: 'cover' };
    case 'zoom235':
      return { width: '100%', height: '100%', objectFit: 'cover', transform: 'scale(1.31)' };
    case 'reduced':
      return { width: '90%', height: '90%', objectFit: 'contain' };
    case 'r43':
      return { width: '75%', height: '100%', objectFit: 'fill' };
    case 'r169':
      return { width: '100%', height: '100%', objectFit: 'fill' };
    case 'r235':
      return { width: '100%', height: '75.65%', objectFit: 'fill' };
    case 'normal':
    default:
      return { width: '100%', height: '100%', objectFit: 'contain' };
  }
}

/** Quick presses of a skip key add up; the seek happens once they stop. */
const CATCHUP_SEEK_SETTLE_MS = 500;
const AV_SEEK_SETTLE_MS = 300;

/** Channels switched faster than this one after the other: only the last one is opened. */
const QUICK_SWITCH_MS = 900;
/** A stream that played and broke off is opened again this many times. */
const MAX_RECONNECTS = 5;

const NO_INTERNET = 'No internet connection';

function isBuffered(video: HTMLVideoElement, sec: number): boolean {
  for (let i = 0; i < video.buffered.length; i++) {
    if (sec >= video.buffered.start(i) && sec < video.buffered.end(i) - 0.5) return true;
  }
  return false;
}

const BUFFER_SECS: Record<BufferSizeOption, number> = {
  none: 4,
  small: 10,
  normal: 20,
  large: 35,
  very_large: 60,
};

type Stage = 'avplay' | 'ts' | 'hls' | 'native';

/** Why one way of playing failed: the server's answer number when it is known. */
interface Failure {
  status?: number;
  /** The data came, but this TV cannot decode it. */
  format?: boolean;
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function plainReason(f: Failure, isLive: boolean): string {
  if (f.status) return refused(f.status);
  if (f.format) return 'This TV cannot play the format of this stream.';
  return isLive
    ? "No signal: this channel isn't sending a picture right now."
    : 'The provider is not sending this video, or this TV cannot play its format.';
}

/** Stream kinds learnt from servers, once per channel or video. */
const learnt = new Map<string, StreamKind | null>();

/** Asks the server what it sends: its answer number when it refuses, or the kind of stream from the first bytes. */
async function askServer(url: string, headers?: Record<string, string>): Promise<{ kind: StreamKind | null; status?: number; silent?: boolean }> {
  const abort = new AbortController();
  let silent = false;
  const timer = window.setTimeout(() => {
    silent = true;
    abort.abort();
  }, 6000);
  try {
    const res = await fetch(url, { signal: abort.signal, headers });
    if (!res.ok) return { kind: null, status: res.status };
    if (!res.body) return { kind: null };
    const first = await res.body.getReader().read();
    return { kind: kindOfAnswer(first.value ?? new Uint8Array(), res.headers.get('content-type') ?? '') };
  } catch {
    return { kind: null, silent };
  } finally {
    window.clearTimeout(timer);
    abort.abort(); // the provider counts it as a connection
  }
}

function parseAvExtraInfo(raw?: string): Record<string, unknown> {
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function LiveVideoPlayer({
  channel,
  vod = null,
  displayMode,
  fullscreen,
  muted,
  paused,
  speed = 1,
  bufferSize = 'normal',
  userAgent = '',
  reloadKey,
  showBuffer = false,
  controlRef,
  onResolution,
  onVodProgress,
  onVodEnded,
  onCatchupSeek,
  onTracksChange,
  onAvPlayActiveChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const heldRef = useRef<HTMLCanvasElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  /** Samsung's own player (AVPlay) is playing: its picture is on a layer under the page. */
  const avPlayActiveRef = useRef(false);
  const [avPlayActive, setAvPlayActive] = useState(false);
  /** What was chosen while AVPlay plays: it reports a change only once it has got there. Subtitles start switched off. */
  const avPickRef = useRef<{ audio: number | null; text: number }>({ audio: null, text: -1 });
  const [avText, setAvText] = useState('');
  const avTextTimerRef = useRef<number | null>(null);
  const avSeekRef = useRef<{ target: number | null; timer: number | null; busy: boolean }>({ target: null, timer: null, busy: false });
  /** Where the video was last: opened again (reload, internet back) it goes on from there. */
  const lastPosRef = useRef<{ id: string; ms: number } | null>(null);
  const sentTracksRef = useRef('');
  const switchedAtRef = useRef(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  // The speed chosen now, not the one the video was opened with (it is set again after every break).
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const [showSpinner, setShowSpinner] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeUrl = vod?.streamUrl ?? channel?.streamUrl ?? null;
  // Catch-up: where a seek is going until the picture gets there, and which way of playing worked.
  const pendingSeekRef = useRef<number | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const goodStageRef = useRef<{ id: string; index: number } | null>(null);
  const activeKey = vod ? `vod:${vod.id}:${vod.streamUrl}:${vod.catchup?.seq ?? 0}` : channel ? `ch:${channel.id}:${channel.streamUrl}` : null;
  const isLive = !vod;

  // The app hears about tracks only when something changed: this runs several times a second.
  const sendTracks = (tracks: PlayerTrackState) => {
    const text = JSON.stringify(tracks);
    if (text === sentTracksRef.current) return;
    sentTracksRef.current = text;
    onTracksChange?.(tracks);
  };

  const setAvPlayFlag = useCallback(
    (next: boolean) => {
      avPlayActiveRef.current = next;
      setAvPlayActive(next);
      if (next) document.documentElement.setAttribute('data-avplay', 'true');
      else document.documentElement.removeAttribute('data-avplay');
      onAvPlayActiveChange?.(next);
    },
    [onAvPlayActiveChange],
  );

  const showAvText = (text: string, ms = 0) => {
    if (avTextTimerRef.current !== null) window.clearTimeout(avTextTimerRef.current);
    avTextTimerRef.current = text ? window.setTimeout(() => setAvText(''), Math.min(12_000, ms > 0 ? ms : 5000)) : null;
    setAvText(text);
  };

  const closeAvPlay = () => {
    const seek = avSeekRef.current;
    if (seek.timer !== null) window.clearTimeout(seek.timer);
    avSeekRef.current = { target: null, timer: null, busy: false };
    showAvText('');
    if (!avPlayActiveRef.current) return;
    const avplay = window.webapis?.avplay;
    try {
      const st = avplay?.getState();
      if (st !== 'NONE' && st !== 'IDLE') avplay?.stop();
    } catch {
      // ignore
    }
    try {
      avplay?.close();
    } catch {
      // ignore
    }
    setAvPlayFlag(false);
  };
  // The player leaves the screen: a channel change keeps the old picture, this does not.
  const closeAvPlayRef = useRef(closeAvPlay);
  closeAvPlayRef.current = closeAvPlay;
  useEffect(() => () => closeAvPlayRef.current(), []);

  // The last rectangle given to AVPlay ("x,y,w,h"), so a moved box can be noticed cheaply.
  const appliedAvRectRef = useRef('');

  /** The player box in AVPlay's 1920 x 1080 TV coordinates. */
  const measureAvPlayRect = useCallback((): [number, number, number, number] | null => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    // The app is laid out on a 1280 px canvas and zoomed (CSS zoom on <html>) to the TV page width. Depending on the
    // TV's Chromium version, rects come back before or after that zoom: compare <html>'s own width with the window to
    // get screen pixels either way, then map the page to AVPlay's fixed 1920 x 1080 coordinates.
    const htmlWidth = document.documentElement.getBoundingClientRect().width;
    const zoomFix = htmlWidth > 0 && window.innerWidth > 0 ? window.innerWidth / htmlWidth : 1;
    const scaleX = (window.innerWidth > 0 ? 1920 / window.innerWidth : 1) * zoomFix;
    const scaleY = (window.innerHeight > 0 ? 1080 / window.innerHeight : 1) * zoomFix;
    return avBox(fullscreen ? displayMode : 'normal', rect.left * scaleX, rect.top * scaleY, rect.width * scaleX, rect.height * scaleY);
  }, [displayMode, fullscreen]);

  const syncAvPlayRect = useCallback(() => {
    if (!avPlayActiveRef.current) return;
    const avplay = window.webapis?.avplay;
    const r = measureAvPlayRect();
    if (!avplay || !r) return;
    appliedAvRectRef.current = r.join(',');
    try {
      avplay.setDisplayRect(r[0], r[1], r[2], r[3]);
      avplay.setDisplayMethod(avDisplayMethod(fullscreen ? displayMode : 'normal'));
    } catch {
      // Ignore if AVPlay is not yet prepared.
    }
  }, [displayMode, fullscreen, measureAvPlayRect]);

  const syncAvPlayTracks = () => {
    const avplay = window.webapis?.avplay;
    if (!avplay || !onTracksChange) return;
    try {
      const total = avplay.getTotalTrackInfo() || [];
      const current = avplay.getCurrentStreamInfo() || [];
      const playing = (type: string) => current.find((c) => c.type === type)?.index;
      const picked = avPickRef.current;
      const audioTracks: PlayerTrackItem[] = [];
      const subtitleTracks: PlayerTrackItem[] = [];
      for (const tr of total) {
        const info = parseAvExtraInfo(tr.extra_info);
        const lang = [info.language, info.track_lang].find((l): l is string => typeof l === 'string' && l.trim() !== '')?.toUpperCase();
        if (tr.type === 'AUDIO') {
          audioTracks.push({
            index: tr.index,
            label: lang || `Audio ${audioTracks.length + 1}`,
            detail: typeof info.fourCC === 'string' && info.fourCC ? info.fourCC : undefined,
            active: (picked.audio ?? playing('AUDIO')) === tr.index,
          });
        } else if (tr.type === 'TEXT') {
          subtitleTracks.push({ index: tr.index, label: lang || `Subtitle ${subtitleTracks.length + 1}`, active: picked.text === tr.index });
        }
      }
      if (subtitleTracks.length > 0) subtitleTracks.unshift({ index: -1, label: 'Off', active: picked.text < 0 });

      // AVPlay picks the quality by itself and has no documented way to choose one: only the one playing is listed.
      const video = parseAvExtraInfo((current.find((c) => c.type === 'VIDEO') ?? total.find((c) => c.type === 'VIDEO'))?.extra_info);
      const w = Number(video.Width ?? video.width) || 0;
      const h = Number(video.Height ?? video.height) || 0;
      if (h > 0) onResolution?.(`${h}p`);
      const audio = audioTracks.find((a) => a.active);
      sendTracks({
        videoLevels: h > 0 ? [{ index: -1, label: `${h}p`, detail: 'Chosen by the TV', active: true }] : [],
        audioTracks,
        subtitleTracks,
        videoDetail: w > 0 && h > 0 ? `${w} × ${h}` : undefined,
        audioDetail: audio ? [audio.label, audio.detail].filter(Boolean).join(' · ') : undefined,
      });
    } catch {
      // Ignore AVPlay track inspection errors.
    }
  };

  // Quick presses add up, and AVPlay takes no second jump before the first one is done.
  const runAvSeek = () => {
    const seek = avSeekRef.current;
    const avplay = window.webapis?.avplay;
    if (!avplay || seek.target === null || seek.busy) return;
    const target = seek.target;
    seek.busy = true;
    const done = () => {
      seek.busy = false;
      if (seek.target === target) seek.target = null;
      else if (seek.timer === null) runAvSeek();
    };
    try {
      avplay.seekTo(target, done, done);
    } catch {
      done();
    }
  };
  const avSeekTo = (targetMs: number) => {
    const seek = avSeekRef.current;
    let duration = 0;
    try {
      duration = window.webapis?.avplay?.getDuration() ?? 0;
    } catch {
      // not ready
    }
    if (!(duration > 0)) return; // endless: nothing to jump in
    seek.target = Math.max(0, Math.min(duration - 1000, Math.round(targetMs)));
    onVodProgress?.(seek.target, duration);
    if (seek.timer !== null) window.clearTimeout(seek.timer);
    seek.timer = window.setTimeout(() => {
      seek.timer = null;
      runAvSeek();
    }, AV_SEEK_SETTLE_MS);
  };
  const avTime = () => {
    try {
      return avSeekRef.current.target ?? window.webapis?.avplay?.getCurrentTime() ?? 0;
    } catch {
      return 0;
    }
  };

  const syncTrackState = () => {
    if (avPlayActiveRef.current) {
      syncAvPlayTracks();
      return;
    }
    const hls = hlsRef.current;
    const video = videoRef.current;
    if (!video || !onTracksChange) return;

    const quality = (height?: number, bitrate?: number, i = 0) => (height ? `${height}p` : bitrate ? `${Math.round(bitrate / 1000)} kbps` : `Quality ${i + 1}`);
    const levels = hls ? hls.levels.map((lv, i) => ({ index: i, height: lv.height, bitrate: lv.bitrate })) : [];
    // The choice itself (-1 = automatic), so it is marked at once and not when the picture gets there.
    const chosen = hls ? hls.manualLevel : -1;
    const playing = hls ? (hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel) : -1;

    const videoLevels: PlayerTrackItem[] = [];
    if (levels.length > 0) {
      const now = levels.find((l) => l.index === playing);
      videoLevels.push({ index: -1, label: 'Auto', detail: now?.height ? `(${now.height}p)` : undefined, active: chosen < 0 });
      levels.forEach((l, i) => {
        videoLevels.push({
          index: l.index,
          label: quality(l.height, l.bitrate, i),
          detail: l.height && l.bitrate ? `${Math.round(l.bitrate / 1000)} kbps` : undefined,
          active: chosen === l.index,
        });
      });
    } else if (video.videoHeight > 0) {
      videoLevels.push({ index: -1, label: `${video.videoHeight}p`, detail: 'Source', active: true });
    }

    const audioTracks: PlayerTrackItem[] = [];
    const addAudio = (index: number, name: string | undefined, lang: string | null | undefined, active: boolean) =>
      audioTracks.push({ index, label: name || lang?.toUpperCase() || `Audio ${index + 1}`, detail: name && lang ? lang.toUpperCase() : undefined, active });
    if (hls && hls.audioTracks.length > 0) {
      hls.audioTracks.forEach((tr, i) => addAudio(i, tr.name, tr.lang, hls.audioTrack === i));
    } else {
      const nativeAudio = (video as HTMLVideoElement & { audioTracks?: ArrayLike<{ label?: string; language?: string; enabled?: boolean }> }).audioTracks;
      for (let i = 0; i < (nativeAudio?.length ?? 0); i++) {
        const tr = nativeAudio![i];
        addAudio(i, tr.label, tr.language, Boolean(tr.enabled));
      }
    }

    const subtitles: Array<{ label?: string; lang?: string | null; on: boolean }> = [];
    if (hls && hls.subtitleTracks.length > 0) {
      hls.subtitleTracks.forEach((tr, i) => subtitles.push({ label: tr.name, lang: tr.lang, on: hls.subtitleTrack === i }));
    } else {
      for (let i = 0; i < (video.textTracks?.length ?? 0); i++) {
        const t = video.textTracks[i];
        if (t.kind === 'subtitles' || t.kind === 'captions') subtitles.push({ label: t.label, lang: t.language, on: t.mode === 'showing' });
      }
    }
    const subtitleTracks: PlayerTrackItem[] =
      subtitles.length === 0
        ? []
        : [
            { index: -1, label: 'Off', active: subtitles.every((s) => !s.on) },
            ...subtitles.map((s, i) => ({
              index: i,
              label: s.label || s.lang?.toUpperCase() || `Subtitle ${i + 1}`,
              detail: s.label && s.lang ? s.lang.toUpperCase() : undefined,
              active: s.on,
            })),
          ];

    let bufferAheadSec: number | undefined;
    if (showBufferRef.current && video.buffered.length > 0) {
      const end = video.buffered.end(video.buffered.length - 1);
      if (Number.isFinite(end)) bufferAheadSec = Math.max(0, Number((end - video.currentTime).toFixed(1)));
    }
    const codec = hls?.levels[playing]?.videoCodec;
    const videoParts = [video.videoWidth > 0 && video.videoHeight > 0 ? `${video.videoWidth} × ${video.videoHeight}` : null, codec].filter(Boolean);
    const audio = audioTracks.find((a) => a.active);

    sendTracks({
      videoLevels,
      audioTracks,
      subtitleTracks,
      videoDetail: videoParts.join(' · ') || undefined,
      audioDetail: audio ? [audio.label, audio.detail].filter(Boolean).join(' · ') : undefined,
      bufferAheadSec,
    });
  };

  const showBufferRef = useRef(showBuffer);
  showBufferRef.current = showBuffer;
  useEffect(() => {
    if (!showBuffer) return;
    syncTrackState();
    const id = window.setInterval(syncTrackState, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBuffer, activeKey]);

  // The seek bar of a recording covers the whole programme: inside the loaded part the video jumps, further away the
  // archive is opened again from the new time.
  const seekCatchup = (targetMs: number) => {
    const c = vod?.catchup;
    if (!c) return;
    const length = c.endMs - c.startMs;
    const target = Math.max(0, Math.min(length - 1000, targetMs));
    pendingSeekRef.current = target;
    onVodProgress?.(target, length);
    if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
    seekTimerRef.current = window.setTimeout(() => {
      seekTimerRef.current = null;
      const video = videoRef.current;
      const local = (target - c.offsetMs) / 1000;
      if (video && !avPlayActiveRef.current && isBuffered(video, local)) {
        pendingSeekRef.current = null;
        video.currentTime = local;
      } else {
        onCatchupSeek?.(target);
      }
    }, CATCHUP_SEEK_SETTLE_MS);
  };

  // Another programme, or the player closed: a seek still waiting is forgotten.
  useEffect(
    () => () => {
      if (seekTimerRef.current !== null) window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
      pendingSeekRef.current = null;
    },
    [vod?.id],
  );

  useImperativeHandle(
    controlRef,
    () => ({
      seekBy(deltaMs: number) {
        if (avPlayActiveRef.current) {
          if (vod?.catchup) seekCatchup((pendingSeekRef.current ?? vod.catchup.offsetMs + avTime()) + deltaMs);
          else avSeekTo(avTime() + deltaMs);
          return;
        }
        const video = videoRef.current;
        if (video && vod?.catchup) {
          seekCatchup((pendingSeekRef.current ?? vod.catchup.offsetMs + video.currentTime * 1000) + deltaMs);
          return;
        }
        if (!video || !Number.isFinite(video.duration)) return;
        const nextSec = Math.max(0, Math.min(video.duration, video.currentTime + deltaMs / 1000));
        video.currentTime = nextSec;
        onVodProgress?.(Math.round(nextSec * 1000), Math.round(video.duration * 1000));
      },
      seekTo(posMs: number) {
        const video = videoRef.current;
        if (vod?.catchup) {
          seekCatchup(posMs);
          return;
        }
        if (avPlayActiveRef.current) {
          avSeekTo(posMs);
          return;
        }
        if (!video || !Number.isFinite(video.duration)) return;
        const nextSec = Math.max(0, Math.min(video.duration, posMs / 1000));
        video.currentTime = nextSec;
      },
      setVideoLevel(levelIdx: number) {
        // From the next piece on, so what is loaded plays on and the picture does not stop.
        if (hlsRef.current) hlsRef.current.nextLevel = levelIdx;
        syncTrackState();
      },
      setAudioTrack(trackIdx: number) {
        if (avPlayActiveRef.current) {
          try {
            window.webapis?.avplay?.setSelectTrack('AUDIO', trackIdx);
            avPickRef.current.audio = trackIdx;
          } catch {
            // The TV refused: what plays stays marked.
          }
          syncTrackState();
          return;
        }
        const hls = hlsRef.current;
        if (hls && hls.audioTracks.length > 0) {
          hls.audioTrack = trackIdx;
        } else {
          const nativeAudio = (videoRef.current as (HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> }) | null)?.audioTracks;
          for (let i = 0; i < (nativeAudio?.length ?? 0); i++) nativeAudio![i].enabled = i === trackIdx;
        }
        syncTrackState();
      },
      setSubtitleTrack(trackIdx: number) {
        if (avPlayActiveRef.current) {
          const avplay = window.webapis?.avplay;
          showAvText('');
          try {
            avplay?.setSilentSubtitle?.(trackIdx < 0);
          } catch {
            // Older TVs: the text is only drawn while a track is chosen, so Off works without it.
          }
          try {
            if (trackIdx >= 0) avplay?.setSelectTrack('TEXT', trackIdx);
            avPickRef.current.text = trackIdx;
          } catch {
            // The TV refused: what was chosen stays marked.
          }
          syncTrackState();
          return;
        }
        const hls = hlsRef.current;
        const video = videoRef.current;
        if (hls && hls.subtitleTracks.length > 0) {
          hls.subtitleTrack = trackIdx;
        } else if (video?.textTracks) {
          let subIdx = 0;
          for (let i = 0; i < video.textTracks.length; i++) {
            const t = video.textTracks[i];
            if (t.kind === 'subtitles' || t.kind === 'captions') {
              t.mode = subIdx === trackIdx ? 'showing' : 'hidden';
              subIdx++;
            }
          }
        }
        syncTrackState();
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onVodProgress, onCatchupSeek, vod],
  );

  // The AVPlay picture follows its box: full screen, preview, display mode, and the guide sliding aside.
  useEffect(() => {
    if (!avPlayActive) return;
    syncAvPlayRect();
    const followId = window.setInterval(() => {
      const r = measureAvPlayRect();
      if (r && r.join(',') !== appliedAvRectRef.current) syncAvPlayRect();
    }, 120);
    return () => window.clearInterval(followId);
  }, [avPlayActive, measureAvPlayRect, syncAvPlayRect]);

  // AVPlay suspend/restore on Samsung multitasking.
  useEffect(() => {
    if (!avPlayActive) return;
    const onVis = () => {
      const avplay = window.webapis?.avplay;
      if (!avplay) return;
      try {
        if (document.hidden) {
          const st = avplay.getState();
          if (st === 'PLAYING' || st === 'PAUSED') {
            avplay.pause();
            avplay.suspend();
          }
        } else {
          avplay.restore();
          if (!pausedRef.current) avplay.play();
        }
      } catch {
        // ignore
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [avPlayActive]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
  }, [muted]);

  useEffect(() => {
    if (avPlayActiveRef.current) {
      try {
        window.webapis?.avplay?.setSpeed(isLive ? 1 : wholeSpeed(speed));
      } catch {
        // ignore
      }
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = isLive ? 1 : speed;
  }, [isLive, speed]);

  useEffect(() => {
    if (!activeKey) return;
    if (avPlayActiveRef.current) {
      const avplay = window.webapis?.avplay;
      try {
        const st = avplay?.getState();
        if (paused && st === 'PLAYING') avplay?.pause();
        // READY: opened while paused (behind the start animation) and not started yet.
        else if (!paused && (st === 'PAUSED' || st === 'READY')) avplay?.play();
      } catch {
        // ignore
      }
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (paused) {
      video.pause();
    } else if (video.readyState >= 2) {
      void video.play().catch(() => {});
    }
  }, [paused, activeKey]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;
    let tsPlayer: mpegts.Player | null = null;
    let slowTimer: number | null = null;
    let watchdogTimer: number | null = null;
    let stageDelayTimer: number | null = null;
    let videoProbeTimer: number | null = null;
    let onSoundOnly: (() => void) | null = null;
    /** The server was asked what it sends. */
    let asked = false;
    let disposed = false;
    let appliedResume = false;
    let lastProgressReport = 0;
    const catchup = vod?.catchup ?? null;
    let skipMs = catchup?.skipMs ?? 0;
    const startedAt = Date.now();
    let stageIndex = 0;
    let stageOrder: Stage[] = [];
    /** Counts the attempts: an engine that finishes loading for an older one is ignored. */
    let attempt = 0;
    let failure: Failure = {};
    let played = false;
    /** Since when the stream plays without a break. */
    let steadySince = 0;
    let reconnects = 0;
    /** Where a video starts; after an internet break, where it stopped. */
    let resumeMs = vod && lastPosRef.current?.id === vod.id ? lastPosRef.current.ms : (vod?.startPositionMs ?? 0);
    lastPosRef.current = null;

    const clearSlowTimer = () => {
      if (slowTimer !== null) {
        window.clearTimeout(slowTimer);
        slowTimer = null;
      }
    };

    const clearWatchdog = () => {
      if (watchdogTimer !== null) {
        window.clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const clearStageDelay = () => {
      if (stageDelayTimer !== null) {
        window.clearTimeout(stageDelayTimer);
        stageDelayTimer = null;
      }
    };

    const clearVideoProbe = () => {
      if (videoProbeTimer !== null) {
        window.clearTimeout(videoProbeTimer);
        videoProbeTimer = null;
      }
    };

    const scheduleSpinner = () => {
      clearSlowTimer();
      slowTimer = window.setTimeout(() => {
        if (!disposed) setShowSpinner(true);
      }, 1400);
    };

    // Changing channels: the last picture stays until the new one is there (the video element goes black at once).
    // On TVs that keep the video outside the page this draws nothing, and the change looks as it did before.
    const holdPicture = () => {
      const canvas = heldRef.current;
      if (!canvas || video.readyState < 2 || video.videoWidth === 0) return;
      canvas.width = Math.min(1280, video.videoWidth);
      canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
      try {
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.style.visibility = 'visible';
      } catch {
        // no picture to keep
      }
    };
    const dropPicture = () => {
      const canvas = heldRef.current;
      if (canvas) canvas.style.visibility = 'hidden';
    };

    /** `keepAvPicture`: another channel follows at once; AVPlay plays on until that one is opened. */
    const cleanupEngines = (resetElement: boolean, keepAvPicture = false) => {
      attempt++;
      clearSlowTimer();
      clearWatchdog();
      clearStageDelay();
      clearVideoProbe();
      onSoundOnly = null;
      if (!keepAvPicture) closeAvPlay();
      video.onerror = null;
      if (hls) {
        hls.destroy();
        hls = null;
      }
      hlsRef.current = null;
      if (tsPlayer) {
        try {
          tsPlayer.unload();
          tsPlayer.detachMediaElement();
          tsPlayer.destroy();
        } catch {
          // ignore
        }
        tsPlayer = null;
      }
      if (resetElement) {
        video.removeAttribute('src');
        video.load();
      }
    };

    const fail = (text: string) => {
      cleanupEngines(true);
      dropPicture();
      setShowSpinner(false);
      setError(text);
    };

    setError(null);
    setShowSpinner(false);
    onResolution?.(null);
    avPickRef.current = { audio: null, text: -1 };
    sendTracks(EMPTY_TRACKS);

    if (!activeUrl) {
      cleanupEngines(true);
      dropPicture();
      return;
    }

    // Playlist properties of the stream (M3U): extra request headers, DASH/HLS hint, DRM marker.
    const baseUrl = activeUrl;
    const allHeaders = vod ? vod.headers : channel?.headers;
    const streamHeaders = sendableHeaders(allHeaders);
    const why = () =>
      plainReason(failure, isLive) + (allHeaders?.Referer || allHeaders?.Origin ? ' The playlist wants a Referer or Origin sent along, which Samsung TVs cannot do.' : '');
    const manifest = vod ? vod.manifest : channel?.manifest;
    if (vod ? vod.drm : channel?.drm) {
      fail('This stream is protected (DRM) and cannot be played in this app.');
      return;
    }
    if (isUnsupportedProtocol(baseUrl)) {
      fail(`Samsung TVs cannot play ${baseUrl.split(':')[0].toUpperCase()} links. Ask your provider for an HLS (.m3u8) or MPEG-TS link.`);
      return;
    }

    // Channels are offered in both forms by most panels: the other one is the second try.
    const tsUrl = isLive && baseUrl.endsWith('.m3u8') ? baseUrl.slice(0, -5) + '.ts' : baseUrl;
    const hlsUrl = isLive && baseUrl.endsWith('.ts') ? baseUrl.slice(0, -3) + '.m3u8' : baseUrl;

    // Samsung's own player opens nearly everything (HEVC, AC3, MKV, DASH, SmoothStreaming, raw MPEG-TS) and comes first.
    const orderFor = (kind: StreamKind | null): Stage[] => {
      const web: Stage[] =
        kind === 'dash' || kind === 'smooth' || kind === 'file'
          ? ['native']
          : kind === 'hls'
            ? isLive && tsUrl !== baseUrl
              ? ['hls', 'ts', 'native']
              : ['hls', 'native']
            : kind === 'ts'
              ? isLive
                ? hlsUrl !== baseUrl
                  ? ['ts', 'hls', 'native']
                  : ['ts', 'native']
                : ['native', 'ts']
              : ['native', 'hls', 'ts'];
      const order: Stage[] = hasAvPlaySupport() ? ['avplay', ...web] : web;
      // Recordings: the same again with the panel's other address.
      const all = catchup?.altUrl ? [...order, ...order] : order;
      return hasMediaSource ? all : all.filter((s) => s === 'native' || s === 'avplay');
    };

    /** AVPlay does not say why it failed: the server is asked, once. */
    const askThenGoOn = async (index: number) => {
      asked = true;
      cleanupEngines(true);
      scheduleSpinner();
      const mine = attempt;
      const answer = await askServer(baseUrl, streamHeaders);
      if (disposed || mine !== attempt) return;
      if (answer.status) failure = { status: answer.status };
      if (!catchup && (answer.status || answer.silent)) {
        fail(why());
        return;
      }
      if (answer.kind && !kindOfAddress(baseUrl, manifest)) stageOrder = orderFor(answer.kind);
      startStageAt(index);
    };

    const startStageAt = (index: number) => {
      if (disposed) return;
      if (offline()) {
        fail(NO_INTERNET);
        return;
      }
      const stage = stageOrder[index];
      stageIndex = index;
      if (index === 1 && stageOrder[0] === 'avplay' && !asked) {
        void askThenGoOn(index);
        return;
      }
      if (!stage) {
        fail(why());
        return;
      }
      const stageUrl = catchup?.altUrl && index >= stageOrder.length / 2 ? catchup.altUrl : baseUrl;

      cleanupEngines(stage === 'native' || stage === 'avplay');
      scheduleSpinner();
      const mine = attempt;
      const stale = () => disposed || mine !== attempt;

      const advance = (why: Failure) => {
        if (stale()) return;
        const endless = isLive || (vod?.single === true && (stage === 'avplay' ? !avKnowsEnd : !Number.isFinite(video.duration))); // asked before it is closed
        cleanupEngines(false);
        if (offline()) {
          fail(NO_INTERNET);
          return;
        }
        scheduleSpinner();
        // It played and broke off: the same way again, waiting a little longer each time.
        if (steadySince > 0 && Date.now() - steadySince > 20_000) reconnects = 0;
        steadySince = 0;
        if (played && endless && reconnects < MAX_RECONNECTS) {
          stageDelayTimer = window.setTimeout(() => startStageAt(index), Math.min(8000, 1000 * 2 ** reconnects++));
          return;
        }
        // The first way's reason tells most, unless a later one knows the server's answer.
        if (!failure.status && (index === 0 || why.status)) failure = why;
        stageDelayTimer = window.setTimeout(() => startStageAt(index + 1), isLive || catchup ? 450 : 120);
      };
      onStreamEnd = () => advance({});
      let avKnowsEnd = false;
      // Sound without a picture, while another way of playing is left: that one may show the picture.
      if (index + 1 < stageOrder.length && stage !== 'avplay') onSoundOnly = () => advance({ format: true });

      const watch = (ms: number) => {
        clearWatchdog();
        watchdogTimer = window.setTimeout(() => advance({}), ms);
      };
      const play = () => {
        if (!pausedRef.current) void video.play().catch(() => {});
      };

      if (stage === 'avplay') {
        const avplay = window.webapis?.avplay;
        if (!avplay) {
          advance({});
          return;
        }
        watch(16000);
        const alive = () => {
          clearSlowTimer();
          clearWatchdog();
          setShowSpinner(false);
          setError(null);
        };
        const failed = (why: unknown) => advance({ format: /NOT_SUPPORTED/i.test(why instanceof Error ? `${why.name} ${why.message}` : String((why as { name?: string } | null)?.name ?? why)) });
        try {
          setAvPlayFlag(true);
          avplay.open(stageUrl);
          // AVPlay can send these two of a playlist's headers; Referer and Origin it cannot.
          const agent = allHeaders?.['User-Agent'] || userAgent.trim();
          for (const [name, value] of [['USER_AGENT', agent], ['COOKIE', allHeaders?.Cookie]]) {
            if (!value) continue;
            try {
              avplay.setStreamingProperty(name as string, value);
            } catch {
              // ignore
            }
          }
          try {
            avplay.setTimeoutForBuffering?.(Math.max(4, BUFFER_SECS[bufferSize] ?? 15));
          } catch {
            // ignore
          }
          syncAvPlayRect();
          avplay.setListener({
            onbufferingstart: () => {
              if (!stale()) scheduleSpinner();
            },
            onbufferingcomplete: () => {
              if (!stale()) alive();
            },
            onsubtitlechange: (duration, text) => {
              if (!stale() && avPickRef.current.text >= 0) showAvText(plainSubtitle(text), Number(duration) || 0);
            },
            oncurrentplaytime: (ms: number) => {
              if (stale()) return;
              alive();
              played = true;
              if (steadySince === 0) steadySince = Date.now();
              if (catchup && vod) {
                // shortcut: a recording starts on the full minute; AVPlay cannot jump the seconds in an archive stream.
                goodStageRef.current = { id: vod.id, index: stageIndex };
                if (seekTimerRef.current === null) pendingSeekRef.current = null;
                const length = catchup.endMs - catchup.startMs;
                onVodProgress?.(Math.min(length, pendingSeekRef.current ?? catchup.offsetMs + ms), length);
              } else if (vod) {
                try {
                  const length = avplay.getDuration();
                  avKnowsEnd = length > 0;
                  if (!avKnowsEnd) return;
                  const at = avSeekRef.current.target ?? ms;
                  lastPosRef.current = { id: vod.id, ms: at };
                  onVodProgress?.(at, length);
                } catch {
                  // ignore
                }
              }
            },
            onstreamcompleted: () => {
              if (stale()) return;
              if (isLive || (vod?.single && !avKnowsEnd)) {
                advance({}); // a channel has no end: the server closed the connection
                return;
              }
              alive();
              lastPosRef.current = null;
              onVodEnded?.();
            },
            onerror: failed,
          });
          avplay.prepareAsync(() => {
            if (stale()) return;
            syncAvPlayRect();
            const start = () => {
              if (stale()) return;
              alive();
              syncAvPlayTracks();
              try {
                if (!pausedRef.current) avplay.play();
                if (!isLive && wholeSpeed(speedRef.current) !== 1) avplay.setSpeed(wholeSpeed(speedRef.current));
              } catch {
                // the paused / speed effects set it again
              }
            };
            if (isLive || catchup || resumeMs <= 5000) {
              start();
              return;
            }
            // Nothing else may be asked of AVPlay until the jump is done.
            try {
              avplay.seekTo(resumeMs, start, start);
            } catch {
              start();
            }
          }, failed);
        } catch (err) {
          failed(err);
        }
        return;
      }

      if (stage === 'ts') {
        void loadMpegts()
          .then((mp) => {
            if (stale()) return;
            if (!mp.isSupported()) {
              advance({ format: true });
              return;
            }
            watch(7500);
            tsPlayer = mp.createPlayer(
              { type: 'mpegts', isLive: isLive || vod?.single === true, url: isLive ? tsUrl : stageUrl, cors: true },
              {
                headers: streamHeaders,
                enableWorker: false,
                enableStashBuffer: false,
                liveBufferLatencyChasing: false,
                autoCleanupSourceBuffer: true,
                autoCleanupMaxBackwardDuration: 15,
                autoCleanupMinBackwardDuration: 8,
              },
            );
            tsPlayer.on(mp.Events.ERROR, (errorType: string, errorDetail: string, info?: { code?: number }) => {
              advance({ status: errorDetail === mp.ErrorDetails.NETWORK_STATUS_CODE_INVALID ? info?.code : undefined, format: errorType === mp.ErrorTypes.MEDIA_ERROR });
            });
            tsPlayer.attachMediaElement(video);
            tsPlayer.load();
            play();
          })
          .catch(() => advance({}));
        return;
      }

      if (stage === 'hls') {
        void loadHls()
          .then((HlsPlayer) => {
            if (stale()) return;
            if (!HlsPlayer.isSupported()) {
              advance({ format: true });
              return;
            }
            watch(7500);
            let recoveredMedia = false;
            const maxBuf = BUFFER_SECS[bufferSize] ?? 20;
            const h = new HlsPlayer({
              enableWorker: false,
              lowLatencyMode: bufferSize === 'none',
              maxBufferLength: maxBuf,
              maxMaxBufferLength: Math.max(maxBuf, 30),
              manifestLoadingTimeOut: 9000,
              manifestLoadingMaxRetry: 0,
              levelLoadingTimeOut: 9000,
              levelLoadingMaxRetry: 1,
              fragLoadingTimeOut: 12000,
              fragLoadingMaxRetry: 1,
              backBufferLength: 15,
              xhrSetup: streamHeaders
                ? (xhr: XMLHttpRequest) => {
                    for (const [k, v] of Object.entries(streamHeaders)) {
                      try {
                        xhr.setRequestHeader(k, v);
                      } catch {
                        // a header the TV does not allow: skipped
                      }
                    }
                  }
                : undefined,
            });
            hls = h;
            hlsRef.current = h;
            h.loadSource(isLive ? hlsUrl : stageUrl);
            h.attachMedia(video);
            const sync = () => {
              if (!stale()) syncTrackState();
            };
            h.on(HlsPlayer.Events.MANIFEST_PARSED, () => {
              if (stale()) return;
              syncTrackState();
              play();
            });
            h.on(HlsPlayer.Events.LEVEL_SWITCHED, (_e, data) => {
              if (stale()) return;
              const lv = h.levels[data.level];
              if (lv?.height) onResolution?.(`${lv.height}p`);
              syncTrackState();
            });
            h.on(HlsPlayer.Events.AUDIO_TRACKS_UPDATED, sync);
            h.on(HlsPlayer.Events.AUDIO_TRACK_SWITCHED, sync);
            h.on(HlsPlayer.Events.SUBTITLE_TRACKS_UPDATED, sync);
            h.on(HlsPlayer.Events.SUBTITLE_TRACK_SWITCH, sync);
            h.on(HlsPlayer.Events.ERROR, (_ev, data) => {
              if (!data.fatal || stale()) return;
              const media = data.type === HlsPlayer.ErrorTypes.MEDIA_ERROR;
              if (media && !recoveredMedia) {
                recoveredMedia = true;
                h.recoverMediaError();
                return;
              }
              advance({ status: data.response?.code || undefined, format: media });
            });
          })
          .catch(() => advance({}));
        return;
      }

      watch(12000);
      video.src = stageUrl;
      video.playbackRate = isLive ? 1 : speedRef.current;
      // Error 4 is also what a server that refuses looks like: only a decoding error is the format for sure.
      video.onerror = () => advance({ format: video.error?.code === 3 });
      if (!pausedRef.current) {
        void video.play().catch((err) => {
          if (err instanceof DOMException && err.name === 'NotSupportedError') advance({});
        });
      }
    };
    let onStreamEnd: () => void = () => {};

    const markPlaying = () => {
      if (disposed || avPlayActiveRef.current) return;
      if (video.videoWidth === 0 && onSoundOnly) {
        // Wait briefly for a picture instead of getting stuck on sound alone.
        videoProbeTimer ??= window.setTimeout(() => {
          videoProbeTimer = null;
          if (!disposed && video.readyState >= 2 && video.videoWidth === 0) onSoundOnly?.();
        }, 2600);
        return;
      }
      clearVideoProbe();
      clearSlowTimer();
      clearWatchdog();
      dropPicture();
      setShowSpinner(false);
      setError(null);
      played = true;
      if (steadySince === 0) steadySince = Date.now();
      if (catchup && vod) goodStageRef.current = { id: vod.id, index: stageIndex };
      if (!isLive && !appliedResume && resumeMs > 5000 && Number.isFinite(video.duration)) {
        appliedResume = true;
        video.currentTime = Math.min(video.duration - 2, resumeMs / 1000);
      }
      if (video.videoHeight > 0) {
        onResolution?.(`${video.videoHeight}p`);
      }
    };

    const onPlaying = () => {
      if (disposed || avPlayActiveRef.current) return;
      markPlaying();
      if (!isLive) video.playbackRate = speedRef.current;
      syncTrackState();
    };

    const onCanPlay = () => {
      if (disposed || avPlayActiveRef.current) return;
      clearWatchdog(); // it is there; paused, it may wait as long as it likes
      if (!pausedRef.current && video.paused) {
        void video.play().catch(() => {});
      }
      if (!video.paused) onPlaying();
    };

    const onTimeUpdate = () => {
      if (disposed || avPlayActiveRef.current) return;
      if (!video.paused && video.readyState >= 2) {
        markPlaying();
      }
      if (catchup) {
        if (skipMs > 0 && isBuffered(video, skipMs / 1000)) {
          video.currentTime = skipMs / 1000;
          skipMs = 0;
        } else if (skipMs > 0 && (video.currentTime * 1000 >= skipMs || Date.now() - startedAt > 20_000)) {
          skipMs = 0;
        }
        if (skipMs === 0 && seekTimerRef.current === null) pendingSeekRef.current = null;
        const now = Date.now();
        if (now - lastProgressReport >= 500) {
          lastProgressReport = now;
          const length = catchup.endMs - catchup.startMs;
          onVodProgress?.(Math.min(length, Math.round(pendingSeekRef.current ?? catchup.offsetMs + video.currentTime * 1000)), length);
        }
        return;
      }
      if (!isLive && Number.isFinite(video.duration) && video.duration > 0) {
        const now = Date.now();
        if (now - lastProgressReport >= 500 || video.duration - video.currentTime <= 11) {
          lastProgressReport = now;
          if (vod) lastPosRef.current = { id: vod.id, ms: video.currentTime * 1000 };
          onVodProgress?.(Math.round(video.currentTime * 1000), Math.round(video.duration * 1000));
        }
      }
    };

    const onWaiting = () => {
      if (!disposed && !pausedRef.current && !avPlayActiveRef.current) scheduleSpinner();
    };

    const onEnded = () => {
      if (disposed || avPlayActiveRef.current) return;
      if (isLive) {
        onStreamEnd(); // a channel has no end: the server closed the connection
        return;
      }
      clearSlowTimer();
      clearWatchdog();
      setShowSpinner(false);
      lastPosRef.current = null;
      onVodEnded?.();
    };

    let netDown = false;
    const onOffline = () => {
      if (disposed || netDown) return;
      netDown = true;
      // A video goes on where it was when the internet went away.
      if (catchup) skipMs = Math.max(skipMs, avPlayActiveRef.current ? 0 : video.currentTime * 1000);
      else if (vod && lastPosRef.current?.id === vod.id && lastPosRef.current.ms > 5000) {
        resumeMs = lastPosRef.current.ms;
        appliedResume = false;
      }
      fail(NO_INTERNET);
    };

    const begin = async () => {
      setError(null);
      failure = {};
      reconnects = 0;
      asked = false;
      if (offline()) {
        fail(NO_INTERNET);
        return;
      }
      const key = `${vod?.id ?? channel?.id}|${baseUrl.split('?')[0]}`;
      let kind = kindOfAddress(baseUrl, manifest) ?? learnt.get(key) ?? null;
      // Panels' own movie addresses are files; for other addresses without a known ending the server is asked, once.
      if (!kind && /\/(movie|series)\//i.test(baseUrl)) kind = 'file';
      // AVPlay finds out by itself; asking first would cost time and a connection.
      if (!kind && !learnt.has(key) && !hasAvPlaySupport()) {
        scheduleSpinner();
        const mine = attempt;
        const answer = await askServer(baseUrl, streamHeaders);
        if (disposed || mine !== attempt) return;
        kind = answer.kind;
        if (answer.status) failure = { status: answer.status };
        if (kind) learnt.set(key, kind);
      }
      stageOrder = orderFor(kind);
      // A seek in the same recording starts with the way of playing that worked before it.
      startStageAt(catchup && vod && goodStageRef.current?.id === vod.id ? goodStageRef.current.index : 0);
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('ended', onEnded);
    window.addEventListener('offline', onOffline);
    const onOnline = () => {
      if (disposed || (!netDown && steadySince > 0)) return;
      netDown = false;
      void begin();
    };
    window.addEventListener('online', onOnline);
    // The TV's own network news; its first word is only how things are now.
    let listening = false;
    const stopNetworkNews = subscribeTizenNetwork((online) => {
      if (!listening) return;
      if (online) onOnline();
      else onOffline();
    });
    listening = true;

    // Quick presses open only the last channel: the second one after a short time waits a little longer.
    const quick = isLive && Date.now() - switchedAtRef.current < QUICK_SWITCH_MS;
    if (isLive) switchedAtRef.current = Date.now();
    stageDelayTimer = window.setTimeout(() => void begin(), quick ? 420 : isLive || catchup ? 180 : 40);

    return () => {
      disposed = true;
      if (isLive) holdPicture();
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('ended', onEnded);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      stopNetworkNews();
      cleanupEngines(false, true);
    };
    // Intentionally omit `paused`, `speed`, and callbacks from triggering full stream re-init.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, reloadKey]);

  const layout = getVideoLayoutStyle(fullscreen ? displayMode : 'normal');

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: avPlayActive ? 'transparent' : '#000',
        overflow: 'hidden',
        borderRadius: fullscreen ? 0 : 12,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {avPlayActive && (
        <object
          id="av-player"
          type="application/avplayer"
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', zIndex: 0, pointerEvents: 'none' }}
        />
      )}

      <video ref={videoRef} playsInline autoPlay style={{ ...layout, display: avPlayActive ? 'none' : 'block', background: '#000' }} />

      {/* Subtitles of AVPlay: it only hands the text over. */}
      {avPlayActive && avText && fullscreen && (
        <div
          style={{ position: 'absolute', left: '8%', right: '8%', bottom: '7%', zIndex: 1, textAlign: 'center', whiteSpace: 'pre-line', fontSize: 30, lineHeight: 1.3, fontWeight: 600, color: '#fff', textShadow: '0 0 4px #000, 0 2px 4px #000', pointerEvents: 'none' }}
        >
          {avText}
        </div>
      )}

      {/* The last picture of the channel before, until the new one is there. */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        <canvas ref={heldRef} aria-hidden style={{ ...layout, visibility: 'hidden' }} />
      </div>

      {!activeUrl && (
        <div
          style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text3)',
            fontSize: fullscreen ? 22 : 16,
            background: '#0c0b0e',
          }}
        >
          Select a channel to start watching
        </div>
      )}

      {showSpinner && !error && (
        <div
          style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <div className="spinner" />
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            // Full screen: above the programme information at the bottom.
            justifyContent: fullscreen ? 'flex-start' : 'center',
            padding: fullscreen ? '10% 24px 0' : 24,
            textAlign: 'center',
            background: '#121115',
            gap: 10,
          }}
        >
          <div style={{ fontSize: fullscreen ? 22 : 16, fontWeight: 600, color: 'var(--text)' }}>
            {error === NO_INTERNET ? error : "Playback couldn't start"}
          </div>
          <div style={{ fontSize: fullscreen ? 16 : 12, color: 'var(--text2)', maxWidth: 560, lineHeight: 1.45 }}>
            {error === NO_INTERNET ? 'Playback goes on by itself when the internet is back.' : error}
          </div>
        </div>
      )}
    </div>
  );
}
