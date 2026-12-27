// Stream addresses with their playback properties (Android StreamAddress parity).
// M3U playlists attach properties to a stream on extra lines (`#EXTVLCOPT:`, `#KODIPROP:`, `#EXTHTTP:`) or after a `|`
// at the end of the address (`http://host/live.m3u8|User-Agent=X&Referer=Y`). The address itself is kept clean so it
// plays; headers the TV's web player may send are added to its requests. DRM streams are recognised (and reported
// clearly) but not played: the app only uses what the playlist gives and has no DRM playback on LG.

export interface StreamProps {
  url: string;
  headers?: Record<string, string>;
  manifest?: 'mpd' | 'hls';
  drm?: boolean;
}

export type PropLine = ['vlc' | 'kodi' | 'http', string];

// A web page may not set these request headers itself (the TV's browser engine sends its own).
const FORBIDDEN = new Set(['user-agent', 'referer', 'origin', 'cookie', 'host', 'connection', 'content-length']);

function canonicalHeader(name: string): string {
  return name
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
  if (pipe > 0 && /^https?:/i.test(url)) {
    const tail = url.slice(pipe + 1);
    if (tail === '' || tail.includes('=')) {
      url = url.slice(0, pipe);
      Object.assign(headers, parseHeaderList(tail));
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
