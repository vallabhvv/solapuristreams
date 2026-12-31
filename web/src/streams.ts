// Which player opens an address. mpegts.js, hls.js and Shaka (dash.ts) read the stream themselves, so the provider must allow
// websites; the browser's own player ("native") needs no permission, but only knows HLS and movie files.
import { manifestOf, type Manifest } from './tv/services/streamAddress.ts';

export type Engine = 'ts' | 'hls' | 'dash' | 'native';
export interface Step {
  engine: Engine;
  url: string;
}
export interface Can {
  /** hls.js and mpegts.js work here. */
  mse: boolean;
  ts: boolean;
  /** The browser plays HLS itself. */
  nativeHls: boolean;
  /** The provider lets websites read its streams, as far as known. */
  readable: boolean;
}

/** The same live channel or recording as HLS: Xtream servers offer both. */
export function hlsTwin(url: string): string | null {
  const [, address, rest] = /^([^?#]*)(.*)$/.exec(url)!;
  if (/\.ts$/i.test(address)) return address.slice(0, -3) + '.m3u8' + rest;
  // Short Xtream address of a live channel, as in most M3U lists: http://server/user/password/123
  const short = /^(https?:\/\/[^/]+)\/([^/]+\/[^/]+\/\d+)$/i.exec(address);
  return short ? `${short[1]}/live/${short[2]}.m3u8${rest}` : null;
}

/** Which players to try for an address, and what each opens. */
export function planFor(url: string, can: Can, hint?: Manifest): Step[] {
  // rtsp, rtmp, udp: no browser plays them.
  if (/^(?!https?:)[a-z][\w+.-]*:\/\//i.test(url)) return [];
  const path = url.split(/[?#]/)[0].toLowerCase();
  const kind = manifestOf(url, hint);
  const plan: Step[] = [];
  const add = (engine: Engine, to: string | null = url) => {
    if (!to || (engine === 'ts' && !can.ts) || ((engine === 'hls' || engine === 'dash') && !can.mse)) return;
    plan.push({ engine, url: to });
  };
  const twin = hlsTwin(url);
  if (kind === 'mpd' || kind === 'ism') {
    add('dash');
    // Some TVs know it themselves.
    add('native');
  } else if (/\.(mp4|m4v|mkv|webm|mov|avi|mp3|aac|flac|ogg|wmv|flv)$/.test(path)) add('native');
  else if (kind === 'hls') {
    add('hls');
    if (/\/live\/.+\.m3u8$/.test(path)) add('ts', url.replace(/\.m3u8/i, '.ts'));
    add('native');
  } else {
    add('ts');
    add('hls', twin ?? url);
    if (can.nativeHls) add('native', twin);
    add('native');
  }
  return can.readable ? plan : nativeFirst(plan);
}

/** Where reading is refused the browser's own player goes first; the others stay, in case only one address was refused. */
export const nativeFirst = (plan: Step[]): Step[] => [...plan.filter((s) => s.engine === 'native'), ...plan.filter((s) => s.engine !== 'native')];

/** SubRip text as WebVTT, the only subtitle form browsers show. */
export function toVtt(text: string): string {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (clean.startsWith('WEBVTT')) return clean;
  if (/^\[Script Info\]/m.test(clean)) throw new Error('This subtitle format (ASS/SSA) cannot be shown in a browser. Use an SRT or VTT file.');
  return `WEBVTT\n\n${clean.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2')}`;
}

/** The name inside the file, when it says something ("Commentary"). Often it is only the advertisement of a website. */
export function usefulName(name: string | null | undefined): string | undefined {
  const text = name?.trim();
  return text && text.length <= 28 && !/www\.|https?:|@|\w\.[a-z]{2,}\b/i.test(text) ? text : undefined;
}
