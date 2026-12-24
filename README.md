# ReaderW

A Windows reader for web novels — plugins, offline downloads, themes,
and a full library on the desktop. Built with **Electron + React + TypeScript**.

The full study of the Android app — one `.md` per component — is in
[`understanding/`](understanding/README.md), and the architecture plan is
[`understanding/windows-port-plan.md`](understanding/windows-port-plan.md).

## Status

Built milestone by milestone, each verified on ren's Windows PC:

- Milestone 1 (v0.1): app shell + data core + plugin runtime
- Milestone 2 (v0.2): plugin repositories/install, Browse + Global
  Search, Novel screen, Cloudflare site-check flow
- Milestone 3 (v0.3): reader (themes/fonts/settings, progress, TTS)
- Milestone 4 (v0.4): downloads + library updates, Updates/History
- Milestone 5 (v0.5): Android-compatible backup/restore, EPUB
  import/export, Settings
- Milestone 6 (v0.6): library + plugin polish, ring download pulse,
  real-time chapter state, UI smoothness — confirmed working by ren
- Milestone 7 (v0.7.0): **cloud backup + trackers** (below)

- [x] Electron shell, MD3 theme, navigation rail
  (Library / Updates / History / Browse / More)
- [x] SQLite database with the **identical schema and triggers** as
  Android (`SQLite/lnreader.db`) — Android databases/backups stay compatible
- [x] Settings store keeping the exact Android MMKV keys/defaults
- [x] Plugin runtime: Android-style bundles evaluated with the same
  fake-`require` allow-list (`@libs/fetch`, `@libs/storage`, cheerio
  1.0.0-rc.12 pinned, dayjs, …), synchronous per-plugin storage
- [x] Plugin repositories (official repo one-click), install/update/uninstall,
  Browse Sources + Plugins tabs, source Popular/Latest/search, Global Search
- [x] Novel screen: metadata, genres, summary, chapter list, add/remove library
- [x] Reader (settings, themes, TTS; paged mode + custom CSS/JS pending)
- [x] Downloads + library updates
- [x] Backup/restore (Android format v2) + EPUB import/export
- [x] Cloud backup: WebDAV and S3/S3-compatible (create-only uploads,
  list/restore/delete, test connection), Google Drive in Android's
  `LNReader/<name>.backup/{data,plugins,novel-files}.zip` layout, and
  automatic local-folder backup on Android's interval schedule.
  Configs use Android's `WEBDAV_BACKUP_CONFIG` / `S3_BACKUP_CONFIG`
  shapes; passwords/keys/tokens are DPAPI-encrypted on this PC and
  excluded from backups, like Android SecureStore.
- [x] Trackers: AniList, MyAnimeList, MangaUpdates, Kitsu — login,
  search/link from the novel screen, status/progress/score editing,
  unlink, and automatic progress updates when a chapter is read.
  Auth and per-novel tracking use Android's `TRACKERS` /
  `TRACKED_NOVEL_PREFIX_<id>_<tracker>` keys, so backups round-trip.
- [ ] Self-host backup server, installer/icon/auto-update, Windows
  Hello app lock, `lnreader://` protocol, `.epub` association

### Credentials you supply yourself

Android embeds the developer's OAuth client IDs (AniList,
MyAnimeList, Google Sign-In); those can't be reused on Windows, so:

- **Google Drive**: create a Google Cloud project, enable the Drive
  API, create an OAuth client of type “Desktop app”, and paste its
  client ID/secret in More → Cloud backup. Only the `drive.file`
  scope is requested, same as Android.
- **AniList / MyAnimeList**: register your own app with redirect URI
  `http://127.0.0.1:53682/callback` and paste its client ID in
  More → Tracking (MyAnimeList secret optional).
- **MangaUpdates / Kitsu / WebDAV / S3**: just your own account
  credentials in the settings forms.

## Develop

Requirements: Node.js 22+ and npm.

```powershell
npm install
npm run dev      # Vite + Electron with hot reload
npm test         # core tests (database, settings, plugin runtime)
npm run build    # compile main process + renderer
npm start        # build and launch
npm run dist:win # Windows NSIS installer (run on Windows)
```

App data (database, settings, downloads, plugins) lives in
`%LOCALAPPDATA%\LNReader` on Windows.

## Notes

- Installing a plugin runs arbitrary JavaScript from that plugin's
  repository — exactly as on Android. Only install plugins from
  repositories you trust.
- Database engine for milestone 1 is sql.js (WASM SQLite) to avoid
  native build steps; schema/triggers/file format are identical to
  Android. See `core/db.ts`.
