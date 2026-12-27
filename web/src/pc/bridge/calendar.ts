// TV Calendar: the commands of the Windows app (lib.rs, tvmaze.rs, storage/database.rs) in the browser. The shows come from
// tvmaze.com, which lets websites in; what the viewer follows stays in the database of this browser.
import { dbCall } from './core';

const API = 'https://api.tvmaze.com';
const get = async <T>(path: string): Promise<T> => {
  const res = await window.fetch(API + path, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`tvmaze.com answered HTTP ${res.status}`);
  return (await res.json()) as T;
};

let tables: Promise<unknown> | null = null;
const run = (sql: string, values: unknown[] = []) => dbCall('sql_execute', { sql, values });
async function change(sql: string, values: unknown[] = []): Promise<void> {
  tables ??= (async () => {
    await run(`CREATE TABLE IF NOT EXISTS tv_favorites (tvmaze_id INTEGER PRIMARY KEY, show_name TEXT NOT NULL, show_image TEXT, channel_name TEXT, channel_id TEXT, status TEXT, last_synced TEXT,
      auto_add_to_watchlist INTEGER DEFAULT 0, watchlist_reminder_enabled INTEGER DEFAULT 1, watchlist_reminder_minutes INTEGER DEFAULT 5, watchlist_autoswitch_enabled INTEGER DEFAULT 0, watchlist_autoswitch_seconds INTEGER DEFAULT 30)`);
    await run('CREATE TABLE IF NOT EXISTS tv_episodes (tvmaze_episode_id INTEGER PRIMARY KEY, tvmaze_id INTEGER NOT NULL, season INTEGER, episode INTEGER, episode_name TEXT, airdate TEXT, airtime TEXT, airstamp TEXT, runtime INTEGER)');
    await run('CREATE INDEX IF NOT EXISTS idx_tv_episodes_airdate ON tv_episodes(airdate)');
  })();
  await tables;
  if (sql) await run(sql, values);
}
async function select<T>(sql: string, values: unknown[] = []): Promise<T[]> {
  await change('');
  return dbCall<T[]>('sql_select', { sql, values });
}

interface Episode {
  id: number;
  name: string | null;
  season: number | null;
  number: number | null;
  airdate: string | null;
  airtime: string | null;
  airstamp: string | null;
  runtime: number | null;
}
interface Settings {
  auto_add_to_watchlist: number;
  watchlist_reminder_enabled: number;
  watchlist_reminder_minutes: number;
  watchlist_autoswitch_enabled: number;
  watchlist_autoswitch_seconds: number;
}
type Show = Settings & { tvmaze_id: number; show_name: string; channel_id: string | null };

/** Gets the episodes of a show and keeps them. */
async function sync(id: number): Promise<Episode[]> {
  const episodes = await get<Episode[]>(`/shows/${id}/episodes`);
  await change('DELETE FROM tv_episodes WHERE tvmaze_id = ?', [id]);
  if (episodes.length) {
    await dbCall('bulk_insert', {
      request: {
        table: 'tv_episodes', primaryKey: 'tvmaze_episode_id', operation: 'replace',
        columns: ['tvmaze_episode_id', 'tvmaze_id', 'season', 'episode', 'episode_name', 'airdate', 'airtime', 'airstamp', 'runtime'],
        rows: episodes.map((e) => [e.id, id, e.season, e.number, e.name, e.airdate, e.airtime, e.airstamp, e.runtime]),
      },
    });
  }
  await change("UPDATE tv_favorites SET last_synced = datetime('now') WHERE tvmaze_id = ?", [id]);
  return episodes;
}
const withFlags = <T extends Settings>(s: T) => ({ ...s, auto_add_to_watchlist: Boolean(s.auto_add_to_watchlist), watchlist_reminder_enabled: Boolean(s.watchlist_reminder_enabled), watchlist_autoswitch_enabled: Boolean(s.watchlist_autoswitch_enabled) });

/** The episodes that are still to come, as the watchlist wants them. */
const upcoming = (show: Show, episodes: Episode[]) =>
  episodes
    .filter((e) => e.airdate && Date.parse(e.airdate) > Date.now())
    .map((e) => ({
      tvmaze_id: show.tvmaze_id, episode_id: e.id, show_name: show.show_name, episode_name: e.name, season: e.season, episode: e.number, airdate: e.airdate, airtime: e.airtime, airstamp: e.airstamp, runtime: e.runtime,
      channel_id: show.channel_id, reminder_enabled: Boolean(show.watchlist_reminder_enabled), reminder_minutes: show.watchlist_reminder_minutes, autoswitch_enabled: Boolean(show.watchlist_autoswitch_enabled), autoswitch_seconds: show.watchlist_autoswitch_seconds,
    }));

export const calendarCommands: Record<string, (a: any) => unknown> = {
  search_tvmaze: ({ query }) => get(`/search/shows?q=${encodeURIComponent(query)}`),
  add_tv_favorite: async (a) => {
    await change('INSERT OR IGNORE INTO tv_favorites (tvmaze_id, show_name, show_image, channel_name, channel_id, status) VALUES (?, ?, ?, ?, ?, ?)', [a.tvmazeId, a.showName, a.showImage ?? null, a.channelName ?? null, a.channelId ?? null, a.status ?? null]);
    await sync(a.tvmazeId);
  },
  remove_tv_favorite: async ({ tvmazeId }) => {
    await change('DELETE FROM tv_episodes WHERE tvmaze_id = ?', [tvmazeId]);
    await change('DELETE FROM tv_favorites WHERE tvmaze_id = ?', [tvmazeId]);
  },
  get_tracked_shows: async () => (await select<Show>('SELECT * FROM tv_favorites ORDER BY show_name')).map(withFlags),
  get_calendar_episodes: ({ month }) =>
    select(`SELECT e.tvmaze_episode_id, e.airdate, e.airtime, e.airstamp, e.episode_name, e.season, e.episode, f.show_name, f.channel_name, f.show_image
      FROM tv_episodes e JOIN tv_favorites f ON f.tvmaze_id = e.tvmaze_id WHERE e.airdate LIKE ? ORDER BY e.airdate, e.airtime`, [`${month}%`]),
  sync_tvmaze_shows: async () => {
    const shows = await select<Show>("SELECT * FROM tv_favorites WHERE status = 'Running'");
    const add = [];
    let synced = 0;
    for (const show of shows) {
      const episodes = await sync(show.tvmaze_id).catch(() => null);
      if (!episodes) continue;
      synced++;
      if (show.auto_add_to_watchlist) add.push(...upcoming(show, episodes));
    }
    return { synced_count: synced, watchlist_added_count: add.length, episodes_to_add: add };
  },
  add_show_episodes_to_watchlist: async ({ tvmazeId }) => {
    const [show] = await select<Show>('SELECT * FROM tv_favorites WHERE tvmaze_id = ?', [tvmazeId]);
    return show ? upcoming(show, await sync(tvmazeId)) : [];
  },
  clear_show_watchlist_tracking: () => 0,
  get_show_details_with_episodes: async ({ tvmazeId }) => {
    const [d, episodes] = await Promise.all([get<Record<string, unknown>>(`/shows/${tvmazeId}`), get<Episode[]>(`/shows/${tvmazeId}/episodes`)]);
    return { details: { ...d, web_channel: d.webChannel, average_runtime: d.averageRuntime, official_site: d.officialSite }, episodes };
  },
  set_show_channel: async ({ tvmazeId, channelId }) => {
    const [channel] = channelId ? await select<{ name: string }>('SELECT name FROM channels WHERE stream_id = ?', [channelId]) : [];
    await change('UPDATE tv_favorites SET channel_id = ?, channel_name = ? WHERE tvmaze_id = ?', [channelId, channel?.name ?? null, tvmazeId]);
  },
  update_show_watchlist_settings: (a) =>
    change('UPDATE tv_favorites SET auto_add_to_watchlist = ?, watchlist_reminder_enabled = ?, watchlist_reminder_minutes = ?, watchlist_autoswitch_enabled = ?, watchlist_autoswitch_seconds = ? WHERE tvmaze_id = ?', [
      Number(a.autoAddToWatchlist), Number(a.watchlistReminderEnabled), a.watchlistReminderMinutes, Number(a.watchlistAutoswitchEnabled), a.watchlistAutoswitchSeconds, a.tvmazeId,
    ]),
  get_show_watchlist_settings: async ({ tvmazeId }) => {
    const [show] = await select<Show>('SELECT * FROM tv_favorites WHERE tvmaze_id = ?', [tvmazeId]);
    return withFlags(show ?? { auto_add_to_watchlist: 0, watchlist_reminder_enabled: 1, watchlist_reminder_minutes: 5, watchlist_autoswitch_enabled: 0, watchlist_autoswitch_seconds: 30 });
  },
  get_episode_details: ({ tvmazeEpisodeId }) => get(`/episodes/${tvmazeEpisodeId}`),
};
