import * as fs from 'fs';
import * as path from 'path';
import { load } from 'cheerio';
import { Parser } from 'htmlparser2';
import dayjs from 'dayjs';
import * as urlencode from 'urlencode';
import { gcm } from '@noble/ciphers/aes.js';
import { utf8ToBytes, bytesToUtf8 } from '@noble/ciphers/utils.js';
import { FilterTypes, NovelStatus, Plugin, PluginError } from './pluginTypes';

/**
 * Plugin runtime — same execution model as Android
 * (src/plugins/pluginManager.ts): bundle code is evaluated with a fake
 * CommonJS `require` allow-list and `exports.default` is the plugin.
 * See understanding/plugins-reader/plugin-execution-host-apis.md.
 *
 * SECURITY: installing a plugin is arbitrary code execution, exactly as
 * on Android. Plugins run in the Electron main process for milestone 1;
 * the install UX must make the trust decision explicit. Moving plugins
 * to a utility process is planned hardening.
 */

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const defaultCover =
  'https://github.com/lnreader/lnreader-plugins/blob/master/public/static/coverNotAvailable.webp?raw=true';

export function isUrlAbsolute(url: string): boolean {
  return /^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(url);
}

/** Per-plugin synchronous storage, key scheme identical to Android. */
export class PluginStorage {
  private filePath: string;
  private data: Record<string, unknown>;
  readonly pluginId: string;

  constructor(dataDir: string, pluginId: string) {
    this.pluginId = pluginId;
    const dir = path.join(dataDir, 'plugin-storage');
    fs.mkdirSync(dir, { recursive: true });
    this.filePath = path.join(dir, 'plugin_db.json');
    this.data = {};
    if (fs.existsSync(this.filePath)) {
      try {
        this.data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      } catch {
        this.data = {};
      }
    }
  }

  private persist(): void {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.filePath);
  }

  set(key: string, value: unknown, expires?: Date | number): void {
    const envelope: Record<string, unknown> = { created: new Date(), value };
    if (expires !== undefined) {
      envelope.expires = expires instanceof Date ? expires.getTime() : expires;
    }
    this.data[`${this.pluginId}_DB_${key}`] = JSON.stringify(envelope);
    this.persist();
  }

  get(key: string, raw = false): unknown {
    const stored = this.data[`${this.pluginId}_DB_${key}`];
    if (typeof stored !== 'string') return undefined;
    const envelope = JSON.parse(stored);
    if (envelope.expires && Date.now() > envelope.expires) {
      this.delete(key);
      return undefined;
    }
    return raw ? envelope : envelope.value;
  }

  delete(key: string): void {
    delete this.data[`${this.pluginId}_DB_${key}`];
    this.persist();
  }

  clearAll(): void {
    // Uninstall wipes every key for this plugin: DB values, settings,
    // and web-storage snapshots (Android prefix wipe).
    const prefix = `${this.pluginId}_`;
    for (const k of Object.keys(this.data)) {
      if (k.startsWith(prefix)) delete this.data[k];
    }
    this.persist();
  }

  getAllKeys(): string[] {
    const prefix = `${this.pluginId}_DB_`;
    return Object.keys(this.data)
      .filter(k => k.startsWith(prefix))
      .map(k => k.slice(prefix.length));
  }

  /** Read-only web-storage snapshots (host-written), as on Android. */
  webStorage(kind: 'LocalStorage' | 'SessionStorage'): unknown {
    const stored = this.data[`${this.pluginId}_${kind}`];
    return typeof stored === 'string' ? JSON.parse(stored) : undefined;
  }
}

export interface CookieJar {
  /** Cookie header value for a URL, e.g. "a=1; b=2". */
  getCookieHeader(url: string): Promise<string>;
  /** Store raw Set-Cookie header values received from a URL. */
  storeCookies(url: string, setCookieHeaders: string[]): Promise<void>;
}

export interface HiddenWebviewResponse {
  ok: boolean;
  url: string;
  html: string;
  title: string;
}

export interface HostFetchOptions {
  userAgent?: string;
  /** Plugin site, for fetchViaWebview same-origin validation. */
  site?: string;
  cookieJar?: CookieJar;
  /**
   * Show a visible site-check (Cloudflare) window for a URL.
   * Resolves true when the user passed the check. Provided by the
   * Electron main process; absent in tests/plain Node.
   */
  onChallenge?: (url: string, userAgent: string) => Promise<boolean>;
  /** Passed check still did not let the retry through (cooldown). */
  onChallengeDidNotHelp?: (url: string) => void;
  /**
   * Fetch implementation. Electron main passes session.fetch so plugin
   * requests use the Chromium network stack and the same cookie jar
   * as the site-check window (Android: OkHttp + WebViewCookieJar).
   */
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  debug?: (message: string) => void;
  /** Hidden browser fetch, provided by the Electron main process. */
  onHiddenFetch?: (
    url: string,
    options: { waitForSelector?: string; timeoutMs?: number; settleMs?: number; userAgent: string },
  ) => Promise<HiddenWebviewResponse>;
}

const CHALLENGE_TITLES = [
  'just a moment...',
  'attention required! | cloudflare',
  'one moment...',
  'un instant...',
  'bot verification',
  'you are being redirected...',
  'redirecting...',
];

export function isChallengeHtml(
  html: string,
  requestUrl?: string,
  responseUrl?: string,
): boolean {
  // Exact Android semantics (pluginError.ts): redirect to a different
  // registrable host, or a Cloudflare challenge <title>.
  if (requestUrl && responseUrl) {
    const base = (u: string) => {
      const host = (/^https?:\/\/([^/?#]+)/i.exec(u)?.[1] ?? '')
        .toLowerCase()
        .replace(/^www\./, '');
      const parts = host.split('.');
      if (parts.length > 1) parts.pop();
      return parts.join('.');
    };
    const reqHost = base(requestUrl);
    const resHost = base(responseUrl);
    if (reqHost && resHost && reqHost !== resHost) return true;
  }
  const title =
    /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim().toLowerCase() ?? '';
  if (!title) return false;
  return CHALLENGE_TITLES.includes(title) || /\bcloudflare\b/i.test(title);
}

async function isChallengeResponse(res: Response): Promise<boolean> {
  if (res.headers.get('cf-mitigated') === 'challenge') return true;
  const type = res.headers.get('content-type') ?? '';
  const statusSaysChallenge = [403, 429, 503].includes(res.status);
  // Android/OkHttp gets 403 challenge pages; Chromium often gets the
  // same managed challenge with status 200, so HTML bodies are checked
  // by title regardless of status.
  if (!statusSaysChallenge && !type.includes('text/html')) return false;
  try {
    return isChallengeHtml(await res.clone().text());
  } catch {
    return false;
  }
}

export function createHostFetch(opts: HostFetchOptions = {}) {
  const userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;

  function makeInit(url: string, init: RequestInit): RequestInit {
    const headers = new Headers(init.headers);
    // Android/OkHttp defaults, minus headers Chromium manages itself
    // (Connection, Sec-Fetch-*): session.fetch rejects those outright
    // with ERR_INVALID_ARGUMENT and sends its own values.
    const defaults: Record<string, string> = {
      Accept: '*/*',
      'Accept-Language': '*',
      'Cache-Control': 'max-age=0',
      'User-Agent': userAgent,
    };
    for (const name of [...headers.keys()]) {
      if (/^(connection|sec-fetch-)/i.test(name)) headers.delete(name);
    }
    for (const [k, v] of Object.entries(defaults)) {
      if (!headers.has(k)) headers.set(k, v);
    }
    // Some sources (WTR-LAB) serve a different JS bundle to desktop UAs
    // than to the Android WebView UA the plugin was built against — the
    // chapter encryption key only exists in the Android bundle.
    try {
      if (new URL(url).hostname.endsWith('wtr-lab.com')) {
        headers.set(
          'User-Agent',
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.205 Mobile Safari/537.36',
        );
      }
    } catch {
      // keep default UA
    }
    return { ...init, headers, redirect: init.redirect ?? 'follow' };
  }

  async function rawFetch(url: string, init: RequestInit): Promise<Response> {
    const prepared = makeInit(url, init);
    const headers = prepared.headers as Headers;
    if (opts.cookieJar && !headers.has('Cookie')) {
      const cookie = await opts.cookieJar.getCookieHeader(url).catch(() => '');
      if (cookie) headers.set('Cookie', cookie);
    }
    const res = await (opts.fetchImpl ?? fetch)(url, {
      ...prepared,
      // Don't let a hung source hang the app forever.
      signal: prepared.signal ?? AbortSignal.timeout(30_000),
    });
    if (opts.cookieJar) {
      const setCookies =
        typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      if (setCookies.length) {
        await opts.cookieJar.storeCookies(res.url || url, setCookies).catch(() => undefined);
      }
    }
    return res;
  }

  /** fetchApi/fetchText with Cloudflare challenge escalation (Android §4.5). */
  async function fetchPassingSiteCheck(url: string, init: RequestInit): Promise<Response> {
    const res = await rawFetch(url, init);
    opts.debug?.(
      `fetch ${url} -> ${res.status} ${res.url} cf-mitigated=${res.headers.get('cf-mitigated')} server=${res.headers.get('server')}`,
    );
    if (!(await isChallengeResponse(res))) return res;
    opts.debug?.(`challenge detected for ${url}`);
    if (opts.onChallenge) {
      const passed = await opts.onChallenge(res.url || url, userAgent).catch(() => false);
      opts.debug?.(`site check for ${url} passed=${passed}`);
      if (passed) {
        const retried = await rawFetch(url, init);
        opts.debug?.(`retry ${url} -> ${retried.status} ${retried.url}`);
        if (!(await isChallengeResponse(retried))) return retried;
        opts.onChallengeDidNotHelp?.(retried.url || url);
        // Clearance not accepted for API-style fetch: fall back to a
        // real hidden page load, which executes the site's JS.
        const viaBrowser = await hiddenFallback(url, init);
        return viaBrowser ?? retried;
      }
    }
    const viaBrowser = await hiddenFallback(url, init);
    return viaBrowser ?? res;
  }

  async function hiddenFallback(url: string, init: RequestInit): Promise<Response | null> {
    if (!opts.onHiddenFetch) return null;
    if ((init.method ?? 'GET').toUpperCase() !== 'GET') return null;
    try {
      const result = await opts.onHiddenFetch(url, { userAgent, timeoutMs: 30_000 });
      opts.debug?.(
        `hidden fetch ${url} -> ok=${result.ok} title=${JSON.stringify(result.title)} html=${result.html.length}b`,
      );
      if (result.html && !isChallengeHtml(result.html)) {
        return new Response(result.html, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
    } catch (e) {
      opts.debug?.(`hidden fetch ${url} failed: ${e instanceof Error ? e.message : e}`);
    }
    return null;
  }

  async function fetchApi(url: string, init: RequestInit = {}): Promise<Response> {
    return fetchPassingSiteCheck(url, init);
  }

  async function fetchText(
    url: string,
    init: RequestInit = {},
    encoding?: string,
  ): Promise<string> {
    // Android: all errors swallowed, returns ''.
    try {
      const res = await fetchPassingSiteCheck(url, init);
      if (!res.ok) return '';
      if (encoding) {
        const buf = await res.arrayBuffer();
        return new TextDecoder(encoding).decode(buf);
      }
      return await res.text();
    } catch {
      return '';
    }
  }

  async function fetchProto(url: string, init: RequestInit = {}): Promise<Uint8Array> {
    const res = await rawFetch(url, init);
    return new Uint8Array(await res.arrayBuffer());
  }

  async function fetchViaWebview(
    url: string,
    options: { waitForSelector?: string; timeoutMs?: number; settleMs?: number } = {},
  ): Promise<HiddenWebviewResponse> {
    if (opts.site) {
      const target = new URL(url);
      const site = new URL(opts.site);
      if (target.origin !== site.origin) {
        throw new PluginError(
          `fetchViaWebview: cross-origin URL ${url} is not allowed for ${opts.site}`,
          'CROSS_ORIGIN',
        );
      }
    }
    if (!opts.onHiddenFetch) {
      throw new PluginError('fetchViaWebview is not available', 'NOT_IMPLEMENTED');
    }
    const result = await opts.onHiddenFetch(url, { ...options, userAgent });
    if (isChallengeHtml(result.html) && opts.onChallenge) {
      const passed = await opts.onChallenge(result.url || url, userAgent).catch(() => false);
      if (passed) return opts.onHiddenFetch(url, { ...options, userAgent });
    }
    return result;
  }

  return { fetchApi, fetchText, fetchProto, fetchViaWebview };
}

function pluginErrorHelpers() {
  // Exact Android @libs/pluginError API (src/plugins/helpers/pluginError.ts).
  const codes: string[] = [
    PluginError.Captcha,
    PluginError.Cloudflare,
    PluginError.RateLimited,
    PluginError.NotFound,
    PluginError.NovelNotFound,
    PluginError.ChapterNotFound,
    PluginError.AuthRequired,
    PluginError.EmptyContent,
    PluginError.InvalidResponse,
    PluginError.NetworkError,
  ];
  const statusToCode: Record<number, string> = {
    401: PluginError.AuthRequired,
    403: PluginError.Cloudflare,
    404: PluginError.NotFound,
    429: PluginError.RateLimited,
    503: PluginError.Cloudflare,
  };
  const createPluginError = (
    code: string,
    options?: { status?: number; message?: string; url?: string },
  ) =>
    new PluginError(options?.message || code, code, options?.status, options?.url);
  const httpError = (status: number, message?: string, url?: string) => {
    const code = statusToCode[status] ?? PluginError.NetworkError;
    const fallback =
      code === PluginError.NetworkError && status
        ? `Could not reach site (${status}), please try to open in webview.`
        : code;
    return createPluginError(code, { status, message: message || fallback, url });
  };
  const checkResponse = (
    res: Response,
    options?: { search?: boolean; notFoundCode?: string; message?: string },
  ): Response => {
    if (res.ok || (options?.search && res.status === 404)) return res;
    if (res.status === 404 && options?.notFoundCode) {
      throw createPluginError(options.notFoundCode, {
        status: res.status,
        message: options.message,
        url: res.url || undefined,
      });
    }
    throw httpError(res.status, options?.message, res.url || undefined);
  };
  const assertNoChallenge = (
    html: string,
    requestUrl?: string,
    responseUrl?: string,
    message?: string,
  ) => {
    if (isChallengeHtml(html, requestUrl, responseUrl)) {
      throw createPluginError(PluginError.Captcha, {
        status: 403,
        message,
        url: responseUrl || requestUrl,
      });
    }
  };
  const isPluginError = (e: unknown) =>
    e instanceof Error &&
    typeof (e as { code?: unknown }).code === 'string' &&
    codes.includes((e as unknown as { code: string }).code);
  return {
    PluginError,
    createPluginError,
    httpError,
    checkResponse,
    isChallengeHtml,
    assertNoChallenge,
    isPluginError,
  };
}

export interface PluginRuntimeOptions extends HostFetchOptions {
  dataDir: string;
}

/**
 * Evaluate a plugin bundle. Returns the plugin, or undefined if the
 * bundle throws during evaluation (Android behavior: bad bundle =>
 * plugin absent, app continues). The error is logged, not swallowed
 * silently, for diagnostics.
 */
export function initPlugin(
  pluginId: string,
  rawCode: string,
  opts: PluginRuntimeOptions,
): Plugin | undefined {
  const storage = new PluginStorage(opts.dataDir, pluginId);
  const hostFetch = createHostFetch(opts);

  const packages: Record<string, unknown> = {
    cheerio: { load },
    htmlparser2: { Parser },
    dayjs,
    urlencode: { encode: urlencode.encode, decode: urlencode.decode },
    '@libs/novelStatus': { NovelStatus },
    '@libs/pluginError': pluginErrorHelpers(),
    '@libs/isAbsoluteUrl': { isUrlAbsolute },
    '@libs/filterInputs': { FilterTypes },
    '@libs/defaultCover': { defaultCover },
    '@libs/aes': { gcm },
    '@libs/utils': { utf8ToBytes, bytesToUtf8 },
  };

  const _require = (packageName: string): unknown => {
    if (packageName === '@libs/storage') {
      return {
        storage,
        localStorage: { get: () => storage.webStorage('LocalStorage') },
        sessionStorage: { get: () => storage.webStorage('SessionStorage') },
      };
    }
    if (packageName === '@libs/fetch') return hostFetch;
    return packages[packageName]; // unknown => undefined, as on Android
  };

  try {
    const plugin = Function(
      'require',
      'module',
      `const exports = module.exports = {};\n${rawCode};\nreturn exports.default`,
    )(_require, {}) as Plugin;

    if (!plugin || typeof plugin !== 'object') return undefined;
    // Guarantee a User-Agent for image requests, as Android does.
    plugin.imageRequestInit = plugin.imageRequestInit ?? {};
    plugin.imageRequestInit.headers = {
      'User-Agent': opts.userAgent ?? DEFAULT_USER_AGENT,
      ...(plugin.imageRequestInit.headers ?? {}),
    };
    return plugin;
  } catch (e) {
    console.error(`[plugin:${pluginId}] failed to load:`, e);
    return undefined;
  }
}

/**
 * Android passes the plugin's own filter definitions (with `.value`
 * defaults) as `options.filters` on first load; many plugins read
 * `filters.<key>.value` unconditionally and crash without it.
 */
export async function popularNovelsWithDefaults(
  plugin: Plugin,
  page: number,
  showLatestNovels: boolean,
) {
  return plugin.popularNovels(page, {
    showLatestNovels,
    filters: plugin.filters as never,
  });
}
