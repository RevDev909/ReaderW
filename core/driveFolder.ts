import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CloudBackupItem, ensureBackupZipName } from './cloudBackup';

/**
 * Google Drive via the Google Drive for desktop folder.
 *
 * The user signs in to Google in Chrome / Drive for desktop (Google's
 * own apps, no OAuth client ID for LNReader to create or paste), and
 * LNReader reads/writes backup zips in <Drive folder>/LNReader, which
 * Drive for desktop syncs to drive.google.com automatically.
 */

export function detectDriveFolders(
  home = os.homedir(),
  platform = process.platform,
): string[] {
  const candidates: string[] = [];
  if (platform === 'win32') {
    for (const letter of 'GHIJKLMNOPQRSTUVWXYZ') {
      candidates.push(`${letter}:\\My Drive`);
    }
    candidates.push(
      path.join(home, 'Google Drive'),
      path.join(home, 'My Drive'),
      path.join(home, 'GoogleDrive'),
    );
  } else {
    candidates.push(
      path.join(home, 'Google Drive'),
      path.join(home, 'My Drive'),
      path.join(home, 'Library', 'CloudStorage', 'GoogleDrive'),
    );
  }
  return candidates.filter(candidate => {
    try {
      return fs.statSync(candidate).isDirectory();
    } catch {
      return false;
    }
  });
}

export class DriveFolderClient {
  constructor(private driveFolder: string) {}

  private backupDir(): string {
    return path.join(this.driveFolder, 'LNReader');
  }

  listBackups(): CloudBackupItem[] {
    const dir = this.backupDir();
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter(name => name.toLowerCase().endsWith('.zip'))
      .map(name => {
        const stat = fs.statSync(path.join(dir, name));
        return {
          name,
          id: name,
          size: stat.size,
          lastModified: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => (b.lastModified ?? '').localeCompare(a.lastModified ?? ''));
  }

  uploadBackup(name: string, archive: Buffer): string {
    const dir = this.backupDir();
    fs.mkdirSync(dir, { recursive: true });
    const fileName = ensureBackupZipName(name);
    fs.writeFileSync(path.join(dir, fileName), archive);
    return fileName;
  }

  downloadBackup(id: string): Buffer {
    const file = path.join(this.backupDir(), path.basename(id));
    return fs.readFileSync(file);
  }

  deleteBackup(id: string): void {
    fs.unlinkSync(path.join(this.backupDir(), path.basename(id)));
  }
}
