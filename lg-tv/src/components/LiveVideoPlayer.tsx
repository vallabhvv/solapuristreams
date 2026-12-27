import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { sendableHeaders } from '../services/streamAddress';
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
  controlRef?: React.Ref<PlayerControlHandle>;
  onResolution?: (label: string | null) => void;
  onStatusChange?: (playing: boolean) => void;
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
  controlRef,
  onResolution,
  onStatusChange,
  onVodProgress,
  onVodEnded,
  onCatchupSeek,
  onTracksChange,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [showSpinner, setShowSpinner] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeUrl = vod?.streamUrl ?? channel?.streamUrl ?? null;
  // Catch-up: where a seek is going until the picture gets there, and which way of playing worked.
  const pendingSeekRef = useRef<number | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const goodStageRef = useRef<{ id: string; index: number } | null>(null);
  const activeKey = vod ? `vod:${vod.id}:${vod.streamUrl}:${vod.catchup?.seq ?? 0}` : channel ? `ch:${channel.id}:${channel.streamUrl}` : null;
  const isLive = !vod;

  const syncTrackState = () => {
    const hls = hlsRef.current;
    const video = videoRef.current;
    if (!video || !onTracksChange) return;

    const videoLevels: PlayerTrackItem[] = [];
    if (hls && hls.levels.length > 0) {
      const autoSelected = hls.currentLevel < 0 || hls.autoLevelEnabled;
      const activeLv = hls.levels[hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel];
      videoLevels.push({
        index: -1,
        label: 'Auto',
        detail: activeLv?.height ? `(${activeLv.height}p)` : undefined,
        active: autoSelected,
      });
      hls.levels.forEach((lv, i) => {
        const res = lv.height ? `${lv.height}p` : lv.width ? `${lv.width}w` : `Quality ${i + 1}`;
        const kbps = lv.bitrate ? `${Math.round(lv.bitrate / 1000)} kbps` : undefined;
        videoLevels.push({
          index: i,
          label: res,
          detail: kbps,
          active: !autoSelected && hls.currentLevel === i,
        });
      });
    } else if (video.videoHeight > 0) {
      videoLevels.push({ index: -1, label: `${video.videoHeight}p`, detail: 'Source', active: true });
    }

    const audioTracks: PlayerTrackItem[] = [];
    if (hls && hls.audioTracks.length > 0) {
      hls.audioTracks.forEach((tr, i) => {
        audioTracks.push({
          index: i,
          label: tr.name || tr.lang?.toUpperCase() || `Audio ${i + 1}`,
          detail: tr.lang ? tr.lang.toUpperCase() : undefined,
          active: hls.audioTrack === i,
        });
      });
    } else {
      const nativeAudio = (video as HTMLVideoElement & { audioTracks?: ArrayLike<{ label?: string; language?: string; enabled?: boolean }> }).audioTracks;
      if (nativeAudio && nativeAudio.length > 0) {
        for (let i = 0; i < nativeAudio.length; i++) {
          const tr = nativeAudio[i];
          audioTracks.push({
            index: i,
            label: tr.label || tr.language?.toUpperCase() || `Audio ${i + 1}`,
            detail: tr.language ? tr.language.toUpperCase() : undefined,
            active: Boolean(tr.enabled),
          });
        }
      }
    }

    const subtitleTracks: PlayerTrackItem[] = [];
    if (hls && hls.subtitleTracks.length > 0) {
      subtitleTracks.push({ index: -1, label: 'Off', active: hls.subtitleTrack < 0 });
      hls.subtitleTracks.forEach((tr, i) => {
        subtitleTracks.push({
          index: i,
          label: tr.name || tr.lang?.toUpperCase() || `Subtitle ${i + 1}`,
          detail: tr.lang ? tr.lang.toUpperCase() : undefined,
          active: hls.subtitleTrack === i,
        });
      });
    } else if (video.textTracks && video.textTracks.length > 0) {
      const textList: Array<{ label: string; lang?: string; showing: boolean }> = [];
      for (let i = 0; i < video.textTracks.length; i++) {
        const t = video.textTracks[i];
        if (t.kind === 'subtitles' || t.kind === 'captions') {
          textList.push({ label: t.label || t.language?.toUpperCase() || `Subtitle ${i + 1}`, lang: t.language, showing: t.mode === 'showing' });
        }
      }
      if (textList.length > 0) {
        subtitleTracks.push({ index: -1, label: 'Off', active: textList.every((t) => !t.showing) });
        textList.forEach((t, i) => {
          subtitleTracks.push({ index: i, label: t.label, detail: t.lang?.toUpperCase(), active: t.showing });
        });
      }
    }

    let bufferAheadSec: number | undefined;
    if (video.buffered && video.buffered.length > 0) {
      const end = video.buffered.end(video.buffered.length - 1);
      if (Number.isFinite(end)) bufferAheadSec = Math.max(0, Number((end - video.currentTime).toFixed(1)));
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const activeLevelObj = hls && hls.levels.length > 0 ? hls.levels[hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel] : undefined;
    const videoParts = [
      vw > 0 && vh > 0 ? `${vw} × ${vh}` : null,
      activeLevelObj?.videoCodec ? activeLevelObj.videoCodec : null,
    ].filter(Boolean);
    const activeAudioObj = hls && hls.audioTracks.length > 0 ? hls.audioTracks[hls.audioTrack] : undefined;
    const audioDetail = activeAudioObj
      ? [activeAudioObj.name, activeAudioObj.lang?.toUpperCase()].filter(Boolean).join(' · ')
      : audioTracks.find((a) => a.active)?.label;

    onTracksChange({
      videoLevels,
      audioTracks,
      subtitleTracks,
      videoDetail: videoParts.join(' · ') || undefined,
      audioDetail: audioDetail || undefined,
      bufferAheadSec,
    });
  };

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
        const hls = hlsRef.current;
        if (!hls) return;
        hls.currentLevel = levelIdx;
        syncTrackState();
      },
      setAudioTrack(trackIdx: number) {
        const hls = hlsRef.current;
        const video = videoRef.current;
        if (hls && hls.audioTracks.length > 0) {
          hls.audioTrack = trackIdx;
        } else if (video) {
          const nativeAudio = (video as HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> }).audioTracks;
          if (nativeAudio) {
            for (let i = 0; i < nativeAudio.length; i++) nativeAudio[i].enabled = i === trackIdx;
          }
        }
        syncTrackState();
      },
      setSubtitleTrack(trackIdx: number) {
        const hls = hlsRef.current;
        const video = videoRef.current;
        if (hls && hls.subtitleTracks.length > 0) {
          hls.subtitleTrack = trackIdx;
        } else if (video && video.textTracks) {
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

    const cleanupEngines = (resetElement: boolean) => {
      clearSlowTimer();
      clearWatchdog();
      clearStageDelay();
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

    setError(null);
    setShowSpinner(false);
    onResolution?.(null);
    onStatusChange?.(false);
    onTracksChange?.(EMPTY_TRACKS);

    if (!activeUrl) {
      cleanupEngines(true);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      cleanupEngines(true);
      setError('No network connection. Please check your TV internet connection.');
      return;
    }

    // Playlist properties of the stream (M3U): extra request headers, DASH/HLS hint, DRM marker.
    const streamHeaders = sendableHeaders(vod ? vod.headers : channel?.headers);
    const manifest = vod ? vod.manifest : channel?.manifest;
    if (vod ? vod.drm : channel?.drm) {
      cleanupEngines(true);
      setError('This stream is protected (DRM) and cannot be played in this app.');
      return;
    }

    type Stage = 'ts' | 'hls' | 'native';
    const baseUrl = activeUrl;
    const lower = baseUrl.toLowerCase();
    const path = lower.split('?')[0].split('#')[0];
    // DASH (.mpd) is played by the TV's own media player (webOS supports MPEG-DASH natively).
    const isDash = manifest === 'mpd' || path.endsWith('.mpd') || lower.includes('format=mpd');
    const isHlsUrl = !isDash && (manifest === 'hls' || lower.includes('.m3u8') || lower.includes('format=m3u8'));
    const isTsUrl = !isDash && (lower.endsWith('.ts') || lower.includes('.ts?'));

    const tsUrl = isLive && isHlsUrl && baseUrl.endsWith('.m3u8') ? baseUrl.slice(0, -5) + '.ts' : baseUrl;
    const hlsUrl = isLive && isTsUrl && baseUrl.endsWith('.ts') ? baseUrl.slice(0, -3) + '.m3u8' : baseUrl;

    const stageOrder: Stage[] = [];
    if (catchup) {
      // Recordings are plain MPEG-TS: the TV's own player first, then the built-in one; then the panel's other address.
      stageOrder.push('native', 'ts', 'native', 'ts');
    } else if (!isLive) {
      if (isHlsUrl && Hls.isSupported()) stageOrder.push('hls');
      stageOrder.push('native');
    } else if (isTsUrl) {
      if (mpegts.isSupported()) stageOrder.push('ts');
      if (Hls.isSupported() && hlsUrl !== baseUrl) stageOrder.push('hls');
      stageOrder.push('native');
    } else if (isHlsUrl) {
      if (Hls.isSupported()) stageOrder.push('hls');
      if (mpegts.isSupported() && tsUrl !== baseUrl) stageOrder.push('ts');
      stageOrder.push('native');
    } else {
      stageOrder.push('native');
    }

    const startStageAt = (index: number, lastReason?: string) => {
      if (disposed) return;
      const stage = stageOrder[index];
      stageIndex = index;
      const stageUrl = catchup && index >= 2 ? catchup.altUrl : baseUrl;
      if (!stage) {
        cleanupEngines(false);
        setShowSpinner(false);
        setError(lastReason || 'Stream unavailable.');
        onStatusChange?.(false);
        return;
      }

      cleanupEngines(stage === 'native');
      scheduleSpinner();

      const advance = (reason: string) => {
        if (disposed) return;
        const combined = lastReason ? `${lastReason} · ${reason}` : reason;
        cleanupEngines(false);
        scheduleSpinner();
        stageDelayTimer = window.setTimeout(() => {
          startStageAt(index + 1, combined);
        }, isLive || catchup ? 450 : 120);
      };

      watchdogTimer = window.setTimeout(() => {
        advance(`${stage.toUpperCase()} timed out before first frame`);
      }, stage === 'native' ? 12000 : 7500);

      if (stage === 'ts') {
        try {
          tsPlayer = mpegts.createPlayer(
            { type: 'mpegts', isLive, url: catchup ? stageUrl : tsUrl, cors: true },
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
          tsPlayer.attachMediaElement(video);
          tsPlayer.load();
          tsPlayer.on(mpegts.Events.ERROR, (errorType: string, errorDetail: string, info?: { code?: number; msg?: string }) => {
            const msg = info?.msg?.trim();
            const extra = msg ? ` (${msg})` : info?.code ? ` (code ${info.code})` : '';
            advance(`TS ${errorType}/${errorDetail}${extra}`);
          });
          if (!paused) void video.play().catch(() => {});
        } catch (err) {
          advance(err instanceof Error ? err.message : 'TS player failed');
        }
        return;
      }

      if (stage === 'hls') {
        let recoveredMedia = false;
        const maxBuf = BUFFER_SECS[bufferSize] ?? 20;
        hls = new Hls({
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
        hls.loadSource(hlsUrl);
        hls.attachMedia(video);
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!disposed) {
            syncTrackState();
            if (!paused) void video.play().catch(() => {});
          }
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
          if (disposed) return;
          const lv = hls?.levels[data.level];
          if (lv?.height) onResolution?.(`${lv.height}p`);
          syncTrackState();
        });
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => !disposed && syncTrackState());
        hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => !disposed && syncTrackState());
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => !disposed && syncTrackState());
        hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, () => !disposed && syncTrackState());
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
            recoveredMedia = true;
            hls?.recoverMediaError();
            return;
          }
          const httpCode = data.response?.code ? ` (HTTP ${data.response.code})` : '';
          advance(`HLS ${data.details}${httpCode}`);
        });
        return;
      }

      video.src = stageUrl;
      video.playbackRate = isLive ? 1 : speed;
      video.onerror = () => {
        const mediaErr = video.error;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const detail = offline
          ? 'Network connection lost. Please check your internet connection.'
          : mediaErr
            ? `Media playback error (${mediaErr.code})`
            : 'Stream format unsupported on this TV';
        advance(detail);
      };
      if (!paused) {
        void video.play().catch((err) => {
          if (err instanceof DOMException && err.name === 'NotSupportedError') {
            advance('Stream format or codec is not supported on this TV');
          }
        });
      }
    };

    const markPlaying = () => {
      if (disposed) return;
      clearSlowTimer();
      clearWatchdog();
      setShowSpinner(false);
      setError(null);
      onStatusChange?.(true);
      if (catchup && vod) goodStageRef.current = { id: vod.id, index: stageIndex };
      if (!isLive && !appliedResume && vod?.startPositionMs && vod.startPositionMs > 5000 && Number.isFinite(video.duration)) {
        appliedResume = true;
        video.currentTime = Math.min(video.duration - 2, vod.startPositionMs / 1000);
      }
      if (!isLive) {
        video.playbackRate = speed;
      }
      if (video.videoHeight > 0) {
        onResolution?.(`${video.videoHeight}p`);
      }
      syncTrackState();
    };

    const onCanPlay = () => {
      if (disposed) return;
      if (!paused && video.paused) {
        void video.play().catch(() => {});
      }
      if (!video.paused) markPlaying();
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
      if (!disposed && !paused) scheduleSpinner();
    };

    const onEnded = () => {
      if (!disposed && !isLive) {
        clearSlowTimer();
        clearWatchdog();
        setShowSpinner(false);
        onVodEnded?.();
      }
    };

    const onOffline = () => {
      if (disposed) return;
      clearSlowTimer();
      clearWatchdog();
      setShowSpinner(false);
      setError('No network connection. Playback will resume when internet reconnects.');
      onStatusChange?.(false);
    };

    const onOnline = () => {
      if (disposed) return;
      setError(null);
      startStageAt(0);
    };

    video.addEventListener('playing', markPlaying);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('ended', onEnded);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    stageDelayTimer = window.setTimeout(() => {
      // A seek in the same recording starts with the way of playing that worked before it.
      startStageAt(catchup && vod && goodStageRef.current?.id === vod.id ? goodStageRef.current.index : 0);
    }, isLive || catchup ? 180 : 40);

    return () => {
      disposed = true;
      video.onerror = null;
      video.removeEventListener('playing', markPlaying);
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
      <video
        ref={videoRef}
        playsInline
        autoPlay
        style={{
          ...getVideoLayoutStyle(fullscreen ? displayMode : 'normal'),
          display: 'block',
          background: '#000',
        }}
      />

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
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            textAlign: 'center',
            background: 'rgba(18, 17, 21, 0.90)',
            gap: 10,
          }}
        >
          <div style={{ fontSize: fullscreen ? 22 : 16, fontWeight: 600, color: 'var(--text)' }}>
            Playback couldn&apos;t start
          </div>
          <div style={{ fontSize: fullscreen ? 15 : 12, color: 'var(--text2)', maxWidth: 520, lineHeight: 1.45 }}>
            {error}
          </div>
        </div>
      )}
    </div>
  );
}
