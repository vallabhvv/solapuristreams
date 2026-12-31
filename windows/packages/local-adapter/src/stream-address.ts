/**
 * A stream's address with what its server wants: `http://host/a.mpd|User-Agent=X&Referer=Y&license_key=…`.
 *
 * Playlists write these details behind the address or on their own lines (#EXTVLCOPT, #KODIPROP, #EXTHTTP). They are
 * kept together in the first form, values URL-encoded. `stream_address.rs` reads it for the player and the downloads.
 */

/** Names in the tail that are not HTTP headers. */
const LICENSE_TYPE = 'license_type';
const LICENSE_KEY = 'license_key';
const MANIFEST_TYPE = 'manifest_type';
export const CATCHUP_CORRECTION = 'catchup_correction';

const PROPERTY_NAMES: Record<string, string> = {
  license_type: LICENSE_TYPE,
  drmscheme: LICENSE_TYPE,
  drm_scheme: LICENSE_TYPE,
  license_key: LICENSE_KEY,
  drmlicense: LICENSE_KEY,
  drm_license: LICENSE_KEY,
  drm_license_uri: LICENSE_KEY,
  manifest_type: MANIFEST_TYPE,
  catchup_correction: CATCHUP_CORRECTION,
};

const HEADER_NAMES: Record<string, string> = {
  'user-agent': 'User-Agent',
  useragent: 'User-Agent',
  referer: 'Referer',
  referrer: 'Referer',
  origin: 'Origin',
  cookie: 'Cookie',
  authorization: 'Authorization',
};

export type StreamProps = Record<string, string>;

export interface StreamAddress {
  url: string;
  /** HTTP headers and the names above. */
  props: StreamProps;
}

const canonical = (name: string) => PROPERTY_NAMES[name.toLowerCase()] ?? HEADER_NAMES[name.toLowerCase()] ?? name;

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** `A=1&B=2` (values may be URL-encoded). A licence address keeps its own parameters: they are not headers. */
function parseTail(tail: string): StreamProps {
  const out: StreamProps = {};
  let inLicence = false;
  for (const part of tail.split(/[&|]/)) {
    const at = part.indexOf('=');
    const name = at > 0 ? part.slice(0, at).trim() : '';
    const known = name && (PROPERTY_NAMES[name.toLowerCase()] ?? HEADER_NAMES[name.toLowerCase()]);
    if (inLicence && !known) {
      out[LICENSE_KEY] += `&${part}`;
      continue;
    }
    if (!/^[\w-]+$/.test(name)) continue;
    const raw = part.slice(at + 1).trim();
    out[canonical(name)] = decode(raw);
    inLicence = known === LICENSE_KEY && /^https?:/i.test(raw);
  }
  return out;
}

export function parseStreamAddress(address: string): StreamAddress {
  const pipe = address.indexOf('|');
  if (pipe <= 0 || !address.slice(0, pipe).includes('://')) return { url: address, props: {} };
  const tail = address.slice(pipe + 1);
  if (tail && !tail.includes('=')) return { url: address, props: {} };
  return { url: address.slice(0, pipe), props: parseTail(tail) };
}

/** `address` with more details; the new ones win over those it already has. */
export function withStreamProps(address: string, more: StreamProps): string {
  const added = Object.entries(more).filter(([, value]) => value.trim());
  if (added.length === 0) return address;
  const { url, props } = parseStreamAddress(address);
  const all = Object.entries({ ...props, ...Object.fromEntries(added) });
  return `${url}|${all.map(([name, value]) => `${name}=${encodeURIComponent(value.trim())}`).join('&')}`;
}

/** The details in one playlist line, `null` when the line is something else. */
export function streamPropsFromLine(line: string): StreamProps | null {
  const match = /^#(EXTVLCOPT|KODIPROP|EXTHTTP):(.*)$/i.exec(line);
  if (!match) return null;
  const text = match[2].trim();
  if (match[1].toUpperCase() === 'EXTHTTP') {
    const out: StreamProps = {};
    for (const [, name, value] of text.matchAll(/"([^"]+)"\s*:\s*"([^"]*)"/g)) out[canonical(name)] = value;
    return out;
  }
  const at = text.indexOf('=');
  if (at < 0) return {};
  const key = text.slice(0, at).trim().toLowerCase();
  const value = text.slice(at + 1).trim();
  if (match[1].toUpperCase() === 'EXTVLCOPT') {
    const header = HEADER_NAMES[key.replace(/^http-/, '')];
    return key.startsWith('http-') && header ? { [header]: value } : {};
  }
  switch (key.replace(/^inputstream\.adaptive\./, '')) {
    case LICENSE_TYPE:
      return { [LICENSE_TYPE]: value };
    case LICENSE_KEY:
      return { [LICENSE_KEY]: value };
    case MANIFEST_TYPE:
      return { [MANIFEST_TYPE]: value };
    case 'stream_headers':
    case 'manifest_headers':
    case 'common_headers':
      return parseTail(value);
    case 'drm_legacy': {
      const [type, licence] = value.split('|');
      return { [LICENSE_TYPE]: type.trim(), [LICENSE_KEY]: licence?.trim() ?? '' };
    }
    case 'drm': {
      const type = /"((?:org|com)\.[a-z0-9.]+)"\s*:/i.exec(value)?.[1];
      if (!type) return {};
      const licence = /"server_url"\s*:\s*"([^"]+)"/.exec(value)?.[1]?.replace(/\\\//g, '/') ?? /"keyids"\s*:\s*(\{[^}]*\})/.exec(value)?.[1];
      return { [LICENSE_TYPE]: type, [LICENSE_KEY]: licence ?? '' };
    }
    default:
      return {};
  }
}

const HEX_KEY = /[0-9a-f]{32}/i;

/** Text that can be ClearKey: "kid:key", JSON, or the address of a key server. */
export const isClearKey = (key: string) => /^(https?:|\{)/i.test(key.trim()) || HEX_KEY.test(key.replace(/-/g, ''));

/** Why this program cannot play the address, or null: locked with something else than ClearKey, or SmoothStreaming. */
export function streamProblem(address: string): 'drm' | 'smooth' | null {
  const { url, props } = parseStreamAddress(address);
  if (/\.isml?(\/|$)/i.test(url.split(/[?#]/)[0]) || props[MANIFEST_TYPE]?.toLowerCase() === 'ism') return 'smooth';
  const type = props[LICENSE_TYPE]?.toLowerCase() ?? '';
  const key = props[LICENSE_KEY] ?? '';
  if (!type && !key) return null;
  if (type.includes('clearkey')) return isClearKey(key) ? null : 'drm';
  // No type: a web address could be any licence server.
  return !type && isClearKey(key) && !/^https?:/i.test(key) ? null : 'drm';
}

const isDash = ({ url, props }: StreamAddress) =>
  /\.mpd$/i.test(url.split(/[?#]/)[0]) || /format=mpd/i.test(url) || /^(mpd|dash)$/i.test(props[MANIFEST_TYPE] ?? '');

/** Whether the stream can be saved as one file: DASH, SmoothStreaming and protected streams come in (locked) pieces. */
export function isSaveable(address: string): boolean {
  const parsed = parseStreamAddress(address);
  return !isDash(parsed) && !parsed.props[LICENSE_TYPE] && !parsed.props[LICENSE_KEY] && streamProblem(address) === null;
}

/** Only mpv plays it: a browser video element cannot send these headers or open these types. */
export function needsMpv(address: string): boolean {
  const parsed = parseStreamAddress(address);
  return Object.keys(parsed.props).some((name) => name !== CATCHUP_CORRECTION) || isDash(parsed) || !/^https?:/i.test(parsed.url);
}

export const STREAM_URL = /^(https?|rtmps?|rtsps?|udp|rtp|mms|srt):\/\//i;

/**
 * A link that is one stream, not a playlist file: a manifest, a video file, or a streaming protocol.
 * `.m3u8` can be either (it shows when it is opened, see `isStreamManifest`).
 */
export function isSingleStream(address: string): boolean {
  const { url } = parseStreamAddress(address.trim());
  if (/^(rtmps?|rtsps?|udp|rtp|srt):/i.test(url)) return true;
  const path = url.split(/[?#]/)[0].toLowerCase();
  return /\.(mpd|isml?|ts|mp4|mkv|m4v|webm|flv|avi|mov|mp3|aac)$/.test(path) || /\.isml?\//.test(path);
}

/** Text that was opened as a playlist but is the manifest of one stream. */
export const isStreamManifest = (text: string) => /#EXT-X-|<MPD|<SmoothStreamingMedia/.test(text.slice(0, 4096));
