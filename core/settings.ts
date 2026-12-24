import * as fs from 'fs';
import * as path from 'path';

/**
 * Synchronous key-value settings store replacing MMKV, keeping the exact
 * Android key names and defaults (see
 * understanding/data/persisted-settings-mmkv.md). Persisted as JSON in
 * <dataDir>/settings.json. Secrets must NOT go here — Windows Credential
 * Manager / DPAPI is the planned home for those.
 */
export class SettingsStore {
  private filePath: string;
  private values: Record<string, unknown>;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'settings.json');
    this.values = {};
    if (fs.existsSync(this.filePath)) {
      try {
        this.values = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      } catch {
        this.values = {};
      }
    }
  }

  get<T>(key: string, fallback: T): T {
    return key in this.values ? (this.values[key] as T) : fallback;
  }

  set(key: string, value: unknown): void {
    if (JSON.stringify(this.values[key]) === JSON.stringify(value)) return;
    this.values[key] = value;
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.values, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  delete(key: string): void {
    delete this.values[key];
    this.set('__noop__', undefined);
    delete this.values['__noop__'];
  }

  keys(): string[] {
    return Object.keys(this.values);
  }
}

/** Well-known keys, identical to Android MMKV keys. */
export const SettingKeys = {
  themeMode: 'THEME_MODE', // 'system' | 'light' | 'dark', default 'system'
  appThemeId: 'APP_THEME_ID', // 100-109 built-in palettes, -1 dynamic
  amoledBlack: 'AMOLED_BLACK',
  customAccentColor: 'CUSTOM_ACCENT_COLOR',
  onboardingDone: 'ONBOARDING_DONE',
} as const;
