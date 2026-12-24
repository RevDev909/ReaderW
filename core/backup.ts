import * as fs from 'fs';
import * as path from 'path';
import JSZip from 'jszip';
import { LnReaderDb, NovelRow } from './db';
import { ChapterRow } from './novelService';
import { SettingsStore } from './settings';

/**
 * Backup format v2, identical to Android (see
 * understanding/data/backup-restore.md): Version.json manifest,
 * NovelAndChapters/<id>.json, Covers/<id>, Category.json,
 * Setting.json (exclusions applied), Plugins.json, nested
 * plugins.zip / novel-files.zip. Restore is a merge with id
 * remapping. V1 archives (download.zip) restore too.
 */

export interface BackupOptions {
  library: boolean;
  settings: boolean;
  plugins: boolean;
  downloadedFiles: boolean;
}

const SETTING_EXCLUSIONS = new Set([
  'APP_SERVICE',
  'TRACKED_NOVEL_PREFIX',
  'SELF_HOST_BACKUP',
  'WEBDAV_BACKUP_CONFIG',
  'S3_BACKUP_CONFIG',
  'LAST_UPDATE_TIME',
  'INSTALL_PLUGINS',
]);

async function zipDirectory(dir: string): Promise<Buffer> {
  const zip = new JSZip();
  let any = false;
  const walk = (current: string, prefix: string) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, rel);
      else {
        zip.file(rel, fs.readFileSync(full));
        any = true;
      }
    }
  };
  walk(dir, '');
  if (!any) zip.file('.lnreader-empty-section', '');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function createBackup(
  db: LnReaderDb,
  settings: SettingsStore,
  dataDir: string,
  appVersion: string,
  options: BackupOptions,
): Promise<Buffer> {
  const opts = { ...options };
  if (!opts.library) opts.downloadedFiles = false;
  const zip = new JSZip();
  zip.file(
    'Version.json',
    JSON.stringify({ appVersion, formatVersion: 2, sections: opts }),
  );

  if (opts.library) {
    const novels = db.all<NovelRow>('SELECT * FROM Novel');
    for (const novel of novels) {
      const chapters = db.all<ChapterRow>(
        'SELECT * FROM Chapter WHERE novelId = ? ORDER BY position, page, id',
        [novel.id],
      ).map(ch => ({
        ...ch,
        isDownloaded: opts.downloadedFiles ? ch.isDownloaded : 0,
      }));
      let cover = novel.cover;
      if (cover && cover.startsWith('file://')) {
        const localPath = decodeURIComponent(cover.replace(/^file:\/\//, ''));
        const rel = path.relative(dataDir, localPath).replace(/\\/g, '/');
        if (fs.existsSync(localPath)) {
          zip.file(`Covers/${novel.id}`, fs.readFileSync(localPath));
          cover = `/${rel}`;
        } else {
          cover = opts.downloadedFiles ? `/${rel}` : null;
        }
      }
      zip.file(
        `NovelAndChapters/${novel.id}.json`,
        JSON.stringify({ ...novel, cover, chapters }),
      );
    }
    const categories = db.all<{ id: number; name: string; sort: number }>(
      'SELECT * FROM Category ORDER BY sort, id',
    );
    zip.file(
      'Category.json',
      JSON.stringify(
        categories.map(cat => ({
          ...cat,
          novelIds: db
            .all<{ novelId: number }>(
              'SELECT novelId FROM NovelCategory WHERE categoryId = ? AND (pinned IS NULL OR pinned = 0)',
              [cat.id],
            )
            .map(r => r.novelId),
          pinnedNovelIds: db
            .all<{ novelId: number }>(
              'SELECT novelId FROM NovelCategory WHERE categoryId = ? AND pinned = 1',
              [cat.id],
            )
            .map(r => r.novelId),
        })),
      ),
    );
  }

  if (opts.settings) {
    const dump: Record<string, unknown> = {};
    for (const key of settings.keys()) {
      if (SETTING_EXCLUSIONS.has(key)) continue;
      const value = settings.get<unknown>(key, null);
      dump[key] =
        typeof value === 'string' || typeof value === 'boolean'
          ? value
          : JSON.stringify(value);
    }
    zip.file('Setting.json', JSON.stringify(dump));
  }

  if (opts.plugins) {
    const registry = settings.get<unknown>('INSTALL_PLUGINS', []);
    zip.file(
      'Plugins.json',
      typeof registry === 'string' ? registry : JSON.stringify(registry),
    );
    zip.file('plugins.zip', await zipDirectory(path.join(dataDir, 'Plugins')));
  }
  if (opts.downloadedFiles) {
    zip.file('novel-files.zip', await zipDirectory(path.join(dataDir, 'Novels')));
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export interface RestoreResult {
  novels: number;
  categories: number;
  warnings: string[];
}

const NOVEL_COLUMNS = [
  'path', 'pluginId', 'name', 'cover', 'summary', 'author', 'artist',
  'status', 'genres', 'inLibrary', 'isLocal', 'totalPages', 'lastReadAt',
  'lastUpdatedAt', 'fetchInterval', 'nextUpdate',
];
const CHAPTER_COLUMNS = [
  'path', 'name', 'releaseTime', 'bookmark', 'unread', 'readTime',
  'isDownloaded', 'updatedTime', 'chapterNumber', 'page', 'position',
  'progress', 'scanlator', 'timeSpent',
];

function safeJoin(root: string, entry: string): string | null {
  const dest = path.normalize(path.join(root, entry));
  return dest.startsWith(path.normalize(root)) ? dest : null;
}

export async function restoreBackup(
  db: LnReaderDb,
  settings: SettingsStore,
  dataDir: string,
  archive: Buffer,
): Promise<RestoreResult> {
  const zip = await JSZip.loadAsync(archive);
  const warnings: string[] = [];

  let formatVersion = 1;
  let sections: BackupOptions = {
    library: true,
    settings: true,
    plugins: true,
    downloadedFiles: true,
  };
  const versionFile = zip.file('Version.json');
  if (versionFile) {
    const text = await versionFile.async('string');
    if (text.length > 1024 * 1024) throw new Error('Unsupported backup format');
    try {
      const manifest = JSON.parse(text);
      if (manifest.formatVersion > 2) throw new Error('Unsupported backup format');
      if (manifest.formatVersion === 2) {
        formatVersion = 2;
        sections = { ...sections, ...manifest.sections };
      }
    } catch (e) {
      if (e instanceof Error && e.message === 'Unsupported backup format') throw e;
    }
  }

  // Novels + chapters (merge, chapters replaced per novel).
  const novelIdMap = new Map<number, number>();
  const chapterIdMap = new Map<number, number>();
  let novelCount = 0;
  if (sections.library) {
    const entries = Object.keys(zip.files).filter(
      name => name.startsWith('NovelAndChapters/') && name.endsWith('.json'),
    );
    for (const entry of entries) {
      try {
        const data = JSON.parse(await zip.file(entry)!.async('string'));
        if (typeof data.pluginId !== 'string' || typeof data.path !== 'string') {
          warnings.push(`Skipped ${entry}: invalid novel`);
          continue;
        }
        const backupNovelId = data.id;
        const existing = db.get<NovelRow>(
          'SELECT * FROM Novel WHERE path = ? AND pluginId = ?',
          [data.path, data.pluginId],
        );
        let restoredId: number;
        const values = NOVEL_COLUMNS.map(col => data[col] ?? null);
        if (existing) {
          restoredId = existing.id;
          db.run(
            `UPDATE Novel SET ${NOVEL_COLUMNS.map(c => `${c} = ?`).join(', ')} WHERE id = ?`,
            [...values, restoredId],
          );
        } else {
          db.run(
            `INSERT INTO Novel (${NOVEL_COLUMNS.join(', ')}) VALUES (${NOVEL_COLUMNS.map(() => '?').join(', ')})`,
            values,
          );
          restoredId = db.get<{ id: number }>(
            'SELECT id FROM Novel WHERE path = ? AND pluginId = ?',
            [data.path, data.pluginId],
          )!.id;
        }
        novelIdMap.set(backupNovelId, restoredId);

        db.run('DELETE FROM Chapter WHERE novelId = ?', [restoredId]);
        for (const ch of data.chapters ?? []) {
          db.run(
            `INSERT INTO Chapter (novelId, ${CHAPTER_COLUMNS.join(', ')})
             VALUES (?, ${CHAPTER_COLUMNS.map(() => '?').join(', ')})`,
            [restoredId, ...CHAPTER_COLUMNS.map(col => ch[col] ?? null)],
          );
          const row = db.get<{ id: number }>(
            'SELECT id FROM Chapter WHERE novelId = ? AND path = ?',
            [restoredId, ch.path],
          );
          if (row && ch.id) chapterIdMap.set(ch.id, row.id);
        }
        // Recompute counters (triggers already maintain on insert/delete,
        // but cover rewrite below needs final state).
        const coverFile = zip.file(`Covers/${backupNovelId}`);
        if (coverFile) {
          const folder = path.join(dataDir, 'Novels', data.pluginId, String(restoredId));
          fs.mkdirSync(folder, { recursive: true });
          const coverPath = path.join(folder, 'cover.png');
          fs.writeFileSync(coverPath, await coverFile.async('nodebuffer'));
          db.run('UPDATE Novel SET cover = ? WHERE id = ?', [
            `file:///${coverPath.replace(/\\/g, '/')}`,
            restoredId,
          ]);
        } else if (typeof data.cover === 'string' && data.cover.startsWith('/Novels/')) {
          const local = path.join(
            dataDir,
            data.cover.replace(/^\/Novels\/[^/]+\/\d+/, `Novels/${data.pluginId}/${restoredId}`),
          );
          db.run('UPDATE Novel SET cover = ? WHERE id = ?', [
            `file:///${local.replace(/\\/g, '/')}`,
            restoredId,
          ]);
        }
        novelCount++;
      } catch (e) {
        warnings.push(`Failed ${entry}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }

  // Categories merged by name.
  let categoryCount = 0;
  const categoryFile = zip.file('Category.json');
  if (sections.library && categoryFile) {
    try {
      const categories = JSON.parse(await categoryFile.async('string'));
      for (const cat of categories) {
        let row =
          cat.id === 1
            ? db.get<{ id: number }>('SELECT id FROM Category WHERE id = 1')
            : db.get<{ id: number }>('SELECT id FROM Category WHERE name = ?', [cat.name]);
        if (!row) {
          db.run('INSERT INTO Category (name, sort) VALUES (?, ?)', [
            cat.name,
            cat.sort ?? 0,
          ]);
          row = db.get<{ id: number }>('SELECT id FROM Category WHERE name = ?', [cat.name]);
        }
        if (!row) continue;
        for (const backupId of cat.novelIds ?? []) {
          const restored = novelIdMap.get(backupId);
          if (restored) {
            db.run(
              'INSERT OR IGNORE INTO NovelCategory (novelId, categoryId, pinned) VALUES (?, ?, 0)',
              [restored, row.id],
            );
          }
        }
        for (const backupId of cat.pinnedNovelIds ?? []) {
          const restored = novelIdMap.get(backupId);
          if (restored) {
            db.run(
              'INSERT OR IGNORE INTO NovelCategory (novelId, categoryId, pinned) VALUES (?, ?, 1)',
              [restored, row.id],
            );
          }
        }
        categoryCount++;
      }
    } catch (e) {
      warnings.push(`Categories failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  // Settings.
  let v1Registry: string | null = null;
  const settingFile = zip.file('Setting.json');
  if (sections.settings && settingFile) {
    try {
      const dump = JSON.parse(await settingFile.async('string'));
      for (const [key, value] of Object.entries(dump)) {
        if (key === 'INSTALL_PLUGINS') {
          v1Registry = typeof value === 'string' ? value : JSON.stringify(value);
          continue;
        }
        if (SETTING_EXCLUSIONS.has(key)) continue;
        if (typeof value === 'string') {
          try {
            settings.set(key, JSON.parse(value));
          } catch {
            settings.set(key, value);
          }
        } else {
          settings.set(key, value);
        }
      }
    } catch (e) {
      warnings.push(`Settings failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  // Plugin registry union.
  if (sections.plugins) {
    try {
      const registryText =
        formatVersion === 2
          ? await zip.file('Plugins.json')?.async('string')
          : v1Registry;
      if (registryText) {
        const restored = JSON.parse(registryText) as { id: string }[];
        const current = settings.get<{ id: string }[]>('INSTALL_PLUGINS', []);
        const merged = new Map(current.map(p => [p.id, p]));
        for (const p of restored) merged.set(p.id, p);
        settings.set('INSTALL_PLUGINS', [...merged.values()]);
      }
    } catch (e) {
      warnings.push(`Plugin registry failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  // File sections.
  const extractTree = async (
    nested: JSZip,
    destRoot: string,
    remapNovelFiles: boolean,
  ) => {
    for (const entry of Object.values(nested.files)) {
      if (entry.dir || entry.name === '.lnreader-empty-section') continue;
      let rel = entry.name;
      if (remapNovelFiles) {
        const match = /^([^/]+)\/(\d+)\/(?:(\d+)\/)?(.+)$/.exec(rel);
        if (match) {
          const [, pluginId, backupNovelId, backupChapterId, rest] = match;
          const restoredNovel = novelIdMap.get(Number(backupNovelId));
          if (!restoredNovel) continue;
          if (backupChapterId) {
            const restoredChapter = chapterIdMap.get(Number(backupChapterId));
            if (!restoredChapter) continue;
            rel = `${pluginId}/${restoredNovel}/${restoredChapter}/${rest}`;
          } else {
            rel = `${pluginId}/${restoredNovel}/${rest}`;
          }
        }
      }
      const dest = safeJoin(destRoot, rel);
      if (!dest) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, await entry.async('nodebuffer'));
    }
  };

  try {
    if (formatVersion === 2) {
      const pluginsZip = zip.file('plugins.zip');
      if (sections.plugins && pluginsZip) {
        await extractTree(
          await JSZip.loadAsync(await pluginsZip.async('nodebuffer')),
          path.join(dataDir, 'Plugins'),
          false,
        );
      }
      const filesZip = zip.file('novel-files.zip');
      if (sections.downloadedFiles && filesZip) {
        await extractTree(
          await JSZip.loadAsync(await filesZip.async('nodebuffer')),
          path.join(dataDir, 'Novels'),
          true,
        );
      }
    } else {
      const downloadZip = zip.file('download.zip');
      if (downloadZip) {
        const nested = await JSZip.loadAsync(await downloadZip.async('nodebuffer'));
        for (const entry of Object.values(nested.files)) {
          if (entry.dir) continue;
          if (entry.name.startsWith('Plugins/')) {
            const dest = safeJoin(
              path.join(dataDir, 'Plugins'),
              entry.name.slice('Plugins/'.length),
            );
            if (dest) {
              fs.mkdirSync(path.dirname(dest), { recursive: true });
              fs.writeFileSync(dest, await entry.async('nodebuffer'));
            }
          }
        }
        // Novels/ tree with remapping.
        const novelsOnly = new JSZip();
        for (const entry of Object.values(nested.files)) {
          if (!entry.dir && entry.name.startsWith('Novels/')) {
            novelsOnly.file(
              entry.name.slice('Novels/'.length),
              await entry.async('nodebuffer'),
            );
          }
        }
        await extractTree(novelsOnly, path.join(dataDir, 'Novels'), true);
      }
    }
  } catch (e) {
    warnings.push(`File sections failed: ${e instanceof Error ? e.message : e}`);
  }

  return { novels: novelCount, categories: categoryCount, warnings };
}
