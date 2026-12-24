/**
 * SQLite schema — identical to LNReader Android (src/database/schema/*,
 * src/database/queryStrings/triggers.ts at commit bbddf06a, MIT licensed)
 * so databases and backups are interchangeable. No foreign keys, by design;
 * identity is Novel(path, pluginId) and Chapter(novelId, path).
 * See understanding/data/database-schema.md.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS Category (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS category_name_unique ON Category (name);
CREATE INDEX IF NOT EXISTS category_sort_idx ON Category (sort);

CREATE TABLE IF NOT EXISTS Novel (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  pluginId TEXT NOT NULL,
  name TEXT NOT NULL,
  cover TEXT,
  summary TEXT,
  author TEXT,
  artist TEXT,
  status TEXT DEFAULT 'Unknown',
  genres TEXT,
  inLibrary INTEGER DEFAULT 0,
  isLocal INTEGER DEFAULT 0,
  totalPages INTEGER DEFAULT 0,
  chaptersDownloaded INTEGER DEFAULT 0,
  chaptersUnread INTEGER DEFAULT 0,
  totalChapters INTEGER DEFAULT 0,
  lastReadAt TEXT,
  lastUpdatedAt TEXT,
  fetchInterval INTEGER DEFAULT 0,
  nextUpdate TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS novel_path_plugin_unique ON Novel (path, pluginId);
CREATE INDEX IF NOT EXISTS NovelIndex ON Novel (pluginId, path, id, inLibrary);
CREATE INDEX IF NOT EXISTS NovelUpcomingIndex ON Novel (inLibrary, nextUpdate);

CREATE TABLE IF NOT EXISTS Chapter (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  novelId INTEGER NOT NULL,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  releaseTime TEXT,
  bookmark INTEGER DEFAULT 0,
  unread INTEGER DEFAULT 1,
  readTime TEXT,
  isDownloaded INTEGER DEFAULT 0,
  updatedTime TEXT,
  chapterNumber REAL,
  page TEXT DEFAULT '1',
  position INTEGER DEFAULT 0,
  progress INTEGER,
  scanlator TEXT,
  timeSpent INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS chapter_novel_path_unique ON Chapter (novelId, path);
CREATE INDEX IF NOT EXISTS chapterNovelIdIndex ON Chapter (novelId, position, page, id);
CREATE INDEX IF NOT EXISTS chapterDownloadedNovelIndex ON Chapter (novelId) WHERE isDownloaded = 1;
CREATE INDEX IF NOT EXISTS chapterNovelUnreadIndex ON Chapter (novelId, unread);
CREATE INDEX IF NOT EXISTS chapterNovelReadTimeIndex ON Chapter (novelId, readTime) WHERE readTime IS NOT NULL;
CREATE INDEX IF NOT EXISTS chapterNovelUpdatedTimeIndex ON Chapter (novelId, updatedTime) WHERE updatedTime IS NOT NULL;

CREATE TABLE IF NOT EXISTS NovelCategory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  novelId INTEGER NOT NULL,
  categoryId INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS novel_category_unique ON NovelCategory (novelId, categoryId);

CREATE TABLE IF NOT EXISTS Repository (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS repository_url_unique ON Repository (url);
`;

/** Denormalized-counter triggers, recreated on every bootstrap (as Android). */
export const TRIGGERS_SQL = `
DROP TRIGGER IF EXISTS update_novel_stats;
DROP TRIGGER IF EXISTS update_novel_stats_on_update;
DROP TRIGGER IF EXISTS update_novel_stats_on_delete;
DROP TRIGGER IF EXISTS add_category;

CREATE TRIGGER update_novel_stats
AFTER INSERT ON Chapter
BEGIN
    UPDATE Novel
    SET
        totalChapters = totalChapters + 1,
        chaptersDownloaded = chaptersDownloaded + CASE WHEN NEW.isDownloaded = 1 THEN 1 ELSE 0 END,
        chaptersUnread = chaptersUnread + CASE WHEN NEW.unread = 1 THEN 1 ELSE 0 END,
        lastUpdatedAt = CASE
            WHEN NEW.updatedTime IS NOT NULL
                 AND (
                    lastUpdatedAt IS NULL
                    OR julianday(NEW.updatedTime) > julianday(lastUpdatedAt)
                 )
            THEN NEW.updatedTime
            ELSE lastUpdatedAt
        END
    WHERE id = NEW.novelId;
END;

CREATE TRIGGER update_novel_stats_on_update
AFTER UPDATE OF isDownloaded, unread, readTime, updatedTime ON Chapter
BEGIN
    UPDATE Novel
    SET
        chaptersDownloaded = (SELECT COUNT(*) FROM Chapter WHERE Chapter.novelId = Novel.id AND Chapter.isDownloaded = 1),
        chaptersUnread = (SELECT COUNT(*) FROM Chapter WHERE Chapter.novelId = Novel.id AND Chapter.unread = 1),
        lastReadAt = (SELECT MAX(readTime) FROM Chapter WHERE Chapter.novelId = Novel.id AND readTime IS NOT NULL),
        lastUpdatedAt = (
            SELECT updatedTime
            FROM Chapter
            WHERE Chapter.novelId = Novel.id AND updatedTime IS NOT NULL
            ORDER BY julianday(updatedTime) DESC
            LIMIT 1
        )
    WHERE id = NEW.novelId;
END;

CREATE TRIGGER update_novel_stats_on_delete
AFTER DELETE ON Chapter
BEGIN
    UPDATE Novel
    SET
        chaptersDownloaded = (SELECT COUNT(*) FROM Chapter WHERE Chapter.novelId = Novel.id AND Chapter.isDownloaded = 1),
        chaptersUnread = (SELECT COUNT(*) FROM Chapter WHERE Chapter.novelId = Novel.id AND Chapter.unread = 1),
        totalChapters = (SELECT COUNT(*) FROM Chapter WHERE Chapter.novelId = Novel.id),
        lastReadAt = (SELECT MAX(readTime) FROM Chapter WHERE Chapter.novelId = Novel.id AND readTime IS NOT NULL),
        lastUpdatedAt = (
            SELECT updatedTime
            FROM Chapter
            WHERE Chapter.novelId = Novel.id AND updatedTime IS NOT NULL
            ORDER BY julianday(updatedTime) DESC
            LIMIT 1
        )
    WHERE id = OLD.novelId;
END;

CREATE TRIGGER add_category AFTER INSERT ON Category
BEGIN
  UPDATE Category SET sort = (SELECT IFNULL(sort, new.id)) WHERE id = new.id;
END;
`;

export const BUILT_IN_CATEGORY_IDS = { default: 1, local: 2 } as const;

export function seedCategoriesSql(defaultName = 'Default', localName = 'Local'): string {
  const esc = (s: string) => s.replace(/'/g, "''");
  return `
INSERT OR IGNORE INTO Category (id, name, sort) VALUES
  (1, '${esc(defaultName)}', 1),
  (2, '${esc(localName)}', 2);
UPDATE Category SET name = '${esc(defaultName)}' WHERE id = 1 AND TRIM(name) = '';
`;
}
