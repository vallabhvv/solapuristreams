// The Windows app keeps everything in SQLite through Rust. Here the same database runs in the browser, in a worker, so
// large playlists do not freeze the page. On https it is saved in the browser's private file area (OPFS). That does not exist
// on http pages, where most providers need this website to be: there it lives in memory and is copied to IndexedDB.
import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { openDirect } from '../../net';
import { FEW, TitleIndex } from '../../titleSearch';
import { splitEpgUrls } from '../local-adapter/m3u-parser';
import { cyrillicToLatin, latinToCyrillic } from '../ui/utils/searchNormalization';
import { buildLookup, readGuide, XmltvReader, type ChannelMapping, type EpgOutcome } from './epg';

type Row = Record<string, unknown>;
type Bindable = string | number | null | bigint | Uint8Array;

const MAIN_DB = 'solapuristreams';

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let sqlite3: Sqlite3Static;
/** The database, its write-ahead log and a journal. Every file made ahead costs time at the very first start. */
const FILES_PER_DATABASE = 3;

let openFile: ((name: string) => Promise<Database>) | null = null;
const databases = new Map<string, Promise<Database>>();

/** Only one tab can have the database open. It is held until this worker ends; false when another tab keeps it. */
function takeDatabase(): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    const giveUp = new AbortController();
    const timer = setTimeout(() => giveUp.abort(), 5000);
    navigator.locks
      .request('solapuri-database', { signal: giveUp.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        return new Promise(() => {});
      })
      .catch(() => resolve(false));
  });
}

/** Missing in the package's types: a failed first try may be repeated. */
const RETRY = { forceReinitIfPreviouslyFailed: true };

const ready = (async () => {
  sqlite3 = await sqlite3InitModule();
  if (!navigator.storage?.getDirectory) return;
  if (!(await takeDatabase())) throw new Error('DATABASE_IN_USE');
  for (let attempt = 0; ; attempt++) {
    try {
      const pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'solapuri', initialCapacity: FILES_PER_DATABASE, ...RETRY });
      openFile = async (name) => {
        await pool.reserveMinimumCapacity(databases.size * FILES_PER_DATABASE);
        const db = new pool.OpfsSAHPoolDb(`/${name}.db`);
        // Write-ahead logging, like the Windows app: without it every small change waits for the disk. In the browser it
        // needs the exclusive lock, which this page has anyway.
        db.exec('PRAGMA locking_mode = exclusive; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
        return db;
      };
      return;
    } catch (err) {
      // The files of the page before this one (a reload) can stay locked for a moment.
      const locked = err instanceof Error && err.name === 'NoModificationAllowedError';
      if (locked && attempt < 20) await pause(300);
      else if (locked) throw new Error('DATABASE_IN_USE');
      else return console.warn('[DB] file storage is not available', err); // private windows
    }
  }
})();

// ---- Copy in IndexedDB (only without OPFS) --------------------------------------------------------------------------

const PIECE = 256 * 1024;
/** Who wrote the copy last. The tab opened last owns it; an older tab finds out at its next save and stops. */
const me = `${Date.now()}-${Math.random()}`;
interface CopyInfo {
  owner: string;
  length: number;
}
const pieceKey = (name: string, i: number): string => `${name}/${String(i).padStart(6, '0')}`;
const piecesOf = (name: string, from = 0): IDBKeyRange => IDBKeyRange.bound(pieceKey(name, from), `${name}/~`);

let copyStore: Promise<IDBDatabase> | null = null;
function copies(): Promise<IDBDatabase> {
  copyStore ??= new Promise((resolve, reject) => {
    const open = indexedDB.open('solapuri_pc_database', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('pieces');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  return copyStore;
}

const answer = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));
const finished = (t: IDBTransaction): Promise<void> => new Promise((res, rej) => ((t.oncomplete = () => res()), (t.onabort = () => rej(t.error))));

/** Two mixed 32-bit sums: enough to see that a piece changed. */
function sum(bytes: Uint8Array): number {
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2);
  let h1 = 0x9e3779b9;
  let h2 = 0x85ebca6b;
  for (let i = 0; i < words.length; i++) {
    h1 = Math.imul(h1 ^ words[i], 0x01000193);
    h2 = Math.imul(h2 ^ words[i], 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  return (h1 >>> 0) * 0x200000 + (h2 >>> 11);
}

/** What the saved pieces look like, per database. */
const savedSums = new Map<string, number[]>();

async function loadCopy(name: string): Promise<Uint8Array | null> {
  const t = (await copies()).transaction('pieces', 'readwrite');
  const done = finished(t);
  const store = t.objectStore('pieces');
  const info = await answer<CopyInfo | undefined>(store.get(name));
  store.put({ owner: me, length: info?.length ?? 0 }, name);
  const pieces = await answer<Uint8Array[]>(store.getAll(piecesOf(name)));
  await done;
  if (!info?.length) return null;
  const all = new Uint8Array(info.length);
  pieces.forEach((p, i) => all.set(p, i * PIECE));
  savedSums.set(name, pieces.map(sum));
  return all;
}

async function saveCopy(name: string, bytes: Uint8Array): Promise<void> {
  const before = savedSums.get(name) ?? [];
  const now: number[] = [];
  const t = (await copies()).transaction('pieces', 'readwrite');
  const done = finished(t);
  const store = t.objectStore('pieces');
  const info = await answer<CopyInfo | undefined>(store.get(name));
  if (info && info.owner !== me) {
    t.abort();
    await done.catch(() => {});
    throw new Error('DATABASE_IN_USE');
  }
  for (let i = 0; i * PIECE < bytes.length; i++) {
    const piece = bytes.subarray(i * PIECE, (i + 1) * PIECE);
    now.push(sum(piece));
    if (now[i] !== before[i]) store.put(piece.slice(), pieceKey(name, i));
  }
  store.delete(piecesOf(name, now.length));
  store.put({ owner: me, length: bytes.length }, name);
  await done;
  savedSums.set(name, now);
}

const waitingCopies = new Set<string>();
let copyPause = 1000;

function scheduleCopy(name: string, db: Database): void {
  if (openFile || waitingCopies.has(name)) return;
  waitingCopies.add(name);
  self.setTimeout(async () => {
    const started = Date.now();
    try {
      const bytes = sqlite3.capi.sqlite3_js_db_export(db);
      // From here on a new change needs a new copy.
      waitingCopies.delete(name);
      await saveCopy(name, bytes);
    } catch (err) {
      waitingCopies.delete(name);
      if (err instanceof Error && err.message === 'DATABASE_IN_USE') self.postMessage({ id: 0, error: err.message });
      else console.warn('[DB] copy failed', err);
    }
    // A large database takes longer to copy, so it is copied less often.
    copyPause = Math.max(1000, (Date.now() - started) * 8);
  }, copyPause);
}

async function openDatabase(name: string): Promise<Database> {
  await ready;
  if (openFile) return openFile(name);
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  const saved = await loadCopy(name).catch((err: unknown) => (console.warn('[DB] no copy', err), null));
  if (saved) {
    const p = sqlite3.wasm.allocFromTypedArray(saved);
    db.checkRc(
      sqlite3.capi.sqlite3_deserialize(
        db.pointer!, 'main', p, saved.length, saved.length,
        sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
      ),
    );
  }
  return db;
}

function database(name: string): Promise<Database> {
  let db = databases.get(name);
  if (!db) {
    db = openDatabase(name);
    databases.set(name, db);
    db.catch(() => databases.delete(name));
  }
  return db;
}

// ---- Statements ------------------------------------------------------------------------------------------------------

function toSql(v: unknown): Bindable {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' || typeof v === 'bigint' || v instanceof Uint8Array) return v;
  if (v instanceof Date) return v.toISOString();
  return JSON.stringify(v);
}

// Missing in the package's types.
const parameterName = (stmt: number, i: number): string | null =>
  (sqlite3.capi as unknown as { sqlite3_bind_parameter_name: (s: number, n: number) => string | null }).sqlite3_bind_parameter_name(stmt, i);

/** `$3` and `?3` mean the third value wherever they stand; a plain `?` takes the next one. */
function run(db: Database, sql: string, values: unknown[] = []): Row[] {
  const rows: Row[] = [];
  const stmt = db.prepare(sql);
  try {
    let next = 0;
    for (let i = 1; i <= stmt.parameterCount; i++) {
      const name = parameterName(stmt.pointer!, i);
      const n = name ? Number(name.slice(1)) : NaN;
      stmt.bind(i, toSql(values[Number.isInteger(n) ? n - 1 : next++]));
    }
    while (stmt.step()) {
      const row = stmt.get({}) as Row;
      for (const k in row) if (typeof row[k] === 'bigint') row[k] = Number(row[k]);
      rows.push(row);
    }
  } finally {
    stmt.finalize();
  }
  return rows;
}

function transaction<T>(db: Database, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const quote = (name: string): string => {
  if (!/^\w+$/.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return `"${name}"`;
};

interface Upsert {
  table: string;
  key: string;
  columns: string[];
  /** Columns where a missing new value keeps what is saved. */
  keepWhenMissing?: string[];
  /** Columns where what is saved wins (the user's own changes). */
  keepSaved?: string[];
}

function writeRows(db: Database, u: Upsert, rows: unknown[][], onConflict: 'update' | 'ignore' = 'update'): void {
  const table = quote(u.table);
  const set = u.columns
    .filter((c) => c !== u.key)
    .map((c) => {
      const q = quote(c);
      if (u.keepWhenMissing?.includes(c)) return `${q} = COALESCE(excluded.${q}, ${table}.${q})`;
      if (u.keepSaved?.includes(c)) return `${q} = COALESCE(${table}.${q}, excluded.${q})`;
      return `${q} = excluded.${q}`;
    });
  const update = onConflict === 'update' && set.length > 0;
  const stmt = db.prepare(
    `INSERT ${update ? '' : 'OR IGNORE '}INTO ${table} (${u.columns.map(quote).join(', ')}) VALUES (${u.columns.map(() => '?').join(', ')})` +
      (update ? ` ON CONFLICT(${quote(u.key)}) DO UPDATE SET ${set.join(', ')}` : ''),
  );
  try {
    for (const row of rows) stmt.bind(row.map(toSql)).stepReset();
  } finally {
    stmt.finalize();
  }
}

const UPSERTS: Record<string, Upsert & { rename?: Record<string, string> }> = {
  channels: {
    table: 'channels',
    key: 'stream_id',
    columns: [
      'stream_id', 'source_id', 'category_ids', 'name', 'channel_num', 'is_favorite', 'enabled', 'stream_type', 'stream_icon',
      'epg_channel_id', 'added', 'custom_sid', 'tv_archive', 'direct_source', 'direct_url', 'xmltv_id', 'series_no', 'live',
      'provider_order', 'is_adult', 'xtream_stream_id', 'tv_archive_duration', 'catchup_type', 'catchup_source', 'catchup_days',
    ],
    keepWhenMissing: ['is_favorite', 'enabled'],
  },
  categories: {
    table: 'categories',
    key: 'category_id',
    columns: ['category_id', 'source_id', 'category_name', 'parent_id', 'enabled', 'display_order', 'channel_count', 'filter_words', 'folder_id'],
    keepSaved: ['enabled', 'display_order', 'filter_words', 'folder_id'],
  },
  movies: {
    table: 'vodMovies',
    key: 'stream_id',
    columns: [
      'stream_id', 'source_id', 'category_ids', 'name', 'tmdb_id', 'imdb_id', 'added', 'backdrop_path', 'popularity', 'match_attempted',
      'container_extension', 'rating', 'director', 'year', 'cast', 'plot', 'genre', 'duration_secs', 'duration', 'stream_icon',
      'direct_url', 'release_date', 'title',
    ],
    keepWhenMissing: ['tmdb_id', 'imdb_id', 'backdrop_path', 'popularity', 'match_attempted'],
  },
  series: {
    table: 'vodSeries',
    key: 'series_id',
    columns: [
      'series_id', 'source_id', 'category_ids', 'name', 'tmdb_id', 'imdb_id', 'added', 'backdrop_path', 'popularity', 'match_attempted',
      '_stalker_category', 'cover', 'plot', 'cast', 'director', 'genre', 'releaseDate', 'rating', 'youtube_trailer', 'episode_run_time',
      'title', 'last_modified', 'year', 'stream_type', 'stream_icon', 'direct_url', 'rating_5based', 'category_id', '_stalker_raw_id',
    ],
    keepWhenMissing: ['tmdb_id', 'imdb_id', 'backdrop_path', 'popularity', 'match_attempted'],
    rename: { releaseDate: 'release_date' },
  },
  metadata: {
    table: 'channelMetadata',
    key: 'stream_id',
    columns: [
      'stream_id', 'source_id', 'resolution_width', 'resolution_height', 'fps', 'audio_channels', 'quality_label', 'video_bitrate_kbps',
      'audio_bitrate_kbps', 'bitrate_kbps', 'last_updated',
    ],
    keepWhenMissing: [
      'resolution_width', 'resolution_height', 'fps', 'audio_channels', 'quality_label', 'video_bitrate_kbps', 'audio_bitrate_kbps', 'bitrate_kbps',
    ],
  },
};

const written = (count: number, deleted = 0) => ({ inserted: count, updated: 0, deleted, duration_ms: 0 });

function upsert(db: Database, kind: string, items: Row[]) {
  const u = UPSERTS[kind];
  transaction(db, () => {
    writeRows(db, u, items.map((it) => u.columns.map((c) => it[u.rename?.[c] ?? c])));
    if (kind !== 'channels') return;
    for (const source of new Set(items.map((it) => it.source_id).filter(Boolean))) {
      run(db, 'DELETE FROM channel_categories WHERE source_id = ?', [source]);
      run(
        db,
        `INSERT OR IGNORE INTO channel_categories (stream_id, source_id, category_id)
         SELECT stream_id, source_id, value FROM channels, json_each(channels.category_ids) WHERE source_id = ?`,
        [source],
      );
    }
  });
  return written(items.length);
}

function deleteRows(db: Database, tables: Array<[string, string]>, ids: string[]): number {
  return transaction(db, () => {
    let deleted = 0;
    tables.forEach(([table, key], n) => {
      const stmt = db.prepare(`DELETE FROM ${quote(table)} WHERE ${quote(key)} = ?`);
      try {
        for (const id of ids) {
          stmt.bind([id]).stepReset();
          if (n === 0) deleted += db.changes();
        }
      } finally {
        stmt.finalize();
      }
    });
    return deleted;
  });
}

const META = [
  'epg_url', 'last_synced', 'vod_last_synced', 'channel_count', 'category_count', 'vod_movie_count', 'vod_series_count', 'expiry_date',
  'active_cons', 'max_connections', 'error', 'epg_timeshift_hours',
];

// ---- TV guide --------------------------------------------------------------------------------------------------------

/** A channel locked to another guide keeps its programmes (epg_streaming.rs PIN_AWARE_SOURCE_PROGRAMS_WIPE). */
const WIPE_SOURCE = `DELETE FROM programs WHERE source_id = ?1 AND (
  stream_id NOT IN (SELECT stream_id FROM epg_channel_overrides
    WHERE epg_source_id IS NOT NULL AND TRIM(epg_source_id) != '' AND epg_source_id != ?1)
  OR COALESCE(end, '') < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day'))`;

const PROGRAMS: Upsert = {
  table: 'programs',
  key: 'id',
  columns: ['id', 'stream_id', 'title', 'subtitle', 'description', 'start', 'end', 'source_id'],
};

interface GuideSource {
  sourceId: string;
  advancedEpgMatching?: boolean;
  clearExisting?: boolean;
  channelMappings?: ChannelMapping[];
}

/** Channels of a playlist that this guide may fill: not covered yet, or locked to it. */
function neededMappings(db: Database, sourceId: string, feedRef: string | null, deadFeeds: string[]): ChannelMapping[] {
  const overrides = new Map(run(db, 'SELECT stream_id, epg_channel_id, epg_source_id, match_by_alias FROM epg_channel_overrides').map((r) => [r.stream_id, r]));
  const now = new Date().toISOString();
  const covered = new Set(
    run(db, 'SELECT stream_id FROM programs WHERE source_id = ? GROUP BY stream_id HAVING MAX(end) >= ?', [sourceId, now]).map((r) => r.stream_id),
  );
  const out: ChannelMapping[] = [];
  for (const ch of run(db, 'SELECT stream_id, epg_channel_id, name, alias FROM channels WHERE source_id = ?', [sourceId])) {
    const o = overrides.get(ch.stream_id);
    let pin = String(o?.epg_source_id ?? '').trim();
    if (deadFeeds.includes(pin)) pin = '';
    if (pin ? pin !== feedRef : covered.has(ch.stream_id)) continue;
    const alias = o?.match_by_alias ? String(ch.alias ?? '').trim() : '';
    const name = alias || String(ch.name ?? '');
    const epgId = String(o?.epg_channel_id ?? '').trim() || String(ch.epg_channel_id ?? '') || name;
    if (epgId) out.push({ epg_channel_id: epgId, stream_id: String(ch.stream_id), channel_name: name });
  }
  return out;
}

const PROGRAM_STEP = 4000;

async function saveGuide(db: Database, source: GuideSource, guide: EpgOutcome, feedRef: string | null): Promise<number> {
  const { programs } = guide;
  if (programs.length === 0) return 0;
  transaction(db, () => {
    if (source.clearExisting) run(db, WIPE_SOURCE, [source.sourceId]);
    if (feedRef) {
      for (const r of run(db, 'SELECT stream_id FROM epg_channel_overrides WHERE epg_source_id = ?', [feedRef])) {
        if (guide.matchedChannels.has(String(r.stream_id))) run(db, 'DELETE FROM programs WHERE stream_id = ?', [r.stream_id]);
      }
    }
    writeRows(db, { table: 'epg_channels', key: 'id', columns: ['id', 'display_name', 'icon_url', 'source_id'] }, guide.channels.map((c) => [c.id, c.name, c.icon, source.sourceId]));
  });
  for (let i = 0; i < programs.length; i += PROGRAM_STEP) {
    const part = programs.slice(i, i + PROGRAM_STEP);
    transaction(db, () =>
      writeRows(db, PROGRAMS, part.map((p) => [`${p.stream_id}_${p.start}`, p.stream_id, p.title, p.subtitle, p.description, p.start, p.end, source.sourceId])),
    );
    await pause(0);
  }
  return programs.length;
}

async function importGuide(url: string, sources: GuideSource[], feedRef: string | null, deadFeeds: string[]) {
  const db = await database(MAIN_DB);
  const started = Date.now();
  const readers = sources.map((source) => {
    const mappings = source.channelMappings ?? neededMappings(db, source.sourceId, feedRef, deadFeeds);
    return { source, reader: new XmltvReader(buildLookup(mappings), Boolean(source.advancedEpgMatching), new Map(mappings.map((m) => [m.stream_id, m.epg_channel_id]))), wanted: mappings.length > 0 };
  });
  let bytes = 0;
  if (readers.some((r) => r.wanted)) {
    // A file joined from several playlists names the guide of each. One of them may be gone.
    let failure: unknown = null;
    for (const link of splitEpgUrls(url)) {
      const before = bytes;
      try {
        const res = await openDirect(link);
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const totalBytes = res.headers.get('content-encoding') ? null : Number(res.headers.get('content-length')) || null;
        let lastTold = 0;
        for await (const text of readGuide(res.body, (n) => (bytes = before + n))) {
          for (const r of readers) if (r.wanted) r.reader.push(text);
          if (Date.now() - lastTold > 400) {
            lastTold = Date.now();
            for (const r of readers) tell(r.source.sourceId, 'parsing', bytes, totalBytes && before + totalBytes, r.reader.out, 0);
          }
        }
      } catch (err) {
        failure = err;
      }
    }
    if (failure && readers.every((r) => r.reader.out.total === 0)) throw failure;
    if (readers.every((r) => r.reader.out.total === 0)) throw new Error('No programmes found in this TV guide.');
  }
  const results = [];
  for (const { source, reader } of readers) {
    const { out } = reader;
    const inserted = await saveGuide(db, source, out, feedRef);
    tell(source.sourceId, 'complete', bytes, null, out, inserted);
    results.push({
      source_id: source.sourceId, total_programs: out.total, matched_programs: out.matched, inserted_programs: inserted,
      unmatched_channels: out.unmatchedChannels.size, matched_channels: out.matchedChannels.size, duration_ms: Date.now() - started,
      bytes_processed: bytes, download_ms: 0, decompress_ms: 0, parse_ms: 0, insert_ms: 0, lock_wait_ms: 0,
    });
  }
  return results;
}

function tell(source_id: string, phase: string, bytes: number, total: number | null, out: EpgOutcome, inserted: number): void {
  self.postMessage({
    event: 'epg:parse_progress',
    payload: {
      source_id, phase, bytes_downloaded: bytes, total_bytes: total, programs_parsed: out.total, programs_matched: out.matched,
      programs_inserted: inserted, estimated_remaining_seconds: null,
    },
  });
}

// ---- Commands --------------------------------------------------------------------------------------------------------

type Args = Record<string, any>;

const READ_ONLY = new Set(['sql_select', 'db_health', 'title_search_load', 'title_search', 'title_search_clear']);

/** All titles, while the search is open. */
const titles = new Map<string, { ids: string[]; index: TitleIndex }>();

const commands: Record<string, (a: Args, db: Database) => unknown> = {
  sql_select: (a, db) => run(db, a.sql, a.values),
  sql_execute: (a, db) => {
    run(db, a.sql, a.values);
    return { rowsAffected: db.changes(), lastInsertId: Number(sqlite3.capi.sqlite3_last_insert_rowid(db.pointer!)) };
  },
  title_search_load: ({ kind, sql, params }, db) => {
    const rows = run(db, sql, params).map((r) => Object.values(r) as [string, string | null]);
    titles.set(kind, { ids: rows.map((r) => r[0]), index: new TitleIndex(rows.map((r) => r[1] ?? '')) });
  },
  title_search_clear: () => titles.clear(),
  title_search: ({ kind, query, limit }): string[] | null => {
    const list = titles.get(kind);
    if (!list) return null;
    const found = new Set<number>();
    const lower = query.trim().toLowerCase();
    // Russian and Ukrainian titles are found with Latin letters too, and the other way round.
    for (const q of new Set([lower, cyrillicToLatin(lower), latinToCyrillic(lower), lower.replace(/ё/g, 'е')])) for (const row of list.index.exact(q, limit)) found.add(row);
    if (found.size < FEW && lower.length >= 3) for (const row of list.index.close(lower, limit)) found.add(row);
    return [...found].slice(0, limit).map((row) => list.ids[row]);
  },
  bulk_insert: ({ request: r }, db) => {
    if (r.rows.length === 0) return written(0);
    transaction(db, () => writeRows(db, { table: r.table, key: r.primaryKey, columns: r.columns }, r.rows, r.operation === 'replace' ? 'update' : 'ignore'));
    return written(r.rows.length);
  },
  bulk_upsert_channels: (a, db) => upsert(db, 'channels', a.channels),
  bulk_upsert_categories: (a, db) => upsert(db, 'categories', a.categories),
  bulk_upsert_movies: (a, db) => upsert(db, 'movies', a.movies),
  bulk_upsert_series: (a, db) => upsert(db, 'series', a.series),
  bulk_upsert_channel_metadata: (a, db) => upsert(db, 'metadata', a.metadata ?? a.items ?? []),
  bulk_replace_programs: (a, db) =>
    transaction(db, () => {
      run(db, WIPE_SOURCE, [a.sourceId]);
      const deleted = db.changes();
      writeRows(db, PROGRAMS, a.programs.map((p: Row) => PROGRAMS.columns.map((c) => p[c])), 'ignore');
      return written(a.programs.length, deleted);
    }),
  bulk_delete_channels: (a, db) => deleteRows(db, [['channels', 'stream_id'], ['channel_categories', 'stream_id']], a.streamIds),
  bulk_delete_categories: (a, db) => deleteRows(db, [['categories', 'category_id']], a.categoryIds),
  update_source_meta: ({ meta }, db) =>
    writeRows(db, { table: 'sourcesMeta', key: 'source_id', columns: ['source_id', ...META], keepWhenMissing: META }, [[meta.source_id, ...META.map((c) => meta[c])]]),
  stream_parse_epg: async (a) =>
    (await importGuide(a.epgUrl, [{ sourceId: a.sourceId, advancedEpgMatching: a.advancedEpgMatching, clearExisting: a.clearExisting, channelMappings: a.channelMappings }], null, []))[0],
  stream_parse_epg_multi: (a) => importGuide(a.epgUrl, a.sources, a.feedRef ?? null, a.unservableFeeds ?? []),
  cache_entire_epg_db: (a) => importGuide(a.epgUrl, a.sources, `global_epg_${a.epgLinkId}`, a.unservableFeeds ?? []),
};

self.onmessage = async ({ data }: MessageEvent<{ id: number; cmd: string; args: Args }>) => {
  const { id, cmd, args } = data;
  try {
    const name = args.db ?? MAIN_DB;
    const db = await database(name);
    const result = await commands[cmd](args, db);
    if (!READ_ONLY.has(cmd)) scheduleCopy(name, db);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
