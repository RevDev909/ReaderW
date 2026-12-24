import { contextBridge, ipcRenderer } from 'electron';

const bridge = {
  getLibraryNovels: () => ipcRenderer.invoke('library:getNovels'),
  getCategories: () => ipcRenderer.invoke('library:getCategories'),
  getSetting: (key: string, fallback: unknown) =>
    ipcRenderer.invoke('settings:get', key, fallback),
  setSetting: (key: string, value: unknown) => ipcRenderer.invoke('settings:set', key, value),
  appInfo: () => ipcRenderer.invoke('app:info'),
  openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),

  browseState: () => ipcRenderer.invoke('browse:getState'),
  browseRefresh: () => ipcRenderer.invoke('browse:refresh'),
  addRepository: (url: string) => ipcRenderer.invoke('repos:add', url),
  removeRepository: (id: number) => ipcRenderer.invoke('repos:remove', id),
  setRepositoryEnabled: (id: number, enabled: boolean) =>
    ipcRenderer.invoke('repos:setEnabled', id, enabled),
  installPlugin: (item: unknown) => ipcRenderer.invoke('plugins:install', item),
  uninstallPlugin: (id: string) => ipcRenderer.invoke('plugins:uninstall', id),
  togglePinPlugin: (id: string) => ipcRenderer.invoke('plugins:togglePin', id),

  sourcePopular: (
    pluginId: string,
    page: number,
    showLatest: boolean,
    filterValues?: Record<string, unknown>,
  ) => ipcRenderer.invoke('source:popular', pluginId, page, showLatest, filterValues),
  sourceFilters: (pluginId: string) => ipcRenderer.invoke('source:filters', pluginId),
  pluginSettings: (pluginId: string) => ipcRenderer.invoke('plugin:settings', pluginId),
  setPluginSetting: (pluginId: string, key: string, value: unknown) =>
    ipcRenderer.invoke('plugin:setSetting', pluginId, key, value),
  openSourceWebView: (pluginId: string, novelPath?: string) =>
    ipcRenderer.invoke('source:openWebView', pluginId, novelPath),
  sourceCookieNames: (pluginId: string) => ipcRenderer.invoke('source:cookieNames', pluginId),
  resolveNovelUrl: (url: string) => ipcRenderer.invoke('search:resolveUrl', url),
  createCategory: (name: string) => ipcRenderer.invoke('categories:create', name),
  renameCategory: (id: number, name: string) =>
    ipcRenderer.invoke('categories:rename', id, name),
  deleteCategory: (id: number) => ipcRenderer.invoke('categories:delete', id),
  novelCategories: (novelId: number) => ipcRenderer.invoke('novel:categories', novelId),
  setNovelCategories: (novelId: number, ids: number[]) =>
    ipcRenderer.invoke('novel:setCategories', novelId, ids),
  sourceSearch: (pluginId: string, term: string, page: number) =>
    ipcRenderer.invoke('source:search', pluginId, term, page),
  globalSearch: (term: string) => ipcRenderer.invoke('search:global', term),
  bulkNovels: (action: string, novelIds: number[]) =>
    ipcRenderer.invoke('novels:bulk', action, novelIds),
  bulkChapters: (action: string, chapterIds: number[]) =>
    ipcRenderer.invoke('chapters:bulk', action, chapterIds),
  migrateNovel: (novelId: number, destPluginId: string, destPath: string, options: unknown) =>
    ipcRenderer.invoke('novel:migrate', novelId, destPluginId, destPath, options),
  getStatistics: () => ipcRenderer.invoke('stats:get'),
  discoverTop: (source: string) => ipcRenderer.invoke('discover:top', source),

  getNovel: (pluginId: string, novelPath: string, force?: boolean) =>
    ipcRenderer.invoke('novel:get', pluginId, novelPath, force),
  setInLibrary: (novelId: number, inLibrary: boolean, categoryIds?: number[]) =>
    ipcRenderer.invoke('novel:setInLibrary', novelId, inLibrary, categoryIds),

  loadChapter: (chapterId: number) => ipcRenderer.invoke('reader:loadChapter', chapterId),
  chapterSource: (chapterId: number) => ipcRenderer.invoke('reader:chapterSource', chapterId),
  readerChapters: (novelId: number) => ipcRenderer.invoke('reader:chapters', novelId),
  saveChapterProgress: (chapterId: number, progress: number) =>
    ipcRenderer.invoke('reader:saveProgress', chapterId, progress),
  markChapterRead: (chapterId: number, read: boolean) =>
    ipcRenderer.invoke('reader:markRead', chapterId, read),
  addTimeSpent: (chapterId: number, seconds: number) =>
    ipcRenderer.invoke('reader:addTimeSpent', chapterId, seconds),
  saveReaderImage: (src: string) => ipcRenderer.invoke('reader:saveImage', src),
  toggleChapterBookmark: (chapterId: number) =>
    ipcRenderer.invoke('reader:toggleBookmark', chapterId),
  setKeepAwake: (enabled: boolean) => ipcRenderer.invoke('reader:setKeepAwake', enabled),
  enqueueDownloads: (novelId: number, chapterIds: number[]) =>
    ipcRenderer.invoke('downloads:enqueue', novelId, chapterIds),
  downloadNext: (novelId: number, amount: string) =>
    ipcRenderer.invoke('downloads:next', novelId, amount),
  downloadsState: () => ipcRenderer.invoke('downloads:state'),
  chapterStates: (novelId: number) => ipcRenderer.invoke('chapters:states', novelId),
  pauseDownloads: () => ipcRenderer.invoke('downloads:pause'),
  resumeDownloads: () => ipcRenderer.invoke('downloads:resume'),
  cancelDownload: (taskId: number) => ipcRenderer.invoke('downloads:cancel', taskId),
  cancelAllDownloads: () => ipcRenderer.invoke('downloads:cancelAll'),
  deleteDownloads: (chapterIds: number[]) =>
    ipcRenderer.invoke('downloads:delete', chapterIds),
  downloadsOverview: () => ipcRenderer.invoke('downloads:overview'),
  updateLibrary: () => ipcRenderer.invoke('library:update'),
  updateProgress: () => ipcRenderer.invoke('library:updateProgress'),
  getUpdates: () => ipcRenderer.invoke('updates:list'),
  getUpcoming: () => ipcRenderer.invoke('upcoming:list'),
  setFetchInterval: (novelId: number, days: number) =>
    ipcRenderer.invoke('novel:setFetchInterval', novelId, days),
  novelSchedule: (novelId: number) => ipcRenderer.invoke('novel:schedule', novelId),
  getHistory: () => ipcRenderer.invoke('history:list'),
  clearHistoryChapter: (chapterId: number) =>
    ipcRenderer.invoke('history:clearChapter', chapterId),
  clearHistoryNovels: (novelIds: number[]) =>
    ipcRenderer.invoke('history:clearNovels', novelIds),
  clearAllHistory: () => ipcRenderer.invoke('history:clearAll'),
  createBackup: (options: unknown) => ipcRenderer.invoke('backup:create', options),
  restoreBackup: () => ipcRenderer.invoke('backup:restore'),
  importEpub: () => ipcRenderer.invoke('epub:import'),
  exportEpub: (novelId: number) => ipcRenderer.invoke('epub:export', novelId),
  cloudState: () => ipcRenderer.invoke('cloud:state'),
  webdavSave: (config: unknown) => ipcRenderer.invoke('cloud:webdav:save', config),
  webdavTest: (config: unknown) => ipcRenderer.invoke('cloud:webdav:test', config),
  webdavClear: () => ipcRenderer.invoke('cloud:webdav:clear'),
  s3Save: (config: unknown) => ipcRenderer.invoke('cloud:s3:save', config),
  s3Test: (config: unknown) => ipcRenderer.invoke('cloud:s3:test', config),
  s3Clear: () => ipcRenderer.invoke('cloud:s3:clear'),
  driveSaveCredentials: (clientId: string, clientSecret: string) =>
    ipcRenderer.invoke('cloud:drive:saveCredentials', clientId, clientSecret),
  driveClearCredentials: () => ipcRenderer.invoke('cloud:drive:clearCredentials'),
  driveLogin: () => ipcRenderer.invoke('cloud:drive:login'),
  driveLogout: () => ipcRenderer.invoke('cloud:drive:logout'),
  driveOpenInChrome: () => ipcRenderer.invoke('cloud:drive:openInChrome'),
  driveFolderPick: () => ipcRenderer.invoke('cloud:driveFolder:pick'),
  driveFolderSet: (folder: string) =>
    ipcRenderer.invoke('cloud:driveFolder:set', folder),
  cloudList: (provider: string) => ipcRenderer.invoke('cloud:list', provider),
  cloudUpload: (provider: string, name: string, options: unknown) =>
    ipcRenderer.invoke('cloud:upload', provider, name, options),
  cloudRestore: (provider: string, id: string) =>
    ipcRenderer.invoke('cloud:restore', provider, id),
  cloudDelete: (provider: string, id: string) =>
    ipcRenderer.invoke('cloud:delete', provider, id),
  autoBackupState: () => ipcRenderer.invoke('backup:autoState'),
  chooseAutoBackupFolder: () => ipcRenderer.invoke('backup:chooseAutoFolder'),
  setAutoBackup: (intervalHours: number, options: unknown, destination?: string) =>
    ipcRenderer.invoke('backup:setAuto', intervalHours, options, destination),
  runAutoBackupNow: () => ipcRenderer.invoke('backup:runAutoNow'),
  trackersState: () => ipcRenderer.invoke('trackers:state'),
  trackerSetClientId: (name: string, clientId: string, clientSecret?: string) =>
    ipcRenderer.invoke('trackers:setClientId', name, clientId, clientSecret),
  trackerLoginCredentials: (name: string, username: string, password: string) =>
    ipcRenderer.invoke('trackers:loginCredentials', name, username, password),
  trackerLoginOAuth: (name: string) => ipcRenderer.invoke('trackers:loginOAuth', name),
  trackerLogout: (name: string) => ipcRenderer.invoke('trackers:logout', name),
  trackerRevalidate: (name: string) => ipcRenderer.invoke('trackers:revalidate', name),
  trackerSearch: (name: string, query: string) =>
    ipcRenderer.invoke('trackers:search', name, query),
  trackedNovels: (novelId: number) => ipcRenderer.invoke('trackers:tracked', novelId),
  trackNovel: (novelId: number, name: string, result: unknown) =>
    ipcRenderer.invoke('trackers:track', novelId, name, result),
  untrackNovel: (novelId: number, name: string) =>
    ipcRenderer.invoke('trackers:untrack', novelId, name),
  updateTrackedNovel: (novelId: number, name: string, data: unknown) =>
    ipcRenderer.invoke('trackers:update', novelId, name, data),
  clearCookies: () => ipcRenderer.invoke('settings:clearCookies'),
  clearCachedNovels: () => ipcRenderer.invoke('advanced:clearCachedNovels'),
  clearUpdates: () => ipcRenderer.invoke('advanced:clearUpdates'),
  deleteReadChapters: () => ipcRenderer.invoke('advanced:deleteReadChapters'),
  clearCovers: () => ipcRenderer.invoke('advanced:clearCovers'),
  saveDiagnostics: () => ipcRenderer.invoke('advanced:saveDiagnostics'),
  updateNovelInfo: (novelId: number, patch: object) =>
    ipcRenderer.invoke('novel:updateInfo', novelId, patch),
  setNovelCover: (novelId: number) => ipcRenderer.invoke('novel:setCover', novelId),
  openDataFolder: () => ipcRenderer.invoke('settings:openDataFolder'),
};

contextBridge.exposeInMainWorld('lnreader', bridge);

contextBridge.exposeInMainWorld('installer', {
  info: () => ipcRenderer.invoke('setup:info'),
  pickDir: () => ipcRenderer.invoke('setup:pickDir'),
  install: (dir: string) => ipcRenderer.invoke('setup:install', dir),
  uninstall: () => ipcRenderer.invoke('setup:uninstall'),
  launch: (dir: string) => ipcRenderer.invoke('setup:launch', dir),
  close: () => ipcRenderer.invoke('setup:close'),
  onProgress: (fn: (data: { pct: number; label: string }) => void) =>
    ipcRenderer.on('setup:progress', (_e, data) => fn(data)),
});
