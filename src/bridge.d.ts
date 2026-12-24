/// <reference types="vite/client" />

interface NovelRow {
  id: number;
  path: string;
  pluginId: string;
  name: string;
  cover: string | null;
  summary: string | null;
  author: string | null;
  artist: string | null;
  status: string;
  genres: string | null;
  totalPages: number;
  inLibrary: number;
  totalChapters: number;
  chaptersUnread: number;
  chaptersDownloaded: number;
  lastReadAt: string | null;
  lastUpdatedAt: string | null;
}

interface ChapterRow {
  id: number;
  novelId: number;
  path: string;
  name: string;
  releaseTime: string | null;
  bookmark: number;
  unread: number;
  readTime: string | null;
  isDownloaded: number;
  chapterNumber: number | null;
  page: string;
  position: number;
  progress: number | null;
  scanlator: string | null;
  updatedTime: string | null;
}

interface PluginSettingField {
  key: string;
  label: string;
  type: string;
  options: { label: string; value: string }[];
  value: unknown;
}

interface PluginFilter {
  label: string;
  type: string;
  value: unknown;
  options?: { label: string; value: string }[];
}

interface NovelItem {
  name: string;
  path: string;
  cover?: string;
  author?: string;
  summary?: string;
  genres?: string;
  status?: string;
}

interface PluginItem {
  id: string;
  name: string;
  site: string;
  lang: string;
  version: string;
  url: string;
  iconUrl?: string;
  customJS?: string;
  customCSS?: string;
  hasUpdate?: boolean;
  hasSettings?: boolean;
}

interface Repository {
  id: number;
  url: string;
  enabled: boolean;
}

interface BrowseState {
  repositories: Repository[];
  installed: PluginItem[];
  available: PluginItem[];
  pinned: string[];
  officialRepositoryUrl: string;
  failedRepositories?: string[];
}

interface NovelDetail {
  novel: NovelRow;
  chapters: ChapterRow[];
  sourceName: string;
}

interface SourceResult {
  novels: NovelItem[];
  libraryPaths: string[];
}

interface DiscoverItem {
  rank: number;
  title: string;
  cover: string;
  score: number | null;
  url: string;
}

interface Statistics {
  totals: {
    novels: number; libraryNovels: number; chapters: number;
    readChapters: number; downloadedChapters: number; bookmarked: number;
    timeSpent: number;
  };
  byStatus: { status: string; count: number }[];
  byPlugin: { pluginId: string; novels: number; chapters: number }[];
  topGenres: { genre: string; count: number }[];
  topNovels: {
    id: number; name: string; cover: string | null; pluginId: string;
    path: string; total: number; read: number; downloaded: number;
  }[];
}

interface GlobalSearchGroup {
  plugin: PluginItem;
  novels: NovelItem[];
  libraryPaths: string[];
  error: string | null;
}

interface ReaderChapter {
  chapter: ChapterRow;
  novel: NovelRow;
  html: string;
  prevChapterId: number | null;
  nextChapterId: number | null;
  sourceName: string;
  pluginSite: string;
  pluginCustomCSS?: string;
  pluginCustomJS?: string;
}

interface DownloadTaskState {
  id: number;
  novelId: number;
  novelName: string;
  pluginId: string;
  total: number;
  done: number;
  currentChapter: string;
  state: string;
  failures: string[];
}

interface UpdateChapterRow extends ChapterRow {
  novelName: string;
  novelCover: string | null;
  pluginId: string;
}

interface HistoryRow extends ChapterRow {
  novelName: string;
  novelCover: string | null;
  pluginId: string;
  novelPath: string;
}

type CloudProvider = 'webdav' | 's3' | 'drive' | 'driveFolder';
type TrackerName = 'AniList' | 'MyAnimeList' | 'MangaUpdates' | 'Kitsu';
type UserListStatus =
  | 'CURRENT' | 'PLANNING' | 'COMPLETED' | 'DROPPED' | 'PAUSED' | 'REPEATING';

interface BackupOptionsShape {
  library: boolean;
  settings: boolean;
  plugins: boolean;
  downloadedFiles: boolean;
}

interface CloudState {
  webdav: {
    configured: boolean; url: string; remotePath: string;
    username: string; hasPassword: boolean;
  };
  s3: {
    configured: boolean; endpoint: string; region: string; bucket: string;
    prefix: string; accessKeyId: string; forcePathStyle: boolean;
    hasSecret: boolean;
  };
  drive: { hasClientCredentials: boolean; clientId: string; loggedIn: boolean; folder: string; detectedFolders: string[] };
  oauthRedirectUri: string;
}

interface CloudBackupItem {
  name: string;
  id: string;
  lastModified?: string;
  size?: number;
}

interface TrackerSearchResult {
  id: string | number;
  title: string;
  coverImage: string;
  totalChapters?: number;
}

interface TrackedNovel extends TrackerSearchResult {
  status: UserListStatus;
  progress: number;
  score: number;
}

interface TrackersState {
  authenticated: Partial<Record<TrackerName, { expiresAt: string }>>;
  activeTracker: string | null;
  clientIds: { AniList: string; MyAnimeList: string };
  oauthRedirectUri: string;
  hasMalClientSecret: boolean;
}

interface Window {
  lnreader?: {
    getLibraryNovels(): Promise<(NovelRow & { categoryIds: number[] })[]>;
    getCategories(): Promise<{ id: number; name: string; sort: number }[]>;
    getSetting(key: string, fallback: unknown): Promise<unknown>;
    setSetting(key: string, value: unknown): Promise<void>;
    appInfo(): Promise<{ version: string; dataDir: string; themeMode: string }>;
    openExternal(url: string): Promise<void>;
    browseState(): Promise<BrowseState>;
    browseRefresh(): Promise<BrowseState>;
    addRepository(url: string): Promise<BrowseState>;
    removeRepository(id: number): Promise<BrowseState>;
    setRepositoryEnabled(id: number, enabled: boolean): Promise<BrowseState>;
    installPlugin(item: PluginItem): Promise<BrowseState>;
    uninstallPlugin(id: string): Promise<BrowseState>;
    togglePinPlugin(id: string): Promise<BrowseState>;
    sourcePopular(
      pluginId: string,
      page: number,
      showLatest: boolean,
      filterValues?: Record<string, unknown>,
    ): Promise<SourceResult>;
    sourceFilters(pluginId: string): Promise<Record<string, PluginFilter> | null>;
    pluginSettings(pluginId: string): Promise<PluginSettingField[]>;
    setPluginSetting(pluginId: string, key: string, value: unknown): Promise<void>;
    openSourceWebView(pluginId: string, novelPath?: string): Promise<string>;
    sourceCookieNames(pluginId: string): Promise<string[]>;
    resolveNovelUrl(
      url: string,
    ): Promise<{ pluginId: string; pluginName: string; path: string } | null>;
    createCategory(name: string): Promise<{ id: number; name: string; sort: number }>;
    renameCategory(id: number, name: string): Promise<void>;
    deleteCategory(id: number): Promise<void>;
    novelCategories(novelId: number): Promise<number[]>;
    setNovelCategories(novelId: number, ids: number[]): Promise<void>;
    sourceSearch(pluginId: string, term: string, page: number): Promise<SourceResult>;
    globalSearch(term: string): Promise<GlobalSearchGroup[]>;
    bulkNovels(action: string, novelIds: number[]): Promise<void>;
    bulkChapters(action: string, chapterIds: number[]): Promise<void>;
    migrateNovel(novelId: number, destPluginId: string, destPath: string, options: { keepCover: boolean; keepMetadata: boolean }): Promise<NovelRow>;
    getStatistics(): Promise<Statistics>;
    discoverTop(source: 'anilist' | 'mal'): Promise<DiscoverItem[]>;
    getNovel(pluginId: string, novelPath: string, force?: boolean): Promise<NovelDetail>;
    setInLibrary(novelId: number, inLibrary: boolean, categoryIds?: number[]): Promise<NovelRow>;
    loadChapter(chapterId: number): Promise<ReaderChapter>;
    chapterSource(chapterId: number): Promise<{ pluginId: string } | null>;
    readerChapters(novelId: number): Promise<ChapterRow[]>;
    saveChapterProgress(chapterId: number, progress: number): Promise<ChapterRow>;
    markChapterRead(chapterId: number, read: boolean): Promise<ChapterRow>;
    toggleChapterBookmark(chapterId: number): Promise<ChapterRow>;
    addTimeSpent(chapterId: number, seconds: number): Promise<void>;
    saveReaderImage(src: string): Promise<string | null>;
    setKeepAwake(enabled: boolean): Promise<void>;
    enqueueDownloads(novelId: number, chapterIds: number[]): Promise<DownloadTaskState>;
    downloadNext(novelId: number, amount: string): Promise<DownloadTaskState | null>;
    chapterStates(novelId: number): Promise<
      { id: number; isDownloaded: number; unread: number; progress: number; bookmark: number }[]
    >;
    downloadsState(): Promise<{
      tasks: DownloadTaskState[];
      paused: boolean;
      downloadingChapterIds: number[];
    }>;
    pauseDownloads(): Promise<void>;
    resumeDownloads(): Promise<void>;
    cancelDownload(taskId: number): Promise<void>;
    cancelAllDownloads(): Promise<void>;
    deleteDownloads(chapterIds: number[]): Promise<void>;
    downloadsOverview(): Promise<
      { novelId: number; novelName: string; novelCover: string | null; pluginId: string; downloaded: number }[]
    >;
    updateLibrary(): Promise<{ checked: number; newChapters: number; errors: string[]; skippedNotDue?: number }>;
    updateProgress(): Promise<{ done: number; total: number; current: string } | null>;
    getUpdates(): Promise<UpdateChapterRow[]>;
    getUpcoming(): Promise<(NovelRow & { nextUpdate: string; fetchInterval: number })[]>;
    setFetchInterval(novelId: number, days: number): Promise<{ fetchInterval: number; nextUpdate: string }>;
    novelSchedule(novelId: number): Promise<{ fetchInterval: number; nextUpdate: string }>;
    getHistory(): Promise<HistoryRow[]>;
    clearHistoryChapter(chapterId: number): Promise<HistoryRow[]>;
    clearHistoryNovels(novelIds: number[]): Promise<HistoryRow[]>;
    clearAllHistory(): Promise<HistoryRow[]>;
    createBackup(options: {
      library: boolean;
      settings: boolean;
      plugins: boolean;
      downloadedFiles: boolean;
    }): Promise<string | null>;
    restoreBackup(): Promise<{
      novels: number;
      categories: number;
      warnings: string[];
    } | null>;
    importEpub(): Promise<{ novelId: number; name: string; chapters: number }[]>;
    exportEpub(novelId: number): Promise<{ filePath: string; chapters: number } | null>;
    cloudState(): Promise<CloudState>;
    webdavSave(config: {
      url: string; remotePath: string; username: string; password: string;
    }): Promise<CloudState>;
    webdavTest(config: {
      url: string; remotePath: string; username: string; password: string;
    }): Promise<boolean>;
    webdavClear(): Promise<CloudState>;
    s3Save(config: {
      endpoint: string; region: string; bucket: string; prefix: string;
      accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean;
    }): Promise<CloudState>;
    s3Test(config: {
      endpoint: string; region: string; bucket: string; prefix: string;
      accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean;
    }): Promise<boolean>;
    s3Clear(): Promise<CloudState>;
    driveSaveCredentials(clientId: string, clientSecret: string): Promise<CloudState>;
    driveClearCredentials(): Promise<CloudState>;
    driveLogin(): Promise<CloudState>;
    driveOpenInChrome(): Promise<boolean>;
    driveFolderPick(): Promise<CloudState>;
    driveFolderSet(folder: string): Promise<CloudState>;
    driveLogout(): Promise<CloudState>;
    cloudList(provider: CloudProvider): Promise<CloudBackupItem[]>;
    cloudUpload(
      provider: CloudProvider, name: string, options: BackupOptionsShape,
    ): Promise<string>;
    cloudRestore(
      provider: CloudProvider, id: string,
    ): Promise<{ novels: number; categories: number; warnings: string[] }>;
    cloudDelete(provider: CloudProvider, id: string): Promise<boolean>;
    autoBackupState(): Promise<{
      intervalHours: number; directory: string; directoryName: string;
      destination: 'local' | 'drive'; driveLoggedIn: boolean;
      lastAutomaticBackupAt: number | null;
    }>;
    chooseAutoBackupFolder(): Promise<string | null>;
    setAutoBackup(intervalHours: number, options: BackupOptionsShape, destination?: 'local' | 'drive'): Promise<boolean>;
    runAutoBackupNow(): Promise<string | null>;
    trackersState(): Promise<TrackersState>;
    trackerSetClientId(
      name: 'AniList' | 'MyAnimeList', clientId: string, clientSecret?: string,
    ): Promise<boolean>;
    trackerLoginCredentials(
      name: 'MangaUpdates' | 'Kitsu', username: string, password: string,
    ): Promise<boolean>;
    trackerLoginOAuth(name: 'AniList' | 'MyAnimeList'): Promise<boolean>;
    trackerLogout(name: TrackerName): Promise<boolean>;
    trackerRevalidate(name: TrackerName): Promise<boolean>;
    trackerSearch(name: TrackerName, query: string): Promise<TrackerSearchResult[]>;
    trackedNovels(
      novelId: number,
    ): Promise<Partial<Record<TrackerName, TrackedNovel>>>;
    trackNovel(
      novelId: number, name: TrackerName, result: TrackerSearchResult,
    ): Promise<TrackedNovel>;
    untrackNovel(novelId: number, name: TrackerName): Promise<boolean>;
    updateTrackedNovel(
      novelId: number, name: TrackerName,
      data: { status?: UserListStatus; progress?: number; score?: number },
    ): Promise<TrackedNovel>;
    clearCookies(): Promise<void>;
    clearCachedNovels(): Promise<number>;
    clearUpdates(): Promise<number>;
    deleteReadChapters(): Promise<number>;
    clearCovers(): Promise<void>;
    saveDiagnostics(): Promise<string | null>;
    updateNovelInfo(novelId: number, patch: Record<string, string>): Promise<void>;
    setNovelCover(novelId: number): Promise<string | null>;
    openDataFolder(): Promise<void>;
  };
}
