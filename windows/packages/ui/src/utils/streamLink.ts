import { parseStreamAddress, STREAM_URL, streamProblem, withStreamProps } from '@solapuri/local-adapter';

/** One stream opened by its address (Single stream), with what its server wants to be sent. */
export interface StreamLink {
  url: string;
  cookie: string;
  referer: string;
  origin: string;
  /** Published ClearKey keys, "kid:key". */
  keys: string;
  /** A name from `USER_AGENTS`; `CUSTOM` sends `customAgent`. */
  agent: string;
  customAgent: string;
  playedAt: number;
}

export const DEFAULT_AGENT = 'Default';
export const CUSTOM = 'Custom';

/** User-Agents some servers insist on, by the name shown (as in the Android app). Default sends the app's own. */
export const USER_AGENTS: Record<string, string> = {
  [DEFAULT_AGENT]: '',
  'Chrome (Android)': 'Mozilla/5.0 (Linux; Android 13; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  'Chrome (PC)': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  'Internet Explorer (PC)': 'Mozilla/5.0 (Windows NT 10.0; WOW64; Trident/7.0; rv:11.0) like Gecko',
  'Firefox (PC)': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0',
  iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  [CUSTOM]: '',
};

export const EMPTY_LINK: StreamLink = { url: '', cookie: '', referer: '', origin: '', keys: '', agent: DEFAULT_AGENT, customAgent: '', playedAt: 0 };

/** What the player opens. Details typed here win over ones after a "|" in the address. */
export const linkAddress = (link: StreamLink): string =>
  withStreamProps(link.url.trim(), {
    Cookie: link.cookie,
    Referer: link.referer,
    Origin: link.origin,
    'User-Agent': link.agent === CUSTOM ? link.customAgent : USER_AGENTS[link.agent] ?? '',
    license_type: link.keys.trim() ? 'clearkey' : '',
    license_key: link.keys,
  });

/** The file or stream name in the address, for the player's title and the history. */
export function linkName(link: StreamLink): string {
  const [host, ...path] = parseStreamAddress(link.url.trim()).url.replace(/^[^:]+:\/\//, '').split(/[?#]/)[0].split('/').filter(Boolean);
  const last = path.pop();
  return last ? `${last} · ${host}` : host ?? '';
}

/** Why it cannot be played as typed (a key of the `singleStream` texts), or null. */
export function linkProblem(link: StreamLink) {
  if (!link.url.trim()) return 'errEmpty' as const;
  if (!STREAM_URL.test(link.url.trim())) return 'errAddress' as const;
  if (link.agent === CUSTOM && !link.customAgent.trim()) return 'errAgent' as const;
  if (link.keys.trim() && streamProblem(linkAddress(link)) === 'drm') return 'errKeys' as const;
  return null;
}

const MAX_HISTORY = 100;

/** The history with `link` played now, newest first, each address once. */
export const withPlayed = (history: StreamLink[], link: StreamLink, now: number): StreamLink[] =>
  [{ ...link, playedAt: now }, ...history.filter((h) => linkAddress(h) !== linkAddress(link))].slice(0, MAX_HISTORY);

export type HistorySort = 'newest' | 'oldest' | 'name';
export const sortHistory = (history: StreamLink[], sort: HistorySort): StreamLink[] =>
  [...history].sort((a, b) => (sort === 'name' ? linkName(a).localeCompare(linkName(b)) : sort === 'newest' ? b.playedAt - a.playedAt : a.playedAt - b.playedAt));
