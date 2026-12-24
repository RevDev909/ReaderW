import * as fs from 'fs';
import * as path from 'path';
import { SCHEMA_SQL, TRIGGERS_SQL, seedCategoriesSql } from './schema';

// node:sqlite is built into Electron's Node (22.16+) — native SQLite with
// WAL incremental writes, no native-module build step, same lnreader.db
// file format as Android and as the previous sql.js engine.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

type SqlParam = null | number | bigint | string | Uint8Array;

function normalizeParams(params: unknown[]): SqlParam[] {
  return params.map(param => {
    if (param === undefined || param === null) return null;
    if (typeof param === 'boolean') return param ? 1 : 0;
    return param as SqlParam;
  });
}

/**
 * SQLite database at <dataDir>/SQLite/lnreader.db — same file name and
 * schema as Android, so an Android lnreader.db can be dropped in.
 */
export class LnReaderDb {
  private db: InstanceType<typeof DatabaseSync>;

  private constructor(db: InstanceType<typeof DatabaseSync>) {
    this.db = db;
  }

  static async open(dataDir: string): Promise<LnReaderDb> {
    const dir = path.join(dataDir, 'SQLite');
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, 'lnreader.db');

    const instance = new LnReaderDb(new DatabaseSync(filePath));
    instance.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;',
    );
    instance.exec(SCHEMA_SQL);
    instance.exec(TRIGGERS_SQL);
    instance.exec(seedCategoriesSql());
    return instance;
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  private txDepth = 0;

  /** Run fn in one transaction (nested calls join the outer one). */
  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) return fn();
    this.db.exec('BEGIN');
    this.txDepth++;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw e;
    } finally {
      this.txDepth--;
    }
  }

  run(sql: string, params: unknown[] = []): void {
    this.db.prepare(sql).run(...normalizeParams(params));
  }

  all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    return this.db
      .prepare(sql)
      .all(...normalizeParams(params)) as unknown as T[];
  }

  get<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): T | undefined {
    return this.db
      .prepare(sql)
      .get(...normalizeParams(params)) as unknown as T | undefined;
  }

  /** Kept for API compatibility: WAL writes are already durable. */
  saveNow(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {
      // Checkpoint is best-effort; WAL replay on next open covers us.
    }
  }

  close(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // ignore
    }
    this.db.close();
  }
}

export interface NovelRow {
  id: number;
  path: string;
  pluginId: string;
  name: string;
  cover: string | null;
  summary: string | null;
  author: string | null;
  artist: string | null;
  status: string;
  genres: string | null;
  totalPages: number;
  inLibrary: number;
  isLocal: number;
  totalChapters: number;
  chaptersUnread: number;
  chaptersDownloaded: number;
  lastReadAt: string | null;
  lastUpdatedAt: string | null;
}

export function getLibraryNovels(db: LnReaderDb): NovelRow[] {
  return db.all<NovelRow>(
    'SELECT * FROM Novel WHERE inLibrary = 1 ORDER BY name COLLATE NOCASE',
  );
}

export function getCategories(
  db: LnReaderDb,
): { id: number; name: string; sort: number }[] {
  return db.all('SELECT id, name, sort FROM Category ORDER BY sort, id');
}
