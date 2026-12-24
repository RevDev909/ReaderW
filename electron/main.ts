import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, powerSaveBlocker, safeStorage, screen, session, shell, Tray } from 'electron';
import * as http from 'http';
import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { LnReaderDb, getCategories, getLibraryNovels } from '../core/db';
import { SettingsStore, SettingKeys } from '../core/settings';
import { PluginManager, OFFICIAL_REPOSITORY_URL } from '../core/pluginManager';
import { PluginItem } from '../core/pluginTypes';
import { PluginStorage, popularNovelsWithDefaults } from '../core/pluginRuntime';
import {
  hiddenFetch,
  noteSiteCheckDidNotHelp,
  requestChallengeVerification,
  renderedChapterHtml,
} from './challenge';
import {
  fetchNovelDetail,
  getCachedNovelDetail,
  libraryPaths,
  setInLibrary,
} from '../core/novelService';
import {
  getChapterRow,
  getNovelChapters,
  loadChapter,
  markChapterRead,
  saveChapterProgress,
  toggleChapterBookmark,
} from '../core/readerService';
import {
  DownloadManager,
  getDownloadsOverview,
  getHistory,
  clearHistoryChapter,
  clearHistoryNovels,
  clearAllHistory,
  getUpdates,
  updateLibrary,
} from '../core/downloads';
import { createBackup, restoreBackup, BackupOptions } from '../core/backup';
import { FileSecretStore, SecretStore } from '../core/secrets';
import {
  clearS3Config,
  clearWebDavConfig,
  DriveBackupClient,
  getS3Config,
  getWebDavConfig,
  S3BackupClient,
  S3Config,
  saveS3Config,
  saveWebDavConfig,
  WebDavBackupClient,
  WebDavConfig,
} from '../core/cloudBackup';
import { DriveAuth, driveAuthUrl, pkcePair } from '../core/driveAuth';
import { detectDriveFolders, DriveFolderClient } from '../core/driveFolder';
import {
  bulkChapters,
  bulkNovels,
  getStatistics,
  migrateNovel,
} from '../core/migration';
import {
  clearCachedNovels,
  clearUpdates,
  deleteReadChapters,
  updateNovelInfo,
} from '../core/advanced';
import {
  getUpcomingNovels,
  setNovelFetchInterval,
  updateNovelSchedule,
} from '../core/releaseSchedule';
import {
  aniListAuthUrl,
  completeAniListAuth,
  completeMalAuth,
  malAuthUrl,
  malPkceChallenge,
  SearchResult,
  TrackerName,
  TrackerService,
  UserListEntry,
} from '../core/trackers';
import { exportEpub, importEpub } from '../core/epub';
import {
  createCategory,
  deleteCategory,
  getLibraryNovelsWithCategories,
  getNovelCategoryIds,
  renameCategory,
  setNovelCategories,
} from '../core/library';

/**
 * LNReader for Windows — main process.
 * Data lives in the per-user app data folder (app.getPath('userData')),
 * mirroring the Android layout: SQLite/lnreader.db, Novels/, Plugins/,
 * settings.json.
 */
app.setName('LNReader');

// Plugins are arbitrary JS; a stray rejected promise inside one must
// not take the whole app down.
process.on('unhandledRejection', reason => {
  console.error('[plugin] unhandled rejection:', reason);
});

let mainWindow: BrowserWindow | null = null;
let db: LnReaderDb;
let settings: SettingsStore;
let plugins: PluginManager;
let downloads: DownloadManager;
let secrets: SecretStore;
let driveAuth: DriveAuth;
let trackers: TrackerService;
let updateProgress: { done: number; total: number; current: string } | null = null;
let libraryUpdateRunning = false;

async function runLibraryUpdate() {
  if (libraryUpdateRunning) {
    return { checked: 0, newChapters: 0, errors: ['Update already running'] };
  }
  libraryUpdateRunning = true;
  const app = settings.get<Record<string, unknown>>('APP_SETTINGS', {});
  try {
    return await updateLibrary(db, settings, id => plugins.ensurePlugin(id), {
      smartFilters: {
        skipCompleted: app.smartUpdateSkipCompleted === true,
        skipUnstarted: app.smartUpdateSkipUnstarted === true,
        skipWithUnread: app.smartUpdateSkipWithUnread === true,
        skipNotDue: app.smartUpdateSkipNotDue === true,
      },
      downloadNewChapters: settings.get<boolean>('DOWNLOAD_NEW_CHAPTERS', false),
      onNewChapters: (novel, ids) => downloads.enqueue(novel, ids),
      onProgress: (done, total, current) => {
        updateProgress = { done, total, current };
      },
    });
  } finally {
    libraryUpdateRunning = false;
    updateProgress = null;
  }
}

function startLibraryUpdateScheduler(): void {
  const check = async (launch: boolean) => {
    const app = settings.get<Record<string, unknown>>('APP_SETTINGS', {});
    if (launch && app.updateLibraryOnLaunch === true) {
      await runLibraryUpdate().catch(error =>
        console.error('[library-update]', error),
      );
      return;
    }
    const intervalHours = Number(app.automaticLibraryUpdateIntervalHours ?? 0);
    if (![12, 24, 48, 72, 168].includes(intervalHours)) return;
    const last = Number(app.lastAutomaticLibraryUpdateAt ?? 0);
    if (Date.now() - last < intervalHours * 60 * 60 * 1000) return;
    settings.set('APP_SETTINGS', {
      ...app,
      lastAutomaticLibraryUpdateAt: Date.now(),
    });
    await runLibraryUpdate().catch(error =>
      console.error('[library-update]', error),
    );
  };
  setTimeout(() => void check(true), 20 * 1000);
  setInterval(() => void check(false), 15 * 60 * 1000);
}

function dataDir(): string {
  return app.getPath('userData');
}

async function initServices(): Promise<void> {
  const dir = dataDir();
  for (const sub of ['Novels', 'Plugins']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  settings = new SettingsStore(dir);
  // Secrets (cloud passwords/keys, Drive tokens) encrypted with DPAPI
  // via safeStorage when available — Android SecureStore equivalent.
  secrets = new FileSecretStore(
    dir,
    safeStorage.isEncryptionAvailable()
      ? {
          encrypt: plain =>
            safeStorage.encryptString(plain).toString('base64'),
          decrypt: cipher =>
            safeStorage.decryptString(Buffer.from(cipher, 'base64')),
        }
      : undefined,
  );
  driveAuth = new DriveAuth(secrets);
  trackers = new TrackerService(settings);
  db = await LnReaderDb.open(dir);
  // One UA everywhere, matching the bundled Chromium version, because
  // Cloudflare clearance cookies are bound to the UA that earned them
  // (Android uses the device WebView UA for fetch and WebViews alike).
  const userAgent =
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ` +
    `(KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
  session.defaultSession.setUserAgent(userAgent);
  const debugLog = (message: string) => {
    try {
      const logPath = path.join(dir, 'debug.log');
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
        fs.renameSync(logPath, `${logPath}.old`);
      }
      fs.appendFileSync(
        path.join(dir, 'debug.log'),
        `${new Date().toISOString()} ${message}\n`,
      );
    } catch {
      /* diagnostics only */
    }
  };
  plugins = new PluginManager(dir, db, settings, {
    userAgent,
    debug: debugLog,
    // Chromium network stack + automatic session cookies: the retry
    // after a site check carries the clearance cookie with the same
    // TLS fingerprint as the check window itself.
    fetchImpl: (url, init) => session.defaultSession.fetch(url, init),
    onChallenge: (url, ua) => requestChallengeVerification(mainWindow, url, ua),
    onChallengeDidNotHelp: noteSiteCheckDidNotHelp,
    onHiddenFetch: (url, options) => hiddenFetch(url, options),
  });
  // Load installed plugin bundles in the background (Android pattern:
  // don't block first paint indefinitely on plugin initialization).
  downloads = new DownloadManager({
    dataDir: dir,
    db,
    getPlugin: pluginId => plugins.ensurePlugin(pluginId),
    fetchImpl: (url, init) => session.defaultSession.fetch(url, init),
    cooldownMs: () => {
      const ms = Number(appSettings().chapterDownloadCooldownMs);
      return Number.isFinite(ms) && ms >= 0 ? ms : 300;
    },
  });
  void plugins.initializeInstalled();
  void plugins.refreshPlugins().catch(() => undefined);
}

function browseState() {
  return {
    repositories: plugins.repositories(),
    installed: plugins.installed(),
    available: plugins.available(),
    pinned: plugins.pinned(),
    officialRepositoryUrl: OFFICIAL_REPOSITORY_URL,
  };
}


// ---------------------------------------------------------------- OAuth

/** Loopback redirect for AniList / MyAnimeList / Google Drive login. */
export const OAUTH_REDIRECT_URI = 'http://127.0.0.1:53682/callback';
const OAUTH_PORT = 53682;

/**
 * Open the provider login in a browser window and resolve with the full
 * redirect URL (fragment included, for AniList's implicit flow). A
 * loopback server also answers the redirect so the window lands on a
 * friendly page instead of a connection error.
 */
function runOAuthWindow(authUrl: string, title: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<html><body style="font-family:sans-serif;text-align:center;padding:40px">' +
          '<h2>Login complete</h2><p>You can close this window and return to ReaderW.</p>' +
          '</body></html>',
      );
      if (req.url && req.url.startsWith('/callback')) {
        finish(`http://127.0.0.1:${OAUTH_PORT}${req.url}`);
      }
    });
    const win = new BrowserWindow({
      width: 560,
      height: 760,
      parent: mainWindow ?? undefined,
      modal: !!mainWindow,
      title,
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    const timer = setTimeout(() => {
      finish(undefined, new Error('Login timed out — please try again'));
    }, 5 * 60 * 1000);
    function finish(url?: string, error?: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close();
      if (!win.isDestroyed()) win.close();
      if (error) reject(error);
      else resolve(url as string);
    }
    const checkUrl = (url: string) => {
      if (url.startsWith(OAUTH_REDIRECT_URI)) finish(url);
    };
    win.webContents.on('will-navigate', (_e, url) => checkUrl(url));
    win.webContents.on('will-redirect', (_e, url) => checkUrl(url));
    win.webContents.on('did-navigate', (_e, url) => checkUrl(url));
    win.on('closed', () => {
      if (!settled) finish(undefined, new Error('Login cancelled'));
    });
    server.on('error', () => {
      // Port busy: window navigation interception still catches the
      // redirect URL, the page itself just fails to load afterwards.
    });
    server.listen(OAUTH_PORT, '127.0.0.1');
    void win.loadURL(authUrl);
  });
}

/** Open a URL in Google Chrome if installed, else the default browser. */
function openInChrome(url: string): void {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'Google',
      'Chrome',
      'Application',
      'chrome.exe',
    ),
  ];
  const chrome = candidates.find(candidate => {
    try {
      return fs.existsSync(candidate);
    } catch {
      return false;
    }
  });
  if (chrome) {
    spawn(chrome, [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    void shell.openExternal(url);
  }
}

/**
 * OAuth login in the user's real browser (Google Chrome): sign-in
 * happens in Chrome with the user's Google account, the loopback
 * redirect delivers the code back to LNReader. No in-app webview.
 */
function runOAuthInBrowser(authUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<html><body style="font-family:sans-serif;text-align:center;padding:40px">' +
          '<h2>Login complete</h2><p>You can close this tab and return to ReaderW.</p>' +
          '</body></html>',
      );
      if (req.url && req.url.startsWith('/callback')) {
        finish(`http://127.0.0.1:${OAUTH_PORT}${req.url}`);
      }
    });
    const timer = setTimeout(() => {
      finish(undefined, new Error('Login timed out — please try again'));
    }, 5 * 60 * 1000);
    function finish(url?: string, error?: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close();
      if (error) reject(error);
      else resolve(url as string);
    }
    server.on('error', error => finish(undefined, error));
    server.listen(OAUTH_PORT, '127.0.0.1', () => openInChrome(authUrl));
  });
}

function pushTrackerProgress(chapterId: number): void {
  const row = db.get<{
    novelId: number;
    chapterName: string;
    chapterNumber: number | null;
    novelName: string;
  }>(
    `SELECT c.novelId AS novelId, c.name AS chapterName,
            c.chapterNumber AS chapterNumber, n.name AS novelName
     FROM Chapter c JOIN Novel n ON n.id = c.novelId WHERE c.id = ?`,
    [chapterId],
  );
  if (!row) return;
  void trackers
    .updateProgressForChapter(
      row.novelId,
      row.novelName,
      row.chapterName,
      row.chapterNumber,
    )
    .then(result => {
      for (const error of result.errors) console.error('[tracker]', error);
    })
    .catch(error => console.error('[tracker]', error));
}

// ---------------------------------------------------------------- automatic backup

interface AppSettingsShape {
  automaticBackupIntervalHours?: number;
  automaticBackupDirectoryUri?: string;
  automaticBackupDirectoryName?: string;
  automaticBackupOptions?: BackupOptions;
  automaticBackupDestination?: 'local' | 'drive';
  lastAutomaticBackupAt?: number;
  [key: string]: unknown;
}

function appSettings(): AppSettingsShape {
  return settings.get<AppSettingsShape>('APP_SETTINGS', {});
}

function setAppSettings(patch: Partial<AppSettingsShape>): AppSettingsShape {
  const next = { ...appSettings(), ...patch };
  settings.set('APP_SETTINGS', next);
  return next;
}

async function runAutomaticBackupIfDue(force = false): Promise<string | null> {
  const current = appSettings();
  const intervalHours = current.automaticBackupIntervalHours ?? 0;
  const dir = current.automaticBackupDirectoryUri;
  const destination = current.automaticBackupDestination ?? 'local';
  if (destination === 'local' && !dir) return null;
  if (!force && intervalHours <= 0) return null;
  if (destination === 'drive' && !driveAuth?.isLoggedIn()) {
    if (force) throw new Error('Sign in to Google Drive first');
    return null;
  }
  const last = current.lastAutomaticBackupAt ?? 0;
  if (!force && Date.now() - last < intervalHours * 60 * 60 * 1000) return null;
  const options = current.automaticBackupOptions ?? {
    library: true,
    settings: true,
    plugins: true,
    downloadedFiles: true,
  };
  const buffer = await createBackup(db, settings, dataDir(), app.getVersion(), options);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const name =
    `lnreader_backup_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `_${pad(now.getHours())}_${pad(now.getMinutes())}.zip`;
  if (destination === 'drive') {
    const client = new DriveBackupClient(() => driveAuth.accessToken());
    const uploaded = await client.uploadBackup(name, buffer);
    setAppSettings({ lastAutomaticBackupAt: Date.now() });
    return uploaded;
  }
  fs.mkdirSync(dir!, { recursive: true });
  const filePath = path.join(dir!, name);
  fs.writeFileSync(filePath, buffer);
  setAppSettings({ lastAutomaticBackupAt: Date.now() });
  return filePath;
}

function startAutomaticBackupScheduler(): void {
  // Android schedules automatic (local-folder) backups in the
  // background; on Windows the app checks on launch and every 15 min
  // while running. Cloud backup stays manual, as on Android.
  const check = () => {
    void runAutomaticBackupIfDue().catch(error =>
      console.error('[auto-backup]', error),
    );
  };
  setTimeout(check, 30 * 1000);
  setInterval(check, 15 * 60 * 1000);
}

function registerIpc(): void {
  ipcMain.handle('library:getNovels', () => getLibraryNovelsWithCategories(db));
  ipcMain.handle('categories:create', (_e, name: string) => createCategory(db, name));
  ipcMain.handle('categories:rename', (_e, id: number, name: string) =>
    renameCategory(db, id, name),
  );
  ipcMain.handle('categories:delete', (_e, id: number) => deleteCategory(db, id));
  ipcMain.handle('novel:categories', (_e, novelId: number) =>
    getNovelCategoryIds(db, novelId),
  );
  ipcMain.handle('novel:setCategories', (_e, novelId: number, ids: number[]) =>
    setNovelCategories(db, novelId, ids),
  );
  ipcMain.handle('library:getCategories', () => getCategories(db));
  ipcMain.handle('settings:get', (_e, key: string, fallback: unknown) =>
    settings.get(key, fallback),
  );
  ipcMain.handle('settings:set', (_e, key: string, value: unknown) => {
    settings.set(key, value);
  });
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    dataDir: dataDir(),
    themeMode: settings.get(SettingKeys.themeMode, 'system'),
  }));
  ipcMain.handle('app:openExternal', (_e, url: string) => shell.openExternal(url));

  // Browse / plugins
  ipcMain.handle('browse:getState', () => browseState());
  ipcMain.handle('browse:refresh', async () => {
    const result = await plugins.refreshPlugins();
    return { ...browseState(), failedRepositories: result.failedRepositories };
  });
  ipcMain.handle('repos:add', (_e, url: string) => {
    plugins.addRepository(url);
    return browseState();
  });
  ipcMain.handle('repos:remove', (_e, id: number) => {
    plugins.removeRepository(id);
    return browseState();
  });
  ipcMain.handle('repos:setEnabled', (_e, id: number, enabled: boolean) => {
    plugins.setRepositoryEnabled(id, enabled);
    return browseState();
  });
  ipcMain.handle('plugins:install', async (_e, item: PluginItem) => {
    await plugins.install(item);
    return browseState();
  });
  ipcMain.handle('plugins:uninstall', (_e, id: string) => {
    plugins.uninstall(id);
    return browseState();
  });
  ipcMain.handle('plugins:togglePin', (_e, id: string) => {
    plugins.togglePin(id);
    return browseState();
  });

  // Source browsing
  ipcMain.handle(
    'source:popular',
    async (
      _e,
      pluginId: string,
      page: number,
      showLatest: boolean,
      filterValues?: Record<string, unknown>,
    ) => {
      const plugin = plugins.ensurePlugin(pluginId);
      plugins.setLastUsed(pluginId);
      let novels;
      if (filterValues && plugin.filters) {
        const filters = Object.fromEntries(
          Object.entries(plugin.filters).map(([key, def]) => [
            key,
            {
              ...(def as object),
              value:
                key in filterValues
                  ? filterValues[key]
                  : (def as { value: unknown }).value,
            },
          ]),
        );
        novels = await plugin.popularNovels(page, {
          showLatestNovels: showLatest,
          filters: filters as never,
        });
      } else {
        novels = await popularNovelsWithDefaults(plugin, page, showLatest);
      }
      return { novels, libraryPaths: libraryPaths(db, pluginId) };
    },
  );
  ipcMain.handle('source:filters', (_e, pluginId: string) => {
    const plugin = plugins.ensurePlugin(pluginId);
    return plugin.filters ?? null;
  });
  ipcMain.handle('plugin:settings', (_e, pluginId: string) => {
    const plugin = plugins.ensurePlugin(pluginId);
    const defs = (plugin.pluginSettings ?? {}) as Record<
      string,
      { value: unknown; label: string; type?: string; options?: { label: string; value: string }[] }
    >;
    const storage = new PluginStorage(dataDir(), pluginId);
    return Object.entries(defs).map(([key, def]) => ({
      key,
      label: def.label ?? key,
      type: def.type ?? 'Text',
      options: def.options ?? [],
      value: storage.get(key) ?? def.value,
    }));
  });
  ipcMain.handle('plugin:setSetting', (_e, pluginId: string, key: string, value: unknown) => {
    new PluginStorage(dataDir(), pluginId).set(key, value);
  });
  ipcMain.handle('source:cookieNames', async (_e, pluginId: string) => {
    const plugin = plugins.ensurePlugin(pluginId);
    const list = await session.defaultSession.cookies.get({ url: plugin.site });
    return list.map(c => c.name);
  });
  ipcMain.handle('source:openWebView', (_e, pluginId: string, novelPath?: string) => {
    const plugin = plugins.ensurePlugin(pluginId);
    const url = novelPath
      ? /^https?:\/\//.test(novelPath)
        ? novelPath
        : `${plugin.site.replace(/\/?$/, '/')}${novelPath.replace(/^\//, '')}`
      : plugin.site;
    const win = new BrowserWindow({
      width: 1100,
      height: 800,
      title: plugin.name,
      icon: appIconPath(),
      autoHideMenuBar: true,
    });
    void win.loadURL(url);
    return url;
  });
  ipcMain.handle('search:resolveUrl', (_e, url: string) => {
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      return null;
    }
    const state = { installed: plugins.installed() };
    for (const item of state.installed) {
      try {
        const site = new URL(item.site);
        if (site.hostname.replace(/^www\./, '') === parsed.hostname.replace(/^www\./, '')) {
          const path = (parsed.pathname + parsed.search).replace(/^\//, '');
          return { pluginId: item.id, pluginName: item.name, path };
        }
      } catch {
        continue;
      }
    }
    return null;
  });
  ipcMain.handle('source:search', async (_e, pluginId: string, term: string, page: number) => {
    const plugin = plugins.ensurePlugin(pluginId);
    const novels = await plugin.searchNovels(term, page);
    return { novels, libraryPaths: libraryPaths(db, pluginId) };
  });

  ipcMain.handle('novels:bulk', (_e, action: 'removeFromLibrary' | 'markAllRead' | 'markAllUnread', novelIds: number[]) =>
    bulkNovels(db, action, novelIds),
  );
  ipcMain.handle('chapters:bulk', (_e, action: 'markRead' | 'markUnread' | 'bookmark' | 'unbookmark', chapterIds: number[]) =>
    bulkChapters(db, action, chapterIds),
  );
  ipcMain.handle(
    'novel:migrate',
    (_e, novelId: number, destPluginId: string, destPath: string, options: { keepCover: boolean; keepMetadata: boolean }) =>
      migrateNovel(db, id => plugins.ensurePlugin(id), novelId, destPluginId, destPath, options),
  );
  ipcMain.handle('stats:get', () => getStatistics(db));
  ipcMain.handle('discover:top', async (_e, source: 'anilist' | 'mal') => {
    // Hard timeout: Jikan (MAL mirror) can hang indefinitely, which
    // left Discover on "Loading…" forever with no error.
    const fetchJson = async (url: string, init?: RequestInit) => {
      const label = source === 'mal' ? 'MyAnimeList (Jikan)' : 'AniList';
      let response: Response;
      try {
        response = await Promise.race([
          session.defaultSession.fetch(url, {
            ...init,
            signal: AbortSignal.timeout(10_000),
          }),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`${label} did not respond within 10 seconds`)),
              10_500,
            ),
          ),
        ]);
      } catch (e) {
        if (e instanceof Error && /did not respond|aborted due to timeout/i.test(e.message)) {
          throw new Error(`${label} did not respond within 10 seconds`);
        }
        throw new Error(
          `${label} request failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? `${label} is rate-limiting requests right now (429) — try again in a minute`
            : `${label} request failed (${response.status})`,
        );
      }
      return response.json();
    };
    if (source === 'anilist') {
      const json = (await fetchJson('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `query { Page(page: 1, perPage: 50) { media(type: MANGA, format: NOVEL, sort: SCORE_DESC) {
            id title { romaji english } coverImage { large } averageScore siteUrl } } }`,
        }),
      })) as {
        data?: { Page: { media: { id: number; title: { romaji: string; english: string | null }; coverImage: { large: string }; averageScore: number; siteUrl: string }[] } };
      };
      if (!json.data?.Page?.media) throw new Error('AniList returned no results');
      return json.data.Page.media.map((m, i) => ({
        rank: i + 1,
        title: m.title.english ?? m.title.romaji,
        cover: m.coverImage.large,
        score: m.averageScore ? m.averageScore / 10 : null,
        url: m.siteUrl,
      }));
    }
    // MyAnimeList top light novels via Jikan (public MAL mirror).
    const json = (await fetchJson(
      'https://api.jikan.moe/v4/top/manga?type=lightnovel&limit=25',
    )) as {
      data?: { title: string; title_english: string | null; images: { jpg: { image_url: string } }; score: number | null; url: string }[];
    };
    if (!Array.isArray(json.data)) {
      throw new Error('MyAnimeList (Jikan) returned no results');
    }
    return json.data.map((m, i) => ({
      rank: i + 1,
      title: m.title_english ?? m.title,
      cover: m.images.jpg.image_url,
      score: m.score,
      url: m.url,
    }));
  });

  // Global search across installed sources
  ipcMain.handle('search:global', async (_e, term: string) => {
    const installed = plugins.installed();
    const results = await Promise.all(
      installed.map(async item => {
        try {
          const plugin = plugins.ensurePlugin(item.id);
          const novels = await plugin.searchNovels(term, 1);
          return {
            plugin: item,
            novels,
            libraryPaths: libraryPaths(db, item.id),
            error: null as string | null,
          };
        } catch (e) {
          return {
            plugin: item,
            novels: [],
            libraryPaths: [] as string[],
            error: e instanceof Error ? e.message : String(e),
          };
        }
      }),
    );
    return results;
  });

  // Novel
  const novelRefreshAt = new Map<string, number>();
  ipcMain.handle(
    'novel:get',
    async (_e, pluginId: string, novelPath: string, force?: boolean) => {
      if (pluginId === 'local') {
        const cached = getCachedNovelDetail(db, pluginId, novelPath, 'Local');
        if (cached) return cached;
        throw new Error('Local novel not found');
      }
      const plugin = plugins.ensurePlugin(pluginId);
      // Cached-first (like Android): a known novel opens instantly
      // from the DB instead of spinner-waiting on a full source
      // refetch of thousands of chapters. Refresh in the background
      // (throttled) so new chapters still land; the ⋮ Refresh menu
      // passes force for an explicit fresh fetch.
      const cached = getCachedNovelDetail(db, pluginId, novelPath, plugin.name);
      if (cached && cached.chapters.length > 0 && !force) {
        const key = `${pluginId}\n${novelPath}`;
        if (Date.now() - (novelRefreshAt.get(key) ?? 0) > 60_000) {
          novelRefreshAt.set(key, Date.now());
          void fetchNovelDetail(db, plugin, novelPath).catch(() => undefined);
        }
        return cached;
      }
      try {
        const detail = await fetchNovelDetail(db, plugin, novelPath);
        novelRefreshAt.set(`${pluginId}\n${novelPath}`, Date.now());
        return detail;
      } catch (e) {
        if (cached) return cached;
        throw e;
      }
    },
  );
  ipcMain.handle(
    'novel:setInLibrary',
    (_e, novelId: number, inLibrary: boolean, categoryIds?: number[]) =>
      setInLibrary(db, novelId, inLibrary, categoryIds),
  );

  // Reader
  ipcMain.handle('reader:chapterSource', (_e, chapterId: number) => {
    const row = db.get<{ pluginId: string }>(
      'SELECT n.pluginId AS pluginId FROM Chapter c JOIN Novel n ON n.id = c.novelId WHERE c.id = ?',
      [chapterId],
    );
    return row ?? null;
  });
  ipcMain.handle('reader:loadChapter', async (_e, chapterId: number) => {
    const row = getChapterRow(db, chapterId);
    if (!row) throw new Error('Chapter not found');
    const novel = db.get<{ pluginId: string }>(
      'SELECT pluginId FROM Novel WHERE id = ?',
      [row.novelId],
    );
    const plugin =
      novel?.pluginId === 'local'
        ? {
            id: 'local',
            name: 'Local',
            site: '',
            version: '1',
            parseChapter: async () => {
              throw new Error('Chapter file missing');
            },
          } as never
        : plugins.ensurePlugin(novel?.pluginId ?? '');
    let result;
    try {
      result = await loadChapter(db, plugin, chapterId, (n, c) => {
      const file = path.join(
        dataDir(),
        'Novels',
        n.pluginId,
        String(n.id),
        String(c.id),
        'index.html',
      );
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      });
    } catch (e) {
      // Plugin decryption/sign-in failures (e.g. WTR-LAB encryption key):
      // fall back to reading the rendered page in a hidden signed-in
      // browser, like reading on the site itself.
      const message = e instanceof Error ? e.message : String(e);
      if (!/encryption key|sign.?in|log.?in|auth/i.test(message) || !novel) throw e;
      const site = (plugin as { site?: string }).site ?? '';
      const url = /^https?:\/\//.test(row.path)
        ? row.path
        : `${site.replace(/\/?$/, '/')}${row.path.replace(/^\//, '')}`;
      const html = await renderedChapterHtml(url);
      if (!html) throw e;
      result = await loadChapter(
        db,
        { ...(plugin as object), parseChapter: async () => html } as never,
        chapterId,
      );
    }
    const pluginDir = path.join(dataDir(), 'Plugins', novel?.pluginId ?? '');
    const readIf = (name: string) => {
      const file = path.join(pluginDir, name);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    };
    return {
      ...result,
      pluginCustomCSS: readIf('custom.css'),
      pluginCustomJS: readIf('custom.js'),
    };
  });
  ipcMain.handle('reader:chapters', (_e, novelId: number) =>
    getNovelChapters(db, novelId),
  );
  ipcMain.handle('reader:saveProgress', (_e, chapterId: number, progress: number) => {
    const app = settings.get<Record<string, unknown>>('APP_SETTINGS', {});
    if (app.incognito === true) return getChapterRow(db, chapterId);
    const before = getChapterRow(db, chapterId);
    const chapter = saveChapterProgress(db, chapterId, progress);
    if (progress >= 97 && before?.unread) pushTrackerProgress(chapterId);
    return chapter;
  });
  ipcMain.handle('reader:markRead', (_e, chapterId: number, read: boolean) => {
    const before = getChapterRow(db, chapterId);
    const chapter = markChapterRead(db, chapterId, read);
    if (read && before?.unread) pushTrackerProgress(chapterId);
    return chapter;
  });
  ipcMain.handle('reader:addTimeSpent', (_e, chapterId: number, seconds: number) => {
    if (appSettings().incognito === true) return;
    db.run(
      'UPDATE Chapter SET timeSpent = COALESCE(timeSpent, 0) + ? WHERE id = ?',
      [Math.max(0, Math.floor(seconds)), chapterId],
    );
  });
  ipcMain.handle('reader:saveImage', async (_e, src: string) => {
    const ext = (src.split('?')[0].match(/\.(png|jpe?g|gif|webp)$/i)?.[1] ?? 'png').toLowerCase();
    const result = await dialog.showSaveDialog({
      title: 'Save image',
      defaultPath: `image.${ext}`,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
    });
    if (result.canceled || !result.filePath) return null;
    if (src.startsWith('file://')) {
      const { fileURLToPath } = await import('url');
      await fs.promises.copyFile(fileURLToPath(src), result.filePath);
    } else if (src.startsWith('data:')) {
      const base64 = src.split(',')[1] ?? '';
      await fs.promises.writeFile(result.filePath, Buffer.from(base64, 'base64'));
    } else {
      const response = await session.defaultSession.fetch(src);
      if (!response.ok) throw new Error(`Image download failed (${response.status})`);
      await fs.promises.writeFile(result.filePath, Buffer.from(await response.arrayBuffer()));
    }
    return result.filePath;
  });
  ipcMain.handle('reader:toggleBookmark', (_e, chapterId: number) =>
    toggleChapterBookmark(db, chapterId),
  );
  let keepAwakeId: number | null = null;
  // Downloads + library updates
  ipcMain.handle('downloads:enqueue', (_e, novelId: number, chapterIds: number[]) => {
    const novel = db.get<never>('SELECT * FROM Novel WHERE id = ?', [novelId]) as never;
    return downloads.enqueue(novel, chapterIds);
  });
  ipcMain.handle('downloads:next', (_e, novelId: number, amount: string) => {
    const novel = db.get<never>('SELECT * FROM Novel WHERE id = ?', [novelId]) as never;
    const rows = db.all<{ id: number }>(
      amount === 'all'
        ? 'SELECT id FROM Chapter WHERE novelId = ? AND isDownloaded = 0 ORDER BY position, page, id'
        : 'SELECT id FROM Chapter WHERE novelId = ? AND isDownloaded = 0 AND unread = 1 ORDER BY position, page, id',
      [novelId],
    );
    const count = amount === 'unread' || amount === 'all' ? rows.length : Number(amount);
    const ids = rows.slice(0, count).map(r => r.id);
    if (!ids.length) return null;
    return downloads.enqueue(novel, ids);
  });
  ipcMain.handle('chapters:states', (_e, novelId: number) =>
    db.all(
      'SELECT id, isDownloaded, unread, progress, bookmark FROM Chapter WHERE novelId = ?',
      [novelId],
    ),
  );
  ipcMain.handle('downloads:state', () => ({
    ...downloads.state(),
    downloadingChapterIds: downloads.downloadingChapterIds(),
  }));
  ipcMain.handle('downloads:pause', () => downloads.pauseAll());
  ipcMain.handle('downloads:resume', () => downloads.resumeAll());
  ipcMain.handle('downloads:cancel', (_e, taskId: number) => downloads.cancel(taskId));
  ipcMain.handle('downloads:cancelAll', () => downloads.cancelAll());
  ipcMain.handle('downloads:delete', (_e, chapterIds: number[]) =>
    downloads.deleteDownloads(chapterIds),
  );
  ipcMain.handle('downloads:overview', () => getDownloadsOverview(db));
  ipcMain.handle('library:update', async () => runLibraryUpdate());
  ipcMain.handle('library:updateProgress', () => updateProgress);
  ipcMain.handle('upcoming:list', () => getUpcomingNovels(db));
  ipcMain.handle('novel:setFetchInterval', (_e, novelId: number, days: number) => {
    setNovelFetchInterval(db, novelId, days);
    return db.get('SELECT fetchInterval, nextUpdate FROM Novel WHERE id = ?', [novelId]);
  });
  ipcMain.handle('novel:schedule', (_e, novelId: number) => {
    updateNovelSchedule(db, novelId);
    return db.get('SELECT fetchInterval, nextUpdate FROM Novel WHERE id = ?', [novelId]);
  });
  ipcMain.handle('updates:list', () => getUpdates(db));
  ipcMain.handle('history:list', () => getHistory(db));
  ipcMain.handle('history:clearChapter', (_e, chapterId: number) => {
    clearHistoryChapter(db, chapterId);
    return getHistory(db);
  });
  ipcMain.handle('history:clearNovels', (_e, novelIds: number[]) => {
    clearHistoryNovels(db, novelIds);
    return getHistory(db);
  });
  ipcMain.handle('history:clearAll', () => {
    clearAllHistory(db);
    return getHistory(db);
  });

  // Backup / EPUB / settings
  ipcMain.handle('backup:create', async (_e, options: BackupOptions) => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const defaultName =
      `lnreader_backup_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
      `_${pad(now.getHours())}_${pad(now.getMinutes())}.zip`;
    const result = await dialog.showSaveDialog(mainWindow!, {
      defaultPath: defaultName,
      filters: [{ name: 'ReaderW backup', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return null;
    const buffer = await createBackup(
      db,
      settings,
      dataDir(),
      app.getVersion(),
      options,
    );
    fs.writeFileSync(result.filePath, buffer);
    return result.filePath;
  });
  ipcMain.handle('backup:restore', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile'],
      filters: [{ name: 'ReaderW backup', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const restored = await restoreBackup(
      db,
      settings,
      dataDir(),
      fs.readFileSync(result.filePaths[0]),
    );
    void plugins.initializeInstalled();
    return restored;
  });
  ipcMain.handle('epub:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'EPUB', extensions: ['epub'] }],
    });
    if (result.canceled) return [];
    const imported = [];
    for (const file of result.filePaths) {
      imported.push(await importEpub(db, dataDir(), file));
    }
    return imported;
  });
  ipcMain.handle('epub:export', async (_e, novelId: number) => {
    const { buffer, fileName, chapters } = await exportEpub(db, dataDir(), novelId);
    const result = await dialog.showSaveDialog(mainWindow!, {
      defaultPath: fileName,
      filters: [{ name: 'EPUB', extensions: ['epub'] }],
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, buffer);
    return { filePath: result.filePath, chapters };
  });
  ipcMain.handle('settings:clearCookies', async () => {
    await session.defaultSession.clearStorageData({ storages: ['cookies'] });
  });
  ipcMain.handle('settings:openDataFolder', () => shell.openPath(dataDir()));
  ipcMain.handle('advanced:clearCachedNovels', () =>
    clearCachedNovels(db, dataDir()),
  );
  ipcMain.handle('advanced:clearUpdates', () => clearUpdates(db));
  ipcMain.handle('advanced:deleteReadChapters', () =>
    deleteReadChapters(db, dataDir()),
  );
  ipcMain.handle('advanced:clearCovers', async () => {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearStorageData({ storages: ['cachestorage'] });
  });
  ipcMain.handle('advanced:saveDiagnostics', async () => {
    const result = await dialog.showSaveDialog({
      title: 'Save diagnostic report',
      defaultPath: 'lnreader-diagnostics.txt',
    });
    if (result.canceled || !result.filePath) return null;
    const debugLog = path.join(dataDir(), 'debug.log');
    const lines = [
      `ReaderW ${app.getVersion()}`,
      `Electron ${process.versions.electron} / Chrome ${process.versions.chrome}`,
      `Platform ${process.platform} ${process.arch}`,
      `Installed plugins: ${plugins.installed().map(p => `${p.id} v${p.version}`).join(', ')}`,
      '',
      fs.existsSync(debugLog) ? fs.readFileSync(debugLog, 'utf8') : '(no debug log)',
    ];
    fs.writeFileSync(result.filePath, lines.join('\n'));
    return result.filePath;
  });
  ipcMain.handle('novel:updateInfo', (_e, novelId: number, patch: object) =>
    updateNovelInfo(db, novelId, patch),
  );
  ipcMain.handle('novel:setCover', async (_e, novelId: number) => {
    const novel = db.get<{ pluginId: string }>(
      'SELECT pluginId FROM Novel WHERE id = ?',
      [novelId],
    );
    if (!novel) throw new Error('Novel not found');
    const result = await dialog.showOpenDialog({
      title: 'Choose cover image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const dir = path.join(dataDir(), 'Novels', novel.pluginId, String(novelId));
    fs.mkdirSync(dir, { recursive: true });
    const coverPath = path.join(dir, 'cover.png');
    fs.copyFileSync(result.filePaths[0], coverPath);
    const cover = `file:///${coverPath.replace(/\\/g, '/')}?${Date.now()}`;
    db.run('UPDATE Novel SET cover = ? WHERE id = ?', [cover, novelId]);
    return cover;
  });

  // Cloud backup (WebDAV / S3 / Google Drive) + trackers
  const cloudState = () => {
    const webdav = getWebDavConfig(settings, secrets);
    const s3 = getS3Config(settings, secrets);
    return {
      webdav: webdav
        ? {
            configured: true,
            url: webdav.url,
            remotePath: webdav.remotePath,
            username: webdav.username,
            hasPassword: !!webdav.password,
          }
        : { configured: false, url: '', remotePath: '/LNReader', username: '', hasPassword: false },
      s3: s3
        ? {
            configured: true,
            endpoint: s3.endpoint,
            region: s3.region,
            bucket: s3.bucket,
            prefix: s3.prefix,
            accessKeyId: s3.accessKeyId,
            forcePathStyle: s3.forcePathStyle,
            hasSecret: true,
          }
        : {
            configured: false,
            endpoint: '',
            region: 'us-east-1',
            bucket: '',
            prefix: 'LNReader/',
            accessKeyId: '',
            forcePathStyle: true,
            hasSecret: false,
          },
      drive: {
        hasClientCredentials: driveAuth.hasClientCredentials(),
        clientId: driveAuth.clientId(),
        loggedIn: driveAuth.isLoggedIn(),
        folder: settings.get<string>('DRIVE_FOLDER', ''),
        detectedFolders: detectDriveFolders(),
      },
      oauthRedirectUri: OAUTH_REDIRECT_URI,
    };
  };
  // A blank password/secret field means "keep the saved one" — secrets
  // are never sent back to the renderer.
  const resolveWebDavInput = (input: WebDavConfig): WebDavConfig => ({
    ...input,
    password:
      input.password || getWebDavConfig(settings, secrets)?.password || '',
  });
  const resolveS3Input = (input: S3Config): S3Config => ({
    ...input,
    secretAccessKey:
      input.secretAccessKey ||
      getS3Config(settings, secrets)?.secretAccessKey ||
      '',
  });
  const driveClient = () =>
    new DriveBackupClient(() => driveAuth.accessToken());
  type CloudProvider = 'webdav' | 's3' | 'drive' | 'driveFolder';
  const requireWebDav = () => {
    const config = getWebDavConfig(settings, secrets);
    if (!config) throw new Error('WebDAV is not configured');
    return new WebDavBackupClient(config);
  };
  const requireS3 = () => {
    const config = getS3Config(settings, secrets);
    if (!config) throw new Error('S3 is not configured');
    return new S3BackupClient(config);
  };

  ipcMain.handle('cloud:state', () => cloudState());
  ipcMain.handle('cloud:webdav:save', (_e, input: WebDavConfig) => {
    saveWebDavConfig(settings, secrets, resolveWebDavInput(input));
    return cloudState();
  });
  ipcMain.handle('cloud:webdav:test', async (_e, input: WebDavConfig) => {
    await new WebDavBackupClient(resolveWebDavInput(input)).testConnection();
    return true;
  });
  ipcMain.handle('cloud:webdav:clear', () => {
    clearWebDavConfig(settings, secrets);
    return cloudState();
  });
  ipcMain.handle('cloud:s3:save', (_e, input: S3Config) => {
    const resolved = resolveS3Input(input);
    if (!resolved.secretAccessKey) {
      throw new Error('S3 secret access key is required');
    }
    saveS3Config(settings, secrets, resolved);
    return cloudState();
  });
  ipcMain.handle('cloud:s3:test', async (_e, input: S3Config) => {
    await new S3BackupClient(resolveS3Input(input)).testConnection();
    return true;
  });
  ipcMain.handle('cloud:s3:clear', () => {
    clearS3Config(settings, secrets);
    return cloudState();
  });
  ipcMain.handle('cloud:drive:saveCredentials', (_e, clientId: string, clientSecret: string) => {
    driveAuth.saveClientCredentials(clientId, clientSecret);
    return cloudState();
  });
  ipcMain.handle('cloud:drive:clearCredentials', () => {
    driveAuth.clearClientCredentials();
    return cloudState();
  });
  ipcMain.handle('cloud:drive:login', async () => {
    if (!driveAuth.hasClientCredentials()) {
      throw new Error(
        'Enter your Google OAuth client ID and secret first (see the note in Settings)',
      );
    }
    const { verifier, challenge } = pkcePair();
    const redirectUrl = await runOAuthInBrowser(
      driveAuthUrl(driveAuth.clientId(), OAUTH_REDIRECT_URI, challenge),
    );
    const code = new URL(redirectUrl).searchParams.get('code');
    if (!code) throw new Error('Google login did not return an authorization code');
    await driveAuth.exchangeCode(code, OAUTH_REDIRECT_URI, verifier);
    return cloudState();
  });
  ipcMain.handle('cloud:drive:logout', () => {
    driveAuth.logout();
    return cloudState();
  });
  const requireDriveFolder = () => {
    const folder = settings.get<string>('DRIVE_FOLDER', '');
    if (!folder) throw new Error('Choose your Google Drive folder first');
    return new DriveFolderClient(folder);
  };
  ipcMain.handle('cloud:drive:openInChrome', () => {
    openInChrome('https://drive.google.com/');
    return true;
  });
  ipcMain.handle('cloud:driveFolder:pick', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory'],
      title: 'Choose your Google Drive folder',
    });
    if (result.canceled || !result.filePaths[0]) return cloudState();
    settings.set('DRIVE_FOLDER', result.filePaths[0]);
    return cloudState();
  });
  ipcMain.handle('cloud:driveFolder:set', (_e, folder: string) => {
    settings.set('DRIVE_FOLDER', folder);
    return cloudState();
  });
  ipcMain.handle('cloud:list', async (_e, provider: CloudProvider) => {
    if (provider === 'webdav') return requireWebDav().listBackups();
    if (provider === 's3') return requireS3().listBackups();
    if (provider === 'driveFolder') return requireDriveFolder().listBackups();
    return driveClient().getBackups();
  });
  ipcMain.handle(
    'cloud:upload',
    async (_e, provider: CloudProvider, name: string, options: BackupOptions) => {
      const buffer = await createBackup(
        db,
        settings,
        dataDir(),
        app.getVersion(),
        options,
      );
      if (provider === 'webdav') return requireWebDav().uploadBackup(name, buffer);
      if (provider === 's3') return requireS3().uploadBackup(name, buffer);
      if (provider === 'driveFolder')
        return requireDriveFolder().uploadBackup(name, buffer);
      return driveClient().uploadBackup(name, buffer);
    },
  );
  ipcMain.handle('cloud:restore', async (_e, provider: CloudProvider, id: string) => {
    const buffer =
      provider === 'webdav'
        ? await requireWebDav().downloadBackup(id)
        : provider === 's3'
          ? await requireS3().downloadBackup(id)
          : provider === 'driveFolder'
            ? requireDriveFolder().downloadBackup(id)
            : await driveClient().downloadBackup(id);
    const restored = await restoreBackup(db, settings, dataDir(), buffer);
    void plugins.initializeInstalled();
    return restored;
  });
  ipcMain.handle('cloud:delete', async (_e, provider: CloudProvider, id: string) => {
    if (provider === 'webdav') await requireWebDav().deleteBackup(id);
    else if (provider === 's3') await requireS3().deleteBackup(id);
    else if (provider === 'driveFolder') requireDriveFolder().deleteBackup(id);
    else await driveClient().deleteBackup(id);
    return true;
  });

  // Automatic (local folder) backup, as Android schedules it
  ipcMain.handle('backup:autoState', () => {
    const current = appSettings();
    return {
      intervalHours: current.automaticBackupIntervalHours ?? 0,
      destination: current.automaticBackupDestination ?? 'local',
      driveLoggedIn: driveAuth.isLoggedIn(),
      directory: current.automaticBackupDirectoryUri ?? '',
      directoryName: current.automaticBackupDirectoryName ?? '',
      lastAutomaticBackupAt: current.lastAutomaticBackupAt ?? null,
    };
  });
  ipcMain.handle('backup:chooseAutoFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const dir = result.filePaths[0];
    setAppSettings({
      automaticBackupDirectoryUri: dir,
      automaticBackupDirectoryName: path.basename(dir),
    });
    return dir;
  });
  ipcMain.handle(
    'backup:setAuto',
    (
      _e,
      intervalHours: number,
      options: BackupOptions,
      destination?: 'local' | 'drive',
    ) => {
      setAppSettings({
        automaticBackupIntervalHours: intervalHours,
        automaticBackupOptions: options,
        ...(destination ? { automaticBackupDestination: destination } : {}),
      });
      void runAutomaticBackupIfDue().catch(error =>
        console.error('[auto-backup]', error),
      );
      return true;
    },
  );
  ipcMain.handle('backup:runAutoNow', async () => runAutomaticBackupIfDue(true));

  // Trackers
  ipcMain.handle('trackers:state', () => ({
    ...trackers.state(),
    oauthRedirectUri: OAUTH_REDIRECT_URI,
    hasMalClientSecret: !!secrets.get('lnreader_mal_client_secret'),
  }));
  ipcMain.handle(
    'trackers:setClientId',
    (_e, name: 'AniList' | 'MyAnimeList', clientId: string, clientSecret?: string) => {
      trackers.setClientId(name, clientId);
      if (name === 'MyAnimeList' && clientSecret !== undefined) {
        if (clientSecret) secrets.set('lnreader_mal_client_secret', clientSecret);
        else secrets.delete('lnreader_mal_client_secret');
      }
      return true;
    },
  );
  ipcMain.handle(
    'trackers:loginCredentials',
    async (_e, name: 'MangaUpdates' | 'Kitsu', username: string, password: string) => {
      await trackers.loginWithCredentials(name, username, password);
      return true;
    },
  );
  ipcMain.handle('trackers:loginOAuth', async (_e, name: 'AniList' | 'MyAnimeList') => {
    const clientId = trackers.clientId(name);
    if (!clientId) {
      throw new Error(
        `${name} client ID is not configured — register an app with redirect URI ` +
          `${OAUTH_REDIRECT_URI} and paste its client ID in Settings`,
      );
    }
    if (name === 'AniList') {
      const redirectUrl = await runOAuthWindow(
        aniListAuthUrl(clientId, OAUTH_REDIRECT_URI),
        'Login to AniList',
      );
      trackers.setTracker('AniList', await completeAniListAuth(fetch, redirectUrl));
    } else {
      const challenge = malPkceChallenge();
      const redirectUrl = await runOAuthWindow(
        malAuthUrl(clientId, OAUTH_REDIRECT_URI, challenge),
        'Login to MyAnimeList',
      );
      trackers.setTracker(
        'MyAnimeList',
        await completeMalAuth(
          fetch,
          redirectUrl,
          clientId,
          challenge,
          OAUTH_REDIRECT_URI,
          secrets.get('lnreader_mal_client_secret') ?? undefined,
        ),
      );
    }
    return true;
  });
  ipcMain.handle('trackers:logout', (_e, name: TrackerName) => {
    trackers.removeTracker(name);
    return true;
  });
  ipcMain.handle('trackers:revalidate', async (_e, name: TrackerName) => {
    await trackers.revalidate(
      name,
      secrets.get('lnreader_mal_client_secret') ?? undefined,
    );
    return true;
  });
  ipcMain.handle('trackers:search', (_e, name: TrackerName, query: string) =>
    trackers.search(name, query),
  );
  ipcMain.handle('trackers:tracked', (_e, novelId: number) =>
    trackers.trackedNovels(novelId),
  );
  ipcMain.handle(
    'trackers:track',
    (_e, novelId: number, name: TrackerName, result: SearchResult) =>
      trackers.trackNovel(novelId, name, result),
  );
  ipcMain.handle('trackers:untrack', (_e, novelId: number, name: TrackerName) => {
    trackers.untrackNovel(novelId, name);
    return true;
  });
  ipcMain.handle(
    'trackers:update',
    (_e, novelId: number, name: TrackerName, data: Partial<UserListEntry>) =>
      trackers.updateTrackedNovel(novelId, name, data),
  );

  ipcMain.handle('reader:setKeepAwake', (_e, enabled: boolean) => {
    if (enabled && keepAwakeId === null) {
      keepAwakeId = powerSaveBlocker.start('prevent-display-sleep');
    } else if (!enabled && keepAwakeId !== null) {
      powerSaveBlocker.stop(keepAwakeId);
      keepAwakeId = null;
    }
  });
}

function appIconPath(): string {
  const candidates = [
    path.join(__dirname, '../../build/icon.png'),
    path.join(process.resourcesPath ?? '', 'icon.png'),
  ];
  return candidates.find(p => fs.existsSync(p)) ?? candidates[0];
}

let tray: Tray | null = null;
function createTray(): void {
  try {
    const image = nativeImage.createFromPath(appIconPath()).resize({ width: 16, height: 16 });
    tray = new Tray(image);
    tray.setToolTip('ReaderW');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: 'Open ReaderW',
          click: () => {
            if (!mainWindow) createWindow();
            mainWindow?.show();
            mainWindow?.focus();
          },
        },
        {
          label: 'Update library',
          click: () => void runLibraryUpdate().catch(() => {}),
        },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
      ]),
    );
    tray.on('double-click', () => {
      if (!mainWindow) createWindow();
      mainWindow?.show();
      mainWindow?.focus();
    });
  } catch (error) {
    console.error('[tray]', error);
  }
}

/** lnreader:// deep links + .epub files from argv / second instance. */
async function handleExternalArgs(argv: string[]): Promise<void> {
  for (const arg of argv) {
    if (arg.startsWith('lnreader://')) {
      try {
        const url = new URL(arg);
        const repoUrl =
          url.searchParams.get('url') ?? url.searchParams.get('repo');
        if (url.pathname.includes('/repo/add') && repoUrl) {
          plugins.addRepository(repoUrl);
          await plugins.refreshPlugins();
          dialog.showMessageBox({
            type: 'info',
            title: 'ReaderW',
            message: 'Plugin repository added',
            detail: repoUrl,
          });
        }
      } catch (error) {
        console.error('[deep-link]', error);
      }
    } else if (/\.epub$/i.test(arg) && fs.existsSync(arg)) {
      try {
        const imported = await importEpub(db, dataDir(), arg);
        dialog.showMessageBox({
          type: 'info',
          title: 'ReaderW',
          message: `Imported "${imported.name}"`,
          detail: `${imported.chapters} chapters — find it in Library → Local.`,
        });
      } catch (error) {
        dialog.showErrorBox('EPUB import failed', String(error));
      }
    }
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'ReaderW',
    icon: appIconPath(),
    autoHideMenuBar: true,
    backgroundColor: '#14121c',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    void handleExternalArgs(argv);
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    void handleExternalArgs([url]);
  });
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    void handleExternalArgs([filePath]);
  });
}


// ---------------------------------------------------------------------------
// Self-installer: when the portable exe is named *Setup* (or run with
// --setup / --uninstall), it opens the animated setup wizard and installs
// itself by copying its own unpacked files. One file, no payload duplicate.
const portableExe = process.env.PORTABLE_EXECUTABLE_FILE ?? '';
const setupMode =
  process.argv.includes('--setup') ||
  (portableExe !== '' &&
    process.execPath.includes('Temp') &&
    /setup/i.test(path.basename(portableExe)));
const uninstallMode = process.argv.includes('--uninstall');

function defaultInstallDir(): string {
  return path.join(
    process.env.LOCALAPPDATA ?? app.getPath('home'),
    'Programs',
    'LNReader',
  );
}
function runCmd(cmd: string, args: string[]): Promise<void> {
  return new Promise(resolve => {
    execFile(cmd, args, { windowsHide: true }, () => resolve());
  });
}
async function regAdd(key: string, name: string, value: string): Promise<void> {
  const args = ['add', `HKCU\\${key}`, '/f', '/t', 'REG_SZ', '/d', value];
  if (name) args.push('/v', name);
  else args.push('/ve');
  await runCmd('reg.exe', args);
}
async function makeShortcut(linkPath: string, target: string, args = ''): Promise<void> {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  const esc = (v: string) => v.replace(/'/g, "''");
  const script =
    `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${esc(linkPath)}');` +
    `$s.TargetPath='${esc(target)}';$s.Arguments='${esc(args)}';` +
    `$s.WorkingDirectory='${esc(path.dirname(target))}';$s.Save()`;
  await runCmd('powershell.exe', ['-NoProfile', '-Command', script]);
}
function copyDirProgress(
  src: string,
  dest: string,
  onPct: (pct: number) => void,
): void {
  // original-fs bypasses Electron's asar virtual filesystem, so app.asar
  // is copied as one real file instead of being walked as a directory.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ofs = require('original-fs') as typeof fs;
  let total = 0;
  let done = 0;
  const walk = (dir: string, fn: (p: string, size: number) => void) => {
    for (const entry of ofs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p, fn);
      else fn(p, ofs.statSync(p).size);
    }
  };
  walk(src, (_p, size) => (total += size));
  walk(src, (p, size) => {
    const rel = path.relative(src, p);
    const target = path.join(dest, rel);
    ofs.mkdirSync(path.dirname(target), { recursive: true });
    ofs.copyFileSync(p, target);
    done += size;
    onPct(Math.min(88, 4 + Math.round((done / total) * 84)));
  });
}

function createSetupWindow(): void {
  // Fit inside the work area at any display scaling (920x600 was
  // cropped on 150% scaling at 1280x720).
  const work = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    width: Math.min(920, Math.floor(work.width * 0.94)),
    height: Math.min(600, Math.floor(work.height * 0.94)),
    resizable: false,
    frame: false,
    center: true,
    backgroundColor: '#161513',
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const progress = (pct: number, label: string) =>
    win.webContents.send('setup:progress', { pct, label });

  ipcMain.handle('setup:info', () => ({
    version: app.getVersion(),
    defaultDir: defaultInstallDir(),
    uninstallMode,
  }));
  ipcMain.handle('setup:pickDir', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose install folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: defaultInstallDir(),
    });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('setup:close', () => app.quit());
  ipcMain.handle('setup:launch', (_e, dir: string) => {
    // Strip the portable env vars: the installed app would otherwise see
    // PORTABLE_EXECUTABLE_FILE=...Setup....exe and open the installer again.
    const env = { ...process.env };
    delete env.PORTABLE_EXECUTABLE_FILE;
    delete env.PORTABLE_EXECUTABLE_DIR;
    delete env.PORTABLE_EXECUTABLE_APP_FILENAME;
    spawn(path.join(dir, 'LNReader.exe'), [], {
      detached: true,
      stdio: 'ignore',
      env,
    }).unref();
    app.quit();
  });
  ipcMain.handle('setup:install', async (_e, installDir: string) => {
    progress(2, 'Preparing…');
    const sourceDir = path.dirname(process.execPath);
    fs.mkdirSync(installDir, { recursive: true });
    copyDirProgress(sourceDir, installDir, pct =>
      progress(pct, 'Installing ReaderW…'),
    );
    progress(90, 'Creating shortcuts…');
    const exe = path.join(installDir, 'LNReader.exe');
    const startMenu = path.join(
      process.env.APPDATA ?? '',
      'Microsoft', 'Windows', 'Start Menu', 'Programs', 'LNReader',
    );
    await makeShortcut(path.join(app.getPath('desktop'), 'LNReader.lnk'), exe);
    await makeShortcut(path.join(startMenu, 'LNReader.lnk'), exe);
    await makeShortcut(
      path.join(startMenu, 'Uninstall LNReader.lnk'),
      exe,
      '--uninstall',
    );
    progress(94, 'Registering…');
    const uninstKey =
      'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LNReader';
    await regAdd(uninstKey, 'DisplayName', 'LNReader');
    await regAdd(uninstKey, 'DisplayVersion', app.getVersion());
    await regAdd(uninstKey, 'Publisher', 'LNReader contributors');
    await regAdd(uninstKey, 'DisplayIcon', exe);
    await regAdd(uninstKey, 'UninstallString', `"${exe}" --uninstall`);
    await regAdd('Software\\LNReader', 'InstallDir', installDir);
    await regAdd('Software\\Classes\\.epub', '', 'LNReader.epub');
    await regAdd('Software\\Classes\\LNReader.epub', '', 'EPUB Book');
    await regAdd('Software\\Classes\\LNReader.epub\\DefaultIcon', '', `${exe},0`);
    await regAdd(
      'Software\\Classes\\LNReader.epub\\shell\\open\\command',
      '',
      `"${exe}" "%1"`,
    );
    await regAdd('Software\\Classes\\lnreader', '', 'URL:LNReader Protocol');
    await regAdd('Software\\Classes\\lnreader', 'URL Protocol', '');
    await regAdd('Software\\Classes\\lnreader\\DefaultIcon', '', `${exe},0`);
    await regAdd(
      'Software\\Classes\\lnreader\\shell\\open\\command',
      '',
      `"${exe}" "%1"`,
    );
    progress(100, 'Done');
    return installDir;
  });
  ipcMain.handle('setup:uninstall', async () => {
    const installDir = path.dirname(process.execPath);
    progress(10, 'Removing shortcuts…');
    fs.rmSync(path.join(app.getPath('desktop'), 'LNReader.lnk'), {
      force: true,
    });
    fs.rmSync(
      path.join(
        process.env.APPDATA ?? '',
        'Microsoft', 'Windows', 'Start Menu', 'Programs', 'LNReader',
      ),
      { recursive: true, force: true },
    );
    progress(30, 'Cleaning registry…');
    for (const key of [
      'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LNReader',
      'Software\\LNReader',
      'Software\\Classes\\LNReader.epub',
      'Software\\Classes\\lnreader',
    ]) {
      await runCmd('reg.exe', ['delete', `HKCU\\${key}`, '/f']);
    }
    progress(60, 'Removing files…');
    spawn(
      'cmd.exe',
      ['/c', `timeout /t 2 >nul & rmdir /s /q "${installDir}"`],
      { detached: true, stdio: 'ignore', windowsHide: true },
    ).unref();
    progress(100, 'Done');
  });

  void win.loadFile(path.join(__dirname, '../../dist/setup.html'));
}

app.commandLine.appendSwitch(
  'disable-features',
  'AudioServiceOutOfProcess,VideoCaptureServiceOutOfProcess',
);

app.whenReady().then(async () => {
  // Source pages in hidden windows must not trigger media/location
  // permission flows (also what spawns capture services).
  session.defaultSession.setPermissionRequestHandler(
    (_wc, permission, callback) => {
      callback(!['media', 'geolocation', 'notifications'].includes(permission));
    },
  );
  if (setupMode || uninstallMode) {
    createSetupWindow();
    return;
  }
  if (!gotSingleInstanceLock) return;
  app.setAsDefaultProtocolClient('lnreader');
  if (process.platform === 'win32') {
    app.setUserTasks([
      {
        program: process.execPath,
        arguments: '',
        iconPath: process.execPath,
        iconIndex: 0,
        title: 'Open ReaderW',
        description: 'Open ReaderW',
      },
    ]);
  }
  await initServices();
  registerIpc();
  createWindow();
  createTray();
  startAutomaticBackupScheduler();
  startLibraryUpdateScheduler();
  void handleExternalArgs(process.argv.slice(1));
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  db?.close();
  if (process.platform !== 'darwin') app.quit();
});
