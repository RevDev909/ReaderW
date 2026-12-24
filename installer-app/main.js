const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile, spawn } = require('child_process');

const VERSION = '0.15.0';
const uninstallMode = process.argv.includes('--uninstall');

function payloadPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'payload.7z'),
    path.join(__dirname, 'payload.7z'),
  ];
  return candidates.find(p => fs.existsSync(p));
}
function defaultInstallDir() {
  return path.join(process.env.LOCALAPPDATA || app.getPath('home'), 'Programs', 'LNReader');
}
function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve(stdout);
    });
  });
}
async function regAdd(key, name, value) {
  const args = ['add', `HKCU\\${key}`, '/f', '/t', 'REG_SZ', '/d', value];
  if (name) args.push('/v', name);
  else args.push('/ve');
  await run('reg.exe', args).catch(() => {});
}
async function regDelete(key) {
  await run('reg.exe', ['delete', `HKCU\\${key}`, '/f']).catch(() => {});
}
async function makeShortcut(linkPath, target) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  const script =
    `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${linkPath.replace(/'/g, "''")}');` +
    `$s.TargetPath='${target.replace(/'/g, "''")}';$s.WorkingDirectory='${path.dirname(target).replace(/'/g, "''")}';$s.Save()`;
  await run('powershell.exe', ['-NoProfile', '-Command', script]).catch(() => {});
}
function dirSize(dir) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      total += entry.isDirectory() ? dirSize(p) : fs.statSync(p).size;
    }
  } catch {}
  return total;
}

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 920,
    height: 600,
    resizable: false,
    frame: false,
    transparent: false,
    backgroundColor: '#0d1030',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

ipcMain.handle('info', () => ({
  version: VERSION,
  defaultDir: defaultInstallDir(),
  uninstallMode,
}));
ipcMain.handle('pick-dir', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose install folder',
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: defaultInstallDir(),
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('close', () => app.quit());
ipcMain.handle('launch', (_e, dir) => {
  spawn(path.join(dir, 'LNReader.exe'), [], { detached: true, stdio: 'ignore' }).unref();
  app.quit();
});

function progress(pct, label) {
  win.webContents.send('progress', { pct, label });
}

ipcMain.handle('install', async (_e, installDir) => {
  const payload = payloadPath();
  if (!payload) throw new Error('Installer payload missing');
  progress(2, 'Preparing…');
  fs.mkdirSync(installDir, { recursive: true });
  // Extract with Windows' built-in tar (fast, handles zip).
  const totalBytes = 332 * 1024 * 1024;
  const timer = setInterval(() => {
    const done = dirSize(installDir);
    progress(Math.min(88, 4 + Math.round((done / totalBytes) * 84)), 'Extracting LNReader…');
  }, 400);
  try {
    const sevenZip = [
      path.join(process.resourcesPath || '', '7za.exe'),
      path.join(__dirname, '7za.exe'),
    ].find(p => fs.existsSync(p));
    await run(sevenZip, ['x', payload, `-o${installDir}`, '-y']);
  } finally {
    clearInterval(timer);
  }
  progress(90, 'Creating shortcuts…');
  const exe = path.join(installDir, 'LNReader.exe');
  const desktop = app.getPath('desktop');
  const startMenu = path.join(
    process.env.APPDATA || '',
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'LNReader',
  );
  await makeShortcut(path.join(desktop, 'LNReader.lnk'), exe);
  await makeShortcut(path.join(startMenu, 'LNReader.lnk'), exe);
  progress(94, 'Registering…');
  // Copy self as uninstaller.
  try {
    fs.copyFileSync(process.execPath, path.join(installDir, 'Uninstall.exe'));
  } catch {}
  await makeShortcut(path.join(startMenu, 'Uninstall LNReader.lnk'), path.join(installDir, 'Uninstall.exe'));
  const uninstKey = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LNReader';
  await regAdd(uninstKey, 'DisplayName', 'LNReader');
  await regAdd(uninstKey, 'DisplayVersion', VERSION);
  await regAdd(uninstKey, 'Publisher', 'LNReader contributors');
  await regAdd(uninstKey, 'DisplayIcon', exe);
  await regAdd(uninstKey, 'UninstallString', `"${path.join(installDir, 'Uninstall.exe')}" --uninstall`);
  await regAdd('Software\\LNReader', 'InstallDir', installDir);
  await regAdd('Software\\Classes\\.epub', '', 'LNReader.epub');
  await regAdd('Software\\Classes\\LNReader.epub', '', 'EPUB Book');
  await regAdd('Software\\Classes\\LNReader.epub\\DefaultIcon', '', `${exe},0`);
  await regAdd('Software\\Classes\\LNReader.epub\\shell\\open\\command', '', `"${exe}" "%1"`);
  await regAdd('Software\\Classes\\lnreader', '', 'URL:LNReader Protocol');
  await regAdd('Software\\Classes\\lnreader', 'URL Protocol', '');
  await regAdd('Software\\Classes\\lnreader\\DefaultIcon', '', `${exe},0`);
  await regAdd('Software\\Classes\\lnreader\\shell\\open\\command', '', `"${exe}" "%1"`);
  progress(100, 'Done');
  return installDir;
});

ipcMain.handle('uninstall', async () => {
  const installDir = path.dirname(process.execPath);
  progress(10, 'Removing shortcuts…');
  const desktop = app.getPath('desktop');
  const startMenu = path.join(
    process.env.APPDATA || '',
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'LNReader',
  );
  fs.rmSync(path.join(desktop, 'LNReader.lnk'), { force: true });
  fs.rmSync(startMenu, { recursive: true, force: true });
  progress(30, 'Cleaning registry…');
  await regDelete('Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LNReader');
  await regDelete('Software\\LNReader');
  await regDelete('Software\\Classes\\LNReader.epub');
  await regDelete('Software\\Classes\\lnreader');
  progress(60, 'Removing files…');
  // Delete everything except this running uninstaller, then schedule its removal.
  for (const entry of fs.readdirSync(installDir)) {
    if (entry.toLowerCase() === 'uninstall.exe') continue;
    fs.rmSync(path.join(installDir, entry), { recursive: true, force: true });
  }
  spawn('cmd.exe', ['/c', `timeout /t 2 >nul & rmdir /s /q "${installDir}"`], {
    detached: true, stdio: 'ignore', windowsHide: true,
  }).unref();
  progress(100, 'Done');
});
