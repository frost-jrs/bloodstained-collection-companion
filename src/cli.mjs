import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadConfig, VERSION, PACKAGED } from './config.mjs';
import { FileSaveProvider } from './file-provider.mjs';
import { loadCatalog } from './catalog.mjs';
import { buildSnapshot } from './collection.mjs';
import { CollectionTracker } from './tracker.mjs';
import { createServer, snapshotCsv } from './server.mjs';
import { prepareCatalog, diagnose } from './setup.mjs';
const args = process.argv.slice(2), command = args.shift() || 'serve', options = {};
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--') || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Expected --option value: ${args[i]}`);
  options[args[i].slice(2)] = args[++i];
}
if (PACKAGED && command === 'serve' && options.open === undefined) options.open = 'true';
function openBrowser(port) {
  if (options.open !== 'true' || process.platform !== 'win32') return;
  const browser = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath 'http://127.0.0.1:${port}'`], { windowsHide: true, stdio: 'ignore' });
  browser.on('error', error => console.error(`Open the dashboard URL manually: ${error.message}`));
}
async function main() {
  if (command === 'help' || command === '--help') {
    console.log('serve [--port 18766] [--save-dir PATH] [--game-dir PATH] [--slot Story_Slot0] [--open true|false]\nsetup [--game-dir PATH]\ndoctor [--game-dir PATH] [--save-dir PATH]\nscan [--slot Story_Slot0] [--save-dir PATH] [--game-dir PATH] [--format json|csv] [--out FILE]\nslots [--save-dir PATH]\nSteam installations are detected automatically. Relative config paths resolve from the app data directory (EXE) or project directory (source).'); return;
  }
  const allowed = new Set(['port','save-dir','game-dir','slot','format','out','open']);
  for (const option of Object.keys(options)) if (!allowed.has(option)) throw new Error(`Unknown option --${option}`);
  const overrides = {};
  if (options.port) overrides.port = options.port;
  if (options['save-dir']) overrides.saveDirectory = options['save-dir'];
  if (options['game-dir']) overrides.gameDirectory = options['game-dir'];
  if (options.slot) overrides.slot = options.slot;
  const config = loadConfig(overrides), provider = new FileSaveProvider(config.saveDirectory);
  if (command === 'doctor') { console.log(JSON.stringify(await diagnose(config), null, 2)); return; }
  if (command === 'setup') {
    console.log(JSON.stringify(await prepareCatalog(config, { force: true, persistGameDirectory: Boolean(options['game-dir']) }), null, 2)); return;
  }
  if (command === 'slots') { console.log(JSON.stringify(await provider.listSlots(), null, 2)); return; }
  if (!['serve','scan'].includes(command)) throw new Error(`Unknown command ${command}. Use help.`);
  let setup = { status: 'disabled' };
  if (config.autoImport) {
    try { setup = await prepareCatalog(config); }
    catch (error) {
      config.useLocalCatalog = false;
      setup = { status: 'fallback', error: error.message };
      console.error(`中文目录未自动准备：${error.message}\n继续使用内置英文目录。${PACKAGED ? '可以在网页点击“打开存档文件”，无需安装游戏。' : '运行 node src/cli.mjs doctor 检查，或运行 setup --game-dir 指定游戏目录。'}`);
    }
  }
  if (command === 'scan') {
    const save = await provider.readSlot(config.slot), snapshot = buildSnapshot(save, loadCatalog(config));
    const format = options.format || 'json';
    if (!['json','csv'].includes(format)) throw new Error('--format must be json or csv');
    const output = format === 'csv' ? snapshotCsv(snapshot) : JSON.stringify(snapshot, null, 2);
    if (options.out) {
      const destination = path.resolve(options.out), saveDir = path.resolve(config.saveDirectory);
      const rel = path.relative(saveDir, destination);
      if ((!rel.startsWith('..') && !path.isAbsolute(rel)) || destination.toLowerCase().endsWith('.sav')) throw new Error('Export must be outside the save directory and cannot use .sav extension');
      await fs.writeFile(destination, output, { flag: 'wx' });
      console.error(`Exported to ${destination}`);
    } else process.stdout.write(output + '\n');
    return;
  }
  const tracker = new CollectionTracker(config, provider);
  tracker.state.setup = setup;
  await tracker.start();
  const server = createServer(tracker, config);
  server.on('error', async error => {
    tracker.stop();
    if (error.code === 'EADDRINUSE') {
      try {
        const existing = await (await fetch(`http://127.0.0.1:${config.port}/api/status`, { signal: AbortSignal.timeout(1500) })).json();
        if (existing.version && existing.saveDirectory && Array.isArray(existing.slots)) {
          if (existing.version !== VERSION) {
            console.error(`Companion v${existing.version} is using port ${config.port}. Stop its startup window with Ctrl+C, then start v${VERSION}, or use --port 18767.`);
            process.exitCode = 1; return;
          }
          console.log(`Companion is already running: http://127.0.0.1:${config.port}`); openBrowser(config.port); return;
        }
      } catch { /* Report an unrelated occupied port below. */ }
    }
    console.error(error.code === 'EADDRINUSE' ? `Port ${config.port} is in use. Use --port 18767.` : error.message); process.exitCode = 1;
  });
  server.listen(config.port, '127.0.0.1', () => {
    console.log(`Bloodstained Collection Companion v${VERSION}\nDashboard: http://127.0.0.1:${config.port}\nSave directory: ${config.saveDirectory}\nRead-only. Refreshes after the game writes a save. Ctrl+C to stop.`);
    if (tracker.state.error) console.error(tracker.state.error);
    openBrowser(config.port);
  });
  let stopping = false;
  const stop = () => { if (stopping) return; stopping = true; tracker.stop(); server.close(); server.closeAllConnections(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
