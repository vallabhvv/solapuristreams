import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { hasAvPlaySupport, type WebApisAVPlay } from '../services/tizen';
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
  controlRef?: React.Ref<PlayerControlHandle>;
  onResolution?: (label: string | null) => void;
  onStatusChange?: (playing: boolean) => void;
  onVodProgress?: (positionMs: number, durationMs: number) => void;
  onVodEnded?: () => void;
  onTracksChange?: (tracks: PlayerTrackState) => void;
  onAvPlayActiveChange?: (active: boolean) => void;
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

function getAvPlayDisplayMethod(mode: DisplayMode): string {
  switch (mode) {
    case 'full':
    case 'zoom':
    case 'zoom235':
    case 'r43':
    case 'r169':
    case 'r235':
      return 'PLAYER_DISPLAY_MODE_FULL_SCREEN';
    case 'normal':
    case 'reduced':
    default:
      return 'PLAYER_DISPLAY_MODE_LETTER_BOX';
  }
}

const BUFFER_SECS: Record<BufferSizeOption, number> = {
  none: 4,
  small: 10,
  normal: 20,
  large: 35,
  very_large: 60,
};

function parseAvExtraInfo(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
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
  controlRef,
  onResolution,
  onStatusChange,
  onVodProgress,
  onVodEnded,
  onTracksChange,
  onAvPlayActiveChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const avPlayActiveRef = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const [avPlayActive, setAvPlayActive] = useState(false);
  const [showSpinner, setShowSpinner] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeUrl = vod?.streamUrl ?? channel?.streamUrl ?? null;
  const activeKey = vod ? `vod:${vod.id}:${vod.streamUrl}` : channel ? `ch:${channel.id}:${channel.streamUrl}` : null;
  const isLive = !vod;

  const setAvPlayFlag = useCallback(
    (next: boolean) => {
      avPlayActiveRef.current = next;
      setAvPlayActive(next);
      if (next) {
        document.documentElement.setAttribute('data-avplay', 'true');
      } else {
        document.documentElement.removeAttribute('data-avplay');
      }
      onAvPlayActiveChange?.(next);
    },
    [onAvPlayActiveChange],
  );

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
    const x = Math.max(0, Math.round(rect.left * scaleX));
    const y = Math.max(0, Math.round(rect.top * scaleY));
    const w = Math.max(1, Math.round(rect.width * scaleX));
    const h = Math.max(1, Math.round(rect.height * scaleY));
    return [x, y, w, h];
  }, []);

  const syncAvPlayRect = useCallback(() => {
    if (!avPlayActiveRef.current) return;
    const avplay = window.webapis?.avplay;
    const r = measureAvPlayRect();
    if (!avplay || !r) return;
    appliedAvRectRef.current = r.join(',');
    try {
      avplay.setDisplayRect(r[0], r[1], r[2], r[3]);
      avplay.setDisplayMethod(getAvPlayDisplayMethod(fullscreen ? displayMode : 'normal'));
    } catch {
      // Ignore if AVPlay is not yet prepared.
    }
  }, [displayMode, fullscreen, measureAvPlayRect]);

  const syncAvPlayTracks = useCallback(() => {
    const avplay = window.webapis?.avplay;
    if (!avplay || !onTracksChange) return;
    try {
      const total = avplay.getTotalTrackInfo() || [];
      const current = avplay.getCurrentStreamInfo() || [];
      const activeByType = new Map<string, number>();
      for (const cur of current) {
        activeByType.set(cur.type, cur.index);
      }

      const videoLevels: PlayerTrackItem[] = [];
      const audioTracks: PlayerTrackItem[] = [];
      const subtitleTracks: PlayerTrackItem[] = [];
      let videoDetail: string | undefined;
      let audioDetail: string | undefined;

      for (const t of total) {
        const info = parseAvExtraInfo(t.extra_info);
        if (t.type === 'VIDEO') {
          const w = Number(info.Width ?? info.width) || 0;
          const h = Number(info.Height ?? info.height) || 0;
          const label = h > 0 ? `${h}p` : `Video ${t.index + 1}`;
          const active = activeByType.get('VIDEO') === t.index || videoLevels.length === 0;
          videoLevels.push({ index: t.index, label, detail: w > 0 && h > 0 ? `${w} × ${h}` : undefined, active });
          if (active && w > 0 && h > 0) {
            videoDetail = `${w} × ${h}`;
            onResolution?.(`${h}p`);
          }
        } else if (t.type === 'AUDIO') {
          const lang = typeof info.language === 'string' ? info.language.toUpperCase() : undefined;
          const codec = typeof info.fourCC === 'string' ? info.fourCC : undefined;
          const active = activeByType.get('AUDIO') === t.index;
          const label = lang || `Audio ${audioTracks.length + 1}`;
          audioTracks.push({ index: t.index, label, detail: codec, active });
          if (active) audioDetail = [label, codec].filter(Boolean).join(' · ');
        } else if (t.type === 'TEXT') {
          const lang = typeof info.track_lang === 'string' ? info.track_lang.toUpperCase() : undefined;
          const active = activeByType.get('TEXT') === t.index;
          subtitleTracks.push({
            index: t.index,
            label: lang || `Subtitle ${subtitleTracks.length + 1}`,
            active,
          });
        }
      }

      if (subtitleTracks.length > 0) {
        const hasActiveSub = subtitleTracks.some((s) => s.active);
        subtitleTracks.unshift({ index: -1, label: 'Off', active: !hasActiveSub });
      }

      onTracksChange({ videoLevels, audioTracks, subtitleTracks, videoDetail, audioDetail });
    } catch {
      // Ignore AVPlay track inspection errors.
    }
  }, [onResolution, onTracksChange]);

  const syncTrackState = () => {
    if (avPlayActiveRef.current) {
      syncAvPlayTracks();
      return;
    }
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

  useImperativeHandle(
    controlRef,
    () => ({
      seekBy(deltaMs: number) {
        if (avPlayActiveRef.current) {
          const avplay = window.webapis?.avplay;
          if (!avplay) return;
          try {
            const cur = avplay.getCurrentTime();
            const dur = avplay.getDuration();
            const next = Math.max(0, dur > 0 ? Math.min(dur, cur + deltaMs) : cur + deltaMs);
            avplay.seekTo(next);
            if (dur > 0) onVodProgress?.(next, dur);
          } catch {
            // ignore
          }
          return;
        }
        const video = videoRef.current;
        if (!video || !Number.isFinite(video.duration)) return;
        const nextSec = Math.max(0, Math.min(video.duration, video.currentTime + deltaMs / 1000));
        video.currentTime = nextSec;
        onVodProgress?.(Math.round(nextSec * 1000), Math.round(video.duration * 1000));
      },
      seekTo(posMs: number) {
        if (avPlayActiveRef.current) {
          try {
            window.webapis?.avplay?.seekTo(Math.max(0, posMs));
          } catch {
            // ignore
          }
          return;
        }
        const video = videoRef.current;
        if (!video || !Number.isFinite(video.duration)) return;
        const nextSec = Math.max(0, Math.min(video.duration, posMs / 1000));
        video.currentTime = nextSec;
      },
      setVideoLevel(levelIdx: number) {
        if (avPlayActiveRef.current) return;
        const hls = hlsRef.current;
        if (!hls) return;
        hls.currentLevel = levelIdx;
        syncTrackState();
      },
      setAudioTrack(trackIdx: number) {
        if (avPlayActiveRef.current) {
          try {
            window.webapis?.avplay?.setSelectTrack('AUDIO', trackIdx);
          } catch {
            // ignore
          }
          syncAvPlayTracks();
          return;
        }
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
        if (avPlayActiveRef.current) {
          try {
            if (trackIdx >= 0) window.webapis?.avplay?.setSelectTrack('TEXT', trackIdx);
          } catch {
            // ignore
          }
          syncAvPlayTracks();
          return;
        }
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
    [onVodProgress, syncAvPlayTracks],
  );

  // Sync AVPlay display rectangle whenever layout, fullscreen, or displayMode changes.
  useEffect(() => {
    if (!avPlayActive) return;
    syncAvPlayRect();
    const el = containerRef.current;
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncAvPlayRect()) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', syncAvPlayRect);
    const settleId = window.setTimeout(syncAvPlayRect, 220);
    // The box can also move without changing size (the guide slides right when the groups list opens): follow it.
    const followId = window.setInterval(() => {
      const r = measureAvPlayRect();
      if (r && r.join(',') !== appliedAvRectRef.current) syncAvPlayRect();
    }, 120);
    return () => {
      window.clearTimeout(settleId);
      window.clearInterval(followId);
      window.removeEventListener('resize', syncAvPlayRect);
      ro?.disconnect();
    };
  }, [avPlayActive, displayMode, fullscreen, measureAvPlayRect, syncAvPlayRect]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
  }, [muted]);

  useEffect(() => {
    if (avPlayActiveRef.current) {
      try {
        window.webapis?.avplay?.setSpeed(isLive ? 1 : speed);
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
      if (!avplay) return;
      try {
        const st = avplay.getState();
        if (paused && st === 'PLAYING') avplay.pause();
        // READY: opened while paused (e.g. behind the start animation) and not started yet.
        else if (!paused && (st === 'PAUSED' || st === 'READY')) avplay.play();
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

  // AVPlay suspend/restore on Samsung multitasking visibilitychange.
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

    let hls: Hls | null = null;
    let tsPlayer: mpegts.Player | null = null;
    let slowTimer: number | null = null;
    let watchdogTimer: number | null = null;
    let stageDelayTimer: number | null = null;
    let videoProbeTimer: number | null = null;
    let stageHasFallback = false;
    let activeAdvance: ((reason: string) => void) | null = null;
    let disposed = false;
    let appliedResume = false;
    let lastProgressReport = 0;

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

    const closeAvPlay = (avplay?: WebApisAVPlay) => {
      const api = avplay ?? window.webapis?.avplay;
      if (api) {
        try {
          const st = api.getState();
          if (st !== 'NONE' && st !== 'IDLE') api.stop();
        } catch {
          // ignore
        }
        try {
          api.close();
        } catch {
          // ignore
        }
      }
      if (avPlayActiveRef.current) setAvPlayFlag(false);
    };

    const cleanupEngines = (resetElement: boolean) => {
      clearSlowTimer();
      clearWatchdog();
      clearStageDelay();
      clearVideoProbe();
      activeAdvance = null;
      closeAvPlay();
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
    setAvPlayFlag(false);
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

    type Stage = 'ts' | 'hls' | 'native' | 'avplay';
    const baseUrl = activeUrl;
    const lower = baseUrl.toLowerCase();
    const isHlsUrl = lower.includes('.m3u8') || lower.includes('format=m3u8');
    const isTsUrl = lower.endsWith('.ts') || lower.includes('.ts?');

    const tsUrl = isLive && isHlsUrl && baseUrl.endsWith('.m3u8') ? baseUrl.slice(0, -5) + '.ts' : baseUrl;
    const hlsUrl = isLive && isTsUrl && baseUrl.endsWith('.ts') ? baseUrl.slice(0, -3) + '.m3u8' : baseUrl;

    const stageOrder: Stage[] = [];
    // On Samsung Tizen TVs, prefer native hardware AVPlay first so HEVC, AC3, MKV VOD,
    // and raw MPEG-TS live channels open in 1-2s without main-thread JS demuxing or audio-only MSE stalls.
    if (hasAvPlaySupport()) {
      stageOrder.push('avplay');
    }
    if (!isLive) {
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
      if (!stage) {
        cleanupEngines(false);
        setShowSpinner(false);
        setError(lastReason || 'Stream unavailable.');
        onStatusChange?.(false);
        return;
      }

      cleanupEngines(stage === 'native' || stage === 'avplay');
      stageHasFallback = index + 1 < stageOrder.length;
      scheduleSpinner();

      const advance = (reason: string) => {
        if (disposed) return;
        const combined = lastReason ? `${lastReason} · ${reason}` : reason;
        cleanupEngines(false);
        scheduleSpinner();
        stageDelayTimer = window.setTimeout(() => {
          startStageAt(index + 1, combined);
        }, isLive ? 300 : 100);
      };
      activeAdvance = advance;

      watchdogTimer = window.setTimeout(() => {
        advance(`${stage.toUpperCase()} timed out before first frame`);
      }, stage === 'avplay' ? 16000 : stage === 'native' ? 10000 : 6500);

      if (stage === 'ts') {
        try {
          tsPlayer = mpegts.createPlayer(
            { type: 'mpegts', isLive: true, url: tsUrl, cors: true },
            {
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
          if (!pausedRef.current) void video.play().catch(() => {});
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
        });
        hls.loadSource(hlsUrl);
        hls.attachMedia(video);
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!disposed) {
            syncTrackState();
            if (!pausedRef.current) void video.play().catch(() => {});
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

      if (stage === 'avplay') {
        const avplay = window.webapis?.avplay;
        if (!avplay) {
          advance('AVPlay unavailable');
          return;
        }
        try {
          setAvPlayFlag(true);
          avplay.open(baseUrl);
          if (userAgent.trim()) {
            try {
              avplay.setStreamingProperty('USER_AGENT', userAgent.trim());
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
              if (!disposed) scheduleSpinner();
            },
            onbufferingcomplete: () => {
              if (disposed) return;
              clearSlowTimer();
              clearWatchdog();
              setShowSpinner(false);
            },
            oncurrentplaytime: (currentTimeMs: number) => {
              if (disposed) return;
              clearSlowTimer();
              clearWatchdog();
              setShowSpinner(false);
              setError(null);
              onStatusChange?.(true);
              if (!isLive) {
                try {
                  const durMs = avplay.getDuration();
                  if (durMs > 0) onVodProgress?.(currentTimeMs, durMs);
                } catch {
                  // ignore
                }
              }
            },
            onstreamcompleted: () => {
              if (disposed) return;
              if (!isLive) {
                clearSlowTimer();
                clearWatchdog();
                setShowSpinner(false);
                onVodEnded?.();
              } else {
                advance('Live stream ended');
              }
            },
            onerror: (eventType: string) => {
              advance(`AVPlay ${eventType}`);
            },
          });

          avplay.prepareAsync(
            () => {
              if (disposed) return;
              clearSlowTimer();
              clearWatchdog();
              setShowSpinner(false);
              setError(null);
              syncAvPlayRect();
              if (!isLive && !appliedResume && vod?.startPositionMs && vod.startPositionMs > 5000) {
                appliedResume = true;
                try {
                  avplay.seekTo(vod.startPositionMs);
                } catch {
                  // ignore
                }
              }
              if (!isLive && speed !== 1) {
                try {
                  avplay.setSpeed(speed);
                } catch {
                  // ignore
                }
              }
              syncAvPlayTracks();
              try {
                const streamInfo = avplay.getCurrentStreamInfo() || [];
                for (const item of streamInfo) {
                  if (item.type === 'VIDEO' && item.extra_info) {
                    const parsed = JSON.parse(item.extra_info) as { Height?: number | string };
                    const h = Number(parsed?.Height);
                    if (Number.isFinite(h) && h > 0) onResolution?.(`${h}p`);
                  }
                }
              } catch {
                // ignore
              }
              onStatusChange?.(true);
              if (!pausedRef.current) {
                avplay.play();
              }
            },
            (err) => {
              const msg = err instanceof Error ? err.message : String(err ?? 'AVPlay prepare failed');
              advance(msg);
            },
          );
        } catch (err) {
          advance(err instanceof Error ? err.message : 'AVPlay failed');
        }
        return;
      }

      video.src = baseUrl;
      video.playbackRate = isLive ? 1 : speed;
      video.onerror = () => {
        clearVideoProbe();
        const mediaErr = video.error;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const detail = offline
          ? 'Network connection lost. Please check your internet connection.'
          : mediaErr
            ? `Media playback error (${mediaErr.code})`
            : 'Stream format unsupported on this TV';
        advance(detail);
      };
      if (!pausedRef.current) {
        void video.play().catch((err) => {
          if (err instanceof DOMException && err.name === 'NotSupportedError') {
            advance('Stream format or codec is not supported on this TV');
          }
        });
      }
    };

    const markPlaying = () => {
      if (disposed || avPlayActiveRef.current) return;
      if (video.videoWidth === 0 && stageHasFallback) {
        // Wait briefly for video frames instead of getting stuck on audio-only playback.
        if (videoProbeTimer === null) {
          videoProbeTimer = window.setTimeout(() => {
            videoProbeTimer = null;
            if (!disposed && !avPlayActiveRef.current && video.readyState >= 2 && video.videoWidth === 0) {
              activeAdvance?.('No video track decoded (audio only)');
            }
          }, 2600);
        }
        return;
      }
      clearVideoProbe();
      clearSlowTimer();
      clearWatchdog();
      setShowSpinner(false);
      setError(null);
      onStatusChange?.(true);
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
      if (disposed || avPlayActiveRef.current) return;
      if (!pausedRef.current && video.paused) {
        void video.play().catch(() => {});
      }
      if (!video.paused) markPlaying();
    };

    const onTimeUpdate = () => {
      if (disposed || avPlayActiveRef.current) return;
      if (!video.paused && video.readyState >= 2) {
        markPlaying();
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
      if (!disposed && !pausedRef.current && !avPlayActiveRef.current) scheduleSpinner();
    };

    const onEnded = () => {
      if (!disposed && !isLive && !avPlayActiveRef.current) {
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
      startStageAt(0);
    }, isLive ? 180 : 40);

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
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            zIndex: 0,
            pointerEvents: 'none',
          }}
        />
      )}

      <video
        ref={videoRef}
        playsInline
        autoPlay
        style={{
          ...getVideoLayoutStyle(fullscreen ? displayMode : 'normal'),
          display: avPlayActive ? 'none' : 'block',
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
