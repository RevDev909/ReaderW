/**
 * Plugin contract — mirrors src/plugins/types in LNReader Android.
 * Exact strings matter: NovelStatus values are stored in the DB,
 * FilterTypes wire strings are used by plugin bundles.
 * See understanding/plugins-reader/plugin-api.md.
 */

export enum NovelStatus {
  Unknown = 'Unknown',
  Ongoing = 'Ongoing',
  Completed = 'Completed',
  Licensed = 'Licensed',
  PublishingFinished = 'Publishing Finished',
  Cancelled = 'Cancelled',
  OnHiatus = 'On Hiatus',
  Stub = 'STUB',
  Inactive = 'Inactive',
}

export enum FilterTypes {
  TextInput = 'Text',
  Picker = 'Picker',
  CheckboxGroup = 'Checkbox',
  Switch = 'Switch',
  ExcludableCheckboxGroup = 'XCheckbox',
  MultiText = 'MultiText',
}

export interface NovelItem {
  name: string;
  path: string;
  cover?: string;
  author?: string;
  artist?: string;
  summary?: string;
  genres?: string;
  status?: NovelStatus;
  id?: number;
}

export interface ChapterItem {
  name: string;
  path: string;
  releaseTime?: string | null;
  chapterNumber?: number;
  page?: string;
  position?: number;
  scanlator?: string | string[];
}

export interface SourceNovel extends NovelItem {
  chapters: ChapterItem[];
  totalPages?: number;
}

export interface SourcePage {
  chapters: ChapterItem[];
}

export interface PopularNovelsOptions {
  showLatestNovels?: boolean;
  filters?: Record<string, { type: FilterTypes; value: unknown }>;
}

export interface PluginItem {
  id: string;
  name: string;
  site: string;
  lang: string;
  version: string;
  url: string;
  iconUrl?: string;
  customJS?: string;
  customCSS?: string;
  /** Host-set registry flags, as on Android. */
  hasUpdate?: boolean;
  hasSettings?: boolean;
}

export interface Repository {
  id: number;
  url: string;
  enabled: boolean;
}

export interface Plugin extends PluginItem {
  imageRequestInit?: { headers?: Record<string, string> };
  filters?: Record<string, unknown>;
  pluginSettings?: Record<string, unknown>;
  webStorageUtilized?: boolean;
  popularNovels(pageNo: number, options?: PopularNovelsOptions): Promise<NovelItem[]>;
  parseNovel(novelPath: string): Promise<SourceNovel>;
  parseChapter(chapterPath: string): Promise<string>;
  searchNovels(searchTerm: string, pageNo: number): Promise<NovelItem[]>;
  parsePage?(novelPath: string, page: string): Promise<SourcePage>;
  getFilterSuggestions?(filterKey: string, value: string): Promise<string[]>;
  resolveUrl?(path: string, isNovel?: boolean): string;
}

export class PluginError extends Error {
  // Android PluginError enum values, exposed to plugins as
  // PluginError.Captcha etc. Exact strings matter (plugin code
  // compares error.code against them).
  static Captcha = 'Captcha error, please open in webview';
  static Cloudflare = 'Cloudflare is blocking requests. Try again later.';
  static RateLimited = 'Too many requests (429). Please try again later.';
  static NotFound =
    'Content not found (404), it may have been removed from this source.';
  static NovelNotFound =
    'Novel not found (404), it may have been removed from this source.';
  static ChapterNotFound =
    'Chapter not found (404), it may have been removed from this source.';
  static AuthRequired = 'Authentication required. Please log in via WebView.';
  static EmptyContent = 'No readable content was found.';
  static InvalidResponse = 'Invalid response from source.';
  static NetworkError = 'Could not reach site, please try to open in webview.';

  code?: string;
  status?: number;
  url?: string;
  constructor(message: string, code?: string, status?: number, url?: string) {
    super(message);
    this.name = 'PluginError';
    this.code = code;
    this.status = status;
    this.url = url;
  }
}
