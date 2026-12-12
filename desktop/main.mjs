import { app, BrowserWindow, dialog, Menu, session } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ASSET_ROOT, ROOT, VERSION, loadConfig } from '../src/config.mjs';
import { CollectionTracker } from '../src/tracker.mjs';
import { createServer } from '../src/server.mjs';
import { prepareCatalog } from '../src/setup.mjs';
import { exportRequest, validateExportPath } from './export-policy.mjs';

const TITLE = '赤痕：夜之仪式 · 收藏助手';
const smoke = process.env.BLOODSTAINED_DESKTOP_SMOKE === '1' && Boolean(process.env.BLOODSTAINED_APP_HOME);
const desktopHome = path.join(ROOT, 'desktop');
fs.mkdirSync(desktopHome, { recursive: true });
app.setPath('userData', desktopHome);
app.setPath('sessionData', path.join(desktopHome, 'session'));
app.setName(TITLE);

let window, tracker, server, localUrl, closeTimer, stopping = false, stopped = false, secondInstanceCount = 0;
const report = (extra = {}) => {
  if (!smoke) return;
  fs.writeFileSync(path.join(ROOT, 'desktop-smoke.json'), JSON.stringify({
    ready: Boolean(localUrl && window && !window.isDestroyed() && !stopping),
    url: localUrl?.replace(/\/$/, ''), pid: process.pid, version: VERSION, windowCount: BrowserWindow.getAllWindows().length,
    isPackaged: app.isPackaged, userData: app.getPath('userData'), sessionData: app.getPath('sessionData'),
    secondInstanceCount, ...extra,
  }, null, 2));
};

async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(closeTimer);
  tracker?.stop();
  report({ ready: false, closed: true });
  if (server?.listening) {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
  stopped = true;
  app.quit();
}

async function saveReport(item, origin, config) {
  const request = exportRequest(item.getURL(), origin);
  if (!request || !window || window.isDestroyed()) return;
  const slot = new URL(request.url).searchParams.get('slot') || tracker.state.selectedSlot || 'Story_Slot0';
  const safeSlot = /^Story_Slot\d{1,3}$/.test(slot) ? slot : 'collection';
  const chosen = await dialog.showSaveDialog(window, {
    title: '导出收藏报告', defaultPath: path.join(app.getPath('documents'), `${safeSlot}-collection.${request.format}`),
    filters: [{ name: request.format === 'csv' ? 'CSV 表格' : 'JSON 报告', extensions: [request.format] }],
    properties: ['showOverwriteConfirmation', 'createDirectory', 'dontAddToRecent'],
  });
  if (chosen.canceled || !chosen.filePath || stopping) return;
  try {
    const destination = await validateExportPath(chosen.filePath, request.format, [config.saveDirectory, tracker.importDirectory]);
    const response = await fetch(request.url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok) throw new Error((await response.json()).error || '导出失败。');
    const bytes = Buffer.from(await response.arrayBuffer());
    // Exclusive creation also closes the gap between validation and writing.
    await fsp.writeFile(destination, bytes, { flag: 'wx' });
  } catch (error) {
    if (!stopping && window && !window.isDestroyed()) await dialog.showMessageBox(window, { type: 'error', title: '导出失败', message: error.message });
  }
}

async function start() {
  Menu.setApplicationMenu(null);
  const config = loadConfig();
  let setup = { status: 'disabled' };
  if (config.autoImport) {
    try { setup = await prepareCatalog(config); }
    catch (error) { config.useLocalCatalog = false; setup = { status: 'fallback', error: error.message }; }
  }
  if (stopping) return;
  tracker = new CollectionTracker(config);
  tracker.state.setup = setup;
  await tracker.start();
  if (stopping) { tracker.stop(); return; }
  // Bind a private ephemeral port, then update the server's shared origin configuration.
  config.port = 0;
  server = createServer(tracker, config);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  config.port = server.address().port;
  localUrl = `http://127.0.0.1:${config.port}/`;
  const origin = new URL(localUrl).origin;
  const desktopSession = session.fromPartition('persist:companion');
  desktopSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  desktopSession.setPermissionCheckHandler(() => false);
  desktopSession.on('will-download', (event, item) => {
    event.preventDefault();
    void saveReport(item, origin, config).catch(error => console.error(error));
  });
  desktopSession.webRequest.onBeforeRequest((details, callback) => {
    // No remote resources or other localhost services are needed by this interface.
    callback({ cancel: new URL(details.url).origin !== origin });
  });
  window = new BrowserWindow({
    title: TITLE, width: 1320, height: 900, minWidth: 940, minHeight: 650, show: false,
    icon: path.join(ASSET_ROOT, 'desktop/assets/icon.png'), backgroundColor: '#0c1018', autoHideMenuBar: true,
    webPreferences: { session: desktopSession, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, devTools: false, spellcheck: false },
  });
  window.setMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== localUrl && url !== `${origin}/index.html`) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.on('page-title-updated', event => event.preventDefault());
  window.webContents.on('render-process-gone', () => { void shutdown(); });
  window.on('closed', () => { window = undefined; void shutdown(); });
  await window.loadURL(localUrl);
  window.show();
  report();
  if (smoke) closeTimer = setInterval(() => {
    if (fs.existsSync(path.join(ROOT, 'desktop-smoke-close'))) window?.close();
  }, 200);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    secondInstanceCount++;
    if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); }
    report();
  });
  app.on('before-quit', event => { if (!stopped) { event.preventDefault(); void shutdown(); } });
  app.on('window-all-closed', () => { void shutdown(); });
  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
  app.whenReady().then(start).catch(async error => {
    report({ ready: false, error: error.message });
    dialog.showErrorBox(`${TITLE} — 启动失败`, error.message);
    await shutdown();
  });
}
