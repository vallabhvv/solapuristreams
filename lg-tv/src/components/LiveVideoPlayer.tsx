import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type Hls from 'hls.js';
import type mpegts from 'mpegts.js';
import { refused } from '../services/clients';
import { hasMediaSource, loadDash, loadHls, loadMpegts, type DashPlayer } from '../services/engines';
import { isUnsupportedProtocol, kindOfAddress, kindOfAnswer, sendableHeaders, type StreamKind } from '../services/streamAddress';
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
}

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
      return { height: '100%', maxWidth: '100%', aspectRatio: '4 / 3', objectFit: 'fill' };
    case 'r169':
      return { width: '100%', maxHeight: '100%', aspectRatio: '16 / 9', objectFit: 'fill' };
    case 'r235':
      return { width: '100%', maxHeight: '100%', aspectRatio: '2.35 / 1', objectFit: 'fill' };
    case 'normal':
    default:
      return { width: '100%', height: '100%', objectFit: 'contain' };
  }
}

/** Quick presses of a skip key add up; the seek happens once they stop. */
const CATCHUP_SEEK_SETTLE_MS = 500;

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

type Stage = 'ts' | 'hls' | 'dash' | 'native';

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

/** Reads the first bytes the server sends. Null: it did not say (then every player is tried). */
async function askServer(url: string, headers?: Record<string, string>): Promise<StreamKind | null> {
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), 6000);
  try {
    const res = await fetch(url, { signal: abort.signal, headers });
    if (!res.ok || !res.body) return null;
    const first = await res.body.getReader().read();
    return kindOfAnswer(first.value ?? new Uint8Array(), res.headers.get('content-type') ?? '');
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    abort.abort(); // the provider counts it as a connection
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
  reloadKey,
  showBuffer = false,
  controlRef,
  onResolution,
  onVodProgress,
  onVodEnded,
  onCatchupSeek,
  onTracksChange,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const heldRef = useRef<HTMLCanvasElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const dashRef = useRef<DashPlayer | null>(null);
  /** What was chosen in dash.js: it reports a change only once it has got there. */
  const dashPickRef = useRef<{ video: number; audio: number | null; text: number }>({ video: -1, audio: null, text: -1 });
  const sentTracksRef = useRef('');
  const switchedAtRef = useRef(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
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

  const syncTrackState = () => {
    const hls = hlsRef.current;
    const dash = dashRef.current;
    const video = videoRef.current;
    if (!video || !onTracksChange) return;

    const quality = (height?: number, bitrate?: number, i = 0) => (height ? `${height}p` : bitrate ? `${Math.round(bitrate / 1000)} kbps` : `Quality ${i + 1}`);
    const levels = hls
      ? hls.levels.map((lv, i) => ({ index: i, height: lv.height, bitrate: lv.bitrate }))
      : dash
        ? dash.getBitrateInfoListFor('video').map((b) => ({ index: b.qualityIndex, height: b.height, bitrate: b.bitrate }))
        : [];
    // The choice itself (-1 = automatic), so it is marked at once and not when the picture gets there.
    const chosen = hls ? hls.manualLevel : dashPickRef.current.video;
    const playing = hls ? (hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel) : dash && levels.length > 0 ? dash.getQualityFor('video') : -1;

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
    } else if (dash) {
      const current = dash.getCurrentTrackFor('audio');
      const picked = dashPickRef.current.audio;
      dash.getTracksFor('audio').forEach((tr, i) => addAudio(i, tr.labels?.[0]?.text, tr.lang, picked !== null ? picked === i : tr === current));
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
    } else if (dash) {
      dash.getTracksFor('text').forEach((tr, i) => subtitles.push({ label: tr.labels?.[0]?.text, lang: tr.lang, on: dashPickRef.current.text === i }));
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
      if (video && isBuffered(video, local)) {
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
        if (!video || !Number.isFinite(video.duration)) return;
        const nextSec = Math.max(0, Math.min(video.duration, posMs / 1000));
        video.currentTime = nextSec;
      },
      setVideoLevel(levelIdx: number) {
        // From the next piece on, so what is loaded plays on and the picture does not stop.
        if (hlsRef.current) hlsRef.current.nextLevel = levelIdx;
        else if (dashRef.current) {
          dashPickRef.current.video = levelIdx;
          dashRef.current.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: levelIdx < 0 } } } });
          if (levelIdx >= 0) dashRef.current.setQualityFor('video', levelIdx);
        }
        syncTrackState();
      },
      setAudioTrack(trackIdx: number) {
        const hls = hlsRef.current;
        const dash = dashRef.current;
        if (hls && hls.audioTracks.length > 0) {
          hls.audioTrack = trackIdx;
        } else if (dash) {
          const track = dash.getTracksFor('audio')[trackIdx];
          if (track) {
            dashPickRef.current.audio = trackIdx;
            dash.setCurrentTrack(track);
          }
        } else {
          const nativeAudio = (videoRef.current as (HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> }) | null)?.audioTracks;
          for (let i = 0; i < (nativeAudio?.length ?? 0); i++) nativeAudio![i].enabled = i === trackIdx;
        }
        syncTrackState();
      },
      setSubtitleTrack(trackIdx: number) {
        const hls = hlsRef.current;
        const video = videoRef.current;
        if (hls && hls.subtitleTracks.length > 0) {
          hls.subtitleTrack = trackIdx;
        } else if (dashRef.current) {
          dashPickRef.current.text = trackIdx;
          dashRef.current.setTextTrack(trackIdx);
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

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
  }, [muted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = isLive ? 1 : speed;
  }, [isLive, speed]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeKey) return;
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
    let resumeMs = vod?.startPositionMs ?? 0;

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

    const cleanupEngines = (resetElement: boolean) => {
      attempt++;
      clearSlowTimer();
      clearWatchdog();
      clearStageDelay();
      video.onerror = null;
      if (hls) {
        hls.destroy();
        hls = null;
      }
      hlsRef.current = null;
      if (dashRef.current) {
        try {
          dashRef.current.destroy();
        } catch {
          // ignore
        }
        dashRef.current = null;
      }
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
    dashPickRef.current = { video: -1, audio: null, text: -1 };
    sendTracks(EMPTY_TRACKS);

    if (!activeUrl) {
      cleanupEngines(true);
      dropPicture();
      return;
    }

    // Playlist properties of the stream (M3U): extra request headers, DASH/HLS hint, DRM marker.
    const baseUrl = activeUrl;
    const streamHeaders = sendableHeaders(vod ? vod.headers : channel?.headers);
    const manifest = vod ? vod.manifest : channel?.manifest;
    if (vod ? vod.drm : channel?.drm) {
      fail('This stream is protected (DRM) and cannot be played in this app.');
      return;
    }
    if (isUnsupportedProtocol(baseUrl)) {
      fail(`LG TVs cannot play ${baseUrl.split(':')[0].toUpperCase()} links. Ask your provider for an HLS (.m3u8) or MPEG-TS link.`);
      return;
    }

    // Channels are offered in both forms by most panels: the other one is the second try.
    const tsUrl = isLive && baseUrl.endsWith('.m3u8') ? baseUrl.slice(0, -5) + '.ts' : baseUrl;
    const hlsUrl = isLive && baseUrl.endsWith('.ts') ? baseUrl.slice(0, -3) + '.m3u8' : baseUrl;

    const orderFor = (kind: StreamKind | null): Stage[] => {
      const order: Stage[] =
        kind === 'dash' || kind === 'smooth'
          ? ['dash', 'native']
          : kind === 'hls'
            ? isLive && tsUrl !== baseUrl
              ? ['hls', 'ts', 'native']
              : ['hls', 'native']
            : kind === 'ts' && catchup
              ? // Recordings are plain MPEG-TS: the TV's own player first, then the built-in one; then the panel's other address.
                catchup.altUrl
                ? ['native', 'ts', 'native', 'ts']
                : ['native', 'ts']
              : kind === 'ts'
                ? isLive
                  ? hlsUrl !== baseUrl
                    ? ['ts', 'hls', 'native']
                    : ['ts', 'native']
                  : ['native', 'ts']
                : kind === 'file'
                  ? ['native']
                  : ['native', 'hls', 'ts'];
      return hasMediaSource ? order : order.filter((s) => s === 'native');
    };

    const startStageAt = (index: number) => {
      if (disposed) return;
      if (offline()) {
        fail(NO_INTERNET);
        return;
      }
      const stage = stageOrder[index];
      stageIndex = index;
      if (!stage) {
        fail(plainReason(failure, isLive));
        return;
      }
      const stageUrl = catchup?.altUrl && index >= 2 ? catchup.altUrl : baseUrl;

      cleanupEngines(stage === 'native');
      scheduleSpinner();
      const mine = attempt;
      const stale = () => disposed || mine !== attempt;

      const advance = (why: Failure) => {
        if (stale()) return;
        const endless = isLive || (vod?.single === true && !Number.isFinite(video.duration)); // asked before it is closed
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

      const watch = (ms: number) => {
        clearWatchdog();
        watchdogTimer = window.setTimeout(() => advance({}), ms);
      };
      const play = () => {
        if (!pausedRef.current) void video.play().catch(() => {});
      };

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

      if (stage === 'dash') {
        void loadDash()
          .then((dash) => {
            if (stale()) {
              dash.destroy();
              return;
            }
            watch(12000);
            dashRef.current = dash;
            const secs = BUFFER_SECS[bufferSize] ?? 20;
            dash.updateSettings({ debug: { logLevel: 0 }, streaming: { buffer: { stableBufferTime: secs, bufferTimeAtTopQuality: Math.max(secs, 30), fastSwitchEnabled: false } } });
            if (streamHeaders) {
              dash.extend(
                'RequestModifier',
                () => ({
                  modifyRequestURL: (u: string) => u,
                  modifyRequestHeader: (xhr: XMLHttpRequest) => {
                    for (const [k, v] of Object.entries(streamHeaders)) xhr.setRequestHeader(k, v);
                    return xhr;
                  },
                }),
                true,
              );
            }
            dash.on('error', (e) => advance({ status: e.error?.data?.response?.status || undefined }));
            dash.on('playbackError', () => advance({ format: true }));
            for (const ev of ['streamInitialized', 'qualityChangeRendered', 'trackChangeRendered', 'allTextTracksAdded']) {
              dash.on(ev, () => {
                if (!stale()) syncTrackState();
              });
            }
            dash.initialize(video, stageUrl, !pausedRef.current);
          })
          .catch(() => advance({}));
        return;
      }

      watch(12000);
      video.src = stageUrl;
      video.playbackRate = isLive ? 1 : speed;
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
      if (disposed) return;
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
      if (disposed) return;
      markPlaying();
      if (!isLive) video.playbackRate = speed;
      syncTrackState();
    };

    const onCanPlay = () => {
      if (disposed) return;
      clearWatchdog(); // it is there; paused, it may wait as long as it likes
      if (!pausedRef.current && video.paused) {
        void video.play().catch(() => {});
      }
      if (!video.paused) onPlaying();
    };

    const onTimeUpdate = () => {
      if (disposed) return;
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
          onVodProgress?.(Math.round(video.currentTime * 1000), Math.round(video.duration * 1000));
        }
      }
    };

    const onWaiting = () => {
      if (!disposed && !pausedRef.current) scheduleSpinner();
    };

    const onEnded = () => {
      if (disposed) return;
      if (isLive) {
        onStreamEnd(); // a channel has no end: the server closed the connection
        return;
      }
      clearSlowTimer();
      clearWatchdog();
      setShowSpinner(false);
      onVodEnded?.();
    };

    const onOffline = () => {
      if (disposed) return;
      // A video goes on where it was when the internet went away.
      if (catchup) skipMs = Math.max(skipMs, video.currentTime * 1000);
      else if (video.currentTime > 5) {
        resumeMs = video.currentTime * 1000;
        appliedResume = false;
      }
      fail(NO_INTERNET);
    };

    const begin = async () => {
      setError(null);
      failure = {};
      reconnects = 0;
      if (offline()) {
        fail(NO_INTERNET);
        return;
      }
      const key = `${vod?.id ?? channel?.id}|${baseUrl.split('?')[0]}`;
      let kind = kindOfAddress(baseUrl, manifest) ?? learnt.get(key) ?? null;
      // Panels' own movie addresses are files; for other addresses without a known ending the server is asked, once.
      if (!kind && /\/(movie|series)\//i.test(baseUrl)) kind = 'file';
      if (!kind && !learnt.has(key)) {
        scheduleSpinner();
        const mine = attempt;
        kind = await askServer(baseUrl, streamHeaders);
        if (disposed || mine !== attempt) return;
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
      if (!disposed) void begin();
    };
    window.addEventListener('online', onOnline);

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
      cleanupEngines(false);
    };
    // Intentionally omit `paused`, `speed`, and callbacks from triggering full stream re-init.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, reloadKey]);

  const layout = getVideoLayoutStyle(fullscreen ? displayMode : 'normal');

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: '#000',
        overflow: 'hidden',
        borderRadius: fullscreen ? 0 : 12,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <video ref={videoRef} playsInline autoPlay style={{ ...layout, display: 'block', background: '#000' }} />

      {/* The last picture of the channel before, until the new one is there. */}
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        <canvas ref={heldRef} aria-hidden style={{ ...layout, visibility: 'hidden' }} />
      </div>

      {!activeUrl && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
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
            inset: 0,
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
            inset: 0,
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
