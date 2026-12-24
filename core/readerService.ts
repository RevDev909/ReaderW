import sanitizeHtml from 'sanitize-html';
import { LnReaderDb, NovelRow } from './db';
import { ChapterRow } from './novelService';
import { Plugin } from './pluginTypes';

/**
 * Reader core: chapter loading (downloaded file first, then
 * plugin.parseChapter), sanitization, progress/read/bookmark/history.
 * See understanding/plugins-reader/reader-engine.md.
 */

export interface ReaderChapter {
  chapter: ChapterRow;
  novel: NovelRow;
  html: string;
  prevChapterId: number | null;
  nextChapterId: number | null;
  sourceName: string;
  pluginSite: string;
}

export function getChapterRow(db: LnReaderDb, chapterId: number): ChapterRow | undefined {
  return db.get<ChapterRow>('SELECT * FROM Chapter WHERE id = ?', [chapterId]);
}

export function getNovelChapters(db: LnReaderDb, novelId: number): ChapterRow[] {
  return db.all<ChapterRow>(
    'SELECT * FROM Chapter WHERE novelId = ? ORDER BY position, page, id',
    [novelId],
  );
}

function adjacentIds(
  db: LnReaderDb,
  chapter: ChapterRow,
): { prevChapterId: number | null; nextChapterId: number | null } {
  const chapters = getNovelChapters(db, chapter.novelId);
  const index = chapters.findIndex(c => c.id === chapter.id);
  return {
    prevChapterId: index > 0 ? chapters[index - 1].id : null,
    nextChapterId:
      index >= 0 && index < chapters.length - 1 ? chapters[index + 1].id : null,
  };
}

/** Android sanitize allowlist (sanitizeChapterText.ts). */
export function sanitizeChapterHtml(html: string, pluginSite?: string): string {
  const cleaned = sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'html', 'head', 'body', 'link', 'style', 'meta', 'del', 'ins', 'img',
      'audio', 'video', 'source', 'object', 'svg', 'math', 'title',
      'details', 'summary', 'ref', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
    ],
    allowedAttributes: {
      '*': ['data-*', 'class', 'id', 'lang', 'dir', 'title', 'role', 'aria-*'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'srcset', 'alt', 'width', 'height', 'loading'],
      source: ['src', 'type'],
      audio: ['src', 'controls'],
      video: ['src', 'controls', 'poster', 'width', 'height'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
      link: ['rel', 'href'],
      meta: ['charset', 'name', 'content'],
    },
    allowedSchemes: ['data', 'http', 'https', 'file'],
    allowVulnerableTags: true, // Android allowlist keeps <style>
    transformTags: {
      img: (tagName, attribs) => {
        if (attribs.src && pluginSite) {
          try {
            attribs.src = new URL(attribs.src, pluginSite).toString();
          } catch {
            /* keep original */
          }
        }
        attribs.loading = 'lazy';
        return { tagName, attribs };
      },
      a: (tagName, attribs) => {
        if (attribs.href && pluginSite && !attribs.href.startsWith('#')) {
          try {
            attribs.href = new URL(attribs.href, pluginSite).toString();
          } catch {
            /* keep original */
          }
        }
        return { tagName, attribs };
      },
    },
  });
  return cleaned.trim()
    ? cleaned
    : '<p><i>This chapter appears to be empty. The source may have returned no content.</i></p>';
}

export async function loadChapter(
  db: LnReaderDb,
  plugin: Plugin,
  chapterId: number,
  readDownloaded?: (novel: NovelRow, chapter: ChapterRow) => string | null,
): Promise<ReaderChapter> {
  const chapter = getChapterRow(db, chapterId);
  if (!chapter) throw new Error('Chapter not found');
  const novel = db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [chapter.novelId]);
  if (!novel) throw new Error('Novel not found');

  let raw = readDownloaded?.(novel, chapter) ?? null;
  if (raw === null) {
    raw = await plugin.parseChapter(chapter.path);
  }
  const html = sanitizeChapterHtml(raw, plugin.site);
  const { prevChapterId, nextChapterId } = adjacentIds(db, chapter);
  return {
    chapter,
    novel,
    html,
    prevChapterId,
    nextChapterId,
    sourceName: plugin.name,
    pluginSite: plugin.site,
  };
}

function localDateTime(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

/**
 * Save integer progress %. At >=97% the chapter is marked read
 * (Android behavior). History readTime + novel lastReadAt are stamped
 * in Android's local-time format.
 */
export function saveChapterProgress(
  db: LnReaderDb,
  chapterId: number,
  progress: number,
): ChapterRow {
  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  const now = localDateTime();
  if (clamped >= 97) {
    db.run('UPDATE Chapter SET progress = ?, unread = 0, readTime = ? WHERE id = ?', [
      clamped,
      now,
      chapterId,
    ]);
  } else {
    db.run('UPDATE Chapter SET progress = ?, readTime = ? WHERE id = ?', [
      clamped,
      now,
      chapterId,
    ]);
  }
  const chapter = getChapterRow(db, chapterId);
  if (chapter) {
    db.run('UPDATE Novel SET lastReadAt = ? WHERE id = ?', [now, chapter.novelId]);
  }
  return chapter as ChapterRow;
}

export function markChapterRead(
  db: LnReaderDb,
  chapterId: number,
  read: boolean,
): ChapterRow {
  db.run('UPDATE Chapter SET unread = ?, progress = ? WHERE id = ?', [
    read ? 0 : 1,
    read ? 100 : 0,
    chapterId,
  ]);
  return getChapterRow(db, chapterId) as ChapterRow;
}

export function toggleChapterBookmark(db: LnReaderDb, chapterId: number): ChapterRow {
  db.run('UPDATE Chapter SET bookmark = CASE bookmark WHEN 1 THEN 0 ELSE 1 END WHERE id = ?', [
    chapterId,
  ]);
  return getChapterRow(db, chapterId) as ChapterRow;
}
