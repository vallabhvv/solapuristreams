// Small parts that the TV and the phone layout share.
import { useEffect, useMemo, useState } from 'react';
import { download, type Saved } from './downloads';
import { hiddenByPin, useParental } from './parental';
import { setReminder } from './reminders';
import { fetchSeriesDetails } from './tv/services/clients';
import { getChannels, getPlaylistChannels } from './tv/services/storage';
import { saveable } from './tv/services/streamAddress';
import type { Channel, Movie, Playlist, Series } from './tv/types';

export const clockTime = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// ---- Multi-screen ------------------------------------------------------------------------------------------------------

const KEY = 'solapuri.multi.v1';
export const WINDOW_COUNTS = [2, 3, 4, 6, 9];
/** As many as the device can play smoothly: TVs have few video decoders, phones by the size of their processor. */
export const MAX_WINDOWS = ((): number => {
  if (/smart-?tv|web0s|webos|tizen|bravia|\btv\b|\baft/i.test(navigator.userAgent)) return 4;
  const cores = navigator.hardwareConcurrency || 4;
  return cores >= 8 ? 9 : cores >= 6 ? 6 : 4;
})();
interface Windows {
  count: number;
  ids: Array<string | null>;
}
function load(): Windows {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Windows | null;
    if (s && WINDOW_COUNTS.includes(s.count)) return { count: Math.min(s.count, MAX_WINDOWS), ids: [...s.ids, ...Array<null>(9).fill(null)].slice(0, 9) };
  } catch {
    // starts empty
  }
  return { count: 2, ids: Array<null>(9).fill(null) };
}

/** 2 to 9 windows with a channel each, also of other playlists; one of them has the sound. */
export function useWindows(channels: Channel[]) {
  const [{ count, ids }, setState] = useState(load);
  const [sound, setSound] = useState(0);
  const [away, setAway] = useState(document.hidden);
  const [others, setOthers] = useState<Record<string, Channel>>({});
  const known = useMemo(() => {
    const wanted = new Set(ids.filter(Boolean));
    return new Map(channels.filter((c) => wanted.has(c.id)).map((c) => [c.id, c]));
  }, [channels, ids]);
  // Windows from the last time can hold channels of another playlist.
  useEffect(() => {
    const missing = ids.filter((id): id is string => Boolean(id && !known.has(id) && !others[id]));
    if (missing.length) void getChannels(missing).then((list) => list.length && setOthers((o) => ({ ...o, ...Object.fromEntries(list.map((c) => [c.id, c])) })));
  }, [ids, known]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = ids.slice(0, count).map((id) => (id && (known.get(id) ?? others[id])) || null);
  const active = shown.filter(Boolean).length;
  // A page in the background gives the provider's connections back.
  useEffect(() => {
    const changed = () => setAway(document.hidden);
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  useEffect(() => localStorage.setItem(KEY, JSON.stringify({ count, ids })), [count, ids]);
  return {
    count, shown, active, sound, setSound, away,
    put: (slot: number, channel: Channel | null) => {
      if (channel && active === 0) setSound(slot);
      if (channel) setOthers((o) => ({ ...o, [channel.id]: channel }));
      setState((s) => ({ ...s, ids: s.ids.map((x, i) => (i === slot ? (channel?.id ?? null) : x)) }));
    },
    setCount: (n: number) => {
      setState((s) => ({ count: n, ids: s.ids.map((x, i) => (i < n ? x : null)) }));
      if (sound >= n) setSound(0);
    },
  };
}
/** The channels of every playlist, for a search while a window is filled. Read once, when `playlists` is given; groups behind the PIN stay out. */
export function useAllChannels(playlists: Playlist[] | null, openId: string | undefined, open: Channel[]): Channel[] {
  const [more, setMore] = useState<Channel[] | null>(null);
  const parental = useParental();
  const wanted = playlists !== null;
  useEffect(() => {
    if (!wanted || more || !playlists) return;
    void Promise.all(playlists.filter((p) => !p.disabled && p.id !== openId).map(async (p) => {
      const locked = hiddenByPin(parental, p.id, 'LIVE');
      return (await getPlaylistChannels(p.id)).filter((c) => !locked.has(c.groupId));
    })).then((lists) => setMore(lists.flat()), () => setMore([]));
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => (more?.length ? [...open, ...more] : open), [more, open]);
}
export const overLimit = (playlist: Playlist | null | undefined, active: number): string | null => {
  const allowed = Number(playlist?.maxConnections) || 0;
  return allowed > 0 && active > allowed ? `Your provider allows ${allowed} connection${allowed === 1 ? '' : 's'} at a time. Some windows may not play.` : null;
};

// ---- Recording, downloads, reminders -------------------------------------------------------------------------------------

/** Xtream channels are recorded as one stream, also when they are watched as a list of pieces. */
export const recordAddress = (c: Channel): string => (/\/live\/.+\.m3u8/i.test(c.streamUrl) ? c.streamUrl.replace(/\.m3u8/i, '.ts') : c.streamUrl);

/** Record is offered only where the stream comes as one: not for lists of pieces (HLS, DASH) and not for protected ones. */
export const canRecord = (c: Channel): boolean => saveable({ streamUrl: recordAddress(c), manifest: c.manifest, drm: c.drm });

export async function downloadSeries(playlist: Playlist, series: Series, tell: (text: string) => void): Promise<void> {
  tell('Asking for the episodes…');
  const d = await fetchSeriesDetails(playlist, series).catch(() => null);
  if (!d?.episodes.length) return tell('The episodes could not be loaded');
  const files = d.episodes.filter(saveable);
  if (!files.length) return tell('These episodes cannot be saved as files');
  for (const e of files) download(e.streamUrl, `${series.name} S${e.season} E${e.number}`, 'episode');
  return tell(`${files.length} episode${files.length === 1 ? '' : 's'} added to Downloads, one after the other`);
}

/** "Remind me to watch" a film or show later: the label, and what sets it. */
export const remindLater = (kind: 'movie' | 'series', item: Movie | Series): Array<{ label: string; set: () => string }> =>
  [15, 30, 60, 120, 180, 360].map((m) => ({
    label: m < 60 ? `In ${m} minutes` : `In ${m / 60} hour${m > 60 ? 's' : ''}`,
    set: () => setReminder({ playlistId: item.playlistId, itemId: `${kind === 'movie' ? 'MOVIE' : 'SERIES'}:${item.id}`, place: kind === 'movie' ? 'Movies' : 'Shows', title: item.name, startMs: Date.now() + m * 60_000 }, 0),
  }));

const size = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.max(0, bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);
/** What the list of downloads says about one of them. */
export function savedText(s: Saved): string {
  const day = new Date(s.at).toLocaleDateString([], { day: 'numeric', month: 'short' });
  switch (s.state) {
    case 'waiting': return s.from ? `Starts ${day}, ${clockTime(s.from)}` : 'Waiting…';
    case 'saving': return s.kind === 'recording' ? (s.done ? `Recording · ${size(s.done)}` : 'Starting…') : [s.size ? `Downloading · ${Math.floor((s.done / s.size) * 100)}% of ${size(s.size)}` : `Downloading · ${size(s.done)}`, s.note].filter(Boolean).join(' · ');
    case 'saved': return [size(s.done), day, s.note].filter(Boolean).join(' · ');
    case 'stopped': return 'Cancelled';
    case 'failed': return `Failed${s.note ? ` · ${s.note}` : ''}`;
  }
}
export const SAVED_PARTS: Array<[string, (s: Saved) => boolean, string]> = [
  ['Movies', (s) => s.kind === 'movie', 'Open a movie and choose Download.'],
  ['Series', (s) => s.kind === 'episode', 'Open a series and choose the download icon next to an episode.'],
  ['Catch-up', (s) => s.kind === 'catchup', 'Choose Download while a past programme plays.'],
  ['Recordings', (s) => s.kind === 'recording', 'Hold a channel and choose Record, or choose Record in the player.'],
];
