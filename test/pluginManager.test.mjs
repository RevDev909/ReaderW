import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LnReaderDb, getLibraryNovels } = require('../dist-electron/core/db.js');
const { SettingsStore } = require('../dist-electron/core/settings.js');
const { PluginManager, compareVersion } = require('../dist-electron/core/pluginManager.js');
const { fetchNovelDetail, setInLibrary } = require('../dist-electron/core/novelService.js');

const bundle = version => `
  const { load } = require('cheerio');
  exports.default = {
    id: 'example', name: 'Example', site: 'https://example.com',
    lang: 'English', version: '${version}',
    url: 'http://127.0.0.1/example.js', iconUrl: '',
    async popularNovels(pageNo) {
      const $ = load('<a class="n" href="/novel/1">First Novel</a>');
      return [{ name: $('.n').text(), path: $('.n').attr('href'), cover: 'https://example.com/c.jpg' }];
    },
    async parseNovel(p) {
      return { name: 'First Novel', path: p, author: 'Some Author', status: 'Ongoing',
        genres: 'Action, Fantasy', summary: 'A story.',
        chapters: [
          { name: 'Chapter 1', path: '/c/1', releaseTime: '2026-12-01' },
          { name: 'Chapter 2', path: '/c/2' },
        ] };
    },
    async parseChapter() { return '<p>text</p>'; },
    async searchNovels(term) {
      return term.toLowerCase().includes('first')
        ? [{ name: 'First Novel', path: '/novel/1' }] : [];
    },
  };
`;

let server;
let base;
let pluginVersion = '1.0.0';

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url.endsWith('plugins.min.json')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify([{
        id: 'example', name: 'Example', site: 'https://example.com',
        lang: 'English', version: pluginVersion,
        url: `${base}/example.js`, iconUrl: '',
      }]));
    } else if (req.url === '/example.js') {
      res.end(bundle(pluginVersion));
    } else {
      res.statusCode = 404;
      res.end('nope');
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('version comparator keeps Android quirks', () => {
  assert.equal(compareVersion('1.2.0', '1.1.9'), 'newer');
  assert.equal(compareVersion('1.0.0', '1.0.0'), 'equal');
  assert.equal(compareVersion('1.0.1', '1.0'), 'newer');
  assert.equal(compareVersion('1.0', '1.0.0'), 'newer');
  assert.equal(compareVersion('2.0.0-beta', '2.0.0'), 'equal');
});

test('repository -> install -> browse -> novel -> library flow', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lnreader-m2-'));
  const db = await LnReaderDb.open(dir);
  const settings = new SettingsStore(dir);
  const pm = new PluginManager(dir, db, settings);

  assert.throws(() => pm.addRepository('https://example.com/nope.json'), /invalid/);
  pm.addRepository(`${base}/plugins.min.json`);
  assert.throws(() => pm.addRepository(`${base}/plugins.min.json`), /already/);

  const refreshed = await pm.refreshPlugins();
  assert.equal(refreshed.available.length, 1);
  assert.equal(refreshed.complete, true);

  const entry = await pm.install(refreshed.available[0]);
  assert.equal(entry.version, '1.0.0');
  assert.ok(fs.existsSync(path.join(dir, 'Plugins', 'example', 'index.js')));
  assert.equal(settings.get('INSTALL_PLUGINS', []).length, 1);

  // Same-version reinstall is rejected like Android's update path.
  await assert.rejects(() => pm.install(refreshed.available[0]), /No update/);

  const plugin = pm.ensurePlugin('example');
  const popular = await plugin.popularNovels(1);
  assert.equal(popular[0].name, 'First Novel');
  assert.equal((await plugin.searchNovels('first', 1)).length, 1);

  const detail = await fetchNovelDetail(db, plugin, '/novel/1');
  assert.equal(detail.novel.name, 'First Novel');
  assert.equal(detail.novel.author, 'Some Author');
  assert.equal(detail.chapters.length, 2);
  assert.equal(detail.novel.totalChapters, 2);
  assert.equal(detail.novel.chaptersUnread, 2);

  // Re-fetch does not duplicate chapters.
  const again = await fetchNovelDetail(db, plugin, '/novel/1');
  assert.equal(again.chapters.length, 2);
  assert.equal(again.novel.totalChapters, 2);

  setInLibrary(db, detail.novel.id, true);
  assert.equal(getLibraryNovels(db).length, 1);
  const cats = db.all('SELECT * FROM NovelCategory WHERE novelId = ?', [detail.novel.id]);
  assert.equal(cats.length, 1);
  assert.equal(cats[0].categoryId, 1);

  // Update detection + update install.
  pluginVersion = '1.1.0';
  const refreshed2 = await pm.refreshPlugins();
  assert.equal(refreshed2.installed[0].hasUpdate, true);
  const updated = await pm.install(refreshed2.available[0]);
  assert.equal(updated.version, '1.1.0');
  assert.equal(pm.installed()[0].hasUpdate, false);

  // Uninstall removes bundle + registry, keeps library novel.
  pm.uninstall('example');
  assert.equal(pm.installed().length, 0);
  assert.ok(!fs.existsSync(path.join(dir, 'Plugins', 'example', 'index.js')));
  assert.equal(getLibraryNovels(db).length, 1);

  db.close();
});
