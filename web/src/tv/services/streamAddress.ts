// Stream addresses with their playback properties (Android StreamAddress parity).
// M3U playlists attach properties to a stream on extra lines (`#EXTVLCOPT:`, `#KODIPROP:`, `#EXTHTTP:`) or after a `|`
// at the end of the address (`http://host/live.m3u8|User-Agent=X&Referer=Y`). The address itself is kept clean so it
// plays; headers a browser may send are added to its requests. DRM streams are recognised (and reported clearly) but
// not played.

/** The kind of list a stream is, when its address does not tell: DASH, HLS or SmoothStreaming. */
export type Manifest = 'mpd' | 'hls' | 'ism';

export interface StreamProps {
  url: string;
  headers?: Record<string, string>;
  manifest?: Manifest;
  drm?: boolean;
}

export type PropLine = ['vlc' | 'kodi' | 'http', string];

// A web page may not set these request headers itself (the browser sends its own).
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

const manifestNamed = (v: string): Manifest | undefined => (/^(mpd|dash)$/i.test(v) ? 'mpd' : /^hls$/i.test(v) ? 'hls' : /^(ism|smoothstreaming)$/i.test(v) ? 'ism' : undefined);

/**
 * What stands after the `|`: headers, and with some playlists licence details and the kind of list among them. The address of
 * a licence server may contain "&" itself: unknown parts after it still belong to it.
 */
function parseTail(tail: string): { headers: Record<string, string>; manifest?: Manifest; drm: boolean } {
  const headers: string[] = [];
  let manifest: Manifest | undefined;
  let drm = false;
  let licence = false;
  for (const part of tail.split(/[&|]/)) {
    const at = part.indexOf('=');
    const name = part.slice(0, at < 0 ? undefined : at).trim().toLowerCase();
    const value = at < 0 ? '' : part.slice(at + 1).trim();
    if (/^(drmscheme|drm_scheme|license_type)$/.test(name)) {
      drm ||= value !== '';
      licence = false;
    } else if (/^(drmlicense|drm_license|drm_license_uri|license_key)$/.test(name)) {
      drm ||= value !== '';
      licence = /^http/i.test(value);
    } else if (name === 'catchup_correction') {
      // For the catch-up address only (PC layout).
      licence = false;
    } else if (name === 'manifest_type') {
      manifest = manifestNamed(value);
      licence = false;
    } else if (/^(user-?agent|referr?er|origin|cookie|authorization)$/.test(name)) {
      headers.push(part.replace(/^useragent=/i, 'User-Agent=').replace(/^referrer=/i, 'Referer='));
      licence = false;
    } else if (!licence) headers.push(part);
  }
  return { headers: parseHeaderList(headers.join('&')), manifest, drm };
}

/** The address of one playlist entry and its properties. */
export function parseStreamAddress(rawUrl: string, lines: PropLine[] = []): StreamProps {
  let url = rawUrl.trim();
  const headers: Record<string, string> = {};
  let manifest: Manifest | undefined;
  let drm = false;

  // Kodi style headers after "|" in the address itself.
  const pipe = url.indexOf('|');
  if (pipe > 0 && url.slice(0, pipe).includes('://')) {
    const tail = url.slice(pipe + 1);
    if (tail === '' || tail.includes('=')) {
      url = url.slice(0, pipe);
      const more = parseTail(tail);
      Object.assign(headers, more.headers);
      manifest = more.manifest;
      drm = more.drm;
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
      if (key === 'manifest_type') manifest = manifestNamed(value) ?? manifest;
      else if (key === 'license_type' || key === 'license_key' || key === 'drm_legacy' || key === 'drm') {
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

/** Puts the properties back behind the address, for places that keep only an address (the PC layout's channels). */
export function joinStreamAddress({ url, headers, manifest, drm }: StreamProps): string {
  const tail = [...Object.entries(headers ?? {}), ...(manifest ? [['manifest_type', manifest]] : []), ...(drm ? [['license_type', 'drm']] : [])];
  return tail.length ? `${url}|${tail.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : url;
}

/** The headers a page can actually send (others are set by the browser itself). */
export function sendableHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) if (!FORBIDDEN.has(k.toLowerCase())) out[k] = v;
  return Object.keys(out).length > 0 ? out : undefined;
}

// ---- What kind of stream it is --------------------------------------------------------------------------------------------

/** What the first characters of an answer say it is; null: anything else. */
export function manifestType(head: string): Manifest | null {
  if (head.includes('<MPD')) return 'mpd';
  if (/^\s*\uFEFF?#EXTM3U/.test(head)) return 'hls';
  return head.includes('<SmoothStreamingMedia') ? 'ism' : null;
}

const learned = new Map<string, Manifest>();
/** An address without a telling end: what the server sent for it, asked once. */
export const learnType = (url: string, type: Manifest): void => void learned.set(url, type);

export function manifestOf(url: string, hint?: Manifest): Manifest | undefined {
  if (hint) return hint;
  const path = url.split(/[?#]/)[0].toLowerCase();
  const query = url.toLowerCase();
  if (path.endsWith('.mpd') || query.includes('format=mpd')) return 'mpd';
  if (path.endsWith('.m3u8') || /(output|extension|type|format)=(m3u8|hls)/.test(query)) return 'hls';
  if (/\.isml?(\/|$)/.test(path)) return 'ism';
  return learned.get(url);
}

/** Only one endless or whole file can be saved: lists of pieces and protected streams cannot, and get no Download or Record. */
export const saveable = (s: { streamUrl: string; manifest?: Manifest; drm?: boolean }): boolean => !s.drm && /^https?:/i.test(s.streamUrl) && !manifestOf(s.streamUrl, s.manifest);

const STREAM_FILE = /\.(mpd|isml?|ts|mp4|mkv|m4v|webm|flv|avi|mov|mp3|aac)$/;
/** A link to one stream, not to a playlist file. `.m3u8` can be either: that shows when it is opened. */
export function isSingleStream(url: string): boolean {
  if (/^(rtsps?|rtmps?|udp|rtp):\/\//i.test(url)) return true;
  const path = url.split(/[?#|]/)[0].toLowerCase();
  return STREAM_FILE.test(path) || /\.isml?\//.test(path);
}
export const ONE_STREAM = 'This is a link to one stream, not a playlist. Open it with Single stream.';
