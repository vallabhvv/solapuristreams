// The sound tracks of an MP4 file from a few small pieces. The complete index of a film is several megabytes; only films that have
// something to choose or to repair need it (film.ts).

export interface Mp4Sound {
  /** "mp4a", "ac-3", "ec-3" ... */
  format: string;
  /** Three letters; "und" when not told. */
  lang: string;
  channels: number;
}
type Read = (start: number, end: number) => Promise<Uint8Array>;
interface Box {
  type: string;
  /** Where its content starts, and where it ends. */
  at: number;
  end: number;
}

const number32 = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const letters = (b: Uint8Array, at: number, n = 4): string => String.fromCharCode(...b.subarray(at, at + n));

async function* boxes(read: Read, from: number, to: number): AsyncGenerator<Box> {
  for (let at = from, n = 0; at + 8 <= to && n < 60; n++) {
    const head = await read(at, Math.min(to, at + 16));
    let size = number32(head, 0);
    let skip = 8;
    if (size === 1) {
      size = number32(head, 8) * 2 ** 32 + number32(head, 12);
      skip = 16;
    } else if (size === 0) size = to - at;
    if (size < skip) return;
    yield { type: letters(head, 4), at: at + skip, end: Math.min(to, at + size) };
    at += size;
  }
}
async function find(read: Read, inside: { at: number; end: number }, type: string): Promise<Box | null> {
  for await (const b of boxes(read, inside.at, inside.end)) if (b.type === type) return b;
  return null;
}

/** null: this is not a file that can be understood. */
export async function mp4Sounds(read: Read, size: number): Promise<Mp4Sound[] | null> {
  const moov = await find(read, { at: 0, end: size }, 'moov');
  if (!moov) return null;
  const sounds: Mp4Sound[] = [];
  for await (const track of boxes(read, moov.at, moov.end)) {
    if (track.type !== 'trak') continue;
    const mdia = await find(read, track, 'mdia');
    const hdlr = mdia && (await find(read, mdia, 'hdlr'));
    if (!mdia || !hdlr || letters(await read(hdlr.at + 8, hdlr.at + 12), 0) !== 'soun') continue;
    let lang = 'und';
    const mdhd = await find(read, mdia, 'mdhd');
    if (mdhd) {
      const b = await read(mdhd.at, mdhd.end);
      const code = (b[b[0] === 1 ? 32 : 20] << 8) | b[b[0] === 1 ? 33 : 21];
      if (code > 0x400 && code < 0x7fff) lang = String.fromCharCode(0x60 + ((code >> 10) & 31), 0x60 + ((code >> 5) & 31), 0x60 + (code & 31));
    }
    const minf = await find(read, mdia, 'minf');
    const stbl = minf && (await find(read, minf, 'stbl'));
    const stsd = stbl && (await find(read, stbl, 'stsd'));
    if (!stsd || stsd.end - stsd.at < 34) return null;
    const entry = await read(stsd.at + 8, stsd.at + 34);
    sounds.push({ format: letters(entry, 4), lang, channels: (entry[24] << 8) | entry[25] });
  }
  return sounds;
}
