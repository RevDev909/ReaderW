import { LnReaderDb, NovelRow } from './db';
import { fetchNovelDetail } from './novelService';
import { Plugin } from './pluginTypes';

/**
 * Source migration (Android browse/migration): move a library novel to
 * another source, preserving categories and chapter state matched by
 * chapter number (fallback: position).
 */

export interface MigrateOptions {
  keepCover: boolean;
  keepMetadata: boolean;
}

export async function migrateNovel(
  db: LnReaderDb,
  getPlugin: (pluginId: string) => Plugin,
  novelId: number,
  destPluginId: string,
  destPath: string,
  options: MigrateOptions,
): Promise<NovelRow> {
  const source = db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [novelId]);
  if (!source) throw new Error('Novel not found');
  const categoryIds = db
    .all<{ categoryId: number }>(
      'SELECT categoryId FROM NovelCategory WHERE novelId = ?',
      [novelId],
    )
    .map(row => row.categoryId);
  const oldChapters = db.all<{
    chapterNumber: number | null;
    position: number;
    unread: number;
    bookmark: number;
    progress: number;
    readTime: string | null;
  }>(
    'SELECT chapterNumber, position, unread, bookmark, progress, readTime FROM Chapter WHERE novelId = ?',
    [novelId],
  );

  const dest = await fetchNovelDetail(db, getPlugin(destPluginId), destPath);
  const destId = dest.novel.id;
  if (destId === novelId) throw new Error('Already on this source');

  // Transfer chapter state by chapterNumber, else position.
  const byNumber = new Map<number, (typeof oldChapters)[number]>();
  const byPosition = new Map<number, (typeof oldChapters)[number]>();
  for (const chapter of oldChapters) {
    if (chapter.chapterNumber != null) byNumber.set(chapter.chapterNumber, chapter);
    byPosition.set(chapter.position, chapter);
  }
  const destChapters = db.all<{
    id: number;
    chapterNumber: number | null;
    position: number;
  }>('SELECT id, chapterNumber, position FROM Chapter WHERE novelId = ?', [destId]);
  for (const chapter of destChapters) {
    const old =
      (chapter.chapterNumber != null
        ? byNumber.get(chapter.chapterNumber)
        : undefined) ?? byPosition.get(chapter.position);
    if (!old) continue;
    db.run(
      'UPDATE Chapter SET unread = ?, bookmark = ?, progress = ?, readTime = ? WHERE id = ?',
      [old.unread, old.bookmark, old.progress, old.readTime, chapter.id],
    );
  }

  db.run('UPDATE Novel SET inLibrary = 1 WHERE id = ?', [destId]);
  db.run('DELETE FROM NovelCategory WHERE novelId = ?', [destId]);
  for (const categoryId of categoryIds.length ? categoryIds : [1]) {
    db.run(
      'INSERT OR IGNORE INTO NovelCategory (novelId, categoryId) VALUES (?, ?)',
      [destId, categoryId],
    );
  }
  if (options.keepCover && source.cover) {
    db.run('UPDATE Novel SET cover = ? WHERE id = ?', [source.cover, destId]);
  }
  if (options.keepMetadata) {
    db.run(
      'UPDATE Novel SET name = ?, author = ?, summary = ?, genres = ? WHERE id = ?',
      [source.name, source.author, source.summary, source.genres, destId],
    );
  }
  // Old novel leaves the library (row + downloads stay, as Android).
  db.run('UPDATE Novel SET inLibrary = 0 WHERE id = ?', [novelId]);
  return db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [destId])!;
}

export function bulkNovels(
  db: LnReaderDb,
  action: 'removeFromLibrary' | 'markAllRead' | 'markAllUnread',
  novelIds: number[],
): void {
  for (const id of novelIds) {
    if (action === 'removeFromLibrary') {
      db.run('UPDATE Novel SET inLibrary = 0 WHERE id = ?', [id]);
    } else {
      db.run('UPDATE Chapter SET unread = ? WHERE novelId = ?', [
        action === 'markAllRead' ? 0 : 1,
        id,
      ]);
    }
  }
}

export function bulkChapters(
  db: LnReaderDb,
  action: 'markRead' | 'markUnread' | 'bookmark' | 'unbookmark',
  chapterIds: number[],
): void {
  const sql = {
    markRead: 'UPDATE Chapter SET unread = 0 WHERE id = ?',
    markUnread: 'UPDATE Chapter SET unread = 1 WHERE id = ?',
    bookmark: 'UPDATE Chapter SET bookmark = 1 WHERE id = ?',
    unbookmark: 'UPDATE Chapter SET bookmark = 0 WHERE id = ?',
  }[action];
  for (const id of chapterIds) db.run(sql, [id]);
}

export function getStatistics(db: LnReaderDb) {
  const totals = db.get<{
    novels: number;
    libraryNovels: number;
    chapters: number;
    readChapters: number;
    downloadedChapters: number;
    bookmarked: number;
    timeSpent: number;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM Novel) AS novels,
       (SELECT COUNT(*) FROM Novel WHERE inLibrary = 1) AS libraryNovels,
       (SELECT COUNT(*) FROM Chapter) AS chapters,
       (SELECT COUNT(*) FROM Chapter WHERE unread = 0) AS readChapters,
       (SELECT COUNT(*) FROM Chapter WHERE isDownloaded = 1) AS downloadedChapters,
       (SELECT COUNT(*) FROM Chapter WHERE bookmark = 1) AS bookmarked,
       (SELECT COALESCE(SUM(timeSpent), 0) FROM Chapter) AS timeSpent`,
  );
  const byStatus = db.all<{ status: string; count: number }>(
    `SELECT COALESCE(NULLIF(status, ''), 'Unknown') AS status, COUNT(*) AS count
     FROM Novel WHERE inLibrary = 1 GROUP BY status ORDER BY count DESC`,
  );
  const byPlugin = db.all<{ pluginId: string; novels: number; chapters: number }>(
    `SELECT Novel.pluginId AS pluginId, COUNT(DISTINCT Novel.id) AS novels,
            COUNT(Chapter.id) AS chapters
     FROM Novel LEFT JOIN Chapter ON Chapter.novelId = Novel.id
     WHERE Novel.inLibrary = 1
     GROUP BY Novel.pluginId ORDER BY novels DESC`,
  );
  const genreRows = db.all<{ genres: string | null }>(
    'SELECT genres FROM Novel WHERE inLibrary = 1 AND genres IS NOT NULL',
  );
  const genreCounts = new Map<string, number>();
  for (const row of genreRows) {
    for (const genre of (row.genres ?? '').split(',').map(g => g.trim()).filter(Boolean)) {
      genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
    }
  }
  const topGenres = [...genreCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([genre, count]) => ({ genre, count }));
  const topNovels = db.all<{
    id: number;
    name: string;
    cover: string | null;
    pluginId: string;
    path: string;
    total: number;
    read: number;
    downloaded: number;
  }>(
    `SELECT Novel.id, Novel.name, Novel.cover, Novel.pluginId, Novel.path,
            COUNT(Chapter.id) AS total,
            SUM(CASE WHEN Chapter.unread = 0 THEN 1 ELSE 0 END) AS read,
            SUM(CASE WHEN Chapter.isDownloaded = 1 THEN 1 ELSE 0 END) AS downloaded
     FROM Novel JOIN Chapter ON Chapter.novelId = Novel.id
     WHERE Novel.inLibrary = 1
     GROUP BY Novel.id ORDER BY read DESC LIMIT 10`,
  );
  return { totals, byStatus, byPlugin, topGenres, topNovels };
}
