// Catch-up of M3U playlists (Android CatchupAddress parity). The playlist says how a channel's archive is played
// (`catchup`, `catchup-source`, `catchup-correction`, as Kodi and TiviMate read them).

export interface M3uCatchup {
  mode?: string;
  source?: string;
  /** Hours the archive's clock is off. */
  correction?: number;
}

const SHIFT = '?utc={utc}&lutc={lutc}';

/** `part` added to `url`; a second "?" becomes "&" (and the other way round). */
function join(url: string, part: string): string {
  if (part.startsWith('?') && url.includes('?')) return `${url}&${part.slice(1)}`;
  if (part.startsWith('&') && !url.includes('?')) return `${url}?${part.slice(1)}`;
  return url + part;
}

function flussonic(url: string): string | null {
  const m = /^(https?:\/\/[^/]+\/.+)\/([^/?]*?)(mpegts|\.m3u8)(\?.*)?$/i.exec(url);
  if (!m) return null;
  return m[3].startsWith('.') ? `${m[1]}/${m[2]}-{utc}-{duration}.m3u8${m[4] ?? ''}` : `${m[1]}/timeshift_abs-{utc}.ts${m[4] ?? ''}`;
}

function xtream(url: string): string | null {
  const m = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/]+)\/([^/]+)\/(\d+)(?:\.m3u8?|\.ts)?(\?.*)?$/i.exec(url);
  return m && `${m[1]}/timeshift/${m[2]}/${m[3]}/{duration:60}/{Y}-{m}-{d}:{H}-{M}/${m[4]}.ts`;
}

/** `format` in the short form (`YmdTHMS`, `Y-m-d:H-M`) or as `yyyyMMddHHmmss`; `offsetMs`: the zone it is written in. */
function date(ms: number, format: string, offsetMs: number): string {
  const iso = new Date(ms + offsetMs).toISOString();
  const parts: Record<string, string> = { Y: iso.slice(0, 4), m: iso.slice(5, 7), d: iso.slice(8, 10), H: iso.slice(11, 13), M: iso.slice(14, 16), S: iso.slice(17, 19) };
  if (format.includes('yy')) {
    return format.replace(/yyyy|MM|dd|HH|mm|ss/g, (p) => parts[{ yyyy: 'Y', MM: 'm', dd: 'd', HH: 'H', mm: 'M', ss: 'S' }[p] as string]).replace(/'/g, '');
  }
  return format.replace(/[YmdHMS]/g, (c) => parts[c]);
}

/** The address that plays `startMs`..`endMs` of the channel at `url`. `localOffsetMs`: the TV's own time zone. */
export function m3uCatchupUrl(
  url: string,
  c: M3uCatchup,
  startMs: number,
  endMs: number,
  nowMs: number,
  localOffsetMs = -new Date(startMs).getTimezoneOffset() * 60_000,
): string {
  const mode = (c.mode ?? '').toLowerCase();
  const source = c.source ?? '';
  let made: string;
  if (mode === 'append') made = join(url, source);
  else if (mode === 'shift' || mode === 'timeshift' || mode === 'siptv') made = join(url, SHIFT);
  else if (mode.startsWith('flussonic') || mode === 'fs' || mode.startsWith('fs-')) made = flussonic(url) ?? join(url, SHIFT);
  else if (mode === 'xc') made = xtream(url) ?? join(url, SHIFT);
  else if (source.includes('://')) made = source;
  else if (source) made = join(url, source);
  // The playlist only says that there is an archive: the kind of server shows in the address.
  else made = xtream(url) ?? flussonic(url) ?? join(url, SHIFT);

  const shift = (c.correction ?? 0) * 3_600_000;
  const start = startMs - shift;
  const end = endMs - shift;
  const secs = (ms: number, unit: string) => String(Math.floor(Math.floor(ms / 1000) / Math.max(1, Number(unit) || 1)));
  return made.replace(/\$?\{([A-Za-z]+)(?::([^}]*))?\}/g, (token: string, name: string, format = '') => {
    const key = name.toLowerCase();
    const time = key === 'utc' || key === 'start' ? start : key === 'utcend' || key === 'end' ? end : key === 'lutc' || key === 'now' || key === 'timestamp' ? nowMs : null;
    if (time !== null) return format ? date(time, format, key.includes('utc') ? 0 : localOffsetMs) : secs(time, '1');
    if (name === 'duration') return secs(end - start, format);
    if (name === 'offset') return secs(nowMs - start, format);
    return /^[YmdHMS]$/.test(name) ? date(start, name, localOffsetMs) : token;
  });
}
