// Stream addresses with their playback properties (Android StreamAddress parity).
// M3U playlists attach properties to a stream on extra lines (`#EXTVLCOPT:`, `#KODIPROP:`, `#EXTHTTP:`) or after a `|`
// at the end of the address (`http://host/live.m3u8|User-Agent=X&Referer=Y`). The address itself is kept clean so it
// plays; headers the TV's web player may send are added to its requests. DRM streams are recognised (and reported
// clearly) but not played: the app only uses what the playlist gives and has no DRM playback.

export interface StreamProps {
  url: string;
  headers?: Record<string, string>;
  manifest?: 'mpd' | 'hls';
  drm?: boolean;
}

export type PropLine = ['vlc' | 'kodi' | 'http', string];

// A web page may not set these request headers itself. Samsung's own player (AVPlay) can send two of them: User-Agent and Cookie.
const FORBIDDEN = new Set(['user-agent', 'referer', 'origin', 'cookie', 'host', 'connection', 'content-length']);

function canonicalHeader(name: string): string {
  const known: Record<string, string> = { useragent: 'User-Agent', referrer: 'Referer' };
  return known[name.trim().toLowerCase()] ?? name
    .trim()
    .split('-')
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p))
    .join('-');
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/** `Name=value&Other=value` (Kodi style after `|`, or in stream_headers). */
function parseHeaderList(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split('&')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    const key = canonicalHeader(safeDecode(part.slice(0, at)));
    const value = safeDecode(part.slice(at + 1)).trim();
    if (key && value) out[key] = value;
  }
  return out;
}

/** The address of one playlist entry and its properties. */
export function parseStreamAddress(rawUrl: string, lines: PropLine[] = []): StreamProps {
  let url = rawUrl.trim();
  const headers: Record<string, string> = {};
  let manifest: StreamProps['manifest'];
  let drm = false;

  // Kodi style headers after "|" in the address itself.
  const pipe = url.indexOf('|');
  if (pipe > 0 && url.slice(0, pipe).includes('://')) {
    const tail = url.slice(pipe + 1);
    if (tail === '' || tail.includes('=')) {
      url = url.slice(0, pipe);
      // Some playlists write licence details here too (drmScheme=…&drmLicense=…): those are not headers.
      const parts = tail.split(/[&|]/);
      if (parts.some((p) => /^(drm_?scheme|drm_?license(_uri)?|license_(type|key))=./i.test(p))) drm = true;
      const type = parts.map((p) => /^manifest_type=(\w+)/i.exec(p)?.[1].toLowerCase()).find(Boolean);
      if (type) manifest = type === 'mpd' || type === 'dash' ? 'mpd' : type === 'hls' ? 'hls' : manifest;
      Object.assign(headers, parseHeaderList(parts.filter((p) => !/^(drm_?|license_|manifest_type)/i.test(p)).join('&')));
    }
  }

  for (const [kind, body] of lines) {
    const text = body.trim();
    if (kind === 'vlc') {
      const key = text.split('=')[0].trim().toLowerCase();
      const value = text.includes('=') ? text.slice(text.indexOf('=') + 1).trim() : '';
      if (!value) continue;
      if (key === 'http-user-agent') headers['User-Agent'] ??= value;
      else if (key === 'http-referrer' || key === 'http-referer') headers.Referer ??= value;
      else if (key === 'http-origin') headers.Origin ??= value;
      else if (key === 'http-cookie') headers.Cookie ??= value;
    } else if (kind === 'http') {
      // #EXTHTTP:{"Name":"value",...}
      const re = /"([^"]+)"\s*:\s*"([^"]*)"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) headers[canonicalHeader(m[1])] ??= m[2];
    } else {
      const key = text.split('=')[0].trim().toLowerCase().replace(/^inputstream\.adaptive\./, '');
      const value = text.includes('=') ? text.slice(text.indexOf('=') + 1).trim() : '';
      if (key === 'manifest_type') {
        const v = value.toLowerCase();
        manifest = v === 'mpd' || v === 'dash' ? 'mpd' : v === 'hls' ? 'hls' : manifest;
      } else if (key === 'license_type' || key === 'license_key' || key === 'drm_legacy' || key === 'drm') {
        if (value) drm = true;
      } else if (key === 'stream_headers' || key === 'manifest_headers' || key === 'common_headers') {
        for (const [k, v] of Object.entries(parseHeaderList(value))) headers[k] ??= v;
      }
    }
  }

  const props: StreamProps = { url };
  if (Object.keys(headers).length > 0) props.headers = headers;
  if (manifest) props.manifest = manifest;
  if (drm) props.drm = true;
  return props;
}

/** The headers the TV's web player can actually send (others are set by the TV itself). */
export function sendableHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) if (!FORBIDDEN.has(k.toLowerCase())) out[k] = v;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** How a stream is played: which built-in player opens it. */
export type StreamKind = 'hls' | 'dash' | 'smooth' | 'ts' | 'file';

const FILES = /\.(mp4|mkv|m4v|webm|flv|avi|mov|mp3|aac)$/;

/** Protocols no TV web player opens. */
export function isUnsupportedProtocol(url: string): boolean {
  return /^(rtsps?|rtmps?|udp|rtp|mms):/i.test(url);
}

/** The kind of stream its address shows, or null: then the server's answer tells (kindOfAnswer). */
export function kindOfAddress(url: string, manifest?: 'mpd' | 'hls'): StreamKind | null {
  const lower = url.toLowerCase();
  const path = lower.split(/[?#]/)[0];
  if (manifest === 'mpd' || path.endsWith('.mpd') || lower.includes('format=mpd')) return 'dash';
  if (manifest === 'hls' || lower.includes('.m3u8') || lower.includes('format=m3u8')) return 'hls';
  if (/\.isml?(\/|$)/.test(path)) return 'smooth';
  if (path.endsWith('.ts')) return 'ts';
  return FILES.test(path) ? 'file' : null;
}

/** What the first bytes of a server's answer (and its content type) say the stream is. */
export function kindOfAnswer(head: Uint8Array, contentType = ''): StreamKind | null {
  const raw = Array.from(head.subarray(0, 2048), (b) => String.fromCharCode(b)).join('');
  const text = raw.split('\u0000').join(''); // a manifest may be UTF-16
  if (text.includes('<MPD')) return 'dash';
  if (text.includes('#EXT-X-')) return 'hls';
  if (text.includes('<SmoothStreamingMedia')) return 'smooth';
  if (head[0] === 0x47 && (head.length <= 188 || head[188] === 0x47)) return 'ts';
  if (raw.slice(4, 8) === 'ftyp' || (head[0] === 0x1a && head[1] === 0x45)) return 'file';
  const type = contentType.toLowerCase();
  if (type.includes('mpegurl')) return 'hls';
  if (type.includes('dash+xml')) return 'dash';
  if (type.includes('mp2t')) return 'ts';
  return null;
}

/** True for a link that is one stream, not a playlist file. `.m3u8` can be either (looked at when it is opened). */
export function isSingleStream(url: string): boolean {
  if (isUnsupportedProtocol(url)) return true;
  const kind = kindOfAddress(url);
  return kind !== null && kind !== 'hls';
}

export const ONE_STREAM = 'This is a link to one stream, not a playlist. Open it with Single stream.';

/** The file or stream name in an address, for the player's title and the history. */
export function streamName(url: string): string {
  const clean = url.trim().split(/[|?#]/)[0].replace(/^[^:]*:\/\//, '').replace(/\/+$/, '');
  const at = clean.indexOf('/');
  return at < 0 ? clean : `${clean.slice(clean.lastIndexOf('/') + 1)} · ${clean.slice(0, at)}`;
}
/** Single stream: the fields beside the address travel in it, the way playlists write them (`address|User-Agent=…&Cookie=…`). */
export function joinAddress(url: string, userAgent: string, cookie: string): string {
  const extra = [
    ['User-Agent', userAgent.trim()],
    ['Cookie', cookie.trim()],
  ].filter(([, v]) => v);
  if (extra.length === 0) return url;
  return url + (url.includes('|') ? '&' : '|') + extra.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

/** The fields of an address again, for Edit; anything else after the `|` stays with the address. */
export function splitAddress(address: string): { url: string; userAgent: string; cookie: string } {
  const at = address.indexOf('|');
  const out = { url: address, userAgent: '', cookie: '' };
  if (at < 0) return out;
  const rest = address
    .slice(at + 1)
    .split('&')
    .filter((p) => {
      const m = /^(User-Agent|Cookie)=(.*)$/i.exec(p);
      if (!m) return true;
      out[m[1].toLowerCase() === 'cookie' ? 'cookie' : 'userAgent'] = safeDecode(m[2]);
      return false;
    });
  out.url = address.slice(0, at) + (rest.length > 0 ? `|${rest.join('&')}` : '');
  return out;
}
