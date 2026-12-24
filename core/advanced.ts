import * as fs from 'fs';
import * as path from 'path';
import type { LnReaderDb } from './db';

/** Android Advanced settings data-management actions. */

export function clearCachedNovels(db: LnReaderDb, dataDir: string): number {
  const rows = db.all<{ id: number; pluginId: string }>(
    'SELECT id, pluginId FROM Novel WHERE inLibrary = 0 AND isLocal = 0',
  );
  for (const row of rows) {
    fs.rmSync(path.join(dataDir, 'Novels', row.pluginId, String(row.id)), {
      recursive: true,
      force: true,
    });
    db.run('DELETE FROM Chapter WHERE novelId = ?', [row.id]);
    db.run('DELETE FROM NovelCategory WHERE novelId = ?', [row.id]);
    db.run('DELETE FROM Novel WHERE id = ?', [row.id]);
  }
  return rows.length;
}

export function clearUpdates(db: LnReaderDb): number {
  const before = db.get<{ n: number }>(
    'SELECT COUNT(*) AS n FROM Chapter WHERE updatedTime IS NOT NULL',
  );
  db.run('UPDATE Chapter SET updatedTime = NULL WHERE updatedTime IS NOT NULL');
  return before?.n ?? 0;
}

export function deleteReadChapters(db: LnReaderDb, dataDir: string): number {
  const rows = db.all<{ id: number; novelId: number; pluginId: string }>(
    `SELECT c.id, c.novelId, n.pluginId FROM Chapter c
     JOIN Novel n ON n.id = c.novelId
     WHERE c.unread = 0 AND c.isDownloaded = 1 AND n.isLocal = 0`,
  );
  for (const row of rows) {
    fs.rmSync(
      path.join(dataDir, 'Novels', row.pluginId, String(row.novelId), String(row.id)),
      { recursive: true, force: true },
    );
    db.run('UPDATE Chapter SET isDownloaded = 0 WHERE id = ?', [row.id]);
  }
  return rows.length;
}

export interface NovelInfoPatch {
  name?: string;
  author?: string;
  summary?: string;
  status?: string;
  genres?: string;
}

export function updateNovelInfo(
  db: LnReaderDb,
  novelId: number,
  patch: NovelInfoPatch,
): void {
  const fields: string[] = [];
  const params: unknown[] = [];
  for (const key of ['name', 'author', 'summary', 'status', 'genres'] as const) {
    if (patch[key] !== undefined) {
      fields.push(`${key} = ?`);
      params.push(patch[key]);
    }
  }
  if (!fields.length) return;
  params.push(novelId);
  db.run(`UPDATE Novel SET ${fields.join(', ')} WHERE id = ?`, params);
}
