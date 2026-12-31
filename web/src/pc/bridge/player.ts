// The Windows app plays through mpv in a window behind the page. In the browser a <video> element takes that place: it
// lies behind the (see-through) screens and answers the same commands and events.
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { openDash, type Dash } from '../../dash';
import { oneConnection, openFilm, type Film } from '../../film';
import { answerWas, converting, hlsLoader, NO_SOUND, secondsAhead, tsLoader, watchSound } from '../../loaders';
import { canReadStreams, noteStreams, openDirect, playVideo, report, whyNotPlaying } from '../../net';
import { dropPicture, keepPicture, settleMs } from '../../still';
import { nativeFirst, planFor, toVtt, type Engine } from '../../streams';
import { joinStreamAddress, learnType, manifestOf, parseStreamAddress, sendableHeaders, type Manifest, type StreamProps } from '../../tv/services/streamAddress';
import { useToastStore } from '../ui/stores/toastStore';
import { dbCall } from './core';
import { emit } from './event';
import { pickedText } from './files';
import { createStats, type Facts } from './stats';

const box = document.createElement('div');
box.id = 'player-behind';
const video = document.createElement('video');
video.playsInline = true;
video.disableRemotePlayback = true;
/** The last picture, over the video until the next one is there. */
const still = document.createElement('canvas');
still.width = still.height = 0;
still.style.visibility = 'hidden';
box.append(video, still);
document.body.prepend(box);

let hls: Hls | null = null;
let ts: mpegts.Player | null = null;
let dash: Dash | null = null;
/** What the playlist says about the address that is opened: headers, kind of list, protection. */
let props: StreamProps = { url: '' };
/** Counts the loads, so answers of a stream that was already replaced are ignored. */
let session = 0;
let loaded = false;
let waiting = false;
let wantPaused = false;
let ended = false;
let watchdog = 0;
let stopWatchingSound = () => {};
let onPlaying = () => {};
/** The stream asked for, whether it is still being opened (several players may be tried), and the last one that really played. */
let current = '';
let opening = false;
let playedUrl = '';
export const isOpening = (): boolean => opening;
export const hasPlayed = (): boolean => current === playedUrl;
let onStop = () => {};
let engine: Engine | null = null;
let film: Film | null = null;
let stopReading = () => {};
/** Done when the tracks of the film were read, or there is none. */
let tracksKnown: Promise<unknown> = Promise.resolve();

/**
 * A recording (catch-up). The provider sends it as one long stream without a length, in which nobody can jump. So the length
 * comes from the programme, and a jump opens the recording again from that minute.
 */
export interface Recording {
  seconds: number;
  from: (minute: number) => Promise<string>;
}
let announced: Recording | null = null;
/** Tells what the next address to load is. */
export const announceRecording = (r: Recording): void => void (announced = r);
let recording: Recording | null = null;
/** Second of the recording at which the loaded part starts, and where a jump is going until the picture gets there. */
let offset = 0;
let goal: number | null = null;
let goalTimer = 0;
/** Since when the recording is open at the minute of that jump; 0 before. */
let goalSince = 0;
const position = (): number => (recording ? goal ?? offset + video.currentTime : video.currentTime);
let look = { override: -1 as number | string, panscan: 0, keep: true };
const subtitles = new Map<string, HTMLTrackElement>();

/** Channels that a provider starts only when someone watches need a while. */
const START_MS = 15_000;
/** Before the next player tries: the provider has to notice that the last connection is over. */
const PAUSE_MS = 700;

function stopEngines(): void {
  window.clearTimeout(watchdog);
  stopReading();
  film?.close();
  film = null;
  stopWatchingSound();
  hls?.destroy();
  hls = null;
  dash?.close();
  dash = null;
  if (ts) {
    try {
      ts.unload();
      ts.detachMediaElement();
      ts.destroy();
    } catch {
      // already gone
    }
    ts = null;
  }
}

function clearSubtitles(): void {
  for (const track of subtitles.values()) {
    URL.revokeObjectURL(track.src);
    track.remove();
  }
  subtitles.clear();
}

function stop(): void {
  onStop();
  onStop = () => {};
  opening = false;
  session++;
  loaded = false;
  waiting = false;
  window.clearTimeout(goalTimer);
  recording = null;
  goal = null;
  offset = 0;
  stopEngines();
  clearSubtitles();
  video.removeAttribute('src');
  video.load();
  sendStatus();
}

let openTimer = 0;
function load(address: string): void {
  keepPicture(video, still);
  stop();
  props = parseStreamAddress(address);
  const { url } = props;
  tracksKnown = Promise.resolve();
  // For films (film.ts): whether one of the accounts allows only one connection.
  void dbCall<Array<{ n: number | null }>>('sql_select', { sql: 'SELECT MIN(CAST(max_connections AS INTEGER)) AS n FROM sourcesMeta WHERE CAST(max_connections AS INTEGER) > 0' }).then((r) => (oneConnection.on = r[0]?.n === 1)).catch(() => {});
  recording = announced;
  announced = null;
  wantPaused = false;
  current = url;
  loaded = waiting = opening = true;
  if (props.drm || navigator.onLine === false) return refuse(props.drm ? 'This stream is protected (DRM) and cannot be played in a browser.' : NO_INTERNET);
  // Quick presses open only the last channel.
  window.clearTimeout(openTimer);
  const mine = session;
  openTimer = window.setTimeout(() => mine === session && open(url, url), settleMs(0));
}

const NO_INTERNET = 'No internet connection';
/** Nothing plays, and this is why. */
function refuse(message: string): void {
  opening = false;
  loaded = false;
  waiting = false;
  dropPicture(still);
  emit(/HTTP \d/.test(message) ? 'mpv-http-error' : 'mpv-end-file-error', message);
  emit('mpv-end-file', { reason: 'error', fileError: message, position: video.currentTime, duration: length() });
  emit('mpv-stream-ended', null);
  sendStatus();
}
// The internet is back: what could not be opened, or stands still, is asked for again.
window.addEventListener('online', () => {
  if (!current || wantPaused || ended || recording || (loaded && !waiting)) return;
  const again = joinStreamAddress(props);
  const mine = session;
  // The app itself may have opened it again meanwhile (usePlayback.ts).
  window.setTimeout(() => mine === session && (!loaded || waiting) && load(again), 500);
});

/** `url` is what was asked for; `address` is the part of it that is opened now. */
function open(url: string, address: string): void {
  const mine = ++session;
  const plan = planFor(address, { mse: Hls.isSupported(), ts: mpegts.isSupported(), nativeHls: video.canPlayType('application/vnd.apple.mpegurl') !== '', readable: canReadStreams(url) }, address === url ? props.manifest : undefined);
  const headers = sendableHeaders(props.headers);
  loaded = true;
  waiting = true;
  ended = false;
  const tried: string[] = [];
  let wasRefused = false;
  const began = Date.now();
  const seconds = () => `${((Date.now() - began) / 1000).toFixed(1)} s`;
  current = url;
  opening = true;
  onStop = () => opening && report(`stopped before it played, after ${seconds()}, while trying ${plan[0]?.engine.toUpperCase()} [${tried.join(' · ')}]`);
  onPlaying = () => {
    if (opening) report(`started with ${plan[0]?.engine.toUpperCase()} after ${seconds()} [${tried.join(' · ')}]`);
    opening = false;
    playedUrl = url;
    if (plan[0]?.engine !== 'native') noteStreams(url, true);
    else if (wasRefused) noteStreams(url, false);
  };

  const failed = (why: string, refused = false) => {
    if (mine !== session) return;
    tried.push(`${plan.shift()?.engine.toUpperCase()}: ${why}`);
    if (refused) {
      wasRefused = true;
      plan.splice(0, plan.length, ...nativeFirst(plan));
    }
    stopEngines();
    window.setTimeout(() => mine === session && next(), plan.length ? PAUSE_MS : 0);
  };

  const next = () => {
    stopEngines();
    const step = plan[0];
    if (!step) return refuse(navigator.onLine === false ? NO_INTERNET : whyNotPlaying(url, tried));
    watchdog = window.setTimeout(() => failed('timed out'), START_MS);
    stopWatchingSound = watchSound(video, () => useToastStore.getState().addToast(NO_SOUND, 'error'));
    video.onerror = null;
    engine = step.engine;
    if (step.engine === 'ts') {
      const isLive = !/\/(timeshift|movie|series)\/|timeshift\.php/.test(step.url);
      ts = mpegts.createPlayer(
        { type: 'mpegts', isLive, url: step.url, cors: true },
        { enableWorker: false, enableStashBuffer: false, autoCleanupSourceBuffer: true, autoCleanupMaxBackwardDuration: 60, autoCleanupMinBackwardDuration: 30, lazyLoad: false, customLoader: tsLoader(isLive ? undefined : () => secondsAhead(video), headers) },
      );
      ts.on(mpegts.Events.ERROR, (_type: string, detail: string, info?: { code?: number; msg?: string }) => {
        if (mine === session && goOn()) return;
        const is = answerWas(info?.msg);
        if (is && is !== 'page') {
          // The server told what it really is: only the players for that are left.
          learnType(step.url, is as Manifest);
          plan.splice(1, plan.length, ...planFor(step.url, { mse: Hls.isSupported(), ts: false, nativeHls: false, readable: true }, is as Manifest));
        }
        if (is) return failed(is === 'page' ? 'a web page' : `a list (${is})`);
        const refused = detail === mpegts.ErrorDetails.NETWORK_EXCEPTION && !video.videoWidth;
        failed(info?.code && info.code >= 400 ? `HTTP ${info.code}` : refused ? 'refused for websites' : detail, refused);
      });
      ts.attachMediaElement(video);
      ts.load();
    } else if (step.engine === 'dash') {
      dash = openDash(video, step.url, manifestOf(step.url, props.manifest), headers, failed, () => void (mine !== session || wantPaused || playVideo(video).catch(() => {})));
    } else if (step.engine === 'hls') {
      let recovered = false;
      hls = new Hls({ enableWorker: true, maxBufferLength: 30, backBufferLength: 30, manifestLoadingMaxRetry: 0, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 3, fLoader: hlsLoader(), ...(headers && { xhrSetup: (xhr: XMLHttpRequest) => Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v)) }) });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
          recovered = true;
          hls?.recoverMediaError();
          return;
        }
        const refused = data.type === Hls.ErrorTypes.NETWORK_ERROR && !data.response?.code && !video.videoWidth;
        failed(data.response?.code ? `HTTP ${data.response.code}` : refused ? 'refused for websites' : data.details, refused);
      });
      hls.loadSource(step.url);
      hls.attachMedia(video);
    } else {
      video.onerror = () => failed(video.error?.message || 'format not known');
      const resume = () => void (wantPaused || playVideo(video).catch(() => {}));
      tracksKnown = new Promise((known) => {
        window.clearTimeout(watchdog);
        stopReading = openFilm(step.url, (f) => {
          film = f;
          // The time to start counts from here, not from the reading of the tracks.
          watchdog = window.setTimeout(() => failed('timed out'), START_MS);
          if (f?.silent) f.play(video, 0, failed);
          else video.src = step.url;
          resume();
        }, (f) => {
          film = f;
          // The picture already runs without sound: goes on from here with sound.
          if (f?.silent && !f.isPlaying) {
            f.play(video, 0, failed);
            resume();
          }
          known(null);
        });
      });
      return;
    }
    if (!wantPaused) void playVideo(video).catch(() => {});
  };
  next();
}

const length = (): number => (recording && (engine === 'ts' || !Number.isFinite(video.duration)) ? recording.seconds : Number.isFinite(video.duration) ? video.duration : 0);

function isLoaded(second: number): boolean {
  for (let i = 0; i < video.buffered.length; i++) if (second >= video.buffered.start(i) && second < video.buffered.end(i) - 0.5) return true;
  return false;
}

function seek(seconds: number): void {
  if (!recording || engine !== 'ts') {
    video.currentTime = Math.max(0, seconds);
    return;
  }
  goal = Math.max(0, Math.min(recording.seconds - 1, seconds));
  goalSince = 0;
  // Several presses in a row are one jump.
  window.clearTimeout(goalTimer);
  goalTimer = window.setTimeout(() => void jump(), 400);
  sendStatus();
}

async function jump(again = false): Promise<void> {
  if (!recording || goal === null) return;
  const to = goal;
  const mine = session;
  if (!again && isLoaded(to - offset)) {
    video.currentTime = to - offset;
    goal = null;
    return;
  }
  waiting = true;
  sendStatus();
  const minute = Math.floor(to / 60);
  const address = await recording.from(minute).catch(() => null);
  // Meanwhile another channel was opened, or the jump goes somewhere else.
  if (mine !== session || goal !== to) return;
  if (!address) {
    goal = null;
    waiting = false;
    return;
  }
  keepPicture(video, still);
  stopEngines();
  offset = minute * 60;
  goalSince = Date.now();
  session++;
  const turn = session;
  // The provider has to notice that the last connection is over.
  window.setTimeout(() => turn === session && open(current, address), PAUSE_MS);
}

/** The connection of a recording ended before the recording did, for example after a long pause: goes on from there. */
function goOn(): boolean {
  if (!recording || engine !== 'ts' || goal !== null || video.currentTime < 10 || position() > recording.seconds - 60) return false;
  goal = position();
  goalSince = 0;
  void jump(true);
  return true;
}

function sendStatus(): void {
  const seen = video.videoWidth > 0;
  emit('mpv-status', {
    playing: loaded && !video.paused && !ended,
    volume: Math.round(video.volume * 100),
    muted: video.muted,
    position: loaded ? position() : 0,
    duration: loaded ? length() : 0,
    pausedForCache: loaded && waiting,
    coreIdle: !loaded || video.paused || waiting,
    videoTrackId: seen ? 1 : loaded && video.readyState >= 3 && video.currentTime > 2 ? false : null,
    videoFormat: seen ? 'video' : null,
  });
}

function applyLook(): void {
  const s = video.style;
  const ratio = typeof look.override === 'string' && look.override.includes(':') ? look.override.replace(':', ' / ') : '';
  s.objectFit = ratio || !look.keep ? 'fill' : look.panscan ? 'cover' : 'contain';
  s.aspectRatio = ratio;
  // With a fixed shape the picture takes the largest box of that shape that fits.
  const wide = ratio ? box.clientWidth / box.clientHeight > Number(ratio.split('/')[0]) / Number(ratio.split('/')[1]) : false;
  s.width = ratio && wide ? 'auto' : '100%';
  s.height = ratio && !wide ? 'auto' : '100%';
  Object.assign(still.style, { objectFit: s.objectFit, aspectRatio: s.aspectRatio, width: s.width, height: s.height });
}
new ResizeObserver(applyLook).observe(box);

const started = () => {
  window.clearTimeout(watchdog);
  waiting = false;
  ended = false;
  dropPicture(still);
  onPlaying();
  emit('mpv-playback-restart', true);
  sendStatus();
};
video.addEventListener('playing', started);
// After a jump while paused nothing plays, but the picture is there.
video.addEventListener('canplay', () => wantPaused && started());
video.addEventListener('timeupdate', () => {
  if (goal === null || !goalSince || opening) return;
  const second = goal - offset;
  if (isLoaded(second)) video.currentTime = second;
  // Not there yet: the recording is opened at the full minute.
  else if (video.currentTime < second && Date.now() - goalSince < 20_000) return;
  goal = null;
});
video.addEventListener('loadedmetadata', () => emit('mpv-file-loaded', true));
video.addEventListener('waiting', () => ((waiting = true), sendStatus()));
video.addEventListener('pause', sendStatus);
video.addEventListener('volumechange', sendStatus);
video.addEventListener('seeked', () => {
  waiting = false;
  emit('mpv-playback-restart', true);
  sendStatus();
});
video.addEventListener('ended', () => {
  if (!loaded || goOn()) return;
  ended = true;
  emit('mpv-end-file', { reason: 'eof', position: position(), duration: length() });
  emit('mpv-stream-ended', null);
  sendStatus();
});
window.setInterval(() => loaded && sendStatus(), 500);

// ---- Audio and subtitle tracks ---------------------------------------------------------------------------------------

type NativeAudio = { length: number; [n: number]: { label: string; language: string; enabled: boolean } };
const nativeAudio = () => (video as HTMLVideoElement & { audioTracks?: NativeAudio }).audioTracks;
const textTracks = () => (dash ? [] : Array.from(video.textTracks)).filter((t) => t.kind === 'subtitles' || t.kind === 'captions');

function trackList(): unknown[] {
  const out: unknown[] = [];
  if (video.videoWidth) out.push({ id: 1, type: 'video', selected: true, 'demux-w': video.videoWidth, 'demux-h': video.videoHeight });
  if (dash) dash.audio().forEach((t, i) => out.push({ id: i + 1, type: 'audio', title: t.label, selected: t.active }));
  else if (film) film.tracks.forEach((t, i) => out.push({ id: i + 1, type: 'audio', title: [t.label, t.detail].filter(Boolean).join(' · '), lang: t.lang, selected: film!.current === i }));
  else if (hls?.audioTracks.length) hls.audioTracks.forEach((t, i) => out.push({ id: i + 1, type: 'audio', title: t.name, lang: t.lang, selected: hls!.audioTrack === i }));
  else {
    const list = nativeAudio();
    if (list?.length) for (let i = 0; i < list.length; i++) out.push({ id: i + 1, type: 'audio', title: list[i].label, lang: list[i].language, selected: list[i].enabled });
    else if (loaded) out.push({ id: 1, type: 'audio', title: '', selected: true });
  }
  if (dash) dash.text().slice(1).forEach((t, i) => out.push({ id: i + 1, type: 'sub', title: t.label, selected: t.active }));
  const files = [...subtitles].map(([path, el]) => [el.track, path] as const);
  textTracks().forEach((t, i) => {
    const file = files.find(([track]) => track === t)?.[1];
    out.push({ id: i + 1, type: 'sub', title: t.label, lang: t.language, selected: t.mode === 'showing', external: Boolean(file), 'external-filename': file });
  });
  return out;
}

function setAudio(id: number): void {
  if (dash) return dash.audio()[id - 1]?.pick();
  if (film) {
    if (!video.paused && film.current !== id - 1) keepPicture(video, still);
    film.pick(video, id - 1, (why) => report(`the other sound track failed: ${why}`));
    return;
  }
  if (hls?.audioTracks.length) hls.audioTrack = id - 1;
  const list = nativeAudio();
  if (list) for (let i = 0; i < list.length; i++) list[i].enabled = i === id - 1;
}

function setSubtitle(id: number): void {
  if (dash) return dash.text()[id]?.pick();
  textTracks().forEach((t, i) => (t.mode = i === id - 1 ? 'showing' : 'disabled'));
}

async function addSubtitle({ filePath, title, lang }: { filePath: string; title?: string; lang?: string }): Promise<string> {
  const text = pickedText(filePath) ?? (await (await openDirect(filePath)).text());
  const track = document.createElement('track');
  track.kind = 'subtitles';
  track.label = title || filePath.split(/[\\/]/).pop()!.split('?')[0];
  if (lang) track.srclang = lang;
  track.src = URL.createObjectURL(new Blob([toVtt(text)], { type: 'text/vtt' }));
  video.append(track);
  subtitles.set(filePath, track);
  setSubtitle(textTracks().length);
  return filePath;
}

// ---- Info panel ---------------------------------------------------------------------------------------------------------

const facts = (): Facts | null => {
  if (!loaded) return null;
  const live = !recording && !Number.isFinite(video.duration);
  if (ts) {
    const m = ts.mediaInfo as mpegts.MSEPlayerMediaInfo;
    const s = ts.statisticsInfo as mpegts.MSEPlayerStatisticsInfo;
    const from = converting.kind ? ` from ${{ mp2: 'MP2', ac3: 'AC3', eac3: 'E-AC3' }[converting.kind] ?? converting.kind}` : '';
    return { video, live, player: 'MPEG-TS stream', picture: m.videoCodec, sound: m.audioCodec ? `${m.audioCodec}${from}` : undefined, fps: m.fps, speed: s.speed ? s.speed * 1024 : undefined };
  }
  if (dash) return { video, live, player: 'DASH stream' };
  if (hls) {
    const level = hls.levels[Math.max(0, hls.currentLevel)];
    return { video, live, player: 'HLS stream', picture: level?.videoCodec, sound: level?.audioCodec, fps: level?.frameRate, tracks: hls.levels.length > 1 ? `${hls.levels.length} qualities` : undefined, speed: hls.bandwidthEstimate / 8 };
  }
  return { video, live, player: film && video.src.startsWith('blob:') ? 'Film, sound track picked' : "The browser's own player", tracks: film ? film.tracks.map((t, i) => `${film!.current === i ? '▸ ' : ''}${t.label}`).join(', ') : undefined };
};
const stats = createStats(box, facts);

// ---- Commands --------------------------------------------------------------------------------------------------------

function setProperty(name: string, value: unknown): void {
  if (name === 'volume') video.volume = Math.min(1, Math.max(0, Number(value) / 100));
  else if (name === 'mute') video.muted = Boolean(value);
  else if (name === 'speed') video.playbackRate = Number(value) || 1;
  else if (name === 'pause') void (value ? playerCommands.mpv_pause({}) : playerCommands.mpv_resume({}));
  else if (name === 'video-aspect-override') look = { ...look, override: value as string };
  else if (name === 'panscan') look = { ...look, panscan: Number(value) };
  else if (name === 'keepaspect') look = { ...look, keep: Boolean(value) };
  if (/aspect|panscan/.test(name)) applyLook();
}

function getProperty(name: string): unknown {
  switch (name) {
    case 'time-pos': return position();
    case 'duration': return length();
    case 'pause': return video.paused;
    case 'volume': return video.volume * 100;
    case 'paused-for-cache': return waiting;
    case 'cache-buffering-state': return waiting ? 0 : 100;
    // While more arrives the stream is not dead, however long the picture stands still.
    case 'demuxer-cache-state': {
      const n = video.buffered.length;
      return n ? { 'cache-end': video.buffered.end(n - 1), 'cache-duration': Math.max(0, video.buffered.end(n - 1) - video.currentTime) } : null;
    }
    case 'eof-reached': return ended;
    case 'core-idle': return !loaded || video.paused || waiting;
    case 'idle-active': return !loaded;
    case 'video-params/aspect': return video.videoWidth / video.videoHeight || null;
    case 'width': case 'video-params/w': return video.videoWidth || null;
    case 'height': case 'video-params/h': return video.videoHeight || null;
    case 'audio-delay': case 'sub-delay': return 0;
    case 'sid': return textTracks().findIndex((t) => t.mode === 'showing') + 1 || 'no';
    default: return null;
  }
}

/** Small always-on-top player: the browser's own picture-in-picture window. */
export async function togglePictureInPicture(): Promise<void> {
  if (document.pictureInPictureElement) await document.exitPictureInPicture();
  else await video.requestPictureInPicture();
}

export const playerCommands: Record<string, (a: any) => unknown> = {
  init_mpv: () => void setTimeout(() => emit('mpv-ready', true), 0),
  mpv_load: ({ url }) => load(url),
  mpv_play: () => ((wantPaused = false), playVideo(video)),
  mpv_resume: () => ((wantPaused = false), playVideo(video)),
  mpv_pause: () => ((wantPaused = true), video.pause()),
  mpv_stop: () => (dropPicture(still), (current = ''), stop()),
  mpv_seek: ({ seconds }) => seek(seconds),
  mpv_set_volume: ({ volume }) => setProperty('volume', volume),
  mpv_toggle_mute: () => void (video.muted = !video.muted),
  mpv_set_property: ({ name, value }) => setProperty(name, value),
  mpv_set_properties: ({ properties }) => properties.forEach(([n, v]: [string, unknown]) => setProperty(n, v)),
  mpv_get_property: ({ name }) => getProperty(name),
  // Asked when the window with the tracks opens, and for the preferred language: waits until a film's tracks were read.
  mpv_get_track_list: async () => {
    await Promise.race([tracksKnown, new Promise((r) => setTimeout(r, 12_000))]);
    return trackList();
  },
  mpv_set_audio: ({ id }) => setAudio(id),
  mpv_set_subtitle: ({ id }) => setSubtitle(id),
  mpv_cycle_sub: () => {
    const now = textTracks().findIndex((t) => t.mode === 'showing');
    setSubtitle(now + 1 >= textTracks().length ? 0 : now + 2);
  },
  mpv_cycle_audio: () => {
    const count = film?.tracks.length ?? hls?.audioTracks.length ?? 0;
    if (count > 1) setAudio((((film?.current ?? hls!.audioTrack) + 1) % count) + 1);
  },
  mpv_add_subtitle: addSubtitle,
  mpv_remove_subtitle: ({ filePath }) => {
    subtitles.get(filePath)?.remove();
    subtitles.delete(filePath);
  },
  // Sizes come in screen pixels; 0 x 0 means the whole window.
  mpv_set_geometry: ({ x, y, width, height }) => {
    const d = window.devicePixelRatio || 1;
    const all = !(width > 0 && height > 0);
    Object.assign(box.style, all ? { left: '0', top: '0', width: '100%', height: '100%' } : { left: `${x / d}px`, top: `${y / d}px`, width: `${width / d}px`, height: `${height / d}px` });
  },
  mpv_toggle_stats: stats.toggle,
  mpv_toggle_fullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
};
