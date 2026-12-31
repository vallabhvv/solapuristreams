// TV guide files (XMLTV) and which channel each programme belongs to (Android GuideMatcher parity): by the channel's guide
// id, and by its name when the playlist gives no id or one the guide does not know.
import type { Channel, NowNextEpg, Programme } from '../types';

const HOUR = 3_600_000;
/** Programmes kept (about 1,500 channels for a day). */
const MAX_PROGRAMMES = 60_000;
/** Longest piece of work before the app gets a moment to draw and answer the remote. */
const SLICE_MS = 12;

const QUALITY = /\b(hd|fhd|uhd|sd|4k|hevc|h265|1080p|720p)\b/g;

export function normaliseName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\+/g, 'plus') // "Canal+" must not collide with "Canal"
    .replace(/&/g, 'and')
    .replace(QUALITY, ' ')
    .replace(/[^a-z0-9]/g, '');
}

const nameKeys = new WeakMap<Channel, string>();

/** Under which key a channel's programmes are kept: its guide id, or its name when the playlist gives none. */
export function guideKey(ch: Channel): string {
  if (ch.epgId) return ch.epgId;
  let key = nameKeys.get(ch);
  if (key === undefined) nameKeys.set(ch, (key = `name:${normaliseName(ch.name)}`));
  return key;
}

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/** Runs `step` until it says it is done, in short pieces. */
async function inSlices(step: () => boolean): Promise<void> {
  for (let started = performance.now(); step(); ) {
    if (performance.now() - started > SLICE_MS) {
      await pause();
      started = performance.now();
    }
  }
}

function xmltvTime(raw: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\s*([+-])(\d{2})(\d{2}))?/.exec(raw.trim());
  if (!m) return 0;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  return m[7] ? utc - (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +m[9]) * 60_000 : utc;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** The text of the first <tag> in `body`. The copy does not keep the whole guide file in memory. */
function textOf(body: string, tag: string): string {
  const open = body.indexOf(`<${tag}`);
  if (open < 0) return '';
  const from = body.indexOf('>', open) + 1;
  const to = body.indexOf(`</${tag}>`, from);
  if (from === 0 || to < 0) return '';
  const text = body
    .slice(from, to)
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
      const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0;
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : (ENTITIES[name] ?? all);
    })
    .trim();
  return ` ${text}`.slice(1);
}

const attr = (head: string, name: string) => new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)')`, 'i').exec(head)?.slice(1).find((v) => v !== undefined)?.trim() ?? '';

/**
 * The programmes of `files` (XMLTV texts) for `channels`. A later file only adds to channels that have nothing yet.
 * Channels with an M3U archive keep their past days, for catch-up.
 */
export async function readGuide(files: string[], channels: Channel[], playlistId: string, nowMs: number): Promise<Programme[]> {
  // The playlist's side: which keys an id or a name stands for.
  const byId = new Map<string, Set<string>>();
  const byName = new Map<string, Set<string>>();
  const pastDays = new Map<string, number>();
  const add = (map: Map<string, Set<string>>, at: string, key: string) => {
    const set = map.get(at);
    if (set) set.add(key);
    else map.set(at, new Set([key]));
  };
  let i = 0;
  await inSlices(() => {
    const ch = channels[i++];
    if (!ch) return false;
    const key = guideKey(ch);
    if (ch.epgId) add(byId, ch.epgId.toLowerCase(), key);
    const name = normaliseName(ch.name);
    if (name) add(byName, name, key);
    if (ch.catchup && ch.catchupDays) pastDays.set(key, Math.min(7, ch.catchupDays));
    return true;
  });

  const out: Programme[] = [];
  const served = new Set<string>();
  for (const xml of files) {
    // The guide's channels: an id the playlist knows, else the first guide channel with the same name.
    const guideIds = new Set<string>();
    const guideNames = new Map<string, string>();
    let pos = 0;
    await inSlices(() => {
      const at = xml.indexOf('<channel', pos);
      if (at < 0) return false;
      const end = xml.indexOf('</channel>', at);
      if (end < 0) return false;
      pos = end + 10;
      const block = xml.slice(at, end);
      const id = attr(block.slice(0, block.indexOf('>') + 1), 'id').toLowerCase();
      if (!id) return true;
      guideIds.add(id);
      for (const m of block.matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)) {
        const name = normaliseName(textOf(m[0], 'display-name'));
        if (name && !guideNames.has(name)) guideNames.set(name, id);
      }
      return true;
    });
    const keysOf = new Map<string, string[]>();
    const link = (id: string, keys: Iterable<string>) => {
      const free = [...keys].filter((k) => !served.has(k));
      if (free.length > 0) keysOf.set(id, [...new Set([...(keysOf.get(id) ?? []), ...free])]);
    };
    const known = new Set<string>();
    for (const [id, keys] of byId) {
      // A guide without a channel list is matched by its programmes' ids.
      if (guideIds.size > 0 && !guideIds.has(id)) continue;
      link(id, keys);
      keys.forEach((k) => known.add(k));
    }
    for (const [name, id] of guideNames) {
      const keys = byName.get(name);
      if (keys) link(id, [...keys].filter((k) => !known.has(k)));
    }

    const seen = new Set<string>();
    pos = 0;
    await inSlices(() => {
      const at = xml.indexOf('<programme', pos);
      if (at < 0 || out.length >= MAX_PROGRAMMES) return false;
      const headEnd = xml.indexOf('>', at);
      const end = xml.indexOf('</programme>', headEnd);
      if (headEnd < 0 || end < 0) return false;
      pos = end + 12;
      const head = xml.slice(at, headEnd);
      const keys = keysOf.get(attr(head, 'channel').toLowerCase());
      if (!keys) return true;
      const startMs = xmltvTime(attr(head, 'start'));
      const stopMs = xmltvTime(attr(head, 'stop'));
      if (!startMs || stopMs <= startMs || startMs > nowMs + 24 * HOUR) return true;
      let title = '';
      let description: string | undefined;
      for (const key of keys) {
        const past = pastDays.get(key);
        if (stopMs < nowMs - (past ? past * 24 : 4) * HOUR) continue;
        const id = `${playlistId}:epg:${key}:${startMs}`;
        if (seen.has(id)) continue;
        if (!title) {
          const inner = xml.slice(headEnd + 1, end);
          title = textOf(inner, 'title');
          if (!title) return true;
          description = textOf(inner, 'desc') || undefined;
        }
        seen.add(id);
        served.add(key);
        out.push({ id, playlistId, channelEpgId: key, startMs, stopMs, title, description });
      }
      return true;
    });
  }
  return out;
}

/** Programmes by channel key, each list in order of time. */
export type GuideIndex = Map<string, Programme[]>;

export function indexGuide(programmes: Programme[]): GuideIndex {
  const map: GuideIndex = new Map();
  for (const p of programmes) {
    const list = map.get(p.channelEpgId);
    if (list) list.push(p);
    else map.set(p.channelEpgId, [p]);
  }
  for (const list of map.values()) list.sort((a, b) => a.startMs - b.startMs);
  return map;
}

export interface NowNextLookup {
  get(key: string): NowNextEpg | undefined;
}

/** What is on now and next: worked out only for the channels that are asked for. */
export function nowNextAt(index: GuideIndex, nowMs: number): NowNextLookup {
  const known = new Map<string, NowNextEpg | undefined>();
  return {
    get(key) {
      if (known.has(key)) return known.get(key);
      const list = index.get(key) ?? [];
      const now = list.find((p) => p.startMs <= nowMs && p.stopMs > nowMs);
      const next = list.find((p) => p.startMs > nowMs);
      const found = now || next ? { now, next } : undefined;
      known.set(key, found);
      return found;
    },
  };
}
