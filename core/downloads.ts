import * as fs from 'fs';
import * as path from 'path';
import { load } from 'cheerio';
import { LnReaderDb, NovelRow } from './db';
import { ChapterRow, upsertChapters, upsertNovel } from './novelService';
import {
  filterSmartUpdateNovels,
  SmartUpdateFilters,
  updateNovelSchedule,
} from './releaseSchedule';
import { Plugin } from './pluginTypes';
import { SettingsStore } from './settings';

/**
 * Downloads + library updates.
 * Android model: per-plugin serial lanes, global cap of 3 download
 * tasks, 1s cooldown after each chapter, one retry on HTTP 429,
 * images saved as <i>.b64.png beside index.html, isDownloaded flag.
 * Library update: <=3 sources in parallel, serial per source, 1s
 * pacing, new chapter = unseen (novelId, path) with updatedTime set.
 * See understanding/plugins-reader/downloads.md + library-updates.md.
 */

export interface DownloadTaskState {
  id: number;
  novelId: number;
  novelName: string;
  pluginId: string;
  total: number;
  done: number;
  currentChapter: string;
  state: 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';
  failures: string[];
}

interface QueuedTask extends DownloadTaskState {
  chapterIds: number[];
  nextIndex: number;
}

export interface DownloadDeps {
  dataDir: string;
  db: LnReaderDb;
  getPlugin: (pluginId: string) => Plugin;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  cooldownMs?: number | (() => number);
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class DownloadManager {
  private tasks: QueuedTask[] = [];
  private nextId = 1;
  private runningLanes = new Set<string>();
  private paused = false;

  constructor(private deps: DownloadDeps) {}

  enqueue(novel: NovelRow, chapterIds: number[]): DownloadTaskState {
    const task: QueuedTask = {
      id: this.nextId++,
      novelId: novel.id,
      novelName: novel.name,
      pluginId: novel.pluginId,
      total: chapterIds.length,
      done: 0,
      currentChapter: '',
      state: 'queued',
      failures: [],
      chapterIds,
      nextIndex: 0,
    };
    this.tasks.push(task);
    void this.pump();
    return this.publicState(task);
  }

  state(): { tasks: DownloadTaskState[]; paused: boolean } {
    return {
      tasks: this.tasks
        .filter(t => ['queued', 'running', 'paused'].includes(t.state))
        .map(t => this.publicState(t)),
      paused: this.paused,
    };
  }

  downloadingChapterIds(): number[] {
    const ids: number[] = [];
    for (const t of this.tasks) {
      if (t.state === 'running' || t.state === 'queued') {
        ids.push(...t.chapterIds.slice(t.nextIndex));
      }
    }
    return ids;
  }

  pauseAll(): void {
    this.paused = true;
    for (const t of this.tasks) if (t.state === 'queued') t.state = 'paused';
  }

  resumeAll(): void {
    this.paused = false;
    for (const t of this.tasks) if (t.state === 'paused') t.state = 'queued';
    void this.pump();
  }

  cancel(taskId: number): void {
    const task = this.tasks.find(t => t.id === taskId);
    if (task && (task.state === 'queued' || task.state === 'paused')) {
      task.state = 'cancelled';
    } else if (task && task.state === 'running') {
      // Cooperative: stops at next chapter boundary.
      task.state = 'cancelled';
    }
  }

  cancelAll(): void {
    for (const t of this.tasks) {
      if (['queued', 'paused', 'running'].includes(t.state)) t.state = 'cancelled';
    }
  }

  private publicState(t: QueuedTask): DownloadTaskState {
    const { chapterIds: _c, nextIndex: _n, ...rest } = t;
    return { ...rest, failures: [...t.failures] };
  }

  private async pump(): Promise<void> {
    if (this.paused) return;
    for (const task of this.tasks) {
      if (this.runningLanes.size >= 3) break;
      if (task.state !== 'queued') continue;
      if (this.runningLanes.has(task.pluginId)) continue;
      this.runningLanes.add(task.pluginId);
      task.state = 'running';
      void this.runTask(task).finally(() => {
        this.runningLanes.delete(task.pluginId);
        void this.pump();
      });
    }
  }

  private async runTask(task: QueuedTask): Promise<void> {
    const cooldown =
      typeof this.deps.cooldownMs === 'function'
        ? this.deps.cooldownMs()
        : (this.deps.cooldownMs ?? 300);
    while (task.nextIndex < task.chapterIds.length) {
      if (task.state === 'cancelled') return;
      if (this.paused) {
        task.state = 'paused';
        return;
      }
      const chapterId = task.chapterIds[task.nextIndex];
      const chapter = this.deps.db.get<ChapterRow>(
        'SELECT * FROM Chapter WHERE id = ?',
        [chapterId],
      );
      task.currentChapter = chapter?.name ?? '';
      task.done = task.nextIndex;
      try {
        await this.downloadOne(task, chapterId);
      } catch (e) {
        const status = (e as { status?: number }).status;
        const code = (e as { code?: string }).code;
        if (status === 429 || code?.includes('429')) {
          await sleep(Math.max(2 * cooldown, 3500));
          try {
            await this.downloadOne(task, chapterId);
          } catch (e2) {
            task.failures.push(
              `${chapter?.name ?? chapterId}: ${e2 instanceof Error ? e2.message : e2}`,
            );
          }
        } else {
          task.failures.push(
            `${chapter?.name ?? chapterId}: ${e instanceof Error ? e.message : e}`,
          );
        }
      }
      task.nextIndex++;
      task.done = task.nextIndex;
      if (cooldown > 0) await sleep(cooldown);
    }
    task.state = task.failures.length ? 'failed' : 'done';
    task.currentChapter = '';
  }

  private async downloadOne(task: QueuedTask, chapterId: number): Promise<void> {
    const { db, dataDir } = this.deps;
    const chapter = db.get<ChapterRow>('SELECT * FROM Chapter WHERE id = ?', [chapterId]);
    if (!chapter) throw new Error('Chapter not found');
    if (chapter.isDownloaded) return;
    const novel = db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [chapter.novelId]);
    if (!novel) throw new Error('Novel not found');
    const plugin = this.deps.getPlugin(novel.pluginId);

    const html = await plugin.parseChapter(chapter.path);
    if (!html || !html.trim()) throw new Error('Chapter is empty');

    const folder = path.join(
      dataDir,
      'Novels',
      novel.pluginId,
      String(novel.id),
      String(chapter.id),
    );
    fs.mkdirSync(folder, { recursive: true });

    const $ = load(html);
    const images = $('img').toArray();
    // Download images 4 at a time instead of one by one.
    let nextImage = 0;
    const imageWorker = async (): Promise<void> => {
      while (nextImage < images.length) {
        const i = nextImage++;
        const el = images[i];
      const src = $(el).attr('src');
      if (!src) continue;
      const fileName = `${i}.b64.png`;
      const filePath = path.join(folder, fileName);
      $(el).attr('src', `file:///${filePath.replace(/\\/g, '/')}`);
      try {
        const url = new URL(src, plugin.site).toString();
        const fetchImpl = this.deps.fetchImpl ?? fetch;
        const res = await fetchImpl(url, {
          headers: plugin.imageRequestInit?.headers as Record<string, string> | undefined,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        fs.writeFileSync(filePath, Buffer.from(await res.arrayBuffer()));
        } catch (e) {
          $(el).attr('alt', e instanceof Error ? e.message : String(e));
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(4, images.length) }, () => imageWorker()),
    );

    fs.writeFileSync(path.join(folder, 'index.html'), $.html());
    fs.writeFileSync(path.join(folder, '.nomedia'), ',');
    db.run('UPDATE Chapter SET isDownloaded = 1 WHERE id = ?', [chapter.id]);
    void task;
  }

  deleteDownloads(chapterIds: number[]): void {
    const { db, dataDir } = this.deps;
    for (const chapterId of chapterIds) {
      const chapter = db.get<ChapterRow>('SELECT * FROM Chapter WHERE id = ?', [chapterId]);
      if (!chapter) continue;
      const novel = db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [chapter.novelId]);
      if (!novel || novel.isLocal) continue;
      const folder = path.join(
        dataDir,
        'Novels',
        novel.pluginId,
        String(novel.id),
        String(chapter.id),
      );
      fs.rmSync(folder, { recursive: true, force: true });
      db.run('UPDATE Chapter SET isDownloaded = 0 WHERE id = ?', [chapter.id]);
    }
  }
}

export interface UpdateResult {
  checked: number;
  newChapters: number;
  errors: string[];
  skippedNotDue?: number;
}

export async function updateLibrary(
  db: LnReaderDb,
  settings: SettingsStore,
  getPlugin: (pluginId: string) => Plugin,
  opts: {
    smartFilters?: SmartUpdateFilters;
    downloadNewChapters?: boolean;
    onNewChapters?: (novel: NovelRow, chapterIds: number[]) => void;
    onProgress?: (done: number, total: number, current: string) => void;
  } = {},
): Promise<UpdateResult> {
  const allNovels = db.all<NovelRow & { nextUpdate: string | null }>(
    'SELECT * FROM Novel WHERE inLibrary = 1 AND (isLocal IS NULL OR isLocal = 0)',
  );
  const { kept: novels, skippedNotDue } = opts.smartFilters
    ? filterSmartUpdateNovels(allNovels, opts.smartFilters)
    : { kept: allNovels, skippedNotDue: 0 };
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  settings.set(
    'LAST_UPDATE_TIME',
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
      `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
  );

  const byPlugin = new Map<string, NovelRow[]>();
  for (const novel of novels) {
    const list = byPlugin.get(novel.pluginId) ?? [];
    list.push(novel);
    byPlugin.set(novel.pluginId, list);
  }

  let checked = 0;
  let newChapters = 0;
  const errors: string[] = [];

  const queues = [...byPlugin.values()];
  const workers = Array.from({ length: Math.min(3, queues.length) }, async () => {
    while (queues.length) {
      const queue = queues.shift()!;
      for (const novel of queue) {
        opts.onProgress?.(checked, novels.length, novel.name);
        try {
          const plugin = getPlugin(novel.pluginId);
          const source = await plugin.parseNovel(novel.path);
          const updated = upsertNovel(db, novel.pluginId, {
            ...source,
            path: source.path ?? novel.path,
          });
          const hadChapters = (novel.totalChapters ?? 0) > 0;
          let newIds = upsertChapters(
            db,
            updated.id,
            source.chapters ?? [],
            0,
            hadChapters,
          );
          if (source.totalPages && source.totalPages > 1 && plugin.parsePage) {
            let position = (source.chapters ?? []).length;
            for (let page = 2; page <= source.totalPages; page++) {
              try {
                const result = await plugin.parsePage(novel.path, String(page));
                newIds = newIds.concat(
                  upsertChapters(db, updated.id, result.chapters ?? [], position, hadChapters),
                );
                position += (result.chapters ?? []).length;
              } catch {
                /* page errors swallowed, as Android */
              }
            }
          }
          newChapters += newIds.length;
          updateNovelSchedule(db, updated.id);
          if (opts.downloadNewChapters && newIds.length) {
            for (let i = 0; i < newIds.length; i += 100) {
              opts.onNewChapters?.(updated, newIds.slice(i, i + 100));
            }
          }
          await sleep(1000);
        } catch (e) {
          errors.push(`${novel.name}: ${e instanceof Error ? e.message : e}`);
        }
        checked++;
      }
    }
  });
  await Promise.allSettled(workers);
  opts.onProgress?.(checked, novels.length, '');
  return { checked, newChapters, errors, skippedNotDue };
}

export interface UpdateChapterRow extends ChapterRow {
  novelName: string;
  novelCover: string | null;
  pluginId: string;
}

export function getUpdates(db: LnReaderDb, limit = 500): UpdateChapterRow[] {
  return db.all<UpdateChapterRow>(
    `SELECT Chapter.*, Novel.name AS novelName, Novel.cover AS novelCover,
            Novel.pluginId AS pluginId
     FROM Chapter JOIN Novel ON Novel.id = Chapter.novelId
     WHERE Chapter.updatedTime IS NOT NULL
     ORDER BY Chapter.updatedTime DESC LIMIT ?`,
    [limit],
  );
}

export interface HistoryRow extends ChapterRow {
  novelName: string;
  novelCover: string | null;
  pluginId: string;
  novelPath: string;
}

export function getHistory(db: LnReaderDb, limit = 200): HistoryRow[] {
  return db.all<HistoryRow>(
    `SELECT Chapter.*, Novel.name AS novelName, Novel.cover AS novelCover,
            Novel.pluginId AS pluginId, Novel.path AS novelPath
     FROM Chapter JOIN Novel ON Novel.id = Chapter.novelId
     WHERE Chapter.readTime IS NOT NULL
     ORDER BY Chapter.readTime DESC LIMIT ?`,
    [limit],
  );
}

export function clearHistoryChapter(db: LnReaderDb, chapterId: number): void {
  db.run('UPDATE Chapter SET readTime = NULL WHERE id = ?', [chapterId]);
}

export function clearHistoryNovels(db: LnReaderDb, novelIds: number[]): void {
  for (const novelId of novelIds) {
    db.run(
      'UPDATE Chapter SET readTime = NULL WHERE novelId = ? AND readTime IS NOT NULL',
      [novelId],
    );
  }
}

export function clearAllHistory(db: LnReaderDb): void {
  db.run('UPDATE Chapter SET readTime = NULL WHERE readTime IS NOT NULL');
}

export interface DownloadsOverview {
  novelId: number;
  novelName: string;
  novelCover: string | null;
  pluginId: string;
  downloaded: number;
}

export function getDownloadsOverview(db: LnReaderDb): DownloadsOverview[] {
  return db.all<DownloadsOverview>(
    `SELECT Novel.id AS novelId, Novel.name AS novelName, Novel.cover AS novelCover,
            Novel.pluginId AS pluginId, COUNT(Chapter.id) AS downloaded
     FROM Novel JOIN Chapter ON Chapter.novelId = Novel.id
     WHERE Chapter.isDownloaded = 1 AND (Novel.isLocal IS NULL OR Novel.isLocal = 0)
     GROUP BY Novel.id ORDER BY Novel.name COLLATE NOCASE`,
  );
}
