# ReaderW

A Windows reader for web novels — plugins, offline downloads, themes,
and a full library on the desktop. Built with **Electron + React + TypeScript**.

## Features

- **Library** — categories, search, sort/filter, bulk select, update checks
- **Browse** — hundreds of plugin sources, Popular/Latest, global search
  across every installed source at once
- **Novel screen** — metadata, genres, summary, chapter search, download
  next / next 5 / next 10 / all unread, EPUB export, source migration,
  WebView of the novel's page on the source site
- **Reader** — themes, fonts, text size/line height/padding/width,
  in-chapter search, bookmarks, text-to-speech, custom CSS/JS,
  remove/replace text rules, progress saved per chapter
- **Downloads** — offline chapters with live download state, download
  queue, library update scheduling
- **History** — grouped by novel with covers, resume where you left off
- **Themes** — 24 built-in themes plus a custom theme builder, light/dark,
  AMOLED black
- **Backup** — manual local backup/restore, EPUB import/export
- **Trackers** — AniList, MyAnimeList, MangaUpdates, Kitsu
- **Discover** — top novels from AniList and MyAnimeList

## Develop

Requirements: Node.js 22+ and npm.

```powershell
npm install
npm run dev      # Vite + Electron with hot reload
npm test         # core tests
npm run build    # compile main process + renderer
npm start        # build and launch
```

## Notes

- Installing a plugin runs JavaScript from that plugin's repository.
  Only install plugins from repositories you trust.
- Some tracker and cloud services need your own account credentials,
  entered in the settings forms.
