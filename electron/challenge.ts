import { BrowserWindow, session } from 'electron';
import { CookieJar, HiddenWebviewResponse, isChallengeHtml } from '../core/pluginRuntime';
import { detectLockScreen, isLockParagraph, lockErrorMessage } from '../core/lockDetect';

/**
 * Destroy a hidden window and make sure its renderer process actually
 * exits. Plain destroy() left renderer/utility processes (hundreds of
 * MB) alive after the WTR-LAB fallback finished.
 */
function closeHiddenWindow(win: BrowserWindow): void {
  try {
    if (!win.isDestroyed()) {
      try {
        win.webContents.forcefullyCrashRenderer();
      } catch {
        /* renderer already gone */
      }
      win.destroy();
    }
  } catch {
    /* already destroyed */
  }
}

/**
 * Cloudflare / site-check handling and hidden-browser fetch.
 * One shared cookie jar: Electron's default session cookies are bridged
 * into plugin fetch, so clearance earned in the visible check window
 * (and logins) apply to plugin requests — the Android invariant.
 * See understanding/plugins-reader/networking-fetch.md §4.5-4.9.
 */

export function createSessionCookieJar(): CookieJar {
  const cookies = session.defaultSession.cookies;
  return {
    async getCookieHeader(url: string): Promise<string> {
      const list = await cookies.get({ url });
      return list.map(c => `${c.name}=${c.value}`).join('; ');
    },
    async storeCookies(url: string, setCookieHeaders: string[]): Promise<void> {
      for (const header of setCookieHeaders) {
        const parts = header.split(';').map(p => p.trim());
        const [nameValue, ...attrs] = parts;
        const eq = nameValue.indexOf('=');
        if (eq <= 0) continue;
        const name = nameValue.slice(0, eq);
        const value = nameValue.slice(eq + 1);
        const attr = (key: string) =>
          attrs.find(a => a.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
        const maxAge = attr('max-age');
        const expires = attr('expires');
        await cookies
          .set({
            url,
            name,
            value,
            domain: attr('domain'),
            path: attr('path') ?? '/',
            secure: attrs.some(a => a.toLowerCase() === 'secure'),
            httpOnly: attrs.some(a => a.toLowerCase() === 'httponly'),
            expirationDate: maxAge
              ? Date.now() / 1000 + Number(maxAge)
              : expires
                ? Date.parse(expires) / 1000
                : undefined,
          })
          .catch(() => undefined);
      }
    },
  };
}

const DECLINED_COOLDOWN_MS = 5 * 60 * 1000;
const declinedUntil = new Map<string, number>();
const inFlight = new Map<string, Promise<boolean>>();
let queue: Promise<unknown> = Promise.resolve();

export function requestChallengeVerification(
  parent: BrowserWindow | null,
  url: string,
  userAgent: string,
): Promise<boolean> {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return Promise.resolve(false);
  }
  if ((declinedUntil.get(origin) ?? 0) > Date.now()) return Promise.resolve(false);
  const existing = inFlight.get(origin);
  if (existing) return existing;

  const run = queue.then(() => showChallengeWindow(parent, url, userAgent));
  queue = run.catch(() => undefined);
  const tracked = run.then(passed => {
    inFlight.delete(origin);
    if (!passed) declinedUntil.set(origin, Date.now() + DECLINED_COOLDOWN_MS);
    return passed;
  });
  inFlight.set(origin, tracked);
  return tracked;
}

function showChallengeWindow(
  parent: BrowserWindow | null,
  url: string,
  userAgent: string,
): Promise<boolean> {
  return new Promise(resolve => {
    const origin = new URL(url).origin;
    const win = new BrowserWindow({
      width: 1024,
      height: 800,
      parent: parent ?? undefined,
      modal: !!parent,
      title: 'Site check — LNReader',
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.setUserAgent(userAgent);

    let settled = false;
    let loadEnded = false;
    // Android injects its watcher onLoadEnd only; polling earlier can
    // see the initial empty document and falsely report "passed".
    win.webContents.on('did-finish-load', () => {
      loadEnded = true;
    });
    win.webContents.on('did-start-loading', () => {
      loadEnded = false;
    });
    const finish = (passed: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      clearTimeout(timeout);
      if (!win.isDestroyed()) win.close();
      resolve(passed);
    };

    const poll = setInterval(async () => {
      if (win.isDestroyed()) return finish(false);
      if (!loadEnded) return;
      try {
        const state = await win.webContents.executeJavaScript(`({
          ready: document.readyState === 'complete',
          title: document.title,
          href: location.href,
          challenge: !!document.querySelector('#challenge-form, #challenge-stage, #challenge-running, #cf-challenge-running'),
          html: document.documentElement ? document.documentElement.outerHTML.slice(0, 4000) : ''
        })`);
        const sameOrigin = (() => {
          try {
            return new URL(state.href).origin === origin;
          } catch {
            return false;
          }
        })();
        if (state.ready && sameOrigin && !state.challenge && !isChallengeHtml(state.html)) {
          finish(true);
        }
      } catch {
        /* page navigating; keep polling */
      }
    }, 1000);

    const timeout = setTimeout(() => finish(false), 5 * 60 * 1000);
    win.on('closed', () => finish(false));
    void win.loadURL(url, { userAgent }).catch(() => undefined);
  });
}

export async function hiddenFetch(
  url: string,
  options: {
    waitForSelector?: string;
    timeoutMs?: number;
    settleMs?: number;
    userAgent: string;
  },
): Promise<HiddenWebviewResponse> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const settleMs = options.settleMs ?? 300;
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'document-user-activation-required',
    },
  });
  win.webContents.setUserAgent(options.userAgent);
  try {
    await Promise.race([
      win.loadURL(url, { userAgent: options.userAgent }).catch(() => undefined),
      new Promise(r => setTimeout(r, timeoutMs)),
    ]);
    if (options.waitForSelector) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const found = await win.webContents
          .executeJavaScript(
            `!!document.querySelector(${JSON.stringify(options.waitForSelector)})?.textContent?.trim()`,
          )
          .catch(() => false);
        if (found) break;
        await new Promise(r => setTimeout(r, 250));
      }
    }
    await new Promise(r => setTimeout(r, settleMs));
    const result = await win.webContents.executeJavaScript(`({
      url: location.href,
      title: document.title,
      html: document.documentElement ? document.documentElement.outerHTML : ''
    })`);
    return { ok: !!result.html, url: result.url, title: result.title, html: result.html };
  } finally {
    closeHiddenWindow(win);
  }
}

/** Android noteSiteCheckDidNotHelp: don't ask again for a while. */
export function noteSiteCheckDidNotHelp(url: string): void {
  try {
    declinedUntil.set(new URL(url).origin, Date.now() + DECLINED_COOLDOWN_MS);
  } catch {
    /* ignore */
  }
}

/**
 * Last-resort chapter extraction: load the chapter page in a real
 * (hidden) browser with the user's sign-in cookies and JS running, then
 * pull the rendered paragraph text. For sources whose plugin decryption
 * breaks (e.g. WTR-LAB encryption key not in the served bundle) while
 * the site itself reads fine signed in.
 */
export async function renderedChapterHtml(url: string): Promise<string | null> {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 1000,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'document-user-activation-required',
    },
  });
  const log = (message: string) => {
    try {
      const fs = require('fs') as typeof import('fs');
      const path = require('path') as typeof import('path');
      const { app } = require('electron') as typeof import('electron');
      fs.appendFileSync(
        path.join(app.getPath('userData'), 'debug.log'),
        `${new Date().toISOString()} rendered-fallback ${message}\n`,
      );
    } catch {
      // diagnostics only
    }
  };
  try {
    await Promise.race([
      win.loadURL(url).catch(() => undefined),
      new Promise(r => setTimeout(r, 20_000)),
    ]);
    const result = (await win.webContents
      .executeJavaScript(
        `(async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const seen = new Set();
          const out = [];
          const collect = () => {
            for (const el of document.querySelectorAll('p, div, span, li')) {
              if (el.children.length > 2) continue;
              const text = (el.innerText || '').trim();
              if (text.length < 60 || text.length > 4000 || seen.has(text)) continue;
              // Skip containers whose text is just their children's text
              seen.add(text);
              out.push(text);
            }
          };
          await sleep(1500);
          collect();
          // Lock screens are visible immediately; don't scroll-hunt
          // for chapter text that isn't there.
          const earlyText = document.body ? document.body.innerText : '';
          const lockish = /chapter locked|unlock chapter|waiting for translation/i.test(earlyText);
          if (!lockish) {
            const height = document.body ? document.body.scrollHeight : 0;
            for (let i = 1; i <= 10; i++) {
              window.scrollTo(0, (height * i) / 10);
              await sleep(250);
              collect();
            }
          }
          return {
            title: document.title,
            url: location.href,
            bodyChars: document.body ? document.body.innerText.length : 0,
            bodyText: (document.body ? document.body.innerText : '').slice(0, 20000),
            paragraphs: out,
          };
        })()`,
      )
      .catch(() => null)) as {
      title: string;
      url: string;
      bodyChars: number;
      paragraphs: string[];
      bodyText: string;
    } | null;
    if (!result) {
      log(`no result for ${url}`);
      return null;
    }
    // Drop site chrome (nav, ad-block notices, footers) and lock-screen
    // paragraphs that the extraction swept up with the chapter text.
    const chrome =
      /ad ?blocker|prev ch\.|next prev|add to library|display settings|read translated novels|problematic ad|disable popup ads|become a contributor|edit terms|add term/i;
    result.paragraphs = result.paragraphs.filter(
      p => !chrome.test(p) && !isLockParagraph(p),
    );
    // Drop paragraphs contained inside another collected paragraph.
    const paragraphs = result.paragraphs.filter(
      (p, i) =>
        !result.paragraphs.some((q, j) => j !== i && q.length > p.length && q.includes(p)),
    );
    const total = paragraphs.reduce((n, p) => n + p.length, 0);
    log(
      `${url} -> title=${JSON.stringify(result.title)} final=${result.url} bodyChars=${result.bodyChars} paragraphs=${paragraphs.length} chars=${total}`,
    );
    if (total < 500) {
      // Not enough real text: if the page is a lock / sign-in /
      // waiting-for-translation screen, say so plainly instead of
      // presenting the lock screen as the chapter (which also
      // auto-marked it read at 100%).
      const lock = detectLockScreen(result.bodyText);
      if (lock.locked) {
        log(`lock screen detected for ${url} cost=${lock.cost} balance=${lock.balance}`);
        throw new Error(lockErrorMessage(lock));
      }
      return null;
    }
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return paragraphs.map(p => `<p>${esc(p)}</p>`).join('\n');
  } finally {
    closeHiddenWindow(win);
  }
}
