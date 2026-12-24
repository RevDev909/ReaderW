import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LnReaderDb } = require('../dist-electron/core/db.js');
const { SettingsStore } = require('../dist-electron/core/settings.js');
const { MemorySecretStore } = require('../dist-electron/core/secrets.js');
const { createBackup, restoreBackup } = require('../dist-electron/core/backup.js');
const cloud = require('../dist-electron/core/cloudBackup.js');
const { DriveAuth, pkcePair } = require('../dist-electron/core/driveAuth.js');
const trackers = require('../dist-electron/core/trackers.js');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lnreader-win-'));
}
const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// ------------------------------------------------------------------ config

test('cloud config: normalization, configVersion secret pattern, clearing', () => {
  const dir = tmpDir();
  const settings = new SettingsStore(dir);
  const secrets = new MemorySecretStore();

  assert.equal(cloud.normalizeS3Prefix('/backups'), 'backups/');
  assert.equal(cloud.normalizeS3Prefix(''), '');
  assert.equal(cloud.normalizeWebDavUrl('dav.example.com/'), 'https://dav.example.com');
  assert.equal(cloud.normalizeRemotePath('LNReader/'), '/LNReader');
  assert.equal(cloud.ensureBackupZipName('a/b'), 'a_b.zip');
  assert.throws(() => cloud.normalizeWebDavUrl('ftp://x'), /http/);

  const saved = cloud.saveS3Config(settings, secrets, {
    endpoint: 'https://s3.example.com',
    region: '',
    bucket: 'books',
    prefix: 'LNReader',
    accessKeyId: 'AKID',
    secretAccessKey: 'shh',
    forcePathStyle: true,
  });
  assert.equal(saved.region, 'us-east-1');
  assert.equal(saved.prefix, 'LNReader/');
  // Secret is not in settings (so backups exclude it), config is.
  assert.equal(JSON.stringify(settings.get('S3_BACKUP_CONFIG')).includes('shh'), false);
  assert.equal(cloud.getS3Config(settings, secrets).secretAccessKey, 'shh');

  const saved2 = cloud.saveS3Config(settings, secrets, {
    ...saved,
    secretAccessKey: 'shh2',
  });
  assert.ok(saved2.configVersion > saved.configVersion);
  assert.equal(secrets.get(`lnreader_s3_secret_key_${saved.configVersion}`), null);
  cloud.clearS3Config(settings, secrets);
  assert.equal(cloud.getS3Config(settings, secrets), null);

  cloud.saveWebDavConfig(settings, secrets, {
    url: 'dav.example.com',
    remotePath: 'LNReader',
    username: 'ren',
    password: 'pw',
  });
  const webdav = cloud.getWebDavConfig(settings, secrets);
  assert.equal(webdav.url, 'https://dav.example.com');
  assert.equal(webdav.remotePath, '/LNReader');
  assert.equal(webdav.password, 'pw');
  assert.deepEqual(cloud.buildWebDavAuthHeaders(webdav), {
    Authorization: `Basic ${Buffer.from('ren:pw').toString('base64')}`,
  });
  cloud.clearWebDavConfig(settings, secrets);
  assert.equal(cloud.getWebDavConfig(settings, secrets), null);
});

// ------------------------------------------------------------------ S3

test('s3 signer: SigV4 headers, path-style and virtual-hosted targets', () => {
  const config = {
    endpoint: 'https://s3.example.com:9000/base',
    region: 'eu-west-1',
    bucket: 'my bucket',
    prefix: 'LNReader/',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret',
    forcePathStyle: true,
  };
  const signed = cloud.signS3Request({
    config,
    method: 'PUT',
    objectKey: 'LNReader/a b.zip',
    payloadHash: crypto.createHash('sha256').update('x').digest('hex'),
    headers: { 'content-type': 'application/zip', 'if-none-match': '*' },
    signingDate: new Date('2026-12-22T10:00:00Z'),
  });
  assert.equal(
    signed.url,
    'https://s3.example.com:9000/base/my%20bucket/LNReader/a%20b.zip',
  );
  assert.match(
    signed.headers.Authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261222\/eu-west-1\/s3\/aws4_request, SignedHeaders=content-type;host;if-none-match;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
  );
  assert.equal(signed.headers['x-amz-date'], '20261222T100000Z');

  const virtual = cloud.buildS3Target(
    { ...config, bucket: 'books', forcePathStyle: false },
    'LNReader/a.zip',
  );
  assert.equal(virtual.url, 'https://books.s3.example.com:9000/base/LNReader/a.zip');
});

test('s3 client: test/list/upload/download/delete against mock fetch', async () => {
  const objects = new Map();
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    calls.push({ url, method: init.method, headers: init.headers });
    assert.match(init.headers.Authorization, /^AWS4-HMAC-SHA256 /);
    if (init.method === 'PUT') {
      const key = decodeURIComponent(parsed.pathname.replace('/books/', ''));
      if (objects.has(key) && init.headers['if-none-match'] === '*') {
        return new Response(
          '<Error><Code>PreconditionFailed</Code><Message>exists</Message></Error>',
          { status: 412 },
        );
      }
      objects.set(key, Buffer.from(init.body));
      return new Response('', { status: 200 });
    }
    if (init.method === 'DELETE') {
      objects.delete(decodeURIComponent(parsed.pathname.replace('/books/', '')));
      return new Response(null, { status: 204 });
    }
    if (parsed.searchParams.get('list-type') === '2') {
      const contents = [...objects.keys()]
        .map(
          key =>
            `<Contents><Key>${key}</Key><LastModified>2026-12-22T10:00:00.000Z</LastModified><Size>${objects.get(key).length}</Size></Contents>`,
        )
        .join('');
      return new Response(
        `<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`,
        { status: 200 },
      );
    }
    const key = decodeURIComponent(parsed.pathname.replace('/books/', ''));
    if (!objects.has(key)) {
      return new Response(
        '<Error><Code>NoSuchKey</Code><Message>no</Message></Error>',
        { status: 404 },
      );
    }
    return new Response(objects.get(key), { status: 200 });
  };
  const client = new cloud.S3BackupClient(
    {
      endpoint: 'https://s3.example.com',
      region: 'us-east-1',
      bucket: 'books',
      prefix: 'LNReader/',
      accessKeyId: 'AKID',
      secretAccessKey: 'secret',
      forcePathStyle: true,
    },
    fetchImpl,
  );
  await client.testConnection();
  const archive = Buffer.from('zip-bytes');
  const key = await client.uploadBackup('my backup', archive);
  assert.equal(key, 'LNReader/my backup.zip');
  const put = calls.find(c => c.method === 'PUT');
  assert.equal(
    put.headers['x-amz-content-sha256'],
    crypto.createHash('sha256').update(archive).digest('hex'),
  );
  await assert.rejects(() => client.uploadBackup('my backup', archive), /already exists/);
  const listed = await client.listBackups();
  assert.deepEqual(listed.map(i => i.name), ['my backup.zip']);
  assert.deepEqual(await client.downloadBackup(key), archive);
  await client.deleteBackup(key);
  assert.equal((await client.listBackups()).length, 0);
});

// ------------------------------------------------------------------ WebDAV

test('webdav client: lazy folder creation, create-only, list/restore/delete', async () => {
  const dirs = new Set(['/']);
  const files = new Map();
  const fetchImpl = async (url, init = {}) => {
    const pathname = decodeURIComponent(new URL(url).pathname);
    assert.equal(
      init.headers.Authorization,
      `Basic ${Buffer.from('ren:pw').toString('base64')}`,
    );
    if (init.method === 'PROPFIND') {
      if (init.headers.Depth === '0') {
        return dirs.has(pathname) || files.has(pathname)
          ? new Response('<multistatus/>', { status: 207 })
          : new Response('not found', { status: 404 });
      }
      if (!dirs.has(pathname)) return new Response('not found', { status: 404 });
      const children = [...files.entries()]
        .filter(([p]) => p.startsWith(`${pathname}/`))
        .map(
          ([p, body]) =>
            `<response><href>${encodeURI(p)}</href><propstat><prop>` +
            `<resourcetype/><getcontentlength>${body.length}</getcontentlength>` +
            `<getlastmodified>Tue, 22 Dec 2026 10:00:00 GMT</getlastmodified>` +
            `</prop></propstat></response>`,
        )
        .join('');
      return new Response(
        `<?xml version="1.0"?><multistatus xmlns="DAV:">` +
          `<response><href>${pathname}/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response>` +
          children +
          `</multistatus>`,
        { status: 207 },
      );
    }
    if (init.method === 'MKCOL') {
      dirs.add(pathname);
      return new Response('', { status: 201 });
    }
    if (init.method === 'PUT') {
      const parent = pathname.slice(0, pathname.lastIndexOf('/')) || '/';
      if (!dirs.has(parent)) return new Response('conflict', { status: 409 });
      if (files.has(pathname) && init.headers['If-None-Match'] === '*') {
        return new Response('exists', { status: 412 });
      }
      files.set(pathname, Buffer.from(init.body));
      return new Response('', { status: 201 });
    }
    if (init.method === 'GET') {
      return files.has(pathname)
        ? new Response(files.get(pathname), { status: 200 })
        : new Response('not found', { status: 404 });
    }
    if (init.method === 'DELETE') {
      files.delete(pathname);
      return new Response(null, { status: 204 });
    }
    return new Response('?', { status: 405 });
  };
  const client = new cloud.WebDavBackupClient(
    {
      url: 'https://dav.example.com',
      remotePath: '/LNReader',
      username: 'ren',
      password: 'pw',
    },
    fetchImpl,
  );
  await client.testConnection(); // folder missing, root answers
  assert.deepEqual(await client.listBackups(), []);
  const archive = Buffer.from('zip-bytes');
  const remotePath = await client.uploadBackup('backup1', archive);
  assert.equal(remotePath, '/LNReader/backup1.zip');
  await assert.rejects(() => client.uploadBackup('backup1', archive), /already exists/);
  const listed = await client.listBackups();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].name, 'backup1.zip');
  assert.equal(listed[0].size, archive.length);
  assert.deepEqual(await client.downloadBackup(remotePath), archive);
  await client.deleteBackup(remotePath);
  assert.equal((await client.listBackups()).length, 0);
});

// ------------------------------------------------------------------ Drive

function fakeDrive() {
  const files = new Map();
  let counter = 0;
  const fetchImpl = async (url, init = {}) => {
    assert.equal(init.headers.Authorization, 'Bearer drive-token');
    const parsed = new URL(url);
    const method = init.method ?? 'GET';
    if (parsed.pathname.endsWith('/upload/drive/v3/files') && method === 'POST') {
      const id = `file-${++counter}`;
      files.set(id, {
        id,
        name: 'Untitled',
        parents: [],
        createdTime: new Date(Date.now() + counter).toISOString(),
        content: Buffer.from(init.body),
      });
      return jsonResponse({ id, parents: [] });
    }
    if (parsed.pathname === '/drive/v3/files' && method === 'GET') {
      const q = parsed.searchParams.get('q') ?? '';
      const nameMatch = /name = '((?:\\.|[^'])*)'/.exec(q);
      const parentMatch = /'([^']+)' in parents/.exec(q);
      const folderOnly = q.includes('application/vnd.google-apps.folder');
      let result = [...files.values()];
      if (nameMatch) {
        const name = nameMatch[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
        result = result.filter(f => f.name === name);
      }
      if (parentMatch) result = result.filter(f => f.parents.includes(parentMatch[1]));
      if (folderOnly) {
        result = result.filter(
          f => f.mimeType === 'application/vnd.google-apps.folder',
        );
      }
      result.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
      return jsonResponse({
        files: result.map(({ content, ...meta }) => meta),
      });
    }
    if (parsed.pathname === '/drive/v3/files' && method === 'POST') {
      const metadata = JSON.parse(init.body);
      const id = `file-${++counter}`;
      const file = {
        id,
        ...metadata,
        parents: metadata.parents ?? [],
        createdTime: new Date(Date.now() + counter).toISOString(),
      };
      files.set(id, file);
      return jsonResponse(file);
    }
    const idMatch = /\/drive\/v3\/files\/([^/]+)$/.exec(parsed.pathname);
    if (idMatch) {
      const file = files.get(idMatch[1]);
      if (!file) return jsonResponse({ error: { message: 'not found' } }, 404);
      if (method === 'GET' && parsed.searchParams.get('alt') === 'media') {
        return new Response(file.content, { status: 200 });
      }
      if (method === 'PATCH') {
        const metadata = JSON.parse(init.body);
        file.name = metadata.name;
        file.mimeType = metadata.mimeType;
        const add = parsed.searchParams.get('addParents');
        const remove = parsed.searchParams.get('removeParents');
        file.parents = file.parents.filter(p => p !== remove);
        if (add) file.parents.push(add);
        return jsonResponse(file);
      }
      if (method === 'DELETE') {
        files.delete(file.id);
        return new Response(null, { status: 204 });
      }
    }
    return jsonResponse({ error: { message: `unhandled ${method} ${url}` } }, 400);
  };
  return { files, fetchImpl };
}

test('drive: folder-of-sections upload, list, download, restore round-trip', async () => {
  const dir = tmpDir();
  const db = await LnReaderDb.open(dir);
  const settings = new SettingsStore(dir);
  db.run(
    "INSERT INTO Novel (path, pluginId, name, inLibrary) VALUES ('/n/1', 'example', 'Drive Novel', 1)",
  );
  const novel = db.get("SELECT * FROM Novel WHERE path = '/n/1'");
  db.run(
    "INSERT INTO Chapter (novelId, path, name, unread) VALUES (?, '/c/1', 'Chapter 1', 1)",
    [novel.id],
  );
  fs.mkdirSync(path.join(dir, 'Plugins', 'example'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Plugins', 'example', 'index.js'), '// plugin');
  const archive = await createBackup(db, settings, dir, '0.7.0', {
    library: true,
    settings: true,
    plugins: true,
    downloadedFiles: true,
  });
  db.close();

  const { files, fetchImpl } = fakeDrive();
  const client = new cloud.DriveBackupClient(
    async () => 'drive-token',
    fetchImpl,
  );
  const folderId = await client.uploadBackup('my-backup', archive);
  const names = [...files.values()].map(f => f.name).sort();
  assert.deepEqual(names, [
    'LNReader',
    'data.zip',
    'my-backup.backup',
    'novel-files.zip',
    'plugins.zip',
  ]);
  const backups = await client.getBackups();
  assert.deepEqual(backups.map(b => b.name), ['my-backup']);
  assert.equal(backups[0].id, folderId);

  const downloaded = await client.downloadBackup(folderId);
  const dir2 = tmpDir();
  const db2 = await LnReaderDb.open(dir2);
  const settings2 = new SettingsStore(dir2);
  const restored = await restoreBackup(db2, settings2, dir2, downloaded);
  assert.equal(restored.novels, 1);
  assert.equal(db2.get('SELECT name FROM Novel').name, 'Drive Novel');
  assert.ok(fs.existsSync(path.join(dir2, 'Plugins', 'example', 'index.js')));
  db2.close();

  await client.deleteBackup(folderId);
  assert.equal((await client.getBackups()).length, 0);
});

test('drive auth: PKCE pair and token refresh', async () => {
  const { verifier, challenge } = pkcePair();
  assert.equal(
    challenge,
    crypto.createHash('sha256').update(verifier).digest('base64url'),
  );
  const secrets = new MemorySecretStore();
  let tokenCalls = 0;
  const auth = new DriveAuth(secrets, async (url, init) => {
    tokenCalls++;
    const params = new URLSearchParams(init.body);
    assert.equal(params.get('grant_type'), 'refresh_token');
    return jsonResponse({ access_token: 'fresh', expires_in: 3600 });
  });
  auth.saveClientCredentials('cid', 'csecret');
  secrets.set(
    'lnreader_drive_tokens',
    JSON.stringify({ accessToken: 'stale', refreshToken: 'r', expiresAt: 0 }),
  );
  assert.equal(await auth.accessToken(), 'fresh');
  assert.equal(tokenCalls, 1);
  assert.equal(await auth.accessToken(), 'fresh'); // cached now
  assert.equal(tokenCalls, 1);
});

// ------------------------------------------------------------------ trackers

test('parseChapterNumber matches Android behavior', () => {
  assert.equal(trackers.parseChapterNumber('Novel', 'Chapter 12'), 12);
  assert.equal(trackers.parseChapterNumber('Novel', 'Vol 2 Chapter 12.5'), 12.5);
  assert.equal(trackers.parseChapterNumber('Novel', 'Chapter 3 extra'), 3.99);
  assert.equal(trackers.parseChapterNumber('Novel', 'Chapter 3a'), 3); // Android: alpha postfix needs the dot
  assert.equal(trackers.parseChapterNumber('Novel', 'Chapter 3.a'), 3.1);
  assert.equal(trackers.parseChapterNumber('Novel', 'Prologue'), -1);
  assert.equal(trackers.parseChapterNumber('Novel', 'anything', 7), 7);
});

test('anilist: redirect parse, search, get, update', async () => {
  const parsed = trackers.parseAniListRedirect(
    'http://127.0.0.1:53682/callback#access_token=tok&expires_at=1893456000',
  );
  assert.equal(parsed.accessToken, 'tok');
  assert.equal(parsed.expiresAt, new Date(1893456000 * 1000).toISOString());

  const fetchImpl = async (url, init) => {
    const { query, variables } = JSON.parse(init.body);
    assert.equal(init.headers.Authorization, 'Bearer tok');
    if (query.includes('Viewer')) {
      return jsonResponse({
        data: { Viewer: { id: 42, mediaListOptions: { scoreFormat: 'POINT_10' } } },
      });
    }
    if (query.includes('Page')) {
      assert.equal(variables.search, 'Novel');
      return jsonResponse({
        data: {
          Page: {
            media: [
              {
                id: 1,
                chapters: 100,
                title: { userPreferred: 'Novel' },
                coverImage: { extraLarge: 'cover' },
              },
            ],
          },
        },
      });
    }
    if (query.includes('MediaList(')) {
      return jsonResponse({
        data: {
          MediaList: {
            status: 'CURRENT',
            progress: 5,
            score: 8,
            media: { chapters: 100 },
          },
        },
      });
    }
    assert.equal(variables.progress, 6);
    return jsonResponse({
      data: { SaveMediaListEntry: { status: 'CURRENT', progress: 6, score: 8 } },
    });
  };
  const auth = await trackers.completeAniListAuth(
    fetchImpl,
    'http://127.0.0.1:53682/callback#access_token=tok&expires_at=1893456000',
  );
  assert.equal(auth.meta.userId, 42);
  const client = trackers.createTrackerClient('AniList', fetchImpl);
  assert.deepEqual(await client.handleSearch('Novel', auth), [
    { id: 1, title: 'Novel', coverImage: 'cover', totalChapters: 100 },
  ]);
  assert.equal((await client.getUserListEntry(1, auth)).progress, 5);
  assert.equal(
    (await client.updateUserListEntry(1, { progress: 6, score: 8 }, auth)).progress,
    6,
  );
});

test('myanimelist: token exchange, light-novel search filter, repeating update', async () => {
  const fetchImpl = async (url, init = {}) => {
    if (url.includes('/oauth2/token')) {
      const params = new URLSearchParams(init.body);
      assert.equal(params.get('code_verifier'), 'challenge');
      return jsonResponse({
        access_token: 'mal-tok',
        refresh_token: 'mal-refresh',
        expires_in: 3600,
      });
    }
    assert.equal(init.headers.Authorization, 'Bearer mal-tok');
    if (url.includes('/manga?q=')) {
      return jsonResponse({
        data: [
          { node: { id: 1, title: 'LN', media_type: 'light_novel', main_picture: { large: 'c1' } } },
          { node: { id: 2, title: 'Manga', media_type: 'manga', main_picture: { large: 'c2' } } },
        ],
      });
    }
    if (init.method === 'PUT') {
      const params = new URLSearchParams(init.body);
      assert.equal(params.get('status'), 'reading');
      assert.ok(['true', 'false'].includes(params.get('is_rereading')));
      return jsonResponse({
        status: 'reading',
        is_rereading: true,
        num_chapters_read: Number(params.get('num_chapters_read')),
        score: Number(params.get('score')),
      });
    }
    return jsonResponse({ num_chapters: 50, my_list_status: null });
  };
  const before = Date.now();
  const auth = await trackers.completeMalAuth(
    fetchImpl,
    'http://127.0.0.1:53682/callback?code=abc',
    'client-id',
    'challenge',
    'http://127.0.0.1:53682/callback',
  );
  assert.ok(Date.parse(auth.expiresAt) >= before + 3590 * 1000);
  const client = trackers.createTrackerClient('MyAnimeList', fetchImpl);
  assert.deepEqual(
    (await client.handleSearch('LN', auth)).map(r => r.id),
    [1],
  );
  const entry = await client.getUserListEntry(1, auth); // creates entry
  assert.equal(entry.totalChapters, 50);
  const updated = await client.updateUserListEntry(
    1,
    { status: 'REPEATING', progress: 9, score: 7 },
    auth,
  );
  assert.equal(updated.progress, 9);
  assert.equal(updated.status, 'CURRENT'); // Android mapping: reading wins over is_rereading
});

test('mangaupdates + kitsu: credential login, search, status/score mapping', async () => {
  const muFetch = async (url, init = {}) => {
    if (url.endsWith('/account/login')) {
      assert.deepEqual(JSON.parse(init.body), { username: 'u', password: 'p' });
      return jsonResponse({ context: { session_token: 'mu-tok' } });
    }
    if (url.endsWith('/series/search')) {
      return jsonResponse({
        results: [
          {
            record: {
              series_id: 9,
              title: 'MU Novel',
              image: { url: { original: 'cover' } },
            },
          },
        ],
      });
    }
    if (url.endsWith('/lists/series/update')) {
      const [body] = JSON.parse(init.body);
      assert.equal(body.list_id, 4); // PAUSED -> on hold
      assert.equal(body.status.chapter, 12);
      return jsonResponse({});
    }
    if (url.endsWith('/rating')) return jsonResponse({});
    throw new Error(`unexpected ${url}`);
  };
  const muAuth = await trackers.mangaUpdatesAuthenticate(muFetch, 'u', 'p');
  assert.equal(muAuth.accessToken, 'mu-tok');
  const mu = trackers.createTrackerClient('MangaUpdates', muFetch);
  assert.equal((await mu.handleSearch('MU', muAuth))[0].id, 9);
  assert.equal(
    (await mu.updateUserListEntry(9, { status: 'PAUSED', progress: 12, score: 8 }, muAuth))
      .status,
    'PAUSED',
  );

  const kitsuFetch = async (url, init = {}) => {
    if (url.endsWith('/api/oauth/token')) {
      const params = new URLSearchParams(init.body);
      assert.equal(params.get('grant_type'), 'password');
      return jsonResponse({
        access_token: 'k-tok',
        refresh_token: 'k-refresh',
        created_at: 1767225600,
        expires_in: 3600,
      });
    }
    if (url.includes('users?filter[self]')) {
      return jsonResponse({ data: [{ id: '77' }] });
    }
    if (url.includes('algolia-keys')) {
      return jsonResponse({ media: { key: 'algolia-key' } });
    }
    if (url.includes('algolia.net')) {
      assert.equal(init.headers['X-Algolia-API-Key'], 'algolia-key');
      return jsonResponse({
        hits: [
          { id: 1, canonicalTitle: 'K Novel', subtype: 'novel', chapterCount: 30, posterImage: { original: 'c' } },
          { id: 2, canonicalTitle: 'K Manga', subtype: 'manga', chapterCount: 30, posterImage: null },
        ],
      });
    }
    if (url.includes('library-entries?')) {
      return jsonResponse({ data: [] });
    }
    if (url.endsWith('library-entries') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      assert.equal(body.data.attributes.status, 'current');
      return jsonResponse({ data: { id: 'lib-1' } }, 201);
    }
    if (url.includes('library-entries/lib-1')) {
      const body = JSON.parse(init.body);
      assert.equal(body.data.attributes.ratingTwenty, 17); // 8.5 -> 17
      return jsonResponse({ data: { id: 'lib-1' } });
    }
    throw new Error(`unexpected ${url}`);
  };
  const kitsuAuth = await trackers.kitsuAuthenticate(kitsuFetch, 'u', 'p');
  assert.equal(kitsuAuth.meta.userId, '77');
  const kitsu = trackers.createTrackerClient('Kitsu', kitsuFetch);
  assert.deepEqual(
    (await kitsu.handleSearch('K', kitsuAuth)).map(r => r.id),
    [1],
  );
  assert.equal(
    (await kitsu.updateUserListEntry(1, { status: 'CURRENT', progress: 4, score: 8.5 }, kitsuAuth))
      .score,
    8.5,
  );
  assert.equal(trackers.kitsuScoreToRatingTwenty(0), null);
  assert.equal(trackers.kitsuRatingTwentyToScore(17), 8.5);
});

test('tracker service: Android keys, link/update, progress only advances', async () => {
  const dir = tmpDir();
  const settings = new SettingsStore(dir);
  const updates = [];
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/account/login')) {
      return jsonResponse({ context: { session_token: 'mu-tok' } });
    }
    if (url.endsWith('/lists/series/9')) {
      return new Response('not in list', { status: 404 });
    }
    if (url.endsWith('/rating')) return new Response('none', { status: 404 });
    if (url.endsWith('/lists/series/update')) {
      updates.push(JSON.parse(init.body)[0]);
      return jsonResponse({});
    }
    throw new Error(`unexpected ${url}`);
  };
  const service = new trackers.TrackerService(settings, fetchImpl);
  await service.loginWithCredentials('MangaUpdates', 'u', 'p');
  assert.equal(settings.get('ACTIVE_TRACKER'), 'MangaUpdates');
  assert.equal(settings.get('TRACKERS').MangaUpdates.auth.accessToken, 'mu-tok');

  const tracked = await service.trackNovel(5, 'MangaUpdates', {
    id: 9,
    title: 'MU Novel',
    coverImage: 'cover',
  });
  assert.equal(tracked.status, 'CURRENT');
  assert.ok(settings.get('TRACKED_NOVEL_PREFIX_5_MangaUpdates'));

  const first = await service.updateProgressForChapter(5, 'MU Novel', 'Chapter 12');
  assert.deepEqual(first.updated, ['MangaUpdates']);
  assert.equal(updates.at(-1).status.chapter, 12);
  const second = await service.updateProgressForChapter(5, 'MU Novel', 'Chapter 10');
  assert.deepEqual(second.updated, []); // never goes backwards
  assert.equal(service.trackedNovels(5).MangaUpdates.progress, 12);

  service.untrackNovel(5, 'MangaUpdates');
  assert.deepEqual(service.trackedNovels(5), {});
  service.removeTracker('MangaUpdates');
  assert.equal(settings.get('TRACKERS', null), null);
});

test('backup: tracker auth/tracked novels included, cloud configs excluded', async () => {
  const dir = tmpDir();
  const db = await LnReaderDb.open(dir);
  const settings = new SettingsStore(dir);
  const secrets = new MemorySecretStore();
  settings.set('TRACKERS', {
    AniList: { name: 'AniList', auth: { accessToken: 'tok', expiresAt: 'x' } },
  });
  settings.set('TRACKED_NOVEL_PREFIX_5_AniList', {
    id: 1,
    title: 'N',
    coverImage: '',
    status: 'CURRENT',
    progress: 3,
    score: 8,
  });
  cloud.saveWebDavConfig(settings, secrets, {
    url: 'https://dav.example.com',
    remotePath: '/LNReader',
    username: 'ren',
    password: 'pw',
  });
  cloud.saveS3Config(settings, secrets, {
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'b',
    prefix: 'LNReader/',
    accessKeyId: 'AKID',
    secretAccessKey: 'shh',
    forcePathStyle: true,
  });
  const archive = await createBackup(db, settings, dir, '0.7.0', {
    library: true,
    settings: true,
    plugins: true,
    downloadedFiles: false,
  });
  db.close();

  const dir2 = tmpDir();
  const db2 = await LnReaderDb.open(dir2);
  const settings2 = new SettingsStore(dir2);
  await restoreBackup(db2, settings2, dir2, archive);
  assert.equal(settings2.get('TRACKERS').AniList.auth.accessToken, 'tok');
  assert.equal(settings2.get('TRACKED_NOVEL_PREFIX_5_AniList').progress, 3);
  assert.equal(settings2.get('WEBDAV_BACKUP_CONFIG', null), null);
  assert.equal(settings2.get('S3_BACKUP_CONFIG', null), null);
  db2.close();
});

test('drive folder backup round-trip + detection', async () => {
  const { DriveFolderClient, detectDriveFolders } = require('../dist-electron/core/driveFolder.js');
  const fs2 = require('fs'); const os = require('os'); const path2 = require('path');
  const dir = fs2.mkdtempSync(path2.join(os.tmpdir(), 'lnr-drive-'));
  const client = new DriveFolderClient(dir);
  assert.deepEqual(client.listBackups(), []);
  const name = client.uploadBackup('my backup', Buffer.from('zipdata'));
  assert.equal(name, 'my backup.zip');
  const list = client.listBackups();
  assert.equal(list.length, 1);
  assert.equal(list[0].size, 7);
  assert.equal(client.downloadBackup(list[0].id).toString(), 'zipdata');
  client.deleteBackup(list[0].id);
  assert.deepEqual(client.listBackups(), []);
  fs2.mkdirSync(path2.join(dir, 'Google Drive'));
  assert.ok(detectDriveFolders(dir, 'linux').some(p => p.endsWith('Google Drive')));
});
