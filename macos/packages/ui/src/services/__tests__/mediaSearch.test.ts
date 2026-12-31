/** The master search and Catch-up queries, run against a real SQLite. */
import { describe, expect, it } from 'vitest';
import {
  channelsWithoutPastGuide,
  listCatchupChannels,
  listPastPrograms,
  searchCatchup,
  searchChannels,
  searchGuide,
  searchMovies,
  searchSeries,
  titleListSql,
} from '../mediaSearch';

// `node:sqlite` needs Node 22.5+. Skipped rather than failed where it isn't available.
let DatabaseSync: (new (path: string) => any) | null = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  DatabaseSync = null;
}
const suite = DatabaseSync ? describe : describe.skip;

const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

function open() {
  const db = new DatabaseSync!(':memory:');
  db.exec(`
    CREATE TABLE channels (stream_id TEXT PRIMARY KEY, source_id TEXT, name TEXT, category_ids TEXT, enabled,
      tv_archive INTEGER, tv_archive_duration INTEGER, catchup_days INTEGER);
    CREATE TABLE categories (category_id TEXT PRIMARY KEY, enabled);
    CREATE TABLE playlist_category_links (category_id TEXT, source_id TEXT);
    CREATE TABLE playlist_individual_channels (stream_id TEXT);
    CREATE TABLE vodCategories (category_id TEXT PRIMARY KEY, enabled);
    CREATE TABLE vodMovies (stream_id TEXT PRIMARY KEY, source_id TEXT, name TEXT, title TEXT, category_ids TEXT);
    CREATE TABLE vodSeries (series_id TEXT PRIMARY KEY, source_id TEXT, name TEXT, title TEXT, category_ids TEXT,
      category_id TEXT, _stalker_category TEXT);
    CREATE VIEW programs AS SELECT * FROM programs_effective;
    CREATE TABLE programs_effective (id TEXT, stream_id TEXT, title TEXT, subtitle TEXT, description TEXT, start TEXT, end TEXT);

    INSERT INTO categories VALUES ('on', 1), ('off', 0);
    INSERT INTO vodCategories VALUES ('von', NULL), ('voff', 0);
    INSERT INTO playlist_individual_channels VALUES ('mine');
    INSERT INTO channels VALUES
      ('news',   'A', 'City News',      '["on"]',  1, 1, NULL, NULL),
      ('newsb',  'B', 'News 24',        '["on"]',  1, 1, 24, NULL),
      ('hidden', 'A', 'News Hidden',    '["off"]', 1, 1, NULL, NULL),
      ('mine',   'A', 'News Picked',    '["off"]', 1, 0, NULL, NULL),
      ('gone',   'A', 'News Disabled',  '["on"]',  0, 1, NULL, NULL),
      ('other',  'X', 'News Elsewhere', '["on"]',  1, 1, NULL, NULL);
    INSERT INTO vodMovies VALUES
      ('m1', 'A', 'EN - Spider Man', 'Spider Man', '["von"]'),
      ('m2', 'B', 'Along Came a Spider', NULL, '[]'),
      ('m3', 'A', 'Spider Hidden', NULL, '["voff"]'),
      ('m4', 'X', 'Spider Elsewhere', NULL, '["von"]');
    INSERT INTO vodSeries VALUES
      ('s1', 'A', 'Spider Noir', NULL, NULL, 'von', NULL),
      ('s2', 'A', 'Spider Hidden', NULL, NULL, 'voff', NULL);
  `);
  const add = db.prepare('INSERT INTO programs_effective VALUES (?,?,?,?,?,?,?)');
  const show = (id: string, channel: string, title: string, from: number, to: number) => add.run(id, channel, title, null, '', at(from), at(to));
  show('now', 'news', 'Morning Report', -1, 1);
  show('later', 'news', 'Evening Report', 5, 6);
  show('past', 'news', 'Night Report', -30, -29);
  show('pastb', 'newsb', 'Short Report', -3, -2);
  show('expired', 'newsb', 'Old Report', -30, -29); // newsb keeps 24 hours only
  show('ancient', 'news', 'Ancient Report', -200, -199); // older than the usual 7 days
  show('hiddenp', 'hidden', 'Hidden Report', -3, -2);
  return async <T,>(sql: string, params: unknown[]) => db.prepare(sql).all(...params) as T[];
}

suite('media search', () => {
  const both = ['A', 'B'];
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  it('finds channels the user can browse to, best match first', async () => {
    const rows = await searchChannels('news', both, 10, open());
    expect(rows.map((c) => c.stream_id)).toEqual(['newsb', 'mine', 'news']);
    expect(await searchChannels('news', ['B'], 10, open())).toHaveLength(1);
    expect(await searchChannels('news city', both, 10, open())).toHaveLength(1);
    expect(await searchChannels('news', both, 2, open())).toHaveLength(2);
  });

  it('finds movies and series in every enabled playlist, without hidden categories', async () => {
    expect((await searchMovies('spider', both, 10, open())).map((m) => m.stream_id)).toEqual(['m1', 'm2']);
    expect((await searchSeries('spider', both, 10, open())).map((s) => s.series_id)).toEqual(['s1']);
  });

  it('separates shows on now or later from shows to catch up', async () => {
    const guide = await searchGuide('report', both, 10, open());
    expect(ids(guide)).toEqual(['now', 'later']);
    expect(guide[0].channel.name).toBe('City News');
    expect(ids(await searchCatchup('report', both, 10, open()))).toEqual(['pastb', 'past']);
  });

  it('lists catch-up channels and what is still in their archive', async () => {
    expect((await listCatchupChannels(both, open())).map((c) => c.stream_id)).toEqual(['news', 'newsb']);
    expect(ids(await listPastPrograms('news', open()))).toEqual(['past']);
    expect(ids(await listPastPrograms('newsb', open()))).toEqual(['pastb']);
    expect(await channelsWithoutPastGuide(open())).toEqual(['gone', 'other']);
  });

  it('reads the same titles into memory as the database search finds', async () => {
    const list = async (kind: 'channels' | 'movies' | 'series') =>
      (await open()(titleListSql(kind), [JSON.stringify(both)])).map((row) => Object.values(row as object));
    expect((await list('channels')).map(([id]) => id)).toEqual(['news', 'newsb', 'mine']);
    expect(await list('movies')).toEqual([['m2', 'Along Came a Spider'], ['m1', 'Spider Man EN - Spider Man']]);
    expect((await list('series')).map(([id]) => id)).toEqual(['s1']);
  });

  it('treats quotes and wildcards in the search as plain text', async () => {
    expect(await searchMovies(`'); DROP TABLE vodMovies; --`, both, 10, open())).toEqual([]);
  });
});
