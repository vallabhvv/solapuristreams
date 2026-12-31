// The TV guide of the TV and phone layouts, read piece by piece: a file of several hundred megabytes never has to fit in memory,
// and the page keeps answering meanwhile.
import { GuideMatcher } from './guideNames';
import { innerText, readGuide, unescapeXml, xmltvMs } from './pc/bridge/epg';
import type { Channel, Playlist, Programme } from './tv/types';

const HOUR = 3600_000;
/** Work before the page gets a moment to draw and to answer. */
const TURN_MS = 24;
const pause = (): Promise<void> => new Promise((r) => setTimeout(r));

const attr = (tag: string, name: string): string => {
  const at = tag.indexOf(` ${name}="`);
  if (at < 0) return new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`).exec(tag)?.[1] ?? '';
  const from = at + name.length + 3;
  return tag.slice(from, tag.indexOf('"', from));
};

export interface XmltvOptions {
  playlist: Playlist;
  channels: Channel[];
  max: number;
  came: (bytes: number) => void;
  now?: number;
}

export async function readXmltv(body: ReadableStream<Uint8Array>, { playlist, channels, max, came, now = Date.now() }: XmltvOptions): Promise<Programme[]> {
  const guide = new GuideMatcher(channels);
  const cache = new Map<string, string[]>();
  const keysFor = (id: string): string[] => {
    let keys = cache.get(id);
    if (!keys) cache.set(id, (keys = guide.keysFor(unescapeXml(id))));
    return keys;
  };
  // Xtream servers list the past of a channel themselves; for M3U catch-up it comes from the guide.
  const back = new Map<string, number>();
  if (playlist.kind === 'm3u') for (const c of channels) if (c.epgId && c.catchupDays) back.set(c.epgId, Math.max(back.get(c.epgId) ?? 0, Math.min(7, playlist.catchupDays ?? c.catchupDays) * 24 * HOUR));

  const coming: Programme[] = [];
  const past: Programme[] = [];
  const until = now + 24 * HOUR;
  const take = (block: string) => {
    const tag = block.slice(0, block.indexOf('>') + 1);
    const keys = keysFor(attr(tag, 'channel').trim());
    if (keys.length === 0) return;
    const startMs = xmltvMs(attr(tag, 'start'));
    const stopMs = xmltvMs(attr(tag, 'stop'));
    if (!startMs || !stopMs || startMs > until) return;
    const recent = stopMs >= now - 4 * HOUR;
    if (!recent && !back.size) return;
    const list = recent ? coming : past;
    if (list.length >= max) return;
    const title = innerText(block, 'title')?.text;
    if (!title) return;
    const description = innerText(block, 'desc')?.text || undefined;
    for (const key of keys) {
      if (!recent && stopMs < now - (back.get(key) ?? 0)) continue;
      list.push({ id: `${playlist.id}:epg:${key}:${startMs}`, playlistId: playlist.id, channelEpgId: key, startMs, stopMs, title, description });
    }
  };
  const channel = (block: string) => {
    const id = attr(block.slice(0, block.indexOf('>') + 1), 'id').trim();
    const names: string[] = [];
    for (let at = 0; ; ) {
      const found = innerText(block, 'display-name', at);
      if (!found) break;
      if (found.text) names.push(found.text);
      at = found.end;
    }
    if (!id) return;
    guide.channel(unescapeXml(id), names);
    cache.delete(id);
  };

  let rest = '';
  let since = performance.now();
  for await (const text of readGuide(body, came)) {
    rest += text;
    let at = 0;
    let c = 0;
    for (;;) {
      const p = rest.indexOf('<programme', at);
      // Most guides have no more channels after the first programme: searched for only once in this piece.
      if (c >= 0 && c <= at) c = rest.indexOf('<channel', at);
      const from = c >= 0 && (p < 0 || c < p) ? c : p;
      if (from < 0) {
        // Keep the end: a tag may be cut in half here.
        at = Math.max(at, rest.length - 12);
        break;
      }
      const close = from === c ? '</channel>' : '</programme>';
      const end = rest.indexOf(close, from);
      if (end < 0) {
        at = from;
        break;
      }
      const block = rest.slice(from, end);
      if (from === c) channel(block);
      else take(block);
      at = end + close.length;
      if (performance.now() - since > TURN_MS) {
        await pause();
        since = performance.now();
      }
    }
    rest = rest.slice(at);
  }
  // What is on now and later goes first when the memory is short.
  return [...coming.slice(0, max), ...past.slice(0, Math.max(0, max - coming.length))];
}
