// How mpegts.js and hls.js get their data: straight from the provider, with the sound made playable on the way (sound.ts).
import Hls, { type FragmentLoaderConstructor } from 'hls.js';
import mpegts from 'mpegts.js';
import { tapFor } from './downloads';
import { report } from './net';
import { SoundFixer, type CanPlay } from './sound';
import { manifestType } from './tv/services/streamAddress';

function canPlay(): CanPlay {
  const knows = (codec: string) => {
    try {
      return MediaSource.isTypeSupported(`audio/mp4; codecs="${codec}"`);
    } catch {
      return false;
    }
  };
  return { ac3: knows('ac-3'), eac3: knows('ec-3') };
}

const exact = (b: Uint8Array): ArrayBuffer => (b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer) as ArrayBuffer;

/** Sound that is being converted now, for the PC layout's Info panel. */
export const converting: { kind: string | null } = { kind: null };

/** The server sent something else than the stream it was asked for: a list (`is:hls`, `is:mpd`, `is:ism`) or a message (`is:page`). */
function kindOfAnswer(first: Uint8Array): string | null {
  const head = new TextDecoder().decode(first.subarray(0, 1000));
  return manifestType(head) ?? (/^\s*(<|\{)/.test(head) ? 'page' : null);
}
export const answerWas = (message: string | undefined): string | undefined => /^is:(\w+)$/.exec(message ?? '')?.[1];

// The package describes these values as an object type instead of strings.
type LoaderError = mpegts.LoaderErrors;

/** Seconds of a recording that are fetched in front of the picture. */
const AHEAD = 60;
export function secondsAhead(video: HTMLVideoElement): number {
  for (let i = 0; i < video.buffered.length; i++) if (video.buffered.end(i) > video.currentTime) return video.buffered.end(i) - video.currentTime;
  return 0;
}

/**
 * For one stream (`customLoader` of mpegts.js). mpegts.js makes a new loader each time it goes on after a pause.
 * A recording comes much faster than it is watched, and few servers can go on in the middle of one: with `ahead` it is
 * read only as fast as needed, over one connection.
 */
export function tsLoader(ahead?: () => number, own?: Record<string, string>): mpegts.CustomLoaderConstructor {
  let fixer = new SoundFixer(canPlay());
  /** Position in the stream, as the server counts and as the player counts: converted sound has another size. */
  let received = 0;
  let given = 0;
  let left: Uint8Array | null = null;

  return class extends mpegts.BaseLoader {
    private readonly seeker: mpegts.SeekHandler;
    private readonly stop = new AbortController();

    constructor(seeker: mpegts.SeekHandler) {
      super('solapuri');
      this.seeker = seeker;
      this._needStash = true;
    }

    override open(source: mpegts.MediaSegment, range: mpegts.Range): void {
      void this.read(source.url ?? '', range).catch((err: unknown) => {
        if (this.stop.signal.aborted) return;
        this._status = mpegts.LoaderStatus.kError;
        this.onError?.(mpegts.LoaderErrors.EXCEPTION as unknown as LoaderError, { code: -1, msg: err instanceof Error ? err.message : String(err) });
      });
    }

    private async read(url: string, range: mpegts.Range): Promise<void> {
      this._status = mpegts.LoaderStatus.kConnecting;
      if (range.from !== given) {
        fixer = new SoundFixer(canPlay());
        received = given = range.from;
        left = null;
      }
      const at = this.seeker.getConfig(url, { from: received, to: range.to });
      const res = await fetch(at.url, { headers: { ...own, ...at.headers } as HeadersInit, credentials: 'omit', referrerPolicy: 'no-referrer', signal: this.stop.signal });
      if (!res.ok || !res.body) {
        this._status = mpegts.LoaderStatus.kError;
        this.onError?.(mpegts.LoaderErrors.HTTP_STATUS_CODE_INVALID as unknown as LoaderError, { code: res.status, msg: res.statusText });
        return;
      }
      const give = (data: Uint8Array) => {
        if (this.stop.signal.aborted) {
          left = data;
          return;
        }
        if (data.length === 0) return;
        const from = given;
        given += data.length;
        this.onDataArrival?.(exact(data), from, given - range.from);
      };
      if (left) {
        const data = left;
        left = null;
        give(data);
      }
      const expected = Number(res.headers.get('content-length')) || 0;
      // A live channel can be recorded from here (downloads.ts).
      const tap = ahead ? null : tapFor(url);
      if (tap) this.stop.signal.addEventListener('abort', tap.over, { once: true });
      const start = received;
      const reader = res.body.getReader();
      for (;;) {
        while (ahead && ahead() > AHEAD && !this.stop.signal.aborted) await new Promise((r) => setTimeout(r, 250));
        const { done, value } = await reader.read();
        if (done) break;
        this._status = mpegts.LoaderStatus.kBuffering;
        if (received === 0 && value[0] !== 0x47) {
          const what = kindOfAnswer(value);
          if (what) {
            void reader.cancel().catch(() => {});
            throw new Error(`is:${what}`);
          }
        }
        received += value.length;
        tap?.give(value);
        give(await fixer.push(value));
        converting.kind = fixer.kind;
        // Lets the video take it in, so that `ahead` is true.
        if (ahead) await new Promise((r) => setTimeout(r));
        if (this.stop.signal.aborted) return;
      }
      give(fixer.finish());
      tap?.over();
      if (expected && received - start < expected) {
        this._status = mpegts.LoaderStatus.kError;
        this.onError?.(mpegts.LoaderErrors.EARLY_EOF as unknown as LoaderError, { code: -1, msg: 'The stream ended early' });
        return;
      }
      this._status = mpegts.LoaderStatus.kComplete;
      this.onComplete?.(range.from, given - 1);
    }

    override abort(): void {
      this.stop.abort();
      this._status = mpegts.LoaderStatus.kComplete;
    }

    override destroy(): void {
      this.stop.abort();
      super.destroy();
    }
  };
}

/** For one stream (`fLoader` of hls.js). */
export function hlsLoader(): FragmentLoaderConstructor {
  const fixer = new SoundFixer(canPlay());
  let turn: Promise<void> = Promise.resolve();

  return class extends Hls.DefaultConfig.loader {
    private stopped = false;

    override load(...[context, config, callbacks]: Parameters<InstanceType<typeof Hls.DefaultConfig.loader>['load']>): void {
      super.load(context, config, {
        ...callbacks,
        onSuccess: (response, ...more) => {
          turn = turn.then(async () => {
            if (response.data instanceof ArrayBuffer && !this.stopped) {
              const data = await fixer.push(new Uint8Array(response.data));
              const end = fixer.finish();
              const all = new Uint8Array(data.length + end.length);
              all.set(data);
              all.set(end, data.length);
              response.data = exact(all);
            }
            if (!this.stopped) callbacks.onSuccess(response, ...more);
          });
        },
      });
    }

    override abort(): void {
      this.stopped = true;
      super.abort();
    }

    override destroy(): void {
      this.stopped = true;
      super.destroy();
    }
  } as unknown as FragmentLoaderConstructor;
}

/** Looks once, after a few seconds, how a stream plays. Tells when it plays without sound because the browser does not know its format. */
export function watchSound(video: HTMLVideoElement, tell: () => void): () => void {
  const timer = window.setInterval(() => {
    const decoded = (video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
    if (video.paused || video.currentTime < 4) return;
    window.clearInterval(timer);
    report(`plays: picture ${video.videoWidth}x${video.videoHeight}, sound ${decoded === undefined ? 'unknown' : decoded > 0 ? 'yes' : 'NO'}`);
    if (decoded === 0) tell();
  }, 1000);
  return () => window.clearInterval(timer);
}
export const NO_SOUND = 'No sound: this browser does not know the sound format of this stream.';
