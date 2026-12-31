// TV guide (XMLTV) reading for the PC layout: the matching rules of the Windows app's epg_streaming.rs.

export interface ChannelMapping {
  epg_channel_id: string;
  stream_id: string;
  channel_name: string;
}

export interface ParsedProgram {
  stream_id: string;
  title: string;
  subtitle: string;
  description: string;
  start: string;
  end: string;
}

export interface EpgChannel {
  id: string;
  name: string;
  icon: string | null;
}

export interface EpgOutcome {
  programs: ParsedProgram[];
  channels: EpgChannel[];
  total: number;
  matched: number;
  matchedChannels: Set<string>;
  unmatchedChannels: Set<string>;
}

const PREFIXES = ['prime:', 'il:', 'f:', 'ss:', '##', '####', '[', ']', '(', ')', '{', '}'];

export function normalizeChannelName(name: string): string {
  let result = name.trim();
  for (const p of PREFIXES) if (result.toLowerCase().startsWith(p)) result = result.slice(p.length);
  return result
    .replace(/[\u1d3f\u1d2c\u1d42\u1d34\u1d35\u2076\u2070\u1da0\u1d56\u02e2]/g, '')
    .replace(/[^\p{Alphabetic}\p{N}+]/gu, '')
    .toLowerCase();
}

/** Without quality marks as well: "Colors HD" is "Colors". The key cannot be mixed up with an id. */
const plainName = (name: string): string => `name:${normalizeChannelName(name.replace(/\b(hd|fhd|uhd|sd|4k|hevc|h265|1080p|720p)\b/gi, ' '))}`;

/** Channel id, its lowercase form, the channel's name and its simplified name all lead to the channel. */
export function buildLookup(mappings: ChannelMapping[]): Map<string, string[]> {
  const lookup = new Map<string, string[]>();
  const add = (key: string, id: string) => {
    if (!key) return;
    const list = lookup.get(key);
    if (!list) lookup.set(key, [id]);
    else if (!list.includes(id)) list.push(id);
  };
  for (const m of mappings) {
    const epgId = (m.epg_channel_id ?? '').trim();
    add(epgId, m.stream_id);
    add(epgId.toLowerCase(), m.stream_id);
    const name = (m.channel_name ?? '').trim();
    add(name, m.stream_id);
    add(normalizeChannelName(name), m.stream_id);
    add(plainName(name), m.stream_id);
  }
  return lookup;
}

/** "20260914080000 +0530" as milliseconds; 0 when it is no time. */
export function xmltvMs(raw: string): number {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?[^+-]*(?:([+-])(\d\d):?(\d\d))?/.exec(raw.trim());
  if (!m) return 0;
  const offset = m[7] ? (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])) : 0;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)) - offset * 60_000;
  return Number.isFinite(ms) ? ms : 0;
}
/** The same in the form the programs table compares as text. */
export function xmltvToIso(raw: string): string {
  const ms = xmltvMs(raw);
  return ms ? new Date(ms).toISOString() : '';
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function unescapeXml(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, name) => {
    const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0;
    if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    return NAMED[String(name).toLowerCase()] ?? all;
  });
}

function attribute(tag: string, name: string): string {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unescapeXml(m[1] ?? m[2] ?? '') : '';
}

export function innerText(block: string, name: string, from = 0): { text: string; end: number } | null {
  const open = new RegExp(`<${name}(?:\\s[^>]*)?>`, 'g');
  open.lastIndex = from;
  const m = open.exec(block);
  if (!m) return null;
  const end = block.indexOf(`</${name}>`, open.lastIndex);
  if (end < 0) return null;
  const raw = block.slice(open.lastIndex, end);
  const text = raw.includes('<![CDATA[')
    ? raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+)/g, (_a, cdata, plain) => cdata ?? unescapeXml(plain))
    : unescapeXml(raw);
  return { text: text.trim(), end };
}

/** Reads the guide piece by piece, so a file of several hundred megabytes never has to fit in memory. */
export class XmltvReader {
  readonly out: EpgOutcome = {
    programs: [], channels: [], total: 0, matched: 0, matchedChannels: new Set(), unmatchedChannels: new Set(),
  };
  private rest = '';
  private readonly aliases = new Map<string, string[]>();

  private readonly lookup: Map<string, string[]>;
  private readonly advanced: boolean;

  /** The guide id each of our channels has itself. With it, a channel whose id this guide does not know is found by its name. */
  private readonly own: Map<string, string> | null;
  private readonly guideIds = new Set<string>();
  private readonly guideNames = new Map<string, string[]>();

  constructor(lookup: Map<string, string[]>, advanced: boolean, own: Map<string, string> | null = null) {
    this.lookup = lookup;
    this.advanced = advanced;
    this.own = own;
  }

  private byName(id: string): string[] | undefined {
    const names = this.own && this.guideNames.get(id);
    if (!names) return undefined;
    // Asked once for each channel of the guide.
    this.guideNames.delete(id);
    const found = names.flatMap((n) => this.lookup.get(n) ?? this.lookup.get(normalizeChannelName(n)) ?? this.lookup.get(plainName(n)) ?? []);
    const ids = [...new Set(found)].filter((s) => !this.guideIds.has((this.own!.get(s) ?? '').toLowerCase()));
    if (ids.length === 0) return undefined;
    this.aliases.set(id, ids);
    return ids;
  }

  push(text: string): void {
    this.rest += text;
    let at = 0;
    for (;;) {
      const next = /<(programme|channel)[\s>]/g;
      next.lastIndex = at;
      const m = next.exec(this.rest);
      if (!m) {
        // Keep the end: a tag may be cut in half here.
        at = Math.max(at, this.rest.length - 12);
        break;
      }
      const close = `</${m[1]}>`;
      const end = this.rest.indexOf(close, m.index);
      if (end < 0) {
        at = m.index;
        break;
      }
      const block = this.rest.slice(m.index, end);
      if (m[1] === 'programme') this.programme(block);
      else this.channel(block);
      at = end + close.length;
    }
    this.rest = this.rest.slice(at);
  }

  private channel(block: string): void {
    const id = attribute(block.slice(0, block.indexOf('>') + 1), 'id');
    const names: string[] = [];
    for (let at = 0; ; ) {
      const found = innerText(block, 'display-name', at);
      if (!found) break;
      if (found.text) names.push(found.text);
      at = found.end;
    }
    if (id) this.guideIds.add(id.toLowerCase());
    if (!id || names.length === 0) return;
    if (this.own) this.guideNames.set(id, names);
    const icon = /<icon\s[^>]*>/.exec(block);
    this.out.channels.push({ id, name: names[0], icon: icon ? attribute(icon[0], 'src') || null : null });
    // Advanced matching: the guide's own names for this id also lead to our channels.
    if (this.advanced && !this.lookup.has(id)) {
      const ids = new Set<string>();
      for (const name of names) {
        for (const s of this.lookup.get(name) ?? this.lookup.get(normalizeChannelName(name)) ?? []) ids.add(s);
      }
      if (ids.size > 0) this.aliases.set(id, [...ids]);
    }
  }

  private programme(block: string): void {
    this.out.total++;
    const tag = block.slice(0, block.indexOf('>') + 1);
    const id = attribute(tag, 'channel');
    const ids =
      this.lookup.get(id) ?? this.lookup.get(id.toLowerCase()) ?? this.lookup.get(normalizeChannelName(id)) ?? this.aliases.get(id) ?? this.byName(id);
    if (!ids) {
      this.out.unmatchedChannels.add(id);
      return;
    }
    const start = xmltvToIso(attribute(tag, 'start'));
    const end = xmltvToIso(attribute(tag, 'stop'));
    if (!start || !end) return;
    this.out.matched++;
    const title = innerText(block, 'title')?.text ?? '';
    const subtitle = innerText(block, 'sub-title')?.text ?? '';
    const description = innerText(block, 'desc')?.text ?? '';
    for (const stream_id of ids) {
      this.out.matchedChannels.add(stream_id);
      this.out.programs.push({ stream_id, title, subtitle, description, start, end });
    }
  }
}

/** Browsers of TVs up to 2020 cannot unpack by themselves. */
async function* inflate(reader: ReadableStreamDefaultReader<Uint8Array>, first: Uint8Array, onBytes: (bytes: number) => void): AsyncGenerator<string> {
  const { Inflate } = await import('pako');
  const decoder = new TextDecoder();
  let ready: Uint8Array[] = [];
  const unpack = new Inflate();
  unpack.onData = (part) => void ready.push(part as Uint8Array);
  let bytes = 0;
  for (let part: Uint8Array | undefined = first; part; part = (await reader.read()).value) {
    onBytes((bytes += part.length));
    unpack.push(part);
    if (unpack.err) throw new Error('The TV guide file is damaged');
    for (const r of ready) yield decoder.decode(r, { stream: true });
    ready = [];
  }
  yield decoder.decode();
}

/** A guide as text, unpacked when it is a gzip file. */
export async function* readGuide(body: ReadableStream<Uint8Array>, onBytes: (bytes: number) => void): AsyncGenerator<string> {
  const reader = body.getReader();
  let bytes = 0;
  const first = await reader.read();
  if (first.done) return;
  const gzip = first.value[0] === 0x1f && first.value[1] === 0x8b;
  if (gzip && typeof DecompressionStream === 'undefined') {
    yield* inflate(reader, first.value, onBytes);
    return;
  }
  let pending: Uint8Array | null = first.value;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const chunk = pending ?? (await reader.read()).value;
      pending = null;
      if (!chunk) return controller.close();
      bytes += chunk.length;
      onBytes(bytes);
      controller.enqueue(chunk as Uint8Array<ArrayBuffer>);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  const plain = (gzip ? source.pipeThrough(new DecompressionStream('gzip')) : source).getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await plain.read();
    if (done) break;
    yield decoder.decode(value, { stream: true });
  }
  yield decoder.decode();
}
