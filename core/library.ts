import { LnReaderDb } from './db';

export function createCategory(db: LnReaderDb, name: string): { id: number; name: string; sort: number } {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Category name is empty');
  const max = db.get<{ m: number }>('SELECT COALESCE(MAX(sort), 0) AS m FROM Category');
  db.run('INSERT INTO Category (name, sort) VALUES (?, ?)', [trimmed, (max?.m ?? 0) + 1]);
  return db.get<{ id: number; name: string; sort: number }>(
    'SELECT * FROM Category WHERE name = ?',
    [trimmed],
  )!;
}

export function renameCategory(db: LnReaderDb, id: number, name: string): void {
  if (id === 1 || id === 2) throw new Error('Built-in categories cannot be renamed');
  db.run('UPDATE Category SET name = ? WHERE id = ?', [name.trim(), id]);
}

export function deleteCategory(db: LnReaderDb, id: number): void {
  if (id === 1 || id === 2) throw new Error('Built-in categories cannot be deleted');
  db.run('DELETE FROM NovelCategory WHERE categoryId = ?', [id]);
  db.run('DELETE FROM Category WHERE id = ?', [id]);
}

export function getNovelCategoryIds(db: LnReaderDb, novelId: number): number[] {
  return db
    .all<{ categoryId: number }>(
      'SELECT categoryId FROM NovelCategory WHERE novelId = ?',
      [novelId],
    )
    .map(r => r.categoryId);
}

export function setNovelCategories(
  db: LnReaderDb,
  novelId: number,
  categoryIds: number[],
): void {
  db.run('DELETE FROM NovelCategory WHERE novelId = ?', [novelId]);
  for (const categoryId of categoryIds) {
    db.run(
      'INSERT OR IGNORE INTO NovelCategory (novelId, categoryId) VALUES (?, ?)',
      [novelId, categoryId],
    );
  }
}

export function getLibraryNovelsWithCategories(db: LnReaderDb) {
  const novels = db.all<Record<string, unknown>>(
    'SELECT * FROM Novel WHERE inLibrary = 1 ORDER BY name COLLATE NOCASE',
  );
  const links = db.all<{ novelId: number; categoryId: number }>(
    'SELECT novelId, categoryId FROM NovelCategory',
  );
  const byNovel = new Map<number, number[]>();
  for (const link of links) {
    const list = byNovel.get(link.novelId) ?? [];
    list.push(link.categoryId);
    byNovel.set(link.novelId, list);
  }
  return novels.map(n => ({ ...n, categoryIds: byNovel.get(n.id as number) ?? [] }));
}
