// Many channels have MP2, AC3 or E-AC3 sound. Most browsers cannot play those: MP2 even stops the picture. Here the sound
// inside the MPEG-TS stream becomes MP3 before a player gets it, in the viewer's browser. Everything else stays as it is.

const PACKET = 188;
const CLOCK = 90_000;
export const MP3_FRAME = 1152;
/** What the MP3 encoder and decoder put in front, in samples. */
export const MP3_DELAY = 1105;
/** Without a decision after this much data the stream is left alone. */
const GIVE_UP_BYTES = 3 * 1024 * 1024;

type Kind = 'mp2' | 'ac3' | 'eac3';
export interface CanPlay {
  ac3: boolean;
  eac3: boolean;
}
interface Pcm {
  left: Float32Array;
  right: Float32Array;
  rate: number;
}
interface Converter {
  /** Takes any piece of the sound, gives what became ready. */
  decode: (bytes: Uint8Array) => Pcm[];
  encoder: (rate: number) => { encodeBuffer: (l: Int16Array, r: Int16Array) => ArrayLike<number> };
}

function join(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

// ---- Decoders ----------------------------------------------------------------------------------------------------------

/** Whole AC3 / E-AC3 frames at the start of the data; the rest waits for more. */
export function cutAc3(data: Uint8Array): { frames: Uint8Array[]; rest: Uint8Array } {
  const RATES = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640];
  const frames: Uint8Array[] = [];
  let at = 0;
  while (at + 6 <= data.length) {
    if (data[at] !== 0x0b || data[at + 1] !== 0x77) {
      at++;
      continue;
    }
    const enhanced = data[at + 5] >> 3 > 10;
    let size: number;
    if (enhanced) size = ((((data[at + 2] & 7) << 8) | data[at + 3]) + 1) * 2;
    else {
      const code = data[at + 4] & 63;
      const kbps = RATES[code >> 1] ?? 0;
      size = [kbps * 4, 2 * (Math.floor((320 * kbps) / 147) + (code & 1)), kbps * 6][data[at + 4] >> 6] ?? 0;
    }
    if (!size) {
      at++;
      continue;
    }
    if (at + size > data.length) break;
    frames.push(data.subarray(at, at + size));
    at += size;
  }
  return { frames, rest: data.slice(at) };
}

/** Surround sound as stereo. ffmpeg's order: left, right, centre, (bass,) then the ones behind. */
function toStereo(ch: Float32Array[]): [Float32Array, Float32Array] {
  if (ch.length < 3) return [ch[0], ch[1] ?? ch[0]];
  const [l, r, c] = ch;
  const back = ch.length >= 6 ? [ch[4], ch[5]] : ch.length === 5 ? [ch[3], ch[4]] : ch.length === 4 ? [ch[3], ch[3]] : null;
  const mix = (front: Float32Array, behind?: Float32Array) => front.map((v, i) => 0.6 * (v + 0.707 * c[i] + (behind ? 0.707 * behind[i] : 0)));
  return [mix(l, back?.[0]), mix(r, back?.[1])];
}

export async function loadConverter(kind: Kind): Promise<Converter> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = (rate: number) => new Mp3Encoder(2, rate, 192);
  if (kind === 'mp2') {
    const { MPEGDecoder } = await import('mpg123-decoder');
    const d = new MPEGDecoder({ enableGapless: false });
    await d.ready;
    return {
      encoder,
      decode: (bytes) => {
        const { channelData, samplesDecoded, sampleRate } = d.decode(bytes);
        return samplesDecoded ? [{ left: channelData[0], right: channelData[1] ?? channelData[0], rate: sampleRate }] : [];
      },
    };
  }
  const m = await (await import('./vendor/ac3-decoder.js')).default();
  const ctx: number = m._init_decoder(kind === 'ac3' ? 0 : 1);
  if (!ctx) throw new Error('No AC3 decoder');
  let rest: Uint8Array = new Uint8Array(0);
  return {
    encoder,
    decode: (bytes) => {
      const cut = cutAc3(join(rest, bytes));
      rest = cut.rest;
      const out: Pcm[] = [];
      for (const frame of cut.frames) {
        const to: number = m._configure_decode_packet(ctx, frame.length);
        if (!to) continue;
        m.HEAPU8.set(frame, to);
        if (m._send_decode_packet(ctx, BigInt(0)) < 0) continue;
        while (m._receive_decoded_frame(ctx) > 0) {
          const n: number = m._get_decoded_sample_count(ctx);
          const channels = Array.from({ length: m._get_decoded_channels(ctx) }, (_, c) => {
            const p: number = m._get_decoded_plane_ptr(ctx, c);
            return new Float32Array(m.HEAPU8.slice(p, p + n * 4).buffer);
          });
          const [left, right] = toStereo(channels);
          out.push({ left, right, rate: m._get_decoded_sample_rate(ctx) });
        }
      }
      return out;
    },
  };
}

/** The single MP3 frames in what the encoder gives. */
export function mp3Frames(data: ArrayLike<number>, rate: number): Uint8Array[] {
  const KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const mp3 = data instanceof Uint8Array ? data : Uint8Array.from(data, (v) => v & 255);
  const frames: Uint8Array[] = [];
  for (let at = 0; at + 4 <= mp3.length; ) {
    const size = Math.floor((144_000 * KBPS[mp3[at + 2] >> 4]) / rate) + ((mp3[at + 2] >> 1) & 1);
    if (!size) break;
    frames.push(mp3.subarray(at, at + size));
    at += size;
  }
  return frames;
}

// ---- MPEG-TS -----------------------------------------------------------------------------------------------------------

/** Where the content of a packet starts; the packet's length when it has none. */
function contentAt(p: Uint8Array): number {
  const has = p[3] >> 4;
  if (!(has & 1)) return PACKET;
  return has & 2 ? Math.min(PACKET, 5 + p[4]) : 4;
}
const pidOf = (p: Uint8Array): number => ((p[1] & 0x1f) << 8) | p[2];
const startsHere = (p: Uint8Array): boolean => (p[1] & 0x40) !== 0;

interface Track {
  /** Position of its type in the packet. */
  at: number;
  type: number;
  pid: number;
  kind: Kind | 'aac' | null;
}

function tracksOf(p: Uint8Array): Track[] {
  let at = contentAt(p);
  at += 1 + p[at];
  if (p[at] !== 2) return [];
  const end = Math.min(PACKET, at + 3 + (((p[at + 1] & 15) << 8) | p[at + 2]) - 4);
  const tracks: Track[] = [];
  for (let i = at + 12 + (((p[at + 10] & 15) << 8) | p[at + 11]); i + 5 <= end; ) {
    const type = p[i];
    const length = ((p[i + 3] & 15) << 8) | p[i + 4];
    let kind: Track['kind'] = null;
    if (type === 3 || type === 4) kind = 'mp2';
    else if (type === 0x0f || type === 0x11) kind = 'aac';
    else if (type === 0x81) kind = 'ac3';
    else if (type === 0x87) kind = 'eac3';
    else if (type === 6) {
      // European broadcasts name the format in a descriptor.
      for (let d = i + 5; d + 2 <= Math.min(end, i + 5 + length); d += 2 + p[d + 1]) {
        const name = p[d] === 5 ? String.fromCharCode(...p.subarray(d + 2, d + 6)) : '';
        if (p[d] === 0x6a || name === 'AC-3') kind = 'ac3';
        else if (p[d] === 0x7a || name === 'EAC3') kind = 'eac3';
      }
    }
    tracks.push({ at: i, type, pid: ((p[i + 1] & 31) << 8) | p[i + 2], kind });
    i += 5 + length;
  }
  return tracks;
}

export class SoundFixer {
  /** What was found, for messages. */
  kind: Kind | null = null;
  private readonly can: CanPlay;
  private state: 'look' | 'pass' | 'fix' = 'look';
  private rest: Uint8Array = new Uint8Array(0);
  private seen = 0;
  private pmtPid = -1;
  private soundPid = -1;
  private converter: Converter | null = null;
  private encoder: ReturnType<Converter['encoder']> | null = null;
  private pes: Uint8Array[] = [];
  private rate = 0;
  private samplesIn = 0;
  private framesOut = 0;
  /** Time of sample 0 of the encoder, in 1/90000 s. */
  private base: number | null = null;
  private counter = 0;

  constructor(can: CanPlay) {
    this.can = can;
  }

  async push(chunk: Uint8Array): Promise<Uint8Array> {
    if (this.state === 'pass') return chunk;
    let data = join(this.rest, chunk);
    if (this.state === 'look') {
      const start = this.findStart(data);
      if (start < 0) return this.passOn(data);
      if (start > 0) data = data.slice(start);
      if (!(await this.look(data))) {
        if (data.length > GIVE_UP_BYTES) return this.passOn(data);
        this.rest = data;
        return new Uint8Array(0);
      }
      if ((this.state as string) === 'pass') return this.passOn(data);
    }
    return this.fix(data);
  }

  /** The end of a piece that stands for itself (an HLS segment). */
  finish(): Uint8Array {
    const left = this.rest;
    this.rest = new Uint8Array(0);
    if (this.state !== 'fix') {
      this.seen = 0;
      return left;
    }
    const out: Uint8Array[] = [];
    this.convert(out);
    return glue(out);
  }

  private passOn(data: Uint8Array): Uint8Array {
    this.state = 'pass';
    this.rest = new Uint8Array(0);
    return data;
  }

  private findStart(data: Uint8Array): number {
    if (data.length < PACKET + 1) return 0;
    for (let i = 0; i < PACKET && i + PACKET < data.length; i++) if (data[i] === 0x47 && data[i + PACKET] === 0x47) return i;
    return -1;
  }

  /** Reads ahead until it is clear what to do. */
  private async look(data: Uint8Array): Promise<boolean> {
    for (; this.seen + PACKET <= data.length; this.seen += PACKET) {
      const p = data.subarray(this.seen, this.seen + PACKET);
      const pid = pidOf(p);
      if (pid === 0 && startsHere(p) && this.pmtPid < 0) {
        let at = contentAt(p);
        at += 1 + p[at] + 8;
        // Program 0 is the network, not a channel.
        while (at + 4 <= PACKET && p[at] === 0 && p[at + 1] === 0) at += 4;
        if (at + 4 <= PACKET) this.pmtPid = ((p[at + 2] & 31) << 8) | p[at + 3];
      } else if (pid === this.pmtPid && startsHere(p) && this.soundPid < 0) {
        const sound = tracksOf(p).filter((t) => t.kind);
        if (sound.length === 0 || sound[0].kind === 'aac') return this.decide('pass');
        // The stream also has sound that browsers know: only the other tracks are taken out of the list.
        if (sound.some((t) => t.kind === 'aac')) return this.decide('fix');
        const { kind, type, pid: soundPid } = sound[0];
        if ((kind === 'ac3' && type !== 6 && this.can.ac3) || (kind === 'eac3' && type !== 6 && this.can.eac3)) return this.decide('pass');
        this.soundPid = soundPid;
        this.kind = kind as Kind;
        if (kind !== 'mp2') return this.prepare();
      } else if (pid === this.soundPid && startsHere(p)) {
        // Types 3 and 4 also stand for MP3, which browsers play. The frame header tells.
        const at = contentAt(p);
        const header = at + 9 + p[at + 8];
        if (header + 2 > PACKET || p[header] !== 0xff) continue;
        if (((p[header + 1] >> 1) & 3) === 1) {
          this.kind = null;
          return this.decide('pass');
        }
        return this.prepare();
      }
    }
    return false;
  }

  private decide(state: 'pass' | 'fix'): boolean {
    this.state = state;
    return true;
  }

  private async prepare(): Promise<boolean> {
    try {
      this.converter = await loadConverter(this.kind!);
    } catch (err) {
      // Too old a browser for the decoder: the picture still plays, without sound.
      console.warn('[Sound]', err);
    }
    return this.decide('fix');
  }

  private fix(data: Uint8Array): Uint8Array {
    const out: Uint8Array[] = [];
    let at = 0;
    while (at + PACKET <= data.length) {
      if (data[at] !== 0x47) {
        at++;
        continue;
      }
      const p = data.subarray(at, at + PACKET);
      at += PACKET;
      const pid = pidOf(p);
      if (pid === this.pmtPid && startsHere(p)) {
        const list = p.slice();
        // 5 is a type that players skip.
        for (const t of tracksOf(p)) if (t.kind && !(t.kind === 'aac' && this.soundPid < 0)) list[t.at] = t.pid === this.soundPid && this.converter ? 3 : 5;
        out.push(list);
      } else if (pid !== this.soundPid) out.push(p);
      else {
        if (startsHere(p)) this.convert(out);
        this.pes.push(p.subarray(contentAt(p)));
      }
    }
    this.rest = data.slice(at);
    return glue(out);
  }

  /** One complete piece of sound becomes MP3 packets. */
  private convert(out: Uint8Array[]): void {
    const pes = glue(this.pes);
    this.pes = [];
    if (!this.converter || pes.length < 9 || pes[0] || pes[1] || pes[2] !== 1) return;
    const pts = pes[7] & 0x80 ? (pes[9] & 14) * 2 ** 29 + (pes[10] << 22) + ((pes[11] & 254) << 14) + (pes[12] << 7) + (pes[13] >> 1) : null;
    let pcm: Pcm[] = [];
    try {
      pcm = this.converter.decode(pes.subarray(9 + pes[8]));
    } catch {
      // a damaged piece: the next one sets the time again
    }
    for (const { left, right, rate } of pcm) {
      if (rate !== this.rate || !this.encoder) {
        this.encoder = this.converter.encoder(rate);
        this.rate = rate;
        this.samplesIn = this.framesOut = 0;
        this.base = null;
      }
      const now = (this.samplesIn * CLOCK) / rate;
      // The first piece, a jump, or drifted apart: the time in the stream counts.
      if (pts !== null && (this.base === null || Math.abs(this.base + now - pts) > CLOCK / 5) && pcm[0].left === left) this.base = pts - now;
      const mp3 = this.encoder.encodeBuffer(toInt16(left), toInt16(right));
      this.samplesIn += left.length;
      for (const frame of mp3Frames(mp3, this.rate)) {
        const time = (this.base ?? 0) + ((this.framesOut++ * MP3_FRAME - MP3_DELAY) * CLOCK) / this.rate;
        if (time >= 0) this.write(frame, Math.round(time), out);
      }
    }
  }

  private write(frame: Uint8Array, pts: number, out: Uint8Array[]): void {
    const body = new Uint8Array(14 + frame.length);
    const length = 8 + frame.length;
    const high = Math.floor(pts / 2 ** 30) & 7;
    body.set([0, 0, 1, 0xc0, length >> 8, length & 255, 0x80, 0x80, 5,
      0x21 | (high << 1), (pts >> 22) & 255, 1 | ((pts >> 14) & 254), (pts >> 7) & 255, 1 | ((pts << 1) & 254)]);
    body.set(frame, 14);
    for (let at = 0; at < body.length; ) {
      const p = new Uint8Array(PACKET).fill(0xff);
      const room = Math.min(PACKET - 4, body.length - at);
      const fill = PACKET - 4 - room;
      p[0] = 0x47;
      p[1] = (at === 0 ? 0x40 : 0) | (this.soundPid >> 8);
      p[2] = this.soundPid & 255;
      p[3] = (fill ? 0x30 : 0x10) | (this.counter++ & 15);
      if (fill) p[4] = fill - 1;
      if (fill > 1) p[5] = 0;
      p.set(body.subarray(at, at + room), 4 + fill);
      out.push(p);
      at += room;
    }
  }
}

function glue(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

export const toInt16 = (f: Float32Array): Int16Array => Int16Array.from(f, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
