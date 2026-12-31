// Catch-up of M3U playlists (Android CatchupAddress). The playlist says how a channel's archive is played, as Kodi and TiviMate
// read it; this makes the address of one past programme out of it.

export interface CatchupRule {
  /** "append", "default", "shift", "xc", "flussonic"… */
  mode?: string;
  source?: string;
  /** Hours. */
  correction?: string;
}

const MINUTE = 60_000;
const SHIFT = '?utc={utc}&lutc={lutc}';
const localOffset = (ms: number): number => -new Date(ms).getTimezoneOffset() * MINUTE;

/** `part` added to `url`; a second "?" becomes "&" (and the other way round). */
function join(url: string, part: string): string {
  if (part.startsWith('?') && url.includes('?')) return `${url}&${part.slice(1)}`;
  if (part.startsWith('&') && !url.includes('?')) return `${url}?${part.slice(1)}`;
  return url + part;
}

function flussonic(url: string): string | null {
  const m = /^(https?:\/\/[^/]+\/.+)\/([^/?]*?)(mpegts|\.m3u8)(\?.*)?$/i.exec(url);
  if (!m) return null;
  const [, channel, list, type, query = ''] = m;
  return type.startsWith('.') ? `${channel}/${list}-{utc}-{duration}.m3u8${query}` : `${channel}/timeshift_abs-{utc}.ts${query}`;
}

function xtream(url: string): string | null {
  const m = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/]+)\/([^/]+)\/(\d+)(?:\.m3u8?|\.ts)?(\?.*)?$/i.exec(url);
  return m && `${m[1]}/timeshift/${m[2]}/${m[3]}/{duration:60}/{Y}-{m}-{d}:{H}-{M}/${m[4]}.ts`;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** `format` in the short form (`YmdTHMS`, `Y-m-d:H-M`), or as `yyyyMMddHHmmss`. */
function date(ms: number, format: string, offset: (ms: number) => number): string {
  const d = new Date(ms + offset(ms));
  const parts: Record<string, string> = { Y: String(d.getUTCFullYear()), m: two(d.getUTCMonth() + 1), d: two(d.getUTCDate()), H: two(d.getUTCHours()), M: two(d.getUTCMinutes()), S: two(d.getUTCSeconds()) };
  if (format.includes('yy')) return format.replace(/yyyy|yy|MM|dd|HH|mm|ss/g, (t) => ({ yyyy: parts.Y, yy: parts.Y.slice(2), MM: parts.m, dd: parts.d, HH: parts.H, mm: parts.M, ss: parts.S })[t]!);
  return format.replace(/[YmdHMS]/g, (c) => parts[c]);
}

/** Replaces `{utc}`, `${start}`, `{duration:60}`, `{utc:YmdTHMS}`, `{Y}`… by the programme's times. */
function fill(template: string, start: number, end: number, now: number, local: (ms: number) => number): string {
  return template.replace(/\$?\{([A-Za-z]+)(?::([^}]*))?\}/g, (all, name: string, format = '') => {
    const lower = name.toLowerCase();
    const time = lower === 'utc' || lower === 'start' ? start : lower === 'utcend' || lower === 'end' ? end : ['lutc', 'now', 'timestamp'].includes(lower) ? now : null;
    if (time !== null) return format ? date(time, format, lower.includes('utc') ? () => 0 : local) : String(Math.floor(time / 1000));
    const unit = Math.max(1, Number(format) || 1);
    if (name === 'duration') return String(Math.floor((end - start) / 1000 / unit));
    if (name === 'offset') return String(Math.floor((now - start) / 1000 / unit));
    return /^[YmdHMS]$/.test(name) ? date(start, name, local) : all;
  });
}

/** The address that plays `startMs`..`endMs` of the channel at `url`; null when it cannot be told. */
export function archiveAddress(url: string, rule: CatchupRule, startMs: number, endMs: number, nowMs = Date.now(), local = localOffset): string | null {
  const source = rule.source ?? '';
  const mode = (rule.mode ?? '').toLowerCase();
  let made: string | null;
  if (mode === 'append') made = join(url, source);
  else if (mode === 'shift' || mode === 'timeshift' || mode === 'siptv') made = join(url, SHIFT);
  else if (mode === 'fs' || mode.startsWith('fs-') || mode.startsWith('flussonic')) made = flussonic(url) ?? join(url, SHIFT);
  else if (mode === 'xc') made = xtream(url);
  else if (source.includes('://')) made = source;
  else if (source) made = join(url, source);
  // The playlist only says that there is an archive: the kind of server shows in the address.
  else made = xtream(url) ?? flussonic(url) ?? join(url, SHIFT);
  const shift = Math.trunc((Number(rule.correction) || 0) * 60 * MINUTE);
  return made && fill(made, startMs - shift, endMs - shift, nowMs, local);
}

const NAMES = ['catchup', 'catchup-type', 'catchup-source', 'catchup-days', 'catchup-correction', 'tvg-rec', 'timeshift'];
export type CatchupTags = Record<string, string>;

/** The catch-up settings of a `#EXTM3U` or `#EXTINF` line, in double, single or no quotes. */
export function catchupTags(line: string): CatchupTags {
  const tags: CatchupTags = {};
  if (!/catchup|tvg-rec|timeshift/i.test(line)) return tags;
  for (const m of line.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"',]+))/g)) {
    const name = m[1].toLowerCase();
    const value = (m[2] ?? m[3] ?? m[4]).trim();
    if (value && NAMES.includes(name)) tags[name] = value;
  }
  // Two names for the same: under one, a channel's own setting replaces the first line's.
  if (tags['catchup-type'] && !tags.catchup) tags.catchup = tags['catchup-type'];
  return tags;
}

/** Days a channel's archive goes back when the playlist does not say it. */
const DEFAULT_DAYS = 7;

/** A channel's own settings, completed by those of the first line of the file. */
export function catchupOf(header: CatchupTags, own: CatchupTags): { catchupDays?: number; catchup?: CatchupRule } {
  const t = { ...header, ...own };
  if (/^(0|none|disabled)$/i.test(t.catchup ?? '')) return {};
  const said = ['catchup-days', 'tvg-rec', 'timeshift'].map((n) => Number.parseInt(t[n], 10)).find((n) => !Number.isNaN(n));
  const days = said ?? (t.catchup || t['catchup-source'] ? DEFAULT_DAYS : 0);
  if (days <= 0) return {};
  const rule: CatchupRule = {};
  if (t.catchup) rule.mode = t.catchup;
  if (t['catchup-source']) rule.source = t['catchup-source'];
  if (t['catchup-correction']) rule.correction = t['catchup-correction'];
  return { catchupDays: days, catchup: rule };
}

/** Every guide link of the first lines of a file: files joined from several playlists have one each. */
export function guideLinks(line: string): string[] {
  return [...line.matchAll(/(?:url-tvg|x-tvg-url|tvg-url|url-epg|epg-url|url-xml)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gi)]
    .flatMap((m) => (m[1] ?? m[2] ?? m[3]).split(/,(?=\s*https?:)/i))
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));
}
