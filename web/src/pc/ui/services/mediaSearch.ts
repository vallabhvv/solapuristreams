/**
 * Queries behind the top bar master search and the Catch-up page.
 *
 * Every query only returns what the user can also reach by browsing: enabled playlists,
 * enabled categories (or channels the user added to an own playlist), enabled channels.
 */
import { invoke } from '@tauri-apps/api/core';
import { db, type StoredChannel, type StoredMovie, type StoredProgram, type StoredSeries } from '../db';
import { decompressEpgDescription } from '../utils/compression';
import { buildSearchQueryClauses, getSearchVariants } from '../utils/searchNormalization';

export type ProgramHit = StoredProgram & { channel: StoredChannel };

type Select = <T>(sql: string, params: unknown[]) => Promise<T[]>;

const select: Select = async (sql, params) => (await (db as any).dbPromise).select(sql, params);

const isOn = (column: string) => `(${column} IS NULL OR ${column} NOT IN (0, '0', 'false'))`;
const jsonIds = (column: string) => `json_each(CASE WHEN json_valid(${column}) THEN ${column} ELSE '[]' END)`;

/** One parameter: the enabled playlist ids as JSON. */
const CHANNEL_VISIBLE = `
  c.source_id IN (SELECT value FROM json_each(?))
  AND ${isOn('c.enabled')}
  AND (
    EXISTS (
      SELECT 1 FROM ${jsonIds('c.category_ids')} j
      WHERE EXISTS (SELECT 1 FROM categories k WHERE k.category_id = j.value AND ${isOn('k.enabled')})
         OR EXISTS (SELECT 1 FROM playlist_category_links l WHERE l.category_id = j.value AND l.source_id != 'custom')
    )
    OR EXISTS (SELECT 1 FROM playlist_individual_channels i WHERE i.stream_id = c.stream_id)
  )`;

/** 7 days, or less when the provider says it keeps less (see archiveHours in catchup.ts). */
const ARCHIVE_START = `strftime('%Y-%m-%dT%H:%M:%SZ', 'now',
  '-' || MIN(168, COALESCE(NULLIF(c.tv_archive_duration, 0), NULLIF(c.catchup_days, 0) * 24, 168)) || ' hours')`;

const PROGRAM_TEXT = `(p.title || ' ' || COALESCE(p.subtitle, ''))`;

/** Titles that start with the typed text first, then A-Z. */
const byRelevance = (column: string) => `ORDER BY (${column} LIKE ?) DESC, ${column} COLLATE NOCASE`;

type TitleKind = 'channels' | 'movies' | 'series';
const TITLE_TABLES = {
  channels: { table: 'channels', id: 'stream_id' },
  movies: { table: 'vodMovies', id: 'stream_id' },
  series: { table: 'vodSeries', id: 'series_id' },
} as const;

const vodVisible = (table: 'vodMovies' | 'vodSeries') => {
  // Series can carry their category outside category_ids as well.
  const more = table === 'vodSeries' ? ['m.category_id', 'm._stalker_category'] : [];
  const noCategory = [`NOT EXISTS (SELECT 1 FROM ${jsonIds('m.category_ids')})`, ...more.map((c) => `${c} IS NULL`)].join(' AND ');
  const inCategory = [`k.category_id IN (SELECT value FROM ${jsonIds('m.category_ids')})`, ...more.map((c) => `k.category_id = ${c}`)].join(' OR ');
  return `m.source_id IN (SELECT value FROM json_each(?))
         AND ((${noCategory}) OR EXISTS (SELECT 1 FROM vodCategories k WHERE ${isOn('k.enabled')} AND (${inCategory})))`;
};

/** Id and title of everything the user can see, A-Z: what title_search.rs keeps in memory. One parameter, see above. */
export const titleListSql = (kind: TitleKind) =>
  kind === 'channels'
    ? `SELECT c.stream_id, c.name FROM channels c WHERE ${CHANNEL_VISIBLE} ORDER BY c.name COLLATE NOCASE`
    : `SELECT m.${TITLE_TABLES[kind].id}, CASE WHEN COALESCE(m.title, '') IN ('', m.name) THEN m.name ELSE m.title || ' ' || m.name END
       FROM ${TITLE_TABLES[kind].table} m WHERE ${vodVisible(TITLE_TABLES[kind].table as 'vodMovies' | 'vodSeries')}
       ORDER BY COALESCE(NULLIF(m.title, ''), m.name) COLLATE NOCASE`;

/** Reads all titles into memory; call when the search opens. `clearTitles` gives the memory back. */
export async function loadTitles(sourceIds: string[]) {
  const params = [JSON.stringify(sourceIds)];
  await Promise.all(
    (Object.keys(TITLE_TABLES) as TitleKind[]).map((kind) => invoke('title_search_load', { kind, sql: titleListSql(kind), params }))
  );
}
export const clearTitles = () => invoke('title_search_clear');

/** The best titles for what was typed, also with typing mistakes. `null` while the titles are not loaded. */
export async function searchTitles<T>(kind: TitleKind, query: string, limit: number, run: Select = select): Promise<T[] | null> {
  const words = query.trim().split(/\s+/).map(getSearchVariants);
  const ids = await invoke<string[] | null>('title_search', { kind, query, words, limit });
  if (!ids) return null;
  const { table, id } = TITLE_TABLES[kind];
  const rows = await run<T>(`SELECT * FROM ${table} WHERE ${id} IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)]);
  const place = new Map(ids.map((value, i) => [value, i]));
  return rows.sort((a, b) => place.get((a as any)[id])! - place.get((b as any)[id])!);
}

export async function searchChannels(query: string, sourceIds: string[], limit: number, run: Select = select) {
  const words = buildSearchQueryClauses('c.name', query);
  return run<StoredChannel>(
    `SELECT c.* FROM channels c WHERE (${words.sql}) AND ${CHANNEL_VISIBLE} ${byRelevance('c.name')} LIMIT ?`,
    [...words.params, JSON.stringify(sourceIds), `${query.trim()}%`, limit]
  );
}

async function searchVod<T>(table: 'vodMovies' | 'vodSeries', query: string, sourceIds: string[], limit: number, run: Select) {
  const id = table === 'vodMovies' ? 'stream_id' : 'series_id';
  const words = buildSearchQueryClauses(`(COALESCE(m.name, '') || ' ' || COALESCE(m.title, ''))`, query);
  const order = byRelevance(`COALESCE(NULLIF(m.title, ''), m.name)`);
  const start = `${query.trim()}%`;
  // Ids first: sorting whole rows is slow when a short word matches 100,000 titles.
  return run<T>(
    `SELECT * FROM ${table} m WHERE m.${id} IN (
       SELECT m.${id} FROM ${table} m
       WHERE (${words.sql})
         AND ${vodVisible(table)}
       ${order} LIMIT ?
     ) ${order}`,
    [...words.params, JSON.stringify(sourceIds), start, limit, start]
  );
}

export const searchMovies = (query: string, sourceIds: string[], limit: number, run: Select = select) =>
  searchVod<StoredMovie>('vodMovies', query, sourceIds, limit, run);

export const searchSeries = (query: string, sourceIds: string[], limit: number, run: Select = select) =>
  searchVod<StoredSeries>('vodSeries', query, sourceIds, limit, run);

async function withChannels(programs: StoredProgram[], run: Select): Promise<ProgramHit[]> {
  if (programs.length === 0) return [];
  const channels = await run<StoredChannel>(
    'SELECT * FROM channels WHERE stream_id IN (SELECT value FROM json_each(?))',
    [JSON.stringify([...new Set(programs.map((p) => p.stream_id))])]
  );
  const byId = new Map(channels.map((c) => [c.stream_id, c]));
  return programs.flatMap((p) => {
    const channel = byId.get(p.stream_id);
    return channel ? [{ ...readable(p), channel }] : [];
  });
}

const readable = (p: StoredProgram): StoredProgram => ({
  ...p,
  description: decompressEpgDescription(p.description) ?? p.description,
});

/** Shows on now or later, soonest first. */
export async function searchGuide(query: string, sourceIds: string[], limit: number, run: Select = select) {
  const words = buildSearchQueryClauses(PROGRAM_TEXT, query);
  const rows = await run<StoredProgram>(
    `SELECT p.* FROM programs_effective p JOIN channels c ON c.stream_id = p.stream_id
     WHERE (${words.sql}) AND p.end > ? AND ${CHANNEL_VISIBLE}
     ORDER BY p.start LIMIT ?`,
    [...words.params, new Date().toISOString(), JSON.stringify(sourceIds), limit]
  );
  return withChannels(rows, run);
}

/** Shows that ended and are still in their channel's archive, newest first. */
export async function searchCatchup(query: string, sourceIds: string[], limit: number, run: Select = select) {
  const words = buildSearchQueryClauses(PROGRAM_TEXT, query);
  const rows = await run<StoredProgram>(
    `SELECT p.* FROM channels c JOIN programs_effective p ON p.stream_id = c.stream_id
     WHERE c.tv_archive = 1 AND (${words.sql}) AND p.end <= ? AND p.start >= ${ARCHIVE_START} AND ${CHANNEL_VISIBLE}
     ORDER BY p.start DESC LIMIT ?`,
    [...words.params, new Date().toISOString(), JSON.stringify(sourceIds), limit]
  );
  return withChannels(rows, run);
}

/** Every channel with an archive, A-Z. */
export async function listCatchupChannels(sourceIds: string[], run: Select = select) {
  return run<StoredChannel>(
    `SELECT c.* FROM channels c WHERE c.tv_archive = 1 AND ${CHANNEL_VISIBLE} ORDER BY c.name COLLATE NOCASE`,
    [JSON.stringify(sourceIds)]
  );
}

/** Shows of one channel in the TV guide that can still be watched, newest first. */
export async function listPastPrograms(streamId: string, run: Select = select) {
  const rows = await run<StoredProgram>(
    `SELECT p.* FROM channels c JOIN programs_effective p ON p.stream_id = c.stream_id
     WHERE c.stream_id = ? AND p.end <= ? AND p.start >= ${ARCHIVE_START}
     ORDER BY p.start DESC`,
    [streamId, new Date().toISOString()]
  );
  return rows.map(readable);
}

/** Catch-up channels the TV guide has no past shows for. */
export async function channelsWithoutPastGuide(run: Select = select) {
  const rows = await run<{ stream_id: string }>(
    `SELECT c.stream_id FROM channels c WHERE c.tv_archive = 1
       AND NOT EXISTS (SELECT 1 FROM programs p WHERE p.stream_id = c.stream_id AND p.end <= ?)`,
    [new Date().toISOString()]
  );
  return rows.map((r) => r.stream_id);
}
