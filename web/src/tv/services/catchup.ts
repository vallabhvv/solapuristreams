// Catch-up (Android CatchUpRepository / XtreamUrls parity): which past programmes a channel's archive holds and the
// addresses that play them.
import { archiveAddress } from '../../catchupAddress';
import { parseStreamAddress } from './streamAddress';
import type { Channel, Playlist, Programme } from '../types';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Shorter gaps between programmes are not offered as slots of their own. */
const MIN_SLOT_MS = 5 * MINUTE;

/** One entry of the server's get_simple_data_table answer. */
export interface ArchiveEntry {
  title?: string;
  description?: string;
  start_timestamp?: string | number;
  stop_timestamp?: string | number;
  has_archive?: string | number;
}

function namedOffsetMs(zone: string, atMs: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hour12: false,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(new Date(atMs));
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const local = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'));
    return Number.isFinite(local) ? local - Math.floor(atMs / MINUTE) * MINUTE : null;
  } catch {
    return null; // a zone name this TV does not know
  }
}

/** The zone's offset from UTC: a zone name ("Asia/Kolkata") or "GMT+05:30"; UTC when unknown. */
export function zoneOffsetMs(zone: string | undefined, atMs: number): number {
  const m = /^GMT([+-])(\d\d):(\d\d)$/.exec(zone ?? '');
  if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * HOUR + Number(m[3]) * MINUTE);
  return (zone ? namedOffsetMs(zone, atMs) : null) ?? 0;
}

/**
 * The time zone catch-up start times are written in. The server's own clock (`time_now`) wins when it does not match
 * the zone it reports: a wrong zone asks for the wrong time, and some servers then play the live stream.
 */
export function catchupZone(reported: string | undefined, timeNow: string | undefined, nowMs: number): string | undefined {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(timeNow ?? '');
  if (!m) return reported;
  const serverLocal = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const quarter = 15 * MINUTE;
  const offset = Math.round((serverLocal - nowMs) / quarter) * quarter;
  if (Math.abs(offset) > 14 * HOUR) return reported;
  if (reported && namedOffsetMs(reported, nowMs) === offset) return reported;
  const minutes = Math.abs(offset / MINUTE);
  const two = (n: number) => String(n).padStart(2, '0');
  return `GMT${offset < 0 ? '-' : '+'}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/**
 * The two addresses panels use for the same recording: /timeshift/… first, timeshift.php as the fallback. An M3U playlist says
 * itself how its archive is played (no second address).
 */
export function catchupUrls(playlist: Playlist, channel: Channel, startMs: number, endMs: number): { url: string; altUrl: string } {
  if (playlist.kind === 'm3u') {
    const shift = (playlist.catchupOffsetSec ?? 0) * 1000;
    return { url: parseStreamAddress(archiveAddress(channel.streamUrl, channel.catchup ?? {}, startMs + shift, endMs + shift) ?? channel.streamUrl).url, altUrl: '' };
  }
  const user = encodeURIComponent((playlist.username ?? '').trim());
  const pass = encodeURIComponent((playlist.password ?? '').trim());
  const sid = channel.id.slice(channel.id.lastIndexOf(':') + 1);
  const minutes = Math.max(1, Math.ceil((endMs - startMs) / MINUTE));
  const local = new Date(startMs + zoneOffsetMs(playlist.serverTimezone, startMs) + (playlist.catchupOffsetSec ?? 0) * 1000).toISOString();
  const start = `${local.slice(0, 10)}:${local.slice(11, 13)}-${local.slice(14, 16)}`;
  return {
    url: `${playlist.serverUrl}/timeshift/${user}/${pass}/${minutes}/${start}/${sid}.ts`,
    altUrl: `${playlist.serverUrl}/streaming/timeshift.php?username=${user}&password=${pass}&stream=${sid}&start=${encodeURIComponent(start)}&duration=${minutes}`,
  };
}

/** Titles and descriptions come as base64 of UTF-8 text; some servers send plain text. */
function decodeText(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))).trim();
  } catch {
    return raw.trim();
  }
}

/**
 * Past programmes that can be played, oldest first, one per start time: when one is listed twice, the copy marked as
 * recorded wins, then the one with a description.
 */
export function archiveProgrammes(entries: ArchiveEntry[], channel: Channel, nowMs: number): Programme[] {
  const from = nowMs - (channel.catchupDays ?? 0) * DAY;
  const best = new Map<number, { rank: number; p: Programme }>();
  for (const e of entries) {
    const startMs = Number(e.start_timestamp) * 1000;
    const stopMs = Number(e.stop_timestamp) * 1000;
    const recorded = Number(e.has_archive) === 1;
    if (!(startMs > 0) || !(stopMs > startMs) || stopMs > nowMs || (!recorded && startMs < from)) continue;
    const description = decodeText(e.description) || undefined;
    const rank = (recorded ? 2 : 0) + (description ? 1 : 0);
    const seen = best.get(startMs);
    if (seen && seen.rank >= rank) continue;
    best.set(startMs, { rank, p: slot(channel, startMs, stopMs, decodeText(e.title) || channel.name, description) });
  }
  return withSlots([...best.values()].map((b) => b.p).sort((a, b) => a.startMs - b.startMs), channel, from, nowMs);
}

/** The same for M3U playlists: the past comes from the TV guide. */
export function guideArchive(guide: Programme[], channel: Channel, nowMs: number): Programme[] {
  const from = nowMs - (channel.catchupDays ?? 0) * DAY;
  const known = new Map<number, Programme>();
  for (const p of guide) if (p.channelEpgId === channel.epgId && p.stopMs <= nowMs && p.startMs >= from) known.set(p.startMs, slot(channel, p.startMs, p.stopMs, p.title, p.description));
  return withSlots([...known.values()].sort((a, b) => a.startMs - b.startMs), channel, from, nowMs);
}

/** Hours without a programme become slots that play by time. */
function withSlots(known: Programme[], channel: Channel, from: number, nowMs: number): Programme[] {
  const out: Programme[] = [];
  const fill = (a: number, b: number) => {
    for (let s = a; s < b; ) {
      const zone = -new Date(s).getTimezoneOffset() * MINUTE;
      const e = Math.min((Math.floor((s + zone) / HOUR) + 1) * HOUR - zone, b);
      if (e - s >= MIN_SLOT_MS) out.push(slot(channel, s, e, channel.name));
      s = e;
    }
  };
  let cursor = Math.ceil(from / MINUTE) * MINUTE;
  for (const p of known) {
    if (p.startMs > cursor) fill(cursor, p.startMs);
    out.push(p);
    cursor = Math.max(cursor, p.stopMs);
  }
  fill(cursor, nowMs);
  return out;
}

function slot(channel: Channel, startMs: number, stopMs: number, title: string, description?: string): Programme {
  return {
    id: `${channel.id}:cu:${startMs}`,
    playlistId: channel.playlistId,
    channelEpgId: channel.epgId ?? channel.id,
    startMs,
    stopMs,
    title,
    description,
  };
}
