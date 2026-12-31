import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { openDash, type Dash, type Pick } from '../../dash';
import { openFilm, READING, trackNote, type Film } from '../../film';
import { answerWas, hlsLoader, NO_SOUND, secondsAhead, tsLoader, watchSound } from '../../loaders';
import { canReadStreams, noteStreams, playVideo, report, whyNotPlaying } from '../../net';
import { dropPicture, keepPicture, settleMs } from '../../still';
import { nativeFirst, planFor, type Can } from '../../streams';
import { learnType, manifestOf, sendableHeaders, type Manifest } from '../services/streamAddress';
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
  /** What to tell beside the list of sound tracks: still reading, not readable, a format that no browser knows. */
  audioNote?: string;
  bufferAheadSec?: number;
}

const EMPTY_TRACKS: PlayerTrackState = {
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

/** The largest picture of this shape on the screen (in %, because TVs up to 2022 do not know aspect-ratio). */
function shaped(ratio: number): React.CSSProperties {
  const screen = window.innerWidth / Math.max(1, window.innerHeight);
  return { width: `${Math.min(1, ratio / screen) * 100}%`, height: `${Math.min(1, screen / ratio) * 100}%`, objectFit: 'fill' };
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
      return shaped(4 / 3);
    case 'r169':
      return shaped(16 / 9);
    case 'r235':
      return shaped(2.35);
    case 'normal':
    default:
      return { width: '100%', height: '100%', objectFit: 'contain' };
  }
}

/** Waits before a channel that broke is asked for again. */
const AGAIN_MS = [1000, 2000, 4000, 8000, 15_000];
export const NO_INTERNET = 'No internet connection';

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
  const filmRef = useRef<Film | null>(null);
  const dashRef = useRef<Dash | null>(null);
  /** The last picture, over the video until the next one is there. */
  const stillRef = useRef<HTMLCanvasElement | null>(null);
  const sentTracks = useRef({ key: '', at: 0 });
  const [again, setAgain] = useState(0);
  const audioNoteRef = useRef<string | undefined>(undefined);
  const [showSpinner, setShowSpinner] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The browser started the picture without sound (it waits for the first key or tap).
  const [silent, setSilent] = useState(false);
  const [noSound, setNoSound] = useState(false);

  const activeUrl = vod?.streamUrl ?? channel?.streamUrl ?? null;
  // Catch-up: where a seek is going until the picture gets there, and which way of playing worked.
  const pendingSeekRef = useRef<number | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const goodStageRef = useRef<{ id: string; index: number } | null>(null);
  const activeKey = vod ? `vod:${vod.id}:${vod.streamUrl}:${vod.catchup?.seq ?? 0}` : channel ? `ch:${channel.id}:${channel.streamUrl}` : null;
  const isLive = !vod;

  // A picture in a fixed shape is measured against the screen: again when that turns or changes.
  const [, measure] = useState(0);
  const fixedShape = fullscreen && /^r\d/.test(displayMode);
  useEffect(() => {
    if (!fixedShape) return;
    const turned = () => measure((n) => n + 1);
    window.addEventListener('resize', turned);
    return () => window.removeEventListener('resize', turned);
  }, [fixedShape]);

  const syncTrackState = () => {
    const hls = hlsRef.current;
    const video = videoRef.current;
    if (!video || !onTracksChange) return;
    const items = (list: Pick[] | undefined, first = 0): PlayerTrackItem[] => (list ?? []).map(({ label, detail, active }, i) => ({ index: i + first, label, detail, active }));
    const dash = dashRef.current;

    const videoLevels: PlayerTrackItem[] = items(dash?.video(), -1);
    if (hls && hls.levels.length > 0) {
      // What was chosen, not what the player has got to: the choice shows at once.
      const autoSelected = hls.autoLevelEnabled;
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
          active: !autoSelected && hls.manualLevel === i,
        });
      });
    } else if (videoLevels.length === 0 && video.videoHeight > 0) {
      videoLevels.push({ index: -1, label: `${video.videoHeight}p`, detail: 'Source', active: true });
    }

    const audioTracks: PlayerTrackItem[] = items(dash?.audio());
    const film = filmRef.current;
    if (film) {
      film.tracks.forEach((tr, i) => audioTracks.push({ index: i, label: tr.label, detail: tr.detail, active: film.current === i }));
    } else if (hls && hls.audioTracks.length > 0) {
      hls.audioTracks.forEach((tr, i) => {
        audioTracks.push({
          index: i,
          label: tr.name || tr.lang?.toUpperCase() || `Audio ${i + 1}`,
          detail: tr.lang ? tr.lang.toUpperCase() : undefined,
          active: hls.audioTrack === i,
        });
      });
    } else if (!dash) {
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

    const subtitleTracks: PlayerTrackItem[] = items(dash?.text(), -1);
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
    } else if (!dash && video.textTracks && video.textTracks.length > 0) {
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

    const next = {
      videoLevels,
      audioTracks,
      subtitleTracks,
      videoDetail: videoParts.join(' · ') || undefined,
      audioDetail: audioDetail || undefined,
      audioNote: audioNoteRef.current,
    };
    // This runs several times a second: the screens are only drawn again when something changed (the buffer: every 5 seconds).
    const key = JSON.stringify(next);
    if (key === sentTracks.current.key && Date.now() - sentTracks.current.at < 5000) return;
    sentTracks.current = { key, at: Date.now() };
    onTracksChange({ ...next, bufferAheadSec });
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
        dashRef.current?.video()[levelIdx + 1]?.pick();
        // nextLevel: what is loaded plays on, so the picture does not stop.
        if (hls) hls.nextLevel = levelIdx;
        syncTrackState();
      },
      setAudioTrack(trackIdx: number) {
        const hls = hlsRef.current;
        const video = videoRef.current;
        const film = filmRef.current;
        if (dashRef.current) dashRef.current.audio()[trackIdx]?.pick();
        else if (film && video) {
          if (!video.paused && film.current !== trackIdx) keepPicture(video, stillRef.current);
          film.pick(video, trackIdx, (why) => (report(`the other sound track failed: ${why}`), syncTrackState()));
        } else if (hls && hls.audioTracks.length > 0) {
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
        if (dashRef.current) dashRef.current.text()[trackIdx + 1]?.pick();
        else if (hls && hls.subtitleTracks.length > 0) {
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
    if (muted) setSilent(false);
  }, [muted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = isLive ? 1 : speed;
  }, [isLive, speed]);
  // The one chosen now, also for a film that was opened before that.
  const speedNow = useRef(speed);
  speedNow.current = speed;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeKey) return;
    if (paused) {
      video.pause();
    } else if (video.readyState >= 2) {
      void playVideo(video, setSilent).catch(() => {});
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
    let stopReading = () => {};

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
      dashRef.current?.close();
      dashRef.current = null;
      stopReading();
      audioNoteRef.current = undefined;
      filmRef.current?.close();
      filmRef.current = null;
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
    setNoSound(false);
    setShowSpinner(false);
    onResolution?.(null);
    onStatusChange?.(false);
    onTracksChange?.(EMPTY_TRACKS);
    sentTracks.current.key = '';
    // From one channel to the next the last picture stays, and while a recording jumps.
    if (!activeUrl || !(isLive || catchup)) dropPicture(stillRef.current);

    if (!activeUrl) {
      cleanupEngines(true);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      cleanupEngines(true);
      setError(NO_INTERNET);
      const back = () => setAgain((n) => n + 1);
      window.addEventListener('online', back);
      return () => window.removeEventListener('online', back);
    }

    // Playlist properties of the stream (M3U): DASH/HLS hint, DRM marker, and the headers that a browser may send.
    const headers = sendableHeaders(vod ? vod.headers : channel?.headers);
    const manifest = vod ? vod.manifest : channel?.manifest;
    if (vod ? vod.drm : channel?.drm) {
      cleanupEngines(true);
      setError('This stream is protected (DRM) and cannot be played in a browser.');
      return;
    }

    const can: Can = {
      mse: Hls.isSupported(),
      ts: mpegts.isSupported(),
      nativeHls: video.canPlayType('application/vnd.apple.mpegurl') !== '',
      readable: canReadStreams(activeUrl),
    };
    const plan = planFor(activeUrl, can, manifest);
    // A recording has a second address at the panel, for servers that do not know the first.
    if (catchup?.altUrl) plan.push(...planFor(catchup.altUrl, can));

    let tried: string[] = [];
    let wasRefused = false;
    let opened = false;
    /** How often a channel that broke was asked for again, since it last played well. */
    let broke = 0;
    let playsSince = 0;
    const seconds = () => `${((Date.now() - startedAt) / 1000).toFixed(1)} s`;
    let stopWatchingSound = () => {};
    const startStageAt = (index: number) => {
      if (disposed) return;
      const stage = plan[index]?.engine;
      stageIndex = index;
      if (!stage) {
        cleanupEngines(false);
        setShowSpinner(false);
        dropPicture(stillRef.current);
        setError(whyNotPlaying(activeUrl, tried));
        onStatusChange?.(false);
        return;
      }

      cleanupEngines(stage === 'native');
      scheduleSpinner();
      const openUrl = plan[index].url;

      let over = false;
      const advance = (reason: string, refused = false, is?: string) => {
        if (disposed || over) return;
        over = true;
        // It played and broke (the server, the internet): the same once more, a little later each time.
        if (opened && isLive && broke < AGAIN_MS.length) {
          if (playsSince && Date.now() - playsSince > 60_000) broke = 0;
          playsSince = 0;
          keepPicture(video, stillRef.current);
          cleanupEngines(false);
          setShowSpinner(true);
          stageDelayTimer = window.setTimeout(() => startStageAt(index), AGAIN_MS[broke++]);
          return;
        }
        tried.push(`${stage.toUpperCase()}: ${reason}`);
        if (refused) {
          wasRefused = true;
          plan.push(...nativeFirst(plan.splice(index + 1)));
        }
        // The server told what it really is: only the players for that are left.
        if (is && is !== 'page') {
          learnType(openUrl, is as Manifest);
          plan.splice(index + 1, plan.length, ...planFor(openUrl, can, is as Manifest));
        }
        cleanupEngines(false);
        scheduleSpinner();
        // The provider has to notice that this connection is over: many accounts allow only one.
        stageDelayTimer = window.setTimeout(() => startStageAt(index + 1), isLive || catchup ? 700 : 120);
      };

      // Channels that a provider starts only when someone watches need a while.
      watchdogTimer = window.setTimeout(() => advance('timed out'), 15_000);
      stopWatchingSound();
      stopWatchingSound = watchSound(video, () => !disposed && setNoSound(true));

      if (stage === 'ts') {
        try {
          tsPlayer = mpegts.createPlayer(
            { type: 'mpegts', isLive, url: openUrl, cors: true },
            {
              enableWorker: false,
              enableStashBuffer: false,
              liveBufferLatencyChasing: false,
              autoCleanupSourceBuffer: true,
              autoCleanupMaxBackwardDuration: 15,
              autoCleanupMinBackwardDuration: 8,
              lazyLoad: false,
              customLoader: tsLoader(isLive ? undefined : () => secondsAhead(video), headers),
            },
          );
          tsPlayer.attachMediaElement(video);
          tsPlayer.load();
          // A channel has no end: the server closed the connection.
          tsPlayer.on(mpegts.Events.LOADING_COMPLETE, () => {
            if (isLive && opened) stageDelayTimer = window.setTimeout(() => advance('the stream ended'), secondsAhead(video) * 1000);
          });
          tsPlayer.on(mpegts.Events.ERROR, (errorType: string, errorDetail: string, info?: { code?: number; msg?: string }) => {
            if (!over && goOn()) return;
            const is = answerWas(info?.msg);
            if (is) return advance(is === 'page' ? 'a web page' : `a list (${is})`, false, is);
            const refused = errorDetail === mpegts.ErrorDetails.NETWORK_EXCEPTION && !video.videoWidth;
            advance(info?.code && info.code >= 400 ? `HTTP ${info.code}` : refused ? 'refused for websites' : `${errorType} ${errorDetail}`, refused);
          });
          if (!paused) void playVideo(video, setSilent).catch(() => {});
        } catch (err) {
          advance(err instanceof Error ? err.message : 'TS player failed');
        }
        return;
      }

      if (stage === 'dash') {
        dashRef.current = openDash(video, openUrl, manifestOf(openUrl, manifest), headers, (reason, refused) => advance(reason, refused), () => !disposed && syncTrackState());
        if (!paused) void playVideo(video, setSilent).catch(() => {});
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
          fLoader: hlsLoader(),
          ...(headers && { xhrSetup: (xhr: XMLHttpRequest) => Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v)) }),
        });
        hls.loadSource(openUrl);
        hls.attachMedia(video);
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!disposed) {
            syncTrackState();
            if (!paused) void playVideo(video, setSilent).catch(() => {});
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
          const refused = data.type === Hls.ErrorTypes.NETWORK_ERROR && !data.response?.code && !video.videoWidth;
          advance(data.response?.code ? `HTTP ${data.response.code}` : refused ? 'refused for websites' : data.details, refused);
        });
        return;
      }

      video.onerror = () => {
        const mediaErr = video.error;
        const detail = mediaErr ? mediaErr.message || `error ${mediaErr.code}` : 'format not known';
        advance(detail);
      };
      const resume = () => {
        video.playbackRate = isLive ? 1 : speedNow.current;
        if (!paused) {
          void playVideo(video, setSilent).catch((err) => {
            if (err instanceof DOMException && err.name === 'NotSupportedError') {
              advance('format not known');
            }
          });
        }
      };
      const begin = (film: Film | null) => {
        filmRef.current = film;
        // The time to start counts from here, not from the reading of the tracks.
        clearWatchdog();
        watchdogTimer = window.setTimeout(() => advance('timed out'), 15_000);
        if (film?.silent) {
          // Starts where the viewer was, not at the beginning to jump from there.
          const from = (vod?.startPositionMs ?? 0) > 5000 ? vod!.startPositionMs! / 1000 : 0;
          appliedResume = true;
          film.play(video, 0, advance, from);
        }
        // The browser starts there by itself (a media fragment); markPlaying looks whether it did.
        else if (!isLive && !catchup && (vod?.startPositionMs ?? 0) > 5000) video.src = `${openUrl}#t=${Math.floor(vod!.startPositionMs! / 1000)}`;
        else video.src = openUrl;
        resume();
      };
      if (isLive || catchup) begin(null);
      else {
        audioNoteRef.current = READING;
        clearWatchdog();
        stopReading = openFilm(openUrl, begin, (film) => {
          filmRef.current = film;
          audioNoteRef.current = trackNote(film);
          // The picture already runs without sound: goes on from here with sound.
          if (film?.silent && !film.isPlaying) {
            const from = appliedResume ? video.currentTime : Math.max(video.currentTime, (vod?.startPositionMs ?? 0) / 1000);
            appliedResume = true;
            film.play(video, 0, advance, from);
            resume();
          }
          syncTrackState();
        });
      }
    };

    // The connection of a recording ended before the recording did, for example after a long pause: goes on from there.
    const goOn = (): boolean => {
      if (!catchup || disposed || video.currentTime < 10) return false;
      const at = catchup.offsetMs + video.currentTime * 1000;
      if (at > catchup.endMs - catchup.startMs - 60_000) return false;
      onCatchupSeek?.(at);
      return true;
    };

    const markPlaying = () => {
      if (disposed) return;
      clearSlowTimer();
      clearWatchdog();
      setShowSpinner(false);
      setError(null);
      dropPicture(stillRef.current);
      playsSince ||= Date.now();
      onStatusChange?.(true);
      if (catchup && vod) goodStageRef.current = { id: vod.id, index: stageIndex };
      if (!opened) report(`started with ${plan[stageIndex].engine.toUpperCase()} after ${seconds()} [${tried.join(' · ')}]`);
      opened = true;
      if (plan[stageIndex].engine !== 'native') noteStreams(activeUrl, true);
      else if (wasRefused) noteStreams(activeUrl, false);
      if (!isLive && !appliedResume && vod?.startPositionMs && vod.startPositionMs > 5000 && Number.isFinite(video.duration)) {
        appliedResume = true;
        const from = Math.min(video.duration - 2, vod.startPositionMs / 1000);
        if (Math.abs(video.currentTime - from) > 5) video.currentTime = from;
      }
      if (!isLive) {
        video.playbackRate = speedNow.current;
      }
      if (video.videoHeight > 0) {
        onResolution?.(`${video.videoHeight}p`);
      }
      syncTrackState();
    };

    const onCanPlay = () => {
      if (disposed) return;
      if (!paused && video.paused) {
        void playVideo(video, setSilent).catch(() => {});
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
        if (goOn()) return;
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
      setError(NO_INTERNET);
      onStatusChange?.(false);
    };

    const onOnline = () => {
      if (disposed) return;
      setError(null);
      tried = [];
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
    }, isLive ? settleMs(180) : catchup ? 180 : 40);

    return () => {
      disposed = true;
      keepPicture(video, stillRef.current);
      if (!opened && plan[stageIndex]) report(`stopped before it played, after ${seconds()}, while trying ${plan[stageIndex].engine.toUpperCase()} [${tried.join(' · ')}]`);
      stopWatchingSound();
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
  }, [activeKey, reloadKey, again]);
  const [errorText, errorDetails] = (error ?? '').split(/ (?=\[)/);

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
      <canvas ref={stillRef} aria-hidden width={0} height={0} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, margin: 'auto', ...getVideoLayoutStyle(fullscreen ? displayMode : 'normal'), visibility: 'hidden', pointerEvents: 'none' }} />

      {!activeUrl && (
        <div
          style={{
            position: 'absolute',
            top: 0, right: 0, bottom: 0, left: 0,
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

      {(silent || noSound) && !error && (
        <div
          style={{
            position: 'absolute',
            left: 12,
            bottom: 12,
            padding: '6px 12px',
            borderRadius: 999,
            background: 'rgba(0, 0, 0, 0.7)',
            color: '#fff',
            fontSize: fullscreen ? 15 : 12,
            pointerEvents: 'none',
          }}
        >
          {silent ? 'Sound is off: press any key or tap' : NO_SOUND}
        </div>
      )}

      {showSpinner && !error && (
        <div
          style={{
            position: 'absolute',
            top: 0, right: 0, bottom: 0, left: 0,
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
            top: 0, right: 0, bottom: 0, left: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            // Above the programme information and the buttons, which cover the lower part.
            justifyContent: fullscreen ? 'flex-start' : 'center',
            padding: fullscreen ? '13% 24px 24px' : 16,
            textAlign: 'center',
            background: 'rgba(18, 17, 21, 0.90)',
          }}
        >
          <div role="alert" style={{ fontSize: fullscreen ? 22 : 16, fontWeight: 600, color: 'var(--text)' }}>
            {error === NO_INTERNET ? NO_INTERNET : <>Playback couldn&apos;t start</>}
          </div>
          <div style={{ marginTop: 8, fontSize: fullscreen ? 15 : 12, color: 'var(--text2)', maxWidth: 520, lineHeight: 1.45 }}>
            {error === NO_INTERNET ? 'It goes on by itself when the internet is back.' : errorText}
          </div>
          {errorDetails && <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text3)', maxWidth: 520 }}>{errorDetails}</div>}
        </div>
      )}
    </div>
  );
}
