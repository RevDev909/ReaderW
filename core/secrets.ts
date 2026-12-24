import * as fs from 'fs';
import * as path from 'path';

/**
 * Secret storage, the Windows equivalent of Android's SecureStore
 * (expo-secure-store). Secrets (S3 secret key, WebDAV password, Google
 * Drive OAuth client secret + tokens, MyAnimeList client secret) live
 * here, never in settings.json, so they are excluded from backups —
 * exactly as on Android, where SecureStore entries are not backed up.
 *
 * The Electron main process supplies an encrypt/decrypt pair backed by
 * safeStorage (DPAPI on Windows). Without one (tests), values are stored
 * as plain JSON in the given directory.
 */
export interface SecretStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
}

export interface SecretCodec {
  encrypt(plain: string): string; // base64 ciphertext
  decrypt(cipherB64: string): string;
}

export class FileSecretStore implements SecretStore {
  private filePath: string;
  private values: Record<string, string>;
  private codec?: SecretCodec;

  constructor(dataDir: string, codec?: SecretCodec) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'secrets.json');
    this.codec = codec;
    this.values = {};
    if (fs.existsSync(this.filePath)) {
      try {
        this.values = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      } catch {
        this.values = {};
      }
    }
  }

  get(key: string): string | null {
    const raw = this.values[key];
    if (raw === undefined) return null;
    if (!this.codec) return raw;
    try {
      return this.codec.decrypt(raw);
    } catch {
      // DPAPI entries can become unreadable after an OS reinstall /
      // user-profile change, mirroring Android's unreadable-Keystore case.
      return null;
    }
  }

  set(key: string, value: string): void {
    this.values[key] = this.codec ? this.codec.encrypt(value) : value;
    this.persist();
  }

  delete(key: string): void {
    if (!(key in this.values)) return;
    delete this.values[key];
    this.persist();
  }

  private persist(): void {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.values, null, 2));
    fs.renameSync(tmp, this.filePath);
  }
}

export class MemorySecretStore implements SecretStore {
  private values = new Map<string, string>();
  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.values.set(key, value);
  }
  delete(key: string): void {
    this.values.delete(key);
  }
}
