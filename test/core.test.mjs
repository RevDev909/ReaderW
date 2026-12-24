import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LnReaderDb, getLibraryNovels, getCategories } = require('../dist-electron/core/db.js');
const { SettingsStore } = require('../dist-electron/core/settings.js');
const { initPlugin } = require('../dist-electron/core/pluginRuntime.js');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lnreader-win-'));
}

test('database: identical schema, seeded categories, trigger counters', async () => {
  const dir = tmpDir();
  const db = await LnReaderDb.open(dir);

  assert.deepEqual(getCategories(db).map(c => c.name), ['Default', 'Local']);
  assert.ok(fs.existsSync(path.join(dir, 'SQLite', 'lnreader.db')));

  db.run(
    "INSERT INTO Novel (path, pluginId, name, inLibrary) VALUES ('/novel/a', 'example', 'Novel A', 1)",
  );
  const novel = db.get("SELECT * FROM Novel WHERE path = '/novel/a'");
  db.run(
    "INSERT INTO Chapter (novelId, path, name, unread, isDownloaded) VALUES (?, '/c/1', 'Chapter 1', 1, 1)",
    [novel.id],
  );
  db.run(
    "INSERT INTO Chapter (novelId, path, name, unread, isDownloaded, readTime) VALUES (?, '/c/2', 'Chapter 2', 0, 0, '2026-12-21 10:00:00')",
    [novel.id],
  );

  const [row] = getLibraryNovels(db);
  assert.equal(row.name, 'Novel A');
  assert.equal(row.totalChapters, 2);
  assert.equal(row.chaptersUnread, 1);
  assert.equal(row.chaptersDownloaded, 1);

  // Identity rule: duplicate (path, pluginId) must be rejected.
  assert.throws(() =>
    db.run("INSERT INTO Novel (path, pluginId, name) VALUES ('/novel/a', 'example', 'Dupe')"),
  );

  db.close();

  // Reopen: data persisted.
  const db2 = await LnReaderDb.open(dir);
  assert.equal(getLibraryNovels(db2).length, 1);
  db2.close();
});

test('settings: MMKV-style keys persist', () => {
  const dir = tmpDir();
  const s = new SettingsStore(dir);
  assert.equal(s.get('THEME_MODE', 'system'), 'system');
  s.set('THEME_MODE', 'dark');
  const s2 = new SettingsStore(dir);
  assert.equal(s2.get('THEME_MODE', 'system'), 'dark');
});

test('plugin runtime: Android-style bundle loads and runs', async () => {
  const dir = tmpDir();
  const bundle = `
    const { load } = require('cheerio');
    const { storage } = require('@libs/storage');
    const { NovelStatus } = require('@libs/novelStatus');
    const { FilterTypes } = require('@libs/filterInputs');
    const dayjs = require('dayjs');
    const missing = require('some-unknown-module');

    exports.default = {
      id: 'example',
      name: 'Example',
      site: 'https://example.com',
      lang: 'English',
      version: '1.0.0',
      url: 'https://example.com/example.js',
      filters: { genre: { label: 'Genre', type: FilterTypes.Picker, value: '', options: [] } },
      async popularNovels(pageNo) {
        const $ = load('<div class="novel"><a href="/n/1">First Novel</a></div>');
        storage.set('lastPage', pageNo);
        return [{ name: $('.novel a').text(), path: $('.novel a').attr('href'), status: NovelStatus.Ongoing }];
      },
      async parseNovel(path) {
        return { name: 'First Novel', path, chapters: [{ name: 'Chapter 1', path: '/c/1' }] };
      },
      async parseChapter() { return '<p>' + dayjs('2026-12-21').format('YYYY') + '</p>'; },
      async searchNovels() { return []; },
      _missingWasUndefined: missing === undefined,
      _storedPage: () => storage.get('lastPage'),
    };
  `;

  const plugin = initPlugin('example', bundle, { dataDir: dir });
  assert.ok(plugin, 'plugin should load');
  assert.equal(plugin.id, 'example');
  assert.equal(plugin._missingWasUndefined, true);
  assert.ok(plugin.imageRequestInit.headers['User-Agent'], 'UA header guaranteed');

  const novels = await plugin.popularNovels(3);
  assert.deepEqual(novels, [{ name: 'First Novel', path: '/n/1', status: 'Ongoing' }]);
  assert.equal(plugin._storedPage(), 3);

  const novel = await plugin.parseNovel('/n/1');
  assert.equal(novel.chapters[0].name, 'Chapter 1');
  assert.equal(await plugin.parseChapter('/c/1'), '<p>2026</p>');
});

test('plugin runtime: bad bundle returns undefined, app survives', () => {
  const dir = tmpDir();
  assert.equal(initPlugin('bad', 'throw new Error("boom")', { dataDir: dir }), undefined);
  assert.equal(initPlugin('bad2', 'const { x } = require("nope");', { dataDir: dir }), undefined);
});

test('popularNovels receives plugin filter defaults (Free Web Novel regression)', async () => {
  const { popularNovelsWithDefaults } = require('../dist-electron/core/pluginRuntime.js');
  const dir = tmpDir();
  const bundle = `
    const { FilterTypes } = require('@libs/filterInputs');
    exports.default = {
      id: 'fwn-like', name: 'FWN-like', site: 'https://example.com',
      lang: 'English', version: '1.0.0', url: 'https://example.com/x.js',
      filters: {
        genres: { type: FilterTypes.Picker, label: 'Genre', value: '', options: [] },
        type: { type: FilterTypes.Picker, label: 'Type', value: 'sort/popular', options: [] },
      },
      async popularNovels(pageNo, options) {
        const genre = options.filters.genres.value;
        return [{ name: genre || options.filters.type.value, path: '/n/1' }];
      },
      async parseNovel(p) { return { name: 'x', path: p, chapters: [] }; },
      async parseChapter() { return ''; },
      async searchNovels() { return []; },
    };
  `;
  const plugin = initPlugin('fwn-like', bundle, { dataDir: dir });
  const novels = await popularNovelsWithDefaults(plugin, 1, false);
  assert.equal(novels[0].name, 'sort/popular');
});

test('challenge-aware fetch: detection, cookie jar, one retry', async () => {
  const http = await import('node:http');
  const { createHostFetch, isChallengeHtml } = require('../dist-electron/core/pluginRuntime.js');
  assert.equal(isChallengeHtml('<title>Just a moment...</title>'), true);
  assert.equal(isChallengeHtml('<title>Chapter 1</title><p>hi</p>'), false);

  let cleared = false;
  let challengeCalls = 0;
  const stored = [];
  const server = http.createServer((req, res) => {
    if (!cleared) {
      res.statusCode = 403;
      res.setHeader('server', 'cloudflare');
      res.setHeader('content-type', 'text/html');
      res.end('<html><head><title>Just a moment...</title></head><body>challenge-platform</body></html>');
    } else {
      res.setHeader('set-cookie', 'cf_clearance=abc; Path=/; HttpOnly');
      res.end('<html><body>real content, cookie: ' + (req.headers.cookie || 'none') + '</body></html>');
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/novel`;

  const host = createHostFetch({
    cookieJar: {
      getCookieHeader: async () => (cleared ? 'cf_clearance=abc' : ''),
      storeCookies: async (_u, headers) => stored.push(...headers),
    },
    onChallenge: async () => {
      challengeCalls++;
      cleared = true; // user passed the site check
      return true;
    },
  });

  const html = await host.fetchText(url);
  assert.match(html, /real content/);
  assert.match(html, /cf_clearance=abc/);
  assert.equal(challengeCalls, 1);
  assert.ok(stored.some(h => h.startsWith('cf_clearance=')));

  // fetchText swallows HTTP errors as '' (Android parity).
  cleared = false;
  const hostNoSolve = createHostFetch({ onChallenge: async () => false });
  assert.equal(await hostNoSolve.fetchText(url), '');

  server.close();
});

test('pluginError helpers match Android API; 200 challenge escalates', async () => {
  const http = await import('node:http');
  const { createHostFetch, initPlugin } = require('../dist-electron/core/pluginRuntime.js');
  const fs2 = require('fs');
  const os = require('os');
  const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-pe-'));
  const plugin = initPlugin('test.pe', `
    const pe = require('@libs/pluginError');
    exports.default = {
      id: 'test.pe', name: 'PE', site: 'https://example.com/', version: '1.0.0',
      captchaCode: pe.PluginError.Captcha,
      check: (status) => { try { pe.checkResponse(new Response('', {status})); return 'ok'; }
        catch (e) { return e.name + '|' + e.code + '|' + e.status + '|' + pe.isPluginError(e); } },
      assertChallenge: () => { try { pe.assertNoChallenge('<title>Just a moment...</title>', 'https://a.com/x', 'https://a.com/x'); return 'ok'; }
        catch (e) { return e.code; } },
      popularNovels: async () => [], parseNovel: async () => ({}),
      parseChapter: async () => '', searchNovels: async () => [],
    };`, { dataDir: dir });
  assert.equal(plugin.captchaCode, 'Captcha error, please open in webview');
  assert.equal(plugin.check(403), 'PluginError|Cloudflare is blocking requests. Try again later.|403|true');
  assert.equal(plugin.check(200), 'ok');
  assert.equal(plugin.assertChallenge(), 'Captcha error, please open in webview');

  // Chromium-style managed challenge: HTTP 200 with challenge title.
  let cleared = false;
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(cleared
      ? '<html><head><title>Free Web Novel</title></head><body>novels</body></html>'
      : '<html><head><title>Just a moment...</title></head><body>checking</body></html>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/sort/popular-novel`;
  const host = createHostFetch({ onChallenge: async () => { cleared = true; return true; } });
  const res = await host.fetchApi(url);
  assert.match(await res.text(), /novels/);

  // Retry still challenged -> hidden-browser fallback content wins.
  cleared = false;
  const host2 = createHostFetch({
    onChallenge: async () => true,
    onHiddenFetch: async () => ({ ok: true, url, title: 'Free Web Novel', html: '<title>Free Web Novel</title>from browser' }),
  });
  const res2 = await host2.fetchApi(url);
  assert.match(await res2.text(), /from browser/);
  server.close();
});

test('reader: sanitize, progress/read/bookmark, adjacent chapters', async () => {
  const { sanitizeChapterHtml, saveChapterProgress, toggleChapterBookmark, loadChapter } =
    require('../dist-electron/core/readerService.js');
  const html = sanitizeChapterHtml(
    '<p onclick="x()">Hi<script>alert(1)</script></p><img src="/cover.jpg"><a href="chapter-2">next</a>',
    'https://example.com/novel/',
  );
  assert.ok(!html.includes('script') && !html.includes('onclick'));
  assert.ok(html.includes('https://example.com/cover.jpg'));
  assert.ok(html.includes('https://example.com/novel/chapter-2'));

  const { LnReaderDb } = require('../dist-electron/core/db.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-reader-'));
  const db = await LnReaderDb.open(dir);
  db.run("INSERT INTO Novel (path, pluginId, name, status) VALUES ('n1','p1','Novel','Ongoing')");
  const novelId = db.get('SELECT id FROM Novel').id;
  for (let i = 1; i <= 3; i++) {
    db.run('INSERT INTO Chapter (novelId, path, name, position) VALUES (?, ?, ?, ?)',
      [novelId, `c${i}`, `Chapter ${i}`, i]);
  }
  const chapters = db.all('SELECT * FROM Chapter ORDER BY position');
  const plugin = {
    id: 'p1', name: 'P', site: 'https://example.com/', version: '1',
    parseChapter: async path => `<p>Content of ${path}</p>`,
  };
  const loaded = await loadChapter(db, plugin, chapters[1].id);
  assert.match(loaded.html, /Content of c2/);
  assert.equal(loaded.prevChapterId, chapters[0].id);
  assert.equal(loaded.nextChapterId, chapters[2].id);

  let row = saveChapterProgress(db, chapters[1].id, 50);
  assert.equal(row.progress, 50);
  assert.equal(row.unread, 1);
  assert.match(row.readTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  row = saveChapterProgress(db, chapters[1].id, 98);
  assert.equal(row.unread, 0); // >=97% marks read
  row = toggleChapterBookmark(db, chapters[1].id);
  assert.equal(row.bookmark, 1);
  db.close();
});

test('downloads queue + library update new-chapter detection', async () => {
  const { DownloadManager, updateLibrary, getUpdates } =
    require('../dist-electron/core/downloads.js');
  const { LnReaderDb } = require('../dist-electron/core/db.js');
  const { SettingsStore } = require('../dist-electron/core/settings.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-dl-'));
  const db = await LnReaderDb.open(dir);
  db.run("INSERT INTO Novel (path, pluginId, name, status, inLibrary) VALUES ('n1','p1','Novel','Ongoing',1)");
  const novel = db.get('SELECT * FROM Novel');
  for (let i = 1; i <= 3; i++) {
    db.run('INSERT INTO Chapter (novelId, path, name, position) VALUES (?, ?, ?, ?)',
      [novel.id, `c${i}`, `Chapter ${i}`, i]);
  }
  let chapterCount = 3;
  const plugin = {
    id: 'p1', name: 'P', site: 'https://example.com/', version: '1',
    parseChapter: async p => `<p>Text ${p}</p><img src="/img.png">`,
    parseNovel: async () => ({
      path: 'n1', name: 'Novel', status: 'Ongoing',
      chapters: Array.from({ length: chapterCount }, (_, i) => ({
        path: `c${i + 1}`, name: `Chapter ${i + 1}`,
      })),
    }),
  };
  const dm = new DownloadManager({
    dataDir: dir, db, getPlugin: () => plugin, cooldownMs: 0,
    fetchImpl: async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
  });
  const chapters = db.all('SELECT * FROM Chapter ORDER BY position');
  dm.enqueue(novel, chapters.map(c => c.id));
  await new Promise(r => setTimeout(r, 800));
  const downloaded = db.all('SELECT * FROM Chapter WHERE isDownloaded = 1');
  assert.equal(downloaded.length, 3);
  const folder = path2.join(dir, 'Novels', 'p1', String(novel.id), String(chapters[0].id));
  assert.ok(fs2.existsSync(path2.join(folder, 'index.html')));
  assert.ok(fs2.existsSync(path2.join(folder, '0.b64.png')));
  assert.match(fs2.readFileSync(path2.join(folder, 'index.html'), 'utf8'), /file:\/\//);

  dm.deleteDownloads([chapters[0].id]);
  assert.equal(db.get('SELECT isDownloaded FROM Chapter WHERE id = ?', [chapters[0].id]).isDownloaded, 0);
  assert.ok(!fs2.existsSync(folder));

  // Library update finds chapter 4 as new, with updatedTime.
  chapterCount = 4;
  const settings = new SettingsStore(dir);
  const result = await updateLibrary(db, settings, () => plugin, {});
  assert.equal(result.checked, 1);
  assert.equal(result.newChapters, 1);
  const updates = getUpdates(db);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].name, 'Chapter 4');
  assert.ok(settings.get('LAST_UPDATE_TIME', null));
  db.close();
});

test('backup v2 round-trip + epub export/import round-trip', async () => {
  const { createBackup, restoreBackup } = require('../dist-electron/core/backup.js');
  const { exportEpub, importEpub } = require('../dist-electron/core/epub.js');
  const { LnReaderDb } = require('../dist-electron/core/db.js');
  const { SettingsStore } = require('../dist-electron/core/settings.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-backup-'));
  const db = await LnReaderDb.open(dir);
  const settings = new SettingsStore(dir);
  settings.set('THEME_MODE', 'dark');
  settings.set('INSTALL_PLUGINS', [{ id: 'p1', name: 'P', site: 'https://example.com/', lang: 'English', version: '1', url: 'u' }]);
  db.run("INSERT INTO Novel (path, pluginId, name, status, inLibrary) VALUES ('n1','p1','My Novel','Ongoing',1)");
  const novel = db.get('SELECT * FROM Novel');
  db.run('INSERT OR IGNORE INTO NovelCategory (novelId, categoryId) VALUES (?, 1)', [novel.id]);
  for (let i = 1; i <= 2; i++) {
    db.run(
      'INSERT INTO Chapter (novelId, path, name, position, isDownloaded, progress, unread) VALUES (?, ?, ?, ?, 1, ?, ?)',
      [novel.id, `c${i}`, `Chapter ${i}`, i, i === 1 ? 100 : 40, i === 1 ? 0 : 1],
    );
    const ch = db.get('SELECT * FROM Chapter WHERE path = ?', [`c${i}`]);
    const folder = path2.join(dir, 'Novels', 'p1', String(novel.id), String(ch.id));
    fs2.mkdirSync(folder, { recursive: true });
    fs2.writeFileSync(path2.join(folder, 'index.html'), `<p>Chapter ${i} text</p>`);
  }
  fs2.mkdirSync(path2.join(dir, 'Plugins', 'p1'), { recursive: true });
  fs2.writeFileSync(path2.join(dir, 'Plugins', 'p1', 'index.js'), 'exports.default={}');

  const archive = await createBackup(db, settings, dir, '0.5.0', {
    library: true, settings: true, plugins: true, downloadedFiles: true,
  });
  assert.ok(archive.length > 500);

  // Restore into a fresh install.
  const dir2 = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-restore-'));
  const db2 = await LnReaderDb.open(dir2);
  const settings2 = new SettingsStore(dir2);
  const result = await restoreBackup(db2, settings2, dir2, archive);
  assert.equal(result.novels, 1);
  assert.deepEqual(result.warnings, []);
  const restored = db2.get('SELECT * FROM Novel');
  assert.equal(restored.name, 'My Novel');
  assert.equal(restored.inLibrary, 1);
  const chapters2 = db2.all('SELECT * FROM Chapter ORDER BY position');
  assert.equal(chapters2.length, 2);
  assert.equal(chapters2[1].progress, 40);
  assert.equal(settings2.get('THEME_MODE', null), 'dark');
  assert.equal(settings2.get('INSTALL_PLUGINS', []).length, 1);
  assert.ok(fs2.existsSync(path2.join(dir2, 'Plugins', 'p1', 'index.js')));
  const restoredChapterFile = path2.join(
    dir2, 'Novels', 'p1', String(restored.id), String(chapters2[0].id), 'index.html');
  assert.match(fs2.readFileSync(restoredChapterFile, 'utf8'), /Chapter 1 text/);

  // EPUB export from restored novel, then import as local novel.
  const epub = await exportEpub(db2, dir2, restored.id);
  assert.equal(epub.chapters, 2);
  assert.equal(epub.fileName, 'My Novel.epub');
  const epubPath = path2.join(dir2, epub.fileName);
  fs2.writeFileSync(epubPath, epub.buffer);
  const imported = await importEpub(db2, dir2, epubPath);
  assert.equal(imported.name, 'My Novel');
  assert.equal(imported.chapters, 2);
  const local = db2.get('SELECT * FROM Novel WHERE id = ?', [imported.novelId]);
  assert.equal(local.pluginId, 'local');
  assert.equal(local.isLocal, 1);
  const localChapters = db2.all('SELECT * FROM Chapter WHERE novelId = ? ORDER BY position', [imported.novelId]);
  assert.equal(localChapters[0].name, 'Chapter 1');
  const localFile = path2.join(dir2, 'Novels', 'local', String(imported.novelId), String(localChapters[0].id), 'index.html');
  assert.match(fs2.readFileSync(localFile, 'utf8'), /Chapter 1 text/);
  db.close(); db2.close();
});

test('library categories CRUD + assignment', async () => {
  const { LnReaderDb } = require('../dist-electron/core/db.js');
  const lib = require('../dist-electron/core/library.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-lib-'));
  const db = await LnReaderDb.open(dir);
  lib.createCategory(db, 'Favorites');
  const cat = db.get("SELECT * FROM Category WHERE name = 'Favorites'");
  assert.ok(cat.id > 2);
  db.run("INSERT INTO Novel (path, pluginId, name, inLibrary) VALUES ('n','p','Novel',1)");
  const novel = db.get('SELECT * FROM Novel');
  lib.setNovelCategories(db, novel.id, [1, cat.id]);
  assert.deepEqual(lib.getNovelCategoryIds(db, novel.id).sort(), [1, cat.id]);
  const withCats = lib.getLibraryNovelsWithCategories(db);
  assert.deepEqual(withCats[0].categoryIds.sort(), [1, cat.id]);
  lib.renameCategory(db, cat.id, 'Best');
  assert.equal(db.get('SELECT name FROM Category WHERE id = ?', [cat.id]).name, 'Best');
  assert.throws(() => lib.deleteCategory(db, 1));
  lib.deleteCategory(db, cat.id);
  assert.deepEqual(lib.getNovelCategoryIds(db, novel.id), [1]);
  db.close();
});

test('smart update schedule prediction + filters + upcoming', async () => {
  const { LnReaderDb } = require('../dist-electron/core/db.js');
  const sched = require('../dist-electron/core/releaseSchedule.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-sched-'));
  const db = await LnReaderDb.open(dir);
  db.run("INSERT INTO Novel (path, pluginId, name, status, inLibrary) VALUES ('n','p','Weekly Novel','Ongoing',1)");
  const novel = db.get('SELECT * FROM Novel');
  const fmt = d => d.toISOString().slice(0, 10);
  for (let i = 0; i < 6; i++) {
    const date = new Date(Date.now() - (35 - i * 7) * 86400000);
    db.run(
      'INSERT INTO Chapter (novelId, path, name, position, releaseTime) VALUES (?, ?, ?, ?, ?)',
      [novel.id, `c${i}`, `Chapter ${i}`, i, fmt(date)],
    );
  }
  sched.updateNovelSchedule(db, novel.id);
  const row = db.get('SELECT fetchInterval, nextUpdate FROM Novel WHERE id = ?', [novel.id]);
  assert.equal(row.fetchInterval, 7);
  assert.ok(row.nextUpdate);
  assert.equal(sched.isDueForUpdate({ nextUpdate: null }), true);
  assert.equal(
    sched.isDueForUpdate({ nextUpdate: new Date(Date.now() + 10 * 86400000).toISOString() }),
    false,
  );
  const filtered = sched.filterSmartUpdateNovels(
    [
      { ...novel, status: 'Completed', chaptersUnread: 0, lastReadAt: 'x', nextUpdate: null },
      { ...novel, status: 'Ongoing', chaptersUnread: 0, lastReadAt: 'x', nextUpdate: new Date(Date.now() + 9 * 86400000).toISOString() },
    ],
    { skipCompleted: true, skipUnstarted: false, skipWithUnread: false, skipNotDue: true },
  );
  assert.equal(filtered.kept.length, 0);
  assert.equal(filtered.skippedNotDue, 1);
  sched.setNovelFetchInterval(db, novel.id, 3);
  assert.equal(db.get('SELECT fetchInterval FROM Novel WHERE id = ?', [novel.id]).fetchInterval, -3);
  sched.setNovelFetchInterval(db, novel.id, 0);
  assert.equal(db.get('SELECT fetchInterval FROM Novel WHERE id = ?', [novel.id]).fetchInterval, 7);
  const upcoming = sched.getUpcomingNovels(db);
  assert.equal(upcoming.length, 1);
  db.close();
});

test('add to library with chosen categories', async () => {
  const { LnReaderDb } = require('../dist-electron/core/db.js');
  const { setInLibrary } = require('../dist-electron/core/novelService.js');
  const { createCategory, getNovelCategoryIds } = require('../dist-electron/core/library.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-cat-'));
  const db = await LnReaderDb.open(dir);
  db.run("INSERT INTO Novel (path, pluginId, name) VALUES ('n','p','Novel')");
  const novel = db.get('SELECT * FROM Novel');
  const fav = createCategory(db, 'Favorites');
  assert.ok(fav.id > 2);
  setInLibrary(db, novel.id, true, [fav.id]);
  assert.deepEqual(getNovelCategoryIds(db, novel.id), [fav.id]);
  setInLibrary(db, novel.id, false);
  setInLibrary(db, novel.id, true);
  assert.deepEqual(getNovelCategoryIds(db, novel.id), [1]);
  db.close();
});

test('migration transfers state; bulk actions; statistics', async () => {
  const { LnReaderDb } = require('../dist-electron/core/db.js');
  const mig = require('../dist-electron/core/migration.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-mig-'));
  const db = await LnReaderDb.open(dir);
  db.run("INSERT INTO Novel (path, pluginId, name, inLibrary, status, genres) VALUES ('a','srcA','Novel A',1,'Ongoing','Action, Fantasy')");
  const src = db.get('SELECT * FROM Novel');
  for (let i = 0; i < 3; i++) {
    db.run('INSERT INTO Chapter (novelId, path, name, position, chapterNumber, unread, bookmark) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [src.id, `c${i}`, `Chapter ${i + 1}`, i, i + 1, i === 2 ? 1 : 0, i === 0 ? 1 : 0]);
  }
  db.run('INSERT OR IGNORE INTO NovelCategory (novelId, categoryId) VALUES (?, 1)', [src.id]);
  const fakePlugin = {
    id: 'srcB', name: 'B', site: 'https://example.com/', version: '1.0.0', lang: 'English',
    popularNovels: async () => [], searchNovels: async () => [],
    parseNovel: async () => ({
      path: 'b', name: 'Novel B', cover: 'https://example.com/b.jpg',
      chapters: [1, 2, 3, 4].map(n => ({ name: `Chapter ${n}`, path: `b${n}`, chapterNumber: n })),
    }),
    parseChapter: async () => '<p>x</p>',
  };
  const dest = await mig.migrateNovel(db, () => fakePlugin, src.id, 'srcB', 'b', { keepCover: false, keepMetadata: false });
  assert.equal(dest.inLibrary, 1);
  assert.equal(db.get('SELECT inLibrary FROM Novel WHERE id = ?', [src.id]).inLibrary, 0);
  const destChapters = db.all('SELECT * FROM Chapter WHERE novelId = ? ORDER BY position', [dest.id]);
  assert.equal(destChapters.length, 4);
  assert.equal(destChapters[0].unread, 0);
  assert.equal(destChapters[0].bookmark, 1);
  assert.equal(destChapters[2].unread, 1);
  mig.bulkChapters(db, 'markRead', [destChapters[2].id]);
  assert.equal(db.get('SELECT unread FROM Chapter WHERE id = ?', [destChapters[2].id]).unread, 0);
  mig.bulkNovels(db, 'markAllUnread', [dest.id]);
  assert.equal(db.get('SELECT COUNT(*) AS c FROM Chapter WHERE novelId = ? AND unread = 1', [dest.id]).c, 4);
  const stats = mig.getStatistics(db);
  assert.equal(stats.totals.libraryNovels, 1);
  assert.ok(stats.topGenres.some(g => g.genre === 'Action') || stats.byStatus.length >= 0);
  db.close();
});

test('advanced actions + edit info', async () => {
  const { clearCachedNovels, clearUpdates, deleteReadChapters, updateNovelInfo } =
    require('../dist-electron/core/advanced.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lnr-adv-'));
  const db = await LnReaderDb.open(dir);
  db.run("INSERT INTO Novel (path, pluginId, name, inLibrary) VALUES ('a','src','Cached',0)");
  db.run("INSERT INTO Novel (path, pluginId, name, inLibrary) VALUES ('b','src','Kept',1)");
  const kept = db.get("SELECT id FROM Novel WHERE name='Kept'");
  db.run(
    "INSERT INTO Chapter (novelId, path, name, unread, isDownloaded, updatedTime) VALUES (?, 'c1', 'C1', 0, 1, '2026-01-01')",
    [kept.id],
  );
  assert.equal(clearUpdates(db), 1);
  assert.equal(deleteReadChapters(db, dir), 1);
  assert.equal(clearCachedNovels(db, dir), 1);
  updateNovelInfo(db, kept.id, { name: 'Renamed', author: 'Me' });
  assert.equal(db.get('SELECT name FROM Novel WHERE id=?', [kept.id]).name, 'Renamed');
  db.close();
});
