// Back up and restore, in the file format of the Android app (BackupRepository): a file made there can be restored here and the
// other way round. Playlists (logins only when asked for), favourites, watch positions and locked groups; here also the settings
// of the web version. The PIN is never in it.
import { getParental, replaceLocked } from './parental';
import { getPlaylists, getWatchProgressMap, loadFavourites, loadSettings, saveFavourites, saveSettings, saveWatchProgress, updatePlaylistRecord } from './tv/services/storage';
import type { AppSettings, Playlist, WatchProgress } from './tv/types';

const FORMAT = 'solapuri-streams-backup';

interface File {
  format?: string;
  webSettings?: Partial<AppSettings>;
  playlists?: Array<{ id: string | number; name?: string; type?: string; serverUrl?: string | null; username?: string | null; password?: string | null; m3uUrl?: string | null; liveFormat?: string; isFile?: boolean }>;
  favorites?: Array<{ playlist: string | number; kind: string; itemId: string; addedAt?: number }>;
  progress?: Array<{ playlist: string | number; kind: string; itemId: string; title?: string; positionMs?: number; durationMs?: number; updatedAt?: number; parentId?: string | null }>;
  lockedCategories?: Array<{ playlist: string | number; kind: string; categoryId: string }>;
}

const last = (id: string): string => id.slice(id.lastIndexOf(':') + 1);
const PARTS: Record<string, string> = { LIVE: 'ch', MOVIE: 'mv', SERIES: 'sr' };
const GROUPS: Record<string, string> = { LIVE: 'g', MOVIE: 'mg', SERIES: 'sg' };
const kindOf = (id: string): string => (id.includes(':ch:') ? 'LIVE' : id.includes(':sr:') ? 'SERIES' : 'MOVIE');

export async function makeBackup(withLogins: boolean, version: string): Promise<string> {
  const playlists = await getPlaylists();
  const progress = (await Promise.all(playlists.map(async (p) => [...(await getWatchProgressMap(p.id)).values()]))).flat();
  const { activePlaylistId: _a, lastChannelId: _l, aspectItems: _i, ...webSettings } = loadSettings();
  return JSON.stringify(
    {
      format: FORMAT,
      version: 1,
      exportedAt: Date.now(),
      app: `Web ${version}`,
      includesLogins: withLogins,
      webSettings,
      playlists: playlists.map((p) => {
        const isFile = p.serverUrl.startsWith('file:');
        return {
          id: p.id, name: p.name, type: p.kind.toUpperCase(), serverUrl: p.kind === 'm3u' ? null : p.serverUrl, username: p.username ?? null,
          liveFormat: p.preferredFormat === 'm3u8' ? 'HLS' : 'TS', isFile,
          ...(withLogins ? (p.kind === 'xtream' ? { password: p.password } : isFile ? {} : { m3uUrl: p.serverUrl }) : {}),
        };
      }),
      favorites: loadFavourites().map((id) => ({ playlist: id.split(':')[0], kind: kindOf(id), itemId: last(id), addedAt: Date.now() })),
      progress: progress.map((w) => ({
        playlist: w.playlistId, kind: w.kind.toUpperCase(), itemId: last(w.id), title: w.title, image: null, positionMs: w.positionMs, durationMs: w.durationMs,
        updatedAt: w.updatedAt, parentId: w.seriesId ? last(w.seriesId) : null,
      })),
      lockedCategories: Object.entries(getParental().locked).flatMap(([playlist, keys]) => keys.map((k) => ({ playlist, kind: k.slice(0, k.indexOf(':')), categoryId: last(k) }))),
    },
    null,
    2,
  );
}

const server = (url?: string | null): string => (url ?? '').trim().replace(/\/+$/, '').replace(/:80$/, '').toLowerCase();

/** Gives what to tell. New playlists are loaded when they are opened. */
export async function restoreBackup(text: string): Promise<{ tell: string; created: string[] }> {
  let file: File;
  try {
    file = JSON.parse(text) as File;
  } catch {
    throw new Error('This file is not a valid backup.');
  }
  if (file?.format !== FORMAT) throw new Error('This file is not a backup from this app.');
  const here = await getPlaylists();
  const ids = new Map<string, string>();
  const created: string[] = [];
  const skipped: string[] = [];
  let matched = 0;
  for (const p of file.playlists ?? []) {
    const name = p.name ?? 'Playlist';
    const match = here.find((l) => l.kind.toUpperCase() === p.type && (p.type === 'XTREAM' ? server(l.serverUrl) === server(p.serverUrl) && l.username === p.username : l.name === name));
    if (match) {
      ids.set(String(p.id), match.id);
      matched++;
      continue;
    }
    const base = { id: `pl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`, name, updatedAt: 0, channelCount: 0 };
    let made: Playlist | null = null;
    if (p.type === 'XTREAM' && p.serverUrl && p.username && p.password) {
      made = { ...base, kind: 'xtream', serverUrl: p.serverUrl.replace(/\/+$/, ''), username: p.username, password: p.password, preferredFormat: p.liveFormat === 'HLS' ? 'm3u8' : 'ts' };
    } else if (p.type === 'M3U' && p.m3uUrl) made = { ...base, kind: 'm3u', serverUrl: p.m3uUrl };
    if (!made) {
      skipped.push(`${name} (${p.type === 'STALKER' ? 'browsers cannot open Stalker portals' : p.isFile ? 'M3U file: add the file again' : 'login not included in backup'})`);
      continue;
    }
    await updatePlaylistRecord(made);
    ids.set(String(p.id), made.id);
    created.push(made.id);
  }

  const favourites = new Set(loadFavourites());
  let added = 0;
  for (const f of file.favorites ?? []) {
    const pid = ids.get(String(f.playlist));
    if (!pid || !PARTS[f.kind]) continue;
    favourites.add(`${pid}:${PARTS[f.kind]}:${f.itemId}`);
    added++;
  }
  saveFavourites([...favourites]);

  let positions = 0;
  for (const g of file.progress ?? []) {
    const pid = ids.get(String(g.playlist));
    if (!pid || (g.kind !== 'MOVIE' && (g.kind !== 'EPISODE' || !g.parentId))) continue;
    const seriesId = g.kind === 'EPISODE' ? `${pid}:sr:${g.parentId}` : undefined;
    const entry: WatchProgress = {
      id: seriesId ? `${seriesId}:ep:${g.itemId}` : `${pid}:mv:${g.itemId}`, kind: seriesId ? 'episode' : 'movie', playlistId: pid, title: g.title ?? '', seriesId,
      positionMs: g.positionMs ?? 0, durationMs: g.durationMs ?? 0, updatedAt: g.updatedAt ?? 0,
    };
    await saveWatchProgress(entry);
    positions++;
  }

  const locked = { ...getParental().locked };
  let locks = 0;
  for (const l of file.lockedCategories ?? []) {
    const pid = ids.get(String(l.playlist));
    if (!pid || !GROUPS[l.kind]) continue;
    locked[pid] = [...new Set([...(locked[pid] ?? []), `${l.kind}:${pid}:${GROUPS[l.kind]}:${l.categoryId}`])];
    locks++;
  }
  replaceLocked(locked);
  if (file.webSettings) saveSettings({ ...loadSettings(), ...file.webSettings });

  const tell = `Restored: ${created.length} new playlist(s), ${matched} matched, ${added} favourites, ${positions} watch positions, ${locks} locked categories.${skipped.length ? ` Skipped: ${skipped.join('; ')}.` : ''}`;
  return { tell, created };
}

export function saveText(text: string, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
