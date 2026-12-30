'use strict';

const { app, BrowserWindow, ipcMain, dialog, Menu, shell, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { SettingsStore } = require('./settings');
const { compileSource } = require('../core/compiler');
const { validateImage } = require('../core/bytecode-image');
const { buildExecutableBuffer } = require('../core/executable');
const { errorInfo } = require('../core/errors');

const APP_NAME = 'NeoX Code Studio';
const APP_ID = 'com.neox.codestudio';
const SOCIAL_LINKS = [
  'https://github.com/Neo-Lau-Zhang/NeoX-Code',
  'https://afdian.com/a/Neo_L_Z',
  'https://space.bilibili.com/18399586'
];

let mainWindow = null;
let settingsStore = null;
let pendingOpenFile = null;
let rendererReady = false;
let vmWorker = null;
let vmSessionId = null;
let vmCounter = 0;

app.setAppUserModelId(APP_ID);

function isZh(lang) {
  return lang === 'zh' || lang === 'zh-CN';
}

function L(lang, zh, en) {
  return isZh(lang) ? zh : en;
}

function resourcesDir(name) {
  if (app.isPackaged) return path.join(process.resourcesPath, name);
  return path.join(app.getAppPath(), name);
}

function rendererFile(name) {
  if (app.isPackaged) return path.join(__dirname, '..', '..', 'dist', 'renderer', name);
  return path.join(__dirname, '..', '..', 'dist', 'renderer', name);
}

function sendToWindow(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

function extractNxcArg(argv, cwd) {
  if (!Array.isArray(argv)) return null;
  for (const raw of argv.slice(1)) {
    if (typeof raw !== 'string' || raw.length === 0 || raw.startsWith('-')) continue;
    if (!/\.nxc$/i.test(raw)) continue;
    const candidate = path.isAbsolute(raw) ? raw : path.resolve(cwd || process.cwd(), raw);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Keep scanning remaining arguments.
    }
  }
  return null;
}

function stopVmWorker() {
  if (vmWorker) {
    const worker = vmWorker;
    vmWorker = null;
    vmSessionId = null;
    worker.terminate().catch(() => {});
  }
}

function convertSnapshot(msg) {
  const cells = msg.snapshot && msg.snapshot.cells;
  if (!cells) return msg;
  let words;
  if (cells instanceof BigInt64Array) {
    // Ship each 64-bit cell as two 32-bit words: every Chromium IPC version can
    // structured-clone Int32Array, while BigInt transport is less portable.
    const src = new Int32Array(cells.buffer, cells.byteOffset, cells.length * 2);
    words = new Int32Array(src.length);
    words.set(src);
  } else if (cells instanceof Int32Array) {
    words = cells;
  } else {
    words = new Int32Array(0);
  }
  return { ...msg, snapshot: { ...msg.snapshot, cells: words } };
}

function startVmSession(payload) {
  if (!payload || typeof payload !== 'object') return { ok: false, error: { code: 'E_INTERNAL', message: 'Bad VM start payload', line: null, column: null } };
  const lang = payload.lang || 'zh-CN';
  try {
    validateImage(payload.image);
  } catch (err) {
    return { ok: false, error: errorInfo(err, isZh(lang) ? 'zh' : 'en') };
  }

  stopVmWorker();
  const id = Number.isFinite(payload.sessionId) ? Number(payload.sessionId) : ++vmCounter;
  vmCounter = Math.max(vmCounter, id);
  const worker = new Worker(path.join(__dirname, 'vm-worker.js'));
  vmWorker = worker;
  vmSessionId = id;
  const baseDir = payload.filePath
    ? path.dirname(payload.filePath)
    : (settingsStore.get().lastDirectory || app.getPath('documents'));

  worker.on('message', (msg) => {
    if (vmWorker !== worker || !msg || msg.sessionId !== id) return;
    let forward;
    try {
      forward = msg.type === 'snapshot' ? convertSnapshot(msg) : msg;
    } catch (err) {
      forward = { type: 'end', sessionId: id, status: 'error', steps: 0, error: { code: 'E_INTERNAL', message: String(err.message || err), line: null, column: null } };
    }
    sendToWindow('vm:event', forward);
    if (msg.type === 'end') {
      vmSessionId = null;
      // Allow trailing fire-and-forget log messages to flush, then dispose.
      setTimeout(() => {
        if (vmWorker === worker) {
          vmWorker = null;
          worker.terminate().catch(() => {});
        }
      }, 300);
    }
  });

  worker.on('error', (err) => {
    if (vmWorker !== worker) return;
    sendToWindow('vm:event', {
      type: 'end',
      sessionId: id,
      status: 'error',
      steps: 0,
      error: {
        code: 'E_INTERNAL',
        message: L(lang, `运行时线程出错：${err.message}`, `Runtime worker failed: ${err.message}`),
        line: null,
        column: null
      }
    });
    if (vmWorker === worker) {
      vmWorker = null;
      vmSessionId = null;
    }
  });

  worker.on('exit', (code) => {
    if (vmWorker !== worker) return;
    vmWorker = null;
    if (vmSessionId === id) {
      vmSessionId = null;
      sendToWindow('vm:event', {
        type: 'end',
        sessionId: id,
        status: 'stopped',
        steps: 0,
        error: null,
        statusText: 'stopped'
      });
    }
  });

  worker.postMessage({
    type: 'start',
    sessionId: id,
    image: payload.image,
    mode: payload.mode === 'debug' ? 'debug' : 'run',
    lang,
    baseDir,
    breakpoints: Array.isArray(payload.breakpoints) ? payload.breakpoints : []
  });
  return { ok: true, sessionId: id };
}

function collectFolder(dir, depth, budget) {
  if (depth < 0 || budget.left <= 0) return [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
  const out = [];
  for (const entry of entries) {
    if (budget.left <= 0) break;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth <= 0) continue;
      const children = collectFolder(full, depth - 1, budget);
      out.push({ type: 'directory', name: entry.name, path: full, children });
    } else if (entry.isFile() && /\.nxc$/i.test(entry.name)) {
      out.push({ type: 'file', name: entry.name, path: full });
      budget.left--;
    }
  }
  return out;
}

function registerIpc() {
  ipcMain.handle('settings:get', () => ({ ok: true, settings: settingsStore.get() }));
  ipcMain.handle('settings:set', (_event, patch) => ({ ok: true, settings: settingsStore.set(patch) }));

  ipcMain.handle('app:info', () => ({
    ok: true,
    name: APP_NAME,
    version: app.getVersion(),
    platform: process.platform,
    isPackaged: app.isPackaged,
    eol: process.platform === 'win32' ? '\r\n' : '\n',
    resourcesDir: resourcesDir(''),
    lastDirectory: settingsStore.get().lastDirectory
  }));

  ipcMain.handle('app:open-external', async (_event, url) => {
    if (typeof url !== 'string') return { ok: false };
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false };
    } catch {
      return { ok: false };
    }
    await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('ui:ready', () => {
    rendererReady = true;
    if (pendingOpenFile) {
      const file = pendingOpenFile;
      pendingOpenFile = null;
      sendToWindow('app:open-file', { path: file });
    }
    return { ok: true };
  });

  ipcMain.handle('dialog:open-file', async (_event, opts = {}) => {
    const lang = opts.lang;
    const current = settingsStore.get();
    const defaultDir = opts.defaultDir || current.lastDirectory || app.getPath('documents');
    const result = await dialog.showOpenDialog(mainWindow, {
      title: L(lang, '打开 NeoX Code 源文件', 'Open NeoX Code source file'),
      defaultPath: defaultDir,
      properties: ['openFile'],
      filters: [
        { name: L(lang, 'NeoX Code 源文件 (*.nxc)', 'NeoX Code source (*.nxc)'), extensions: ['nxc'] },
        { name: L(lang, '所有文件', 'All files'), extensions: ['*'] }
      ]
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
    return { ok: true, path: result.filePaths[0] };
  });

  ipcMain.handle('dialog:save-source', async (_event, opts = {}) => {
    const lang = opts.lang;
    const current = settingsStore.get();
    const defaultDir = opts.defaultDir || current.lastDirectory || app.getPath('documents');
    let defaultName = typeof opts.defaultName === 'string' && opts.defaultName.trim() ? opts.defaultName.trim() : 'untitled.nxc';
    if (!/\.nxc$/i.test(defaultName)) defaultName += '.nxc';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: L(lang, '另存为 NeoX Code 源文件', 'Save NeoX Code source as'),
      defaultPath: path.join(defaultDir, defaultName),
      filters: [{ name: L(lang, 'NeoX Code 源文件 (*.nxc)', 'NeoX Code source (*.nxc)'), extensions: ['nxc'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    let filePath = result.filePath;
    if (!/\.nxc$/i.test(filePath)) filePath += '.nxc';
    return { ok: true, path: filePath };
  });

  ipcMain.handle('dialog:open-folder', async (_event, opts = {}) => {
    const lang = opts.lang;
    const current = settingsStore.get();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: L(lang, '打开包含 NeoX Code 文件的文件夹', 'Open a folder with NeoX Code files'),
      defaultPath: current.lastDirectory || app.getPath('documents'),
      properties: ['openDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
    return { ok: true, path: result.filePaths[0] };
  });

  ipcMain.handle('folder:list', (_event, dir) => {
    if (typeof dir !== 'string') return { ok: false, entries: [] };
    try {
      if (!fs.statSync(dir).isDirectory()) return { ok: false, entries: [], error: 'Not a directory' };
    } catch (err) {
      return { ok: false, entries: [], error: err.message };
    }
    const entries = collectFolder(dir, 2, { left: 400 });
    return { ok: true, entries };
  });

  ipcMain.handle('file:read', async (_event, filePath, lang) => {
    try {
      const content = await fs.promises.readFile(filePath, 'utf8');
      return { ok: true, content, path: filePath };
    } catch (err) {
      return { ok: false, error: L(lang, `无法读取文件：${err.message}`, `Could not read file: ${err.message}`) };
    }
  });

  ipcMain.handle('file:write', async (_event, filePath, content, lang) => {
    try {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      await fs.promises.writeFile(filePath, String(content ?? ''), 'utf8');
      return { ok: true, path: filePath };
    } catch (err) {
      return { ok: false, error: L(lang, `无法写入文件：${err.message}`, `Could not write file: ${err.message}`) };
    }
  });

  ipcMain.handle('file:exists', (_event, filePath) => {
    try {
      return fs.existsSync(filePath);
    } catch {
      return false;
    }
  });

  ipcMain.handle('samples:list', () => {
    try {
      const manifestPath = path.join(resourcesDir('samples'), 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const dir = path.join(resourcesDir('samples'));
      const samples = (Array.isArray(manifest) ? manifest : []).map((s) => ({
        id: s.id,
        title: s.title,
        description: s.description,
        path: path.join(dir, s.file),
        fileName: s.file
      }));
      return { ok: true, samples };
    } catch (err) {
      return { ok: false, samples: [], error: err.message };
    }
  });

  ipcMain.handle('tutorial:get', (_event, lang) => {
    try {
      const fileName = isZh(lang) ? 'TUTORIAL.zh-CN.md' : 'TUTORIAL.en.md';
      const content = fs.readFileSync(path.join(resourcesDir('docs'), fileName), 'utf8');
      return { ok: true, markdown: content };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('program:compile', (_event, payload = {}) => {
    const lang = isZh(payload.lang) ? 'zh' : 'en';
    try {
      const compiled = compileSource(String(payload.source ?? ''));
      return { ok: true, image: compiled.image, lineCount: compiled.image.lineCount };
    } catch (err) {
      return { ok: false, error: errorInfo(err, lang) };
    }
  });

  ipcMain.handle('program:build-exe', async (_event, payload = {}) => {
    const lang = payload.lang || 'zh-CN';
    const shortLang = isZh(lang) ? 'zh' : 'en';
    let compiled;
    try {
      compiled = compileSource(String(payload.source ?? ''));
    } catch (err) {
      return { ok: false, error: errorInfo(err, shortLang) };
    }
    const current = settingsStore.get();
    const defaultDir = payload.defaultDir || current.lastDirectory || app.getPath('documents');
    let defaultName = typeof payload.defaultName === 'string' && payload.defaultName.trim()
      ? payload.defaultName.trim()
      : 'NeoX-Program.exe';
    defaultName = defaultName.replace(/\.(nxc|exe)$/i, '') + '.exe';
    const saved = await dialog.showSaveDialog(mainWindow, {
      title: L(lang, '编译为 Windows 可执行文件', 'Compile to Windows executable'),
      defaultPath: path.join(defaultDir, defaultName),
      filters: [{ name: L(lang, 'Windows 可执行文件 (*.exe)', 'Windows executable (*.exe)'), extensions: ['exe'] }]
    });
    if (saved.canceled || !saved.filePath) return { ok: false, canceled: true };
    let outPath = saved.filePath;
    if (!/\.exe$/i.test(outPath)) outPath += '.exe';
    try {
      const stubPath = path.join(resourcesDir('runtime'), 'neox-runtime.exe');
      const stub = await fs.promises.readFile(stubPath);
      const executable = await buildExecutableBuffer(compiled.image, stub);
      await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
      await fs.promises.writeFile(outPath, executable);
      return { ok: true, path: outPath, size: executable.length };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'E_BUILD_FAILED',
          message: L(lang, `编译失败：${err.message}`, `Build failed: ${err.message}`),
          line: null,
          column: null
        }
      };
    }
  });

  ipcMain.handle('vm:start', (_event, payload) => startVmSession(payload));

  ipcMain.handle('vm:send', (_event, payload = {}) => {
    if (!vmWorker || vmSessionId === null || payload.sessionId !== vmSessionId) {
      return { ok: false, error: 'No active VM session' };
    }
    const allowed = new Set(['input', 'stop', 'pause', 'resume', 'step', 'breakpoints']);
    if (!allowed.has(payload.type)) return { ok: false, error: 'Unsupported VM message' };
    try {
      vmWorker.postMessage(payload);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('window:is-maximized', () => Boolean(mainWindow && mainWindow.isMaximized()));
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', '..', 'build', 'icon.png');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;
  const isWin = process.platform === 'win32';
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 1180,
    minHeight: 740,
    show: false,
    center: true,
    backgroundColor: '#070d17',
    title: APP_NAME,
    icon,
    autoHideMenuBar: true,
    titleBarStyle: isWin ? 'hidden' : 'default',
    titleBarOverlay: isWin ? { color: '#080f1b', symbolColor: '#dbeafe', height: 40 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isLocalFile = url.startsWith('file://');
    if (devUrl && url.startsWith(devUrl)) return;
    if (isLocalFile) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererReady = false;
    stopVmWorker();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(rendererFile('index.html'));
  }
}

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [{ role: 'quit' }]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'close' }]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    const file = extractNxcArg(argv, workingDirectory);
    if (file) {
      if (rendererReady) sendToWindow('app:open-file', { path: file });
      else pendingOpenFile = file;
    }
  });

  app.whenReady().then(() => {
    settingsStore = new SettingsStore(app);
    pendingOpenFile = extractNxcArg(process.argv, process.cwd());
    registerIpc();
    buildMenu();
    createWindow();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    stopVmWorker();
  });
}
