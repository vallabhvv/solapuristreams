/**
 * M3U catch-up addresses. The playlist says how a channel's archive is played (`catchup`, `catchup-source`,
 * `catchup-correction`, as Kodi and TiviMate read them); this makes the address of one past show, like the Android app.
 */
import { CATCHUP_CORRECTION, parseStreamAddress } from './stream-address';

export interface M3uCatchupOptions {
  catchupSource?: string;
  catchupType?: string;
  directUrl: string;
  startTimeMs: number;
  durationMinutes: number;
  epgChannelId?: string;
}

const SHIFT = '?utc={utc}&lutc={lutc}';

/** `part` added to `url`; a second "?" becomes "&" (and the other way round). */
function join(url: string, part: string): string {
  if (part.startsWith('?') && url.includes('?')) return `${url}&${part.slice(1)}`;
  if (part.startsWith('&') && !url.includes('?')) return `${url}?${part.slice(1)}`;
  return url + part;
}

function flussonic(url: string): string | null {
  const match = /^(https?:\/\/[^/]+\/.+)\/([^/?]*?)(mpegts|\.m3u8)(\?.*)?$/i.exec(url);
  if (!match) return null;
  const [, channel, list, type, query = ''] = match;
  return type.startsWith('.') ? `${channel}/${list}-{utc}-{duration}.m3u8${query}` : `${channel}/timeshift_abs-{utc}.ts${query}`;
}

function xtream(url: string): string | null {
  const match = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/]+)\/([^/]+)\/(\d+)(?:\.m3u8?|\.ts)?(\?.*)?$/i.exec(url);
  return match && `${match[1]}/timeshift/${match[2]}/${match[3]}/{duration:60}/{Y}-{m}-{d}:{H}-{M}/${match[4]}.ts`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The parts of a date by their letter; `{utc:…}` is in UTC, everything else in the time of this PC. */
const dateParts = (ms: number, utc: boolean): Record<string, string> => {
  const d = new Date(utc ? ms : ms - new Date(ms).getTimezoneOffset() * 60_000);
  return {
    Y: String(d.getUTCFullYear()),
    m: pad(d.getUTCMonth() + 1),
    d: pad(d.getUTCDate()),
    H: pad(d.getUTCHours()),
    M: pad(d.getUTCMinutes()),
    S: pad(d.getUTCSeconds()),
  };
};

const LONG: Record<string, string> = { yyyy: 'Y', MM: 'm', dd: 'd', HH: 'H', mm: 'M', ss: 'S' };

/** `YmdTHMS`, `Y-m-d:H-M`, or `yyyyMMddHHmmss`. */
function date(ms: number, format: string, utc: boolean): string {
  const parts = dateParts(ms, utc);
  if (format.includes('yy')) return format.replace(/yyyy|MM|dd|HH|mm|ss/g, (token) => parts[LONG[token]]);
  return format.replace(/[YmdHMS]/g, (letter) => parts[letter]);
}
/** Fills `{utc}`, `${start}`, `{duration:60}`, `{utc:YmdTHMS}`, `{Y}`… with the show's times. */
function fill(template: string, start: number, end: number, now: number, channelId: string): string {
  return template.replace(/\$?\{([A-Za-z_-]+)(?::([^}]*))?\}/g, (whole, name: string, format?: string) => {
    const lower = name.toLowerCase();
    const seconds = (ms: number) => String(Math.floor(ms / 1000 / Math.max(1, Number(format) || 1)));
    const time = ['utc', 'start'].includes(lower)
      ? start
      : ['utcend', 'utc_end', 'end_utc', 'end'].includes(lower)
        ? end
        : ['lutc', 'now', 'timestamp'].includes(lower)
          ? now
          : null;
    if (time !== null) return format ? date(time, format, lower.includes('utc')) : String(Math.floor(time / 1000));
    if (lower === 'duration') return seconds(end - start);
    if (lower === 'duration_m' || lower === 'duration_min') return String(Math.round((end - start) / 60_000));
    if (lower === 'offset') return seconds(Math.max(0, now - start));
    if (lower === 'catchup-id') return encodeURIComponent(channelId);
    if (/^[YmdHMS]$/.test(name)) return dateParts(start, false)[name];
    if (/^E[YmdHMS]$/.test(name)) return dateParts(end, false)[name[1]];
    return whole;
  });
}

/** The address that plays one past show, with the channel's own headers and keys. */
export function buildM3uCatchupUrl(options: M3uCatchupOptions): string {
  const { directUrl, startTimeMs, durationMinutes, epgChannelId = '' } = options;
  const { url, props } = parseStreamAddress(directUrl);
  const source = options.catchupSource?.trim() ?? '';
  const mode = options.catchupType?.toLowerCase() ?? '';
  let template: string;
  if (mode === 'append') template = join(url, source || SHIFT);
  else if (mode === 'xc') template = xtream(url) ?? join(url, SHIFT);
  else if (source.includes('://')) template = source;
  else if (/^(shift|timeshift|siptv)$/.test(mode)) template = join(url, SHIFT);
  else if (/^(flussonic|fs)/.test(mode)) template = flussonic(url) ?? join(url, SHIFT);
  else if (source) template = join(url, source);
  // The playlist only says that there is an archive: the kind of server shows in the address.
  else template = xtream(url) ?? flussonic(url) ?? join(url, SHIFT);

  const shift = (Number(props[CATCHUP_CORRECTION]) || 0) * 3_600_000;
  const start = startTimeMs - shift;
  const end = start + Math.max(1, durationMinutes * 60) * 1000;
  const filled = fill(template, start, end, Date.now(), epgChannelId);
  // An archive address with its own headers keeps them.
  return filled.includes('|') ? filled : filled + directUrl.slice(url.length);
}
