// The PC layout keeps its playlists where the Windows app does, the TV and phone layouts where the TV app does. When one
// of them is opened for the first time in a browser, it takes over the playlists already added in the other.
import type { Source } from './pc/core/types';
import { Store } from './pc/bridge/store';
import { getPlaylists, updatePlaylistRecord } from './tv/services/storage';
import type { Playlist } from './tv/types';

function firstTime(layout: 'pc' | 'app'): boolean {
  const key = `solapuri.shared.${layout}`;
  if (localStorage.getItem(key)) return false;
  localStorage.setItem(key, '1');
  return true;
}

export function toSource(p: Playlist): Source | null {
  if ((p.kind !== 'xtream' && p.kind !== 'm3u') || p.serverUrl.startsWith('file:')) return null;
  return {
    id: crypto.randomUUID(), name: p.name, type: p.kind, url: p.serverUrl, username: p.username, password: p.password, epg_url: p.customEpgUrl,
    enabled: !p.disabled, auto_load_epg: true, live_tv_only: p.includeVod === false, vod_only: p.includeLive === false,
  };
}

export function toPlaylist(s: Source): Playlist | null {
  if ((s.type !== 'xtream' && s.type !== 'm3u') || !/^https?:/i.test(s.url)) return null;
  return {
    id: `pl_${s.id.replace(/\W/g, '')}`, name: s.name, kind: s.type, serverUrl: s.url.replace(/\/+$/, ''), username: s.username, password: s.password,
    customEpgUrl: s.epg_url, disabled: !s.enabled, includeLive: !s.vod_only, includeVod: !s.live_tv_only,
    // Never updated: it is loaded when it opens.
    updatedAt: 0, channelCount: 0,
  };
}

const present = <T>(x: T | null): x is T => x !== null;

/** Before the PC layout starts. */
export async function takePlaylistsForPc(): Promise<void> {
  if (!firstTime('pc')) return;
  const store = await Store.load('.settings.dat');
  if ((await store.get<Source[]>('sources'))?.length) return;
  const sources = (await getPlaylists()).map(toSource).filter(present);
  if (sources.length) await store.set('sources', sources);
}

/** Done before the TV or phone layout reads its playlists; its first screen does not wait for it. */
let taken: Promise<void> | null = null;
export const appPlaylistsReady = (): Promise<void> => (taken ??= takePlaylistsForApp().catch((err: unknown) => console.warn('[Playlists]', err)));

async function takePlaylistsForApp(): Promise<void> {
  if (!firstTime('app') || (await getPlaylists()).length) return;
  const store = await Store.load('.settings.dat');
  for (const p of ((await store.get<Source[]>('sources')) ?? []).map(toPlaylist).filter(present)) await updatePlaylistRecord(p);
}
