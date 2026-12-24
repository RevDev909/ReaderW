import * as fs from 'fs';
import * as path from 'path';
import { LnReaderDb } from './db';
import { SettingsStore } from './settings';
import { Plugin, PluginItem, Repository } from './pluginTypes';
import { initPlugin, PluginStorage, HostFetchOptions } from './pluginRuntime';

/**
 * Plugin lifecycle — mirrors src/plugins/pluginManager.ts +
 * src/hooks/persisted/usePlugins.ts on Android.
 * See understanding/plugins-reader/plugin-lifecycle-repositories.md.
 *
 * Persisted identically: Repository table, INSTALL_PLUGINS registry,
 * AVAILABLE_PLUGINS, PLUGIN_REPOSITORY_CACHE, PINNED_PLUGINS,
 * LAST_USED_PLUGIN, and Plugins/<id>/{index.js,custom.js,custom.css}.
 */

export const OFFICIAL_REPOSITORY_URL =
  'https://raw.githubusercontent.com/LNReader/lnreader-plugins/plugins/v3.0.0/.dist/plugins.min.json';

const KEYS = {
  installed: 'INSTALL_PLUGINS',
  available: 'AVAILABLE_PLUGINS',
  repoCache: 'PLUGIN_REPOSITORY_CACHE',
  failedCount: 'FAILED_PLUGIN_REPOSITORY_COUNT',
  pinned: 'PINNED_PLUGINS',
  lastUsed: 'LAST_USED_PLUGIN',
} as const;

/** Android's loose version comparator, quirks preserved. */
export function compareVersion(a: string, b: string): 'newer' | 'older' | 'equal' {
  const parts = (v: string) =>
    v.replace(/[^0-9.]/g, '').split('.').map(s => Number(s) || 0);
  const pa = parts(a);
  const pb = parts(b);
  const len = Math.min(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    if (pa[i] > pb[i]) return 'newer';
    if (pa[i] < pb[i]) return 'older';
  }
  // Android: equal requires same length; trailing components => "newer"
  // in both directions (newer = !older && !equal).
  return pa.length === pb.length ? 'equal' : 'newer';
}

export const isNewerVersion = (a: string, b: string) => compareVersion(a, b) === 'newer';

function safePluginDirName(id: string): string {
  // Android does no validation; on Windows reject path traversal and
  // reserved characters while keeping existing ids intact.
  if (!id || id === '.' || id === '..' || /[\\/:*?"<>|]/.test(id)) {
    throw new Error(`Invalid plugin id: ${id}`);
  }
  return id;
}

export interface RefreshResult {
  available: PluginItem[];
  installed: PluginItem[];
  failedRepositories: string[];
  complete: boolean;
}

export class PluginManager {
  private live = new Map<string, Plugin | undefined>();

  constructor(
    private dataDir: string,
    private db: LnReaderDb,
    private settings: SettingsStore,
    private hostOptions: HostFetchOptions = {},
  ) {}

  // ---- repositories ----------------------------------------------------

  repositories(): Repository[] {
    return this.db
      .all<{ id: number; url: string; enabled: number }>(
        'SELECT id, url, enabled FROM Repository ORDER BY id',
      )
      .map(r => ({ id: r.id, url: r.url, enabled: !!r.enabled }));
  }

  addRepository(url: string): Repository {
    const trimmed = url.trim();
    if (!/https?:\/\/(.*)plugins\.min\.json/.test(trimmed)) {
      throw new Error('Repository URL is invalid — it must point to a plugins.min.json file.');
    }
    if (this.repositories().some(r => r.url === trimmed)) {
      throw new Error('That repository is already added.');
    }
    this.db.run('INSERT INTO Repository (url, enabled) VALUES (?, 1)', [trimmed]);
    return this.repositories().find(r => r.url === trimmed)!;
  }

  removeRepository(id: number): void {
    this.db.run('DELETE FROM Repository WHERE id = ?', [id]);
  }

  setRepositoryEnabled(id: number, enabled: boolean): void {
    this.db.run('UPDATE Repository SET enabled = ? WHERE id = ?', [enabled ? 1 : 0, id]);
  }

  // ---- registry --------------------------------------------------------

  installed(): PluginItem[] {
    return this.settings.get<PluginItem[]>(KEYS.installed, []);
  }

  available(): PluginItem[] {
    return this.settings.get<PluginItem[]>(KEYS.available, []);
  }

  pinned(): string[] {
    return this.settings.get<string[]>(KEYS.pinned, []);
  }

  togglePin(id: string): string[] {
    const pins = this.pinned();
    const next = pins.includes(id) ? pins.filter(p => p !== id) : [...pins, id];
    this.settings.set(KEYS.pinned, next);
    return next;
  }

  setLastUsed(id: string): void {
    this.settings.set(KEYS.lastUsed, id);
  }

  private saveInstalled(list: PluginItem[]): void {
    this.settings.set(KEYS.installed, list);
  }

  // ---- repository index fetch/merge ------------------------------------

  async refreshPlugins(): Promise<RefreshResult> {
    const repos = this.repositories().filter(r => r.enabled);
    const cache = this.settings.get<Record<string, PluginItem[]>>(KEYS.repoCache, {});
    const nextCache: Record<string, PluginItem[]> = {};
    const failed: string[] = [];
    let complete = true;

    const listings = await Promise.all(
      repos.map(async repo => {
        try {
          const res = await fetch(repo.url);
          if (!res.ok) throw new Error(`${repo.url} responded with ${res.status}`);
          const body = await res.json();
          if (!Array.isArray(body)) {
            throw new Error(`${repo.url} did not return a plugin list`);
          }
          nextCache[repo.url] = body as PluginItem[];
          return body as PluginItem[];
        } catch {
          failed.push(repo.url);
          if (cache[repo.url]) {
            nextCache[repo.url] = cache[repo.url];
            return cache[repo.url];
          }
          complete = false;
          return [] as PluginItem[];
        }
      }),
    );

    // Later repository wins on duplicate id (Android merge semantics).
    const byId = new Map<string, PluginItem>();
    for (const list of listings) for (const item of list) byId.set(item.id, item);
    const available = [...byId.values()];

    this.settings.set(KEYS.repoCache, nextCache);
    this.settings.set(KEYS.available, available);
    this.settings.set(KEYS.failedCount, failed.length);

    // Reconcile update flags on installed entries.
    const installed = this.installed().map(entry => {
      const avail = byId.get(entry.id);
      if (avail && isNewerVersion(avail.version, entry.version)) {
        return { ...entry, hasUpdate: true, iconUrl: avail.iconUrl, url: avail.url };
      }
      if (!avail && complete) return { ...entry, hasUpdate: false };
      return entry;
    });
    this.saveInstalled(installed);

    return { available, installed, failedRepositories: failed, complete };
  }

  // ---- install / update / uninstall ------------------------------------

  private pluginDir(id: string): string {
    return path.join(this.dataDir, 'Plugins', safePluginDirName(id));
  }

  async install(item: PluginItem): Promise<PluginItem> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let code: string;
    try {
      const res = await fetch(item.url, {
        headers: { pragma: 'no-cache', 'cache-control': 'no-cache' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Plugin download failed: HTTP ${res.status}`);
      code = await res.text();
    } finally {
      clearTimeout(timer);
    }

    const plugin = initPlugin(item.id, code, { dataDir: this.dataDir, ...this.hostOptions, site: item.site });
    if (!plugin) throw new Error(`Failed to install ${item.name}: plugin bundle did not load.`);

    const existing = this.live.get(plugin.id);
    const alreadyInstalled = this.installed().some(p => p.id === plugin.id);
    if (existing && alreadyInstalled && !isNewerVersion(plugin.version, existing.version)) {
      throw new Error('No update found!');
    }

    const dir = this.pluginDir(plugin.id);
    fs.mkdirSync(dir, { recursive: true });
    await this.saveCustomAsset(item.customJS, path.join(dir, 'custom.js'));
    await this.saveCustomAsset(item.customCSS, path.join(dir, 'custom.css'));
    fs.writeFileSync(path.join(dir, 'index.js'), code);
    this.live.set(plugin.id, plugin);

    const entry: PluginItem = {
      ...item,
      version: plugin.version,
      hasUpdate: false,
      hasSettings: !!plugin.pluginSettings,
    };
    const list = this.installed();
    const idx = list.findIndex(p => p.id === plugin.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...entry, name: plugin.name, site: plugin.site };
    else list.push(entry);
    this.saveInstalled(list);
    return entry;
  }

  private async saveCustomAsset(url: string | undefined, dest: string): Promise<void> {
    if (!url) {
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
      return;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to download plugin asset: HTTP ${res.status}`);
    fs.writeFileSync(dest, await res.text());
  }

  uninstall(id: string): void {
    this.live.set(id, undefined);
    new PluginStorage(this.dataDir, id).clearAll();
    const indexPath = path.join(this.pluginDir(id), 'index.js');
    if (fs.existsSync(indexPath)) fs.unlinkSync(indexPath);
    this.saveInstalled(this.installed().filter(p => p.id !== id));
    this.settings.set(KEYS.pinned, this.pinned().filter(p => p !== id));
    if (this.settings.get(KEYS.lastUsed, '') === id) this.settings.set(KEYS.lastUsed, '');
  }

  // ---- loading ----------------------------------------------------------

  getPlugin(id: string): Plugin | undefined {
    return this.live.get(id);
  }

  ensurePlugin(id: string): Plugin {
    const cached = this.live.get(id);
    if (cached) return cached;
    const indexPath = path.join(this.pluginDir(id), 'index.js');
    if (fs.existsSync(indexPath)) {
      const entry = this.installed().find(p => p.id === id);
      const plugin = initPlugin(id, fs.readFileSync(indexPath, 'utf8'), {
        dataDir: this.dataDir,
        ...this.hostOptions,
        site: entry?.site,
      });
      this.live.set(id, plugin);
      if (plugin) return plugin;
    }
    throw new Error(`Unknown plugin: ${id}. Is it installed?`);
  }

  /** Load all installed bundles; re-download missing ones (Android startup). */
  async initializeInstalled(): Promise<void> {
    await Promise.allSettled(
      this.installed().map(async entry => {
        try {
          this.ensurePlugin(entry.id);
        } catch {
          if (this.installed().some(p => p.id === entry.id)) {
            await this.install(entry).catch(() => undefined);
          }
        }
      }),
    );
  }
}
