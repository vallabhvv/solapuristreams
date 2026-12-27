// Films and episodes with several sound tracks. A browser only plays the first one it knows and does not tell about the others
// (Safari does). Here the file itself is read, straight from the provider, and played with the track the viewer picks. AC3 and
// E-AC3 sound becomes MP3 on the way, so those films are no longer silent.
import type { EncodedPacket, InputAudioTrack, InputVideoTrack } from 'mediabunny';
type Bunny = typeof import('./bunny');
import { Outdated, reader } from './fileReader';
import { mp4Sounds } from './mp4Tracks';
import { usefulName } from './streams';
import { loadConverter, MP3_DELAY, MP3_FRAME, mp3Frames, toInt16 } from './sound';

/** Seconds that are kept ready in front of the picture, and behind it. */
const AHEAD = 30;
const BEHIND = 20;
/** Real films need 2 to 10 seconds, on a phone more, until their list of tracks was read. */
const READ_MS = 60_000;
/** The account of the open playlist allows one connection: the film starts after its tracks were read, not beside it. */
export const oneConnection = { on: false };

export interface FilmTrack {
  label: string;
  detail?: string;
  lang?: string;
}
interface Sound extends FilmTrack {
  track: InputAudioTrack;
  /** The browser plays it as it is, or it is converted from this. */
  convert: 'ac3' | 'eac3' | null;
  type: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const isFilmFile = (url: string): boolean => /\.(mp4|m4v|mkv|webm|mov)$/i.test(url.split(/[?#]/)[0]);
/** Safari lists the tracks itself. */
const browserListsTracks = (): boolean => 'audioTracks' in HTMLMediaElement.prototype;
const knows = (type: string): boolean => {
  try {
    return MediaSource.isTypeSupported(type);
  } catch {
    return false;
  }
};

function languageName(code: string): string | undefined {
  if (!code || code === 'und') return undefined;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
  } catch {
    return code.toUpperCase();
  }
}

/** Names that tell more than the language does; many are only the name of who made the file. */
const TELLS = /comment|original|dub|descri|director|clean|theat|music|karaoke/i;
const shape = (channels: number): string => (channels > 2 ? `${channels - 1}.1` : channels === 1 ? 'Mono' : 'Stereo');
const FORMATS: Record<string, string> = { ac3: 'Dolby', eac3: 'Dolby', dts: 'DTS' };
type Source = ReturnType<typeof reader>;

/** How far picture and sound were read, in seconds of the film. */
interface Far {
  picture: number;
  sound: number;
}
/** Waits while enough is ready, or while the other one is far behind: both come from the same place of the file. */
async function turnOf(video: HTMLVideoElement, far: Far, me: keyof Far, at: number, over: () => boolean): Promise<void> {
  far[me] = at;
  const other = me === 'picture' ? 'sound' : 'picture';
  while ((at > video.currentTime + AHEAD || at > far[other] + 5) && !over()) await sleep(at > video.currentTime + AHEAD ? 200 : 10);
}

export class Film {
  readonly tracks: FilmTrack[];
  /** The track that is heard. */
  current: number;
  /** The browser's own player would play it without sound. */
  readonly silent: boolean;
  /** Tracks that no browser can play (DTS). */
  readonly others: string[];
  private readonly url: string;
  private readonly stop: AbortController;
  private readonly sounds: Sound[];
  private readonly picture: InputVideoTrack;
  private readonly pictureType: string;
  private readonly seconds: number;
  private readonly bunny: Bunny;
  private readonly dispose: () => void;
  private readonly source: Source;
  /** Counts the starts: whatever belongs to an older one ends. */
  private run = 0;
  private playing: { video: HTMLVideoElement; address: string; onSeek: () => void } | null = null;

  private constructor(url: string, bunny: Bunny, picture: InputVideoTrack, pictureType: string, sounds: Sound[], others: string[], seconds: number, native: number, stop: AbortController, dispose: () => void, source: Source) {
    this.url = url;
    this.bunny = bunny;
    this.picture = picture;
    this.pictureType = pictureType;
    this.sounds = sounds;
    this.tracks = sounds;
    this.seconds = seconds;
    this.others = others;
    this.silent = native < 0 && sounds.length > 0;
    this.current = Math.max(0, native);
    this.stop = stop;
    this.dispose = dispose;
    this.source = source;
  }

  /** Whether this plays the film itself now, not the browser's own player. */
  get isPlaying(): boolean {
    return this.playing !== null;
  }

  /** null: the file cannot be read. The browser's own player takes it then. */
  static async open(url: string): Promise<Film | null> {
    if (!isFilmFile(url) || typeof MediaSource === 'undefined' || browserListsTracks()) return null;
    const stop = new AbortController();
    let dispose = () => {};
    try {
      const film = await Promise.race([
        (async () => {
          const source = reader(url, stop.signal);
          // Most MP4 films have one sound that every browser plays: the index of the whole film is not needed to see that.
          if (/\.(mp4|m4v|mov)$/i.test(url.split(/[?#]/)[0])) {
            const sounds = await mp4Sounds(source.read, await source.getSize());
            if (sounds?.length === 1 && sounds[0].format === 'mp4a') {
              source.forget();
              return Film.plain(url, { label: languageName(sounds[0].lang) ?? 'Audio 1', lang: sounds[0].lang === 'und' ? undefined : sounds[0].lang, detail: shape(sounds[0].channels) }, stop);
            }
          }
          const bunny = await import('./bunny');
          const input = new bunny.Input({
            formats: [new bunny.Mp4InputFormat(), new bunny.QuickTimeInputFormat(), new bunny.MatroskaInputFormat(), new bunny.WebMInputFormat()],
            source: new bunny.CustomSource({ getSize: source.getSize, read: source.read, prefetchProfile: 'none' }),
          });
          dispose = () => (input.dispose(), source.forget());
          const picture = await input.getPrimaryVideoTrack();
          const code = await picture?.getCodecParameterString();
          const pictureType = `video/mp4; codecs="${code}"`;
          if (!picture || !code || !knows(pictureType)) return null;
          const sounds: Sound[] = [];
          const others: string[] = [];
          let native = -1;
          for (const track of await input.getAudioTracks()) {
            const codec = await track.getCodec();
            const param = await track.getCodecParameterString();
            const asItIs = Boolean(codec && param && knows(`audio/mp4; codecs="${param}"`));
            const convert = !asItIs && (codec === 'ac3' || codec === 'eac3') && knows('audio/mpeg') ? codec : null;
            // DTS and the like: neither the browser nor the converter knows them.
            const lang = await track.getLanguageCode();
            if (!asItIs && !convert) {
              others.push([languageName(lang), (codec ?? 'unknown format').toUpperCase()].filter(Boolean).join(' '));
              continue;
            }
            if (asItIs && native < 0) native = sounds.length;
            const channels = await track.getNumberOfChannels();
            const name = usefulName(await track.getName());
            const language = languageName(lang);
            sounds.push({
              track, convert, lang: lang === 'und' ? undefined : lang,
              type: convert ? 'audio/mpeg' : `audio/mp4; codecs="${param}"`,
              label: language ?? name ?? `Audio ${sounds.length + 1}`,
              detail: [language && name && TELLS.test(name) ? name : '', FORMATS[codec ?? ''], shape(channels)].filter(Boolean).join(' · '),
            });
          }
          const seconds = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
          return new Film(url, bunny, picture, pictureType, sounds, others, seconds, native, stop, dispose, source);
        })(),
        sleep(READ_MS).then(() => null),
      ]);
      if (film) {
        // Nothing to choose: what was read is let go.
        if (!film.silent && film.tracks.length < 2) dispose();
        return film;
      }
    } catch (err) {
      console.warn('[Film]', err);
    }
    stop.abort();
    dispose();
    return null;
  }

  /** A film with one sound, played by the browser: there is nothing to do but to name it. */
  private static plain(url: string, track: FilmTrack, stop: AbortController): Film {
    const none = undefined as never;
    return new Film(url, none, none, '', [track as Sound], [], 0, 0, stop, () => {}, none);
  }

  close(): void {
    this.leave();
    this.stop.abort();
    this.dispose();
  }

  private leave(): void {
    this.run++;
    if (!this.playing) return;
    this.playing.video.removeEventListener('seeking', this.playing.onSeek);
    URL.revokeObjectURL(this.playing.address);
    this.source.rest();
    this.playing = null;
  }

  /** The viewer picks another track: goes on at the same place. If that fails, the browser's own player goes on. */
  pick(video: HTMLVideoElement, index: number, failed: (why: string) => void): void {
    if (index === this.current || !this.tracks[index]) return;
    const before = this.current;
    const at = video.currentTime;
    const { paused } = video;
    const resume = () => void (paused || video.play().catch(() => {}));
    video.onerror = null;
    this.play(video, index, (why) => {
      this.leave();
      this.current = before;
      video.src = this.url;
      video.currentTime = video.currentTime || at;
      resume();
      failed(why);
    });
    resume();
  }

  /** Plays the film with one of its tracks, from where the video is (or `at`). */
  play(video: HTMLVideoElement, index: number, failed: (why: string) => void, at = video.currentTime): void {
    this.leave();
    this.source.follow();
    this.current = index;
    const sound = this.sounds[index];
    const source = new MediaSource();
    const address = URL.createObjectURL(source);
    let buffers: [SourceBuffer, SourceBuffer] | null = null;

    /** Where the reading that runs now began. */
    let aim = at;
    const start = async (from: number, again = 0): Promise<void> => {
      aim = from;
      const mine = ++this.run;
      this.source.jump();
      const over = () => mine !== this.run || source.readyState === 'closed';
      try {
        for (const b of buffers!) {
          // What an older start still writes or clears has to end first.
          while (b.updating) await sleep(20);
          if (over()) return;
          if (source.readyState === 'open') b.abort();
        }
        const first = (await this.key(from))!;
        if (over()) return;
        // The picture has to start at a full image, often seconds before the wanted place. The sound does not: it is searched
        // where the picture was just read, and nothing is converted that nobody hears.
        const ear = from > first.timestamp + 1 ? from - 0.5 : first.timestamp;
        const far: Far = { picture: first.timestamp, sound: ear };
        await Promise.all([
          this.pump(video, buffers![0], this.packets(first, over), over, far, 'picture'),
          sound.convert ? this.pumpMp3(video, buffers![1], this.mp3(sound, ear, over), over, far) : this.pump(video, buffers![1], this.soundPackets(sound, ear, over), over, far, 'sound'),
        ]);
        if (!over() && source.readyState === 'open') source.endOfStream();
      } catch (err) {
        if (over() || this.stop.signal.aborted) return;
        // The library hands one reading to everybody who wants that piece: this one also ended with the place before. Once more.
        if (err instanceof Outdated && again < 4) return start(from, again + 1);
        failed(err instanceof Error ? err.message : String(err));
      }
    };
    const isReady = (sec: number) => {
      for (let i = 0; i < video.buffered.length; i++) if (sec >= video.buffered.start(i) - 0.1 && sec < video.buffered.end(i) - 0.3) return true;
      return false;
    };
    let timer = 0;
    const onSeek = () => {
      window.clearTimeout(timer);
      // The bar sends many places while it is dragged; only the last one counts.
      timer = window.setTimeout(() => buffers && !isReady(video.currentTime) && Math.abs(video.currentTime - aim) > 0.5 && void start(video.currentTime), 150);
    };
    source.addEventListener('sourceopen', () => {
      if (buffers) return;
      try {
        source.duration = this.seconds;
        buffers = [source.addSourceBuffer(this.pictureType), source.addSourceBuffer(sound.type)];
      } catch (err) {
        failed(err instanceof Error ? err.message : String(err));
        return;
      }
      void start(at);
    });
    video.addEventListener('seeking', onSeek);
    this.playing = { video, address, onSeek };
    video.src = address;
    if (at > 0) video.currentTime = at;
  }

  private async key(at: number): Promise<EncodedPacket | null> {
    const sink = new this.bunny.EncodedPacketSink(this.picture);
    return (await sink.getKeyPacket(at, { verifyKeyPackets: true })) ?? sink.getFirstKeyPacket({ verifyKeyPackets: true });
  }

  private async *packets(first: EncodedPacket, over: () => boolean) {
    const codec = (await this.picture.getCodec())!;
    const source = new this.bunny.EncodedVideoPacketSource(codec);
    yield { source, kind: 'video' as const };
    const meta = { decoderConfig: (await this.picture.getDecoderConfig())! };
    for await (const packet of new this.bunny.EncodedPacketSink(this.picture).packets(first)) {
      if (over()) return;
      yield { at: packet.timestamp, add: () => source.add(packet, meta) };
    }
  }

  private async *soundPackets(sound: Sound, from: number, over: () => boolean) {
    const sink = new this.bunny.EncodedPacketSink(sound.track);
    const first = (await sink.getPacket(from)) ?? (await sink.getFirstPacket());
    const source = new this.bunny.EncodedAudioPacketSource((await sound.track.getCodec())!);
    yield { source, kind: 'audio' as const };
    if (!first) return;
    const meta = { decoderConfig: (await sound.track.getDecoderConfig())! };
    for await (const packet of sink.packets(first)) {
      if (over()) return;
      yield { at: packet.timestamp, add: () => source.add(packet, meta) };
    }
  }

  /** AC3 / E-AC3 sound as MP3 frames with their times; `restart` marks a frame that does not follow on the one before. */
  private async *mp3(sound: Sound, from: number, over: () => boolean) {
    const sink = new this.bunny.EncodedPacketSink(sound.track);
    const first = (await sink.getPacket(from)) ?? (await sink.getFirstPacket());
    if (!first) return;
    const { decode, encoder } = await loadConverter(sound.convert!);
    let mp3: ReturnType<typeof encoder> | null = null;
    let base = 0;
    let frames = 0;
    let samples = 0;
    let rate = 0;
    let restart = true;
    for await (const packet of sink.packets(first)) {
      if (over()) return;
      for (const pcm of decode(packet.data)) {
        // The first piece, or the file jumps: its own time counts again.
        if (!mp3 || rate !== pcm.rate || Math.abs(base + samples / rate - packet.timestamp) > 0.2) {
          mp3 = encoder(pcm.rate);
          rate = pcm.rate;
          base = packet.timestamp;
          frames = samples = 0;
          restart = true;
        }
        samples += pcm.left.length;
        for (const data of mp3Frames(mp3.encodeBuffer(toInt16(pcm.left), toInt16(pcm.right)), rate)) {
          const at = base + (frames++ * MP3_FRAME - MP3_DELAY) / rate;
          if (at < 0) continue;
          yield { at, data: data.slice(), restart };
          restart = false;
        }
      }
    }
  }

  /** One track of the file, piece by piece, into the video. */
  private async pump(video: HTMLVideoElement, buffer: SourceBuffer, packets: ReturnType<Film['packets']> | ReturnType<Film['soundPackets']>, over: () => boolean, far: Far, me: keyof Far): Promise<void> {
    const { append } = this.feeder(video, buffer, over);
    const { Output, Mp4OutputFormat, AppendOnlyStreamTarget } = this.bunny;
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 0.5 }), target: new AppendOnlyStreamTarget(new WritableStream({ write: append })) });
    try {
      for await (const p of packets) {
        if (over()) break;
        if ('source' in p) {
          if (p.kind === 'video') output.addVideoTrack(p.source as InstanceType<typeof this.bunny.EncodedVideoPacketSource>);
          else output.addAudioTrack(p.source as InstanceType<typeof this.bunny.EncodedAudioPacketSource>);
          await output.start();
          continue;
        }
        await turnOf(video, far, me, p.at, over);
        if (over()) break;
        await p.add();
      }
      far[me] = Infinity;
      if (over()) await output.cancel().catch(() => {});
      else await output.finalize();
    } catch (err) {
      await output.cancel().catch(() => {});
      throw err;
    }
  }

  private feeder(video: HTMLVideoElement, buffer: SourceBuffer, over: () => boolean) {
    const idle = async () => {
      while (buffer.updating && !over()) await new Promise((r) => (buffer.addEventListener('updateend', r, { once: true }), setTimeout(r, 1000)));
    };
    const append = async (data: Uint8Array) => {
      for (;;) {
        await idle();
        if (over()) return;
        const old = video.currentTime - BEHIND;
        if (buffer.buffered.length && buffer.buffered.start(0) < old - 10) {
          buffer.remove(0, old);
          await idle();
          if (over()) return;
        }
        try {
          buffer.appendBuffer(data.slice());
          await idle();
          return;
        } catch (err) {
          if (!(err instanceof DOMException) || err.name !== 'QuotaExceededError') throw err;
          // The browser's memory is full: it goes on once some of it was watched.
          await sleep(1000);
        }
      }
    };
    return { idle, append };
  }

  /** The same for plain MP3. That has no times of its own: the browser puts one frame after the other. */
  private async pumpMp3(video: HTMLVideoElement, buffer: SourceBuffer, frames: ReturnType<Film['mp3']>, over: () => boolean, far: Far): Promise<void> {
    const { idle, append } = this.feeder(video, buffer, over);
    let some: Uint8Array[] = [];
    const flush = async () => {
      if (some.length) await append(new Uint8Array(await new Blob(some as BlobPart[]).arrayBuffer()));
      some = [];
    };
    for await (const { at, data, restart } of frames) {
      await turnOf(video, far, 'sound', at, over);
      if (over()) return;
      if (restart) {
        await flush();
        await idle();
        if (over()) return;
        buffer.timestampOffset = at;
      }
      if (some.push(data) >= 20) await flush();
    }
    far.sound = Infinity;
    if (!over()) await flush();
  }
}

/**
 * Starts a film. An MKV waits a moment for its list of tracks, because many have sound that the browser's own player leaves out;
 * everything else starts at once. Nothing else is loaded while it waits: the film would take the whole connection for itself.
 * `start` gets the film when it was read in time, `known` always gets it once it was read.
 */
export function openFilm(url: string, start: (film: Film | null) => void, known: (film: Film | null) => void): () => void {
  let started = false;
  let over = false;
  const begin = (film: Film | null) => {
    if (started || over) return;
    started = true;
    start(film);
  };
  const wait = !isFilmFile(url) ? 0 : oneConnection.on ? 20_000 : /\.(mkv|webm)$/i.test(url.split(/[?#]/)[0]) ? 8000 : 0;
  const timer = window.setTimeout(() => begin(null), wait);
  void Film.open(url).then((film) => {
    window.clearTimeout(timer);
    if (over) return film?.close();
    begin(film);
    return known(film);
  });
  return () => {
    over = true;
    window.clearTimeout(timer);
  };
}

/** What to tell about the tracks beside their list. */
export const READING = 'Looking for the languages in this film…';
export function trackNote(film: Film | null): string | undefined {
  if (!film) return 'The languages of this film could not be read. You hear the first one.';
  return film.others.length ? `No browser can play: ${film.others.join(', ')}` : undefined;
}
