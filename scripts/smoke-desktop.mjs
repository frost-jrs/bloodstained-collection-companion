import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { saveFixture } from '../tests/helpers/save-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'bloodstained-desktop-'));
const home = path.join(temporary, '桌面 数据'), portable = path.join(temporary, '独立软件 with spaces');
let launcher, second, report;
const reportFile = path.join(home, 'desktop-smoke.json'), closeFile = path.join(home, 'desktop-smoke-close');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await check().catch(() => false); if (result) return result; await wait(150); }
  throw new Error(`Timed out: ${label}`);
}
async function exited(child) {
  if (!child) return;
  await until(async () => child.exitCode !== null || child.signalCode !== null, 'portable launcher exits', 30000);
}
try {
  await fs.mkdir(home); await fs.mkdir(portable);
  const name = 'BloodstainedCollectionCompanion-win-x64.exe', exe = path.join(portable, name);
  await fs.copyFile(path.resolve(process.argv[2] || path.join(ROOT, 'dist', name)), exe);
  await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ gameDirectory: path.join(temporary, 'no-game'), saveDirectory: path.join(temporary, 'no-saves'), autoImport: false }));
  const env = { ...process.env, PATH: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), BLOODSTAINED_APP_HOME: home, BLOODSTAINED_DESKTOP_SMOKE: '1' };
  for (const key of ['NODE_PATH', 'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'BLOODSTAINED_GAME_DIR']) delete env[key];
  async function start() {
    await fs.rm(reportFile, { force: true }); await fs.rm(closeFile, { force: true });
    launcher = spawn(exe, [], { env, cwd: portable, windowsHide: true, stdio: 'ignore' });
    report = await until(async () => { const state = JSON.parse(await fs.readFile(reportFile, 'utf8')); return state.ready && state; }, 'desktop window is ready');
    assert.equal(report.isPackaged, true); assert.equal(report.version, '0.3.0'); assert.equal(report.windowCount, 1);
    assert.equal(path.resolve(report.userData), path.join(home, 'desktop'));
    assert.equal(new URL(report.url).hostname, '127.0.0.1'); assert.notEqual(new URL(report.url).port, '18766');
    return (await fetch(`${report.url}/api/status`)).json();
  }
  async function close() {
    const url = report.url;
    await fs.writeFile(closeFile, 'close');
    await until(async () => JSON.parse(await fs.readFile(reportFile, 'utf8')).closed, 'window closes');
    await until(async () => { try { await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(1000) }); return false; } catch { return true; } }, 'HTTP service stops', 10000);
    await exited(launcher); launcher = null;
  }
  const initial = await start(); assert.equal(initial.source, 'game'); assert.equal(initial.snapshot, null);
  const bytes = saveFixture(), before = Buffer.from(bytes);
  const importedResponse = await fetch(`${report.url}/api/import?name=desktop-backup.sav`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
  assert.equal(importedResponse.status, 200);
  const imported = await importedResponse.json(); assert.equal(imported.error, null); assert.equal(imported.source, 'imported');
  assert.ok(imported.snapshot.entries.length >= 938); assert.equal(imported.snapshot.diagnostics.nativeFlagsVerified, false);
  assert.ok(imported.snapshot.entries.some(entry => entry.id === 'SoldWeapon' && entry.status === 'obtained'));
  assert.ok((await (await fetch(`${report.url}/api/export?format=csv`)).text()).includes('SoldWeapon'));
  assert.ok((await (await fetch(report.url)).text()).includes('打开存档文件'));
  assert.deepEqual(bytes, before); assert.deepEqual(await fs.readFile(path.join(home, 'data/local/imports/Story_Slot0.sav')), bytes);
  assert.deepEqual(await fs.readdir(portable), [name]);
  second = spawn(exe, [], { env, cwd: portable, windowsHide: true, stdio: 'ignore' });
  const focused = await until(async () => { const value = JSON.parse(await fs.readFile(reportFile, 'utf8')); return value.secondInstanceCount >= 1 && value; }, 'second launch focuses first window');
  assert.equal(focused.pid, report.pid); assert.equal(focused.windowCount, 1); await exited(second); second = null;
  await close();
  const resumed = await start(); assert.equal(resumed.source, 'imported'); assert.equal(resumed.error, null);
  assert.equal(resumed.snapshot.slotId, 'Story_Slot0'); await close();
  console.log('Desktop EXE smoke passed: standalone window, no Node/browser dependency, Unicode/spaces, save-only import/export, single instance, close stops service, restart restores import.');
} finally {
  await fs.writeFile(closeFile, 'close').catch(() => {});
  for (const child of [second, launcher]) {
    if (child && child.exitCode === null) {
      try { await exited(child); } catch { if (report?.pid) { try { process.kill(report.pid); } catch {} } child.kill(); }
    }
  }
  const relative = path.relative(path.resolve(os.tmpdir()), path.resolve(temporary));
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  await fs.rm(temporary, { recursive: true, force: true });
}
