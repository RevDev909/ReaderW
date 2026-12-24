import { LnReaderDb, NovelRow } from './db';
import { ChapterItem, Plugin, SourceNovel } from './pluginTypes';

/**
 * Novel fetch + persistence. Identity is (pluginId, path) for novels and
 * (novelId, path) for chapters; paths are opaque and never normalized.
 * See understanding/ui/screens-novel.md and data/database-queries.md.
 */

export interface ChapterRow {
  id: number;
  novelId: number;
  path: string;
  name: string;
  releaseTime: string | null;
  bookmark: number;
  unread: number;
  readTime: string | null;
  isDownloaded: number;
  chapterNumber: number | null;
  page: string;
  position: number;
  progress: number | null;
  scanlator: string | null;
  updatedTime: string | null;
}

export interface NovelDetail {
  novel: NovelRow;
  chapters: ChapterRow[];
  sourceName: string;
}

function scanlatorToString(s: ChapterItem['scanlator']): string | null {
  if (!s) return null;
  return Array.isArray(s) ? s.join(', ') : s;
}

export function upsertNovel(
  db: LnReaderDb,
  pluginId: string,
  source: SourceNovel,
): NovelRow {
  const existing = db.get<NovelRow>(
    'SELECT * FROM Novel WHERE pluginId = ? AND path = ?',
    [pluginId, source.path],
  );
  if (existing) {
    db.run(
      `UPDATE Novel SET name = ?, cover = ?, summary = ?, author = ?, artist = ?,
         status = ?, genres = ?, totalPages = ?
       WHERE id = ?`,
      [
        source.name,
        source.cover ?? existing.cover,
        source.summary ?? existing.summary,
        source.author ?? existing.author ?? 'unknown',
        source.artist ?? existing.artist,
        source.status ?? existing.status ?? 'Unknown',
        source.genres ?? existing.genres,
        source.totalPages ?? 0,
        existing.id,
      ],
    );
  } else {
    db.run(
      `INSERT INTO Novel (path, pluginId, name, cover, summary, author, artist, status, genres, totalPages)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        source.path,
        pluginId,
        source.name,
        source.cover ?? null,
        source.summary ?? null,
        source.author ?? 'unknown',
        source.artist ?? null,
        source.status ?? 'Unknown',
        source.genres ?? null,
        source.totalPages ?? 0,
      ],
    );
  }
  return db.get<NovelRow>('SELECT * FROM Novel WHERE pluginId = ? AND path = ?', [
    pluginId,
    source.path,
  ])!;
}

export function upsertChapters(
  db: LnReaderDb,
  novelId: number,
  chapters: ChapterItem[],
  startPosition = 0,
  touchUpdatedTime = false,
): number[] {
  // One transaction for the whole list: 3281 individual writes made
  // novel refresh / library update crawl.
  return db.transaction(() =>
    upsertChaptersInner(db, novelId, chapters, startPosition, touchUpdatedTime),
  );
}

function upsertChaptersInner(
  db: LnReaderDb,
  novelId: number,
  chapters: ChapterItem[],
  startPosition = 0,
  touchUpdatedTime = false,
): number[] {
  const existing = new Map(
    db
      .all<{ id: number; path: string; name: string }>(
        'SELECT id, path, name FROM Chapter WHERE novelId = ?',
        [novelId],
      )
      .map(r => [r.path, r]),
  );
  const now = new Date().toISOString();
  const newIds: number[] = [];
  chapters.forEach((ch, i) => {
    const prior = existing.get(ch.path);
    const isNew = !prior;
    const renamed = !!prior && prior.name !== ch.name;
    db.run(
      `INSERT INTO Chapter (novelId, path, name, releaseTime, chapterNumber, page, position, scanlator, updatedTime)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(novelId, path) DO UPDATE SET
         name = excluded.name,
         releaseTime = COALESCE(excluded.releaseTime, Chapter.releaseTime),
         chapterNumber = excluded.chapterNumber,
         page = excluded.page,
         position = excluded.position,
         scanlator = excluded.scanlator,
         updatedTime = CASE WHEN ? THEN excluded.updatedTime ELSE Chapter.updatedTime END`,
      [
        novelId,
        ch.path,
        ch.name,
        ch.releaseTime ?? null,
        ch.chapterNumber ?? null,
        ch.page ?? '1',
        ch.position ?? startPosition + i,
        scanlatorToString(ch.scanlator),
        touchUpdatedTime && (isNew || renamed) ? now : null,
        touchUpdatedTime && renamed ? 1 : 0,
      ],
    );
    if (isNew) {
      const row = db.get<{ id: number }>(
        'SELECT id FROM Chapter WHERE novelId = ? AND path = ?',
        [novelId, ch.path],
      );
      if (row) newIds.push(row.id);
    }
  });
  return newIds;
}

export function getChapters(db: LnReaderDb, novelId: number): ChapterRow[] {
  return db.all<ChapterRow>(
    'SELECT * FROM Chapter WHERE novelId = ? ORDER BY position, id',
    [novelId],
  );
}

/** Fetch from source (all pages), persist, return detail. */
export async function fetchNovelDetail(
  db: LnReaderDb,
  plugin: Plugin,
  novelPath: string,
): Promise<NovelDetail> {
  const source = await plugin.parseNovel(novelPath);
  const novel = upsertNovel(db, plugin.id, { ...source, path: source.path ?? novelPath });
  // New chapters surface in Updates only when the novel already had
  // chapters (first fetch is back-catalogue, as Android).
  const hadChapters = (novel.totalChapters ?? 0) > 0;
  upsertChapters(db, novel.id, source.chapters ?? [], 0, hadChapters);

  if (source.totalPages && source.totalPages > 1 && plugin.parsePage) {
    let position = (source.chapters ?? []).length;
    for (let page = 2; page <= source.totalPages; page++) {
      const result = await plugin.parsePage(novelPath, String(page));
      upsertChapters(db, novel.id, result.chapters ?? [], position, hadChapters);
      position += (result.chapters ?? []).length;
    }
  }

  const fresh = db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [novel.id])!;
  return { novel: fresh, chapters: getChapters(db, novel.id), sourceName: plugin.name };
}

/** Cached detail without network, if the novel is already in the DB. */
export function getCachedNovelDetail(
  db: LnReaderDb,
  pluginId: string,
  novelPath: string,
  sourceName: string,
): NovelDetail | undefined {
  const novel = db.get<NovelRow>(
    'SELECT * FROM Novel WHERE pluginId = ? AND path = ?',
    [pluginId, novelPath],
  );
  if (!novel) return undefined;
  return { novel, chapters: getChapters(db, novel.id), sourceName };
}

export function setInLibrary(
  db: LnReaderDb,
  novelId: number,
  inLibrary: boolean,
  categoryIds?: number[],
): NovelRow {
  db.run('UPDATE Novel SET inLibrary = ? WHERE id = ?', [inLibrary ? 1 : 0, novelId]);
  if (inLibrary) {
    // Chosen categories, else Default (Android add-to-library).
    const ids = categoryIds?.length ? categoryIds : [1];
    db.run('DELETE FROM NovelCategory WHERE novelId = ?', [novelId]);
    for (const categoryId of ids) {
      db.run(
        'INSERT OR IGNORE INTO NovelCategory (novelId, categoryId) VALUES (?, ?)',
        [novelId, categoryId],
      );
    }
  }
  return db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [novelId])!;
}

/** Paths of library novels for one plugin (browse in-library badges). */
export function libraryPaths(db: LnReaderDb, pluginId: string): string[] {
  return db
    .all<{ path: string }>(
      'SELECT path FROM Novel WHERE pluginId = ? AND inLibrary = 1',
      [pluginId],
    )
    .map(r => r.path);
}
