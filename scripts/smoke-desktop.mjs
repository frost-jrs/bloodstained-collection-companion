import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { saveFixture } from '../tests/helpers/save-fixture.mjs';
import { VERSION } from '../src/config.mjs';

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
  await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ slot: 'Story_Slot0', gameDirectory: path.join(temporary, 'no-game'), saveDirectory: path.join(temporary, 'no-saves'), autoImport: false }));
  const env = { ...process.env, PATH: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), BLOODSTAINED_APP_HOME: home, BLOODSTAINED_DESKTOP_SMOKE: '1' };
  for (const key of ['NODE_PATH', 'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'BLOODSTAINED_GAME_DIR']) delete env[key];
  async function start() {
    await fs.rm(reportFile, { force: true }); await fs.rm(closeFile, { force: true });
    launcher = spawn(exe, [], { env, cwd: portable, windowsHide: true, stdio: 'ignore' });
    report = await until(async () => { const state = JSON.parse(await fs.readFile(reportFile, 'utf8')); return state.ready && state; }, 'desktop window is ready');
    assert.equal(report.isPackaged, true); assert.equal(report.version, VERSION); assert.equal(report.windowCount, 1);
    assert.ok(report.windowTitle.startsWith('[测试预览]'), 'the native window keeps its test label after loading HTML');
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
  const bytes = saveFixture({ level: 48 }), before = Buffer.from(bytes);
  const importedResponse = await fetch(`${report.url}/api/import?name=desktop-backup.sav`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
  assert.equal(importedResponse.status, 200);
  const imported = await importedResponse.json(); assert.equal(imported.error, null); assert.equal(imported.source, 'imported');
  assert.equal(imported.snapshot.level, 48); assert.equal(imported.slots[0].level, 48);
  assert.equal(imported.runtimeMode, 'test'); assert.equal(imported.saveDirectorySource, 'imported');
  assert.ok(imported.snapshot.entries.length >= 938); assert.equal(imported.snapshot.diagnostics.nativeFlagsVerified, false);
  assert.ok(imported.snapshot.entries.some(entry => entry.id === 'SoldWeapon' && entry.status === 'obtained'));
  assert.ok((await (await fetch(`${report.url}/api/export?format=csv`)).text()).includes('SoldWeapon'));
  assert.ok((await (await fetch(report.url)).text()).includes('打开存档文件'));
  const secondBytes = saveFixture({ slotName: 'Story_Slot1', level: 47 });
  const secondResponse = await fetch(`${report.url}/api/import?name=second-miriam.sav`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: secondBytes });
  assert.equal(secondResponse.status, 200);
  const secondSlot = await secondResponse.json();
  assert.equal(secondSlot.snapshot.level, 47); assert.equal(secondSlot.snapshot.roleId, 'miriam');
  assert.equal(secondSlot.slots.find(slot => slot.id === 'Story_Slot0').level, 48);
  assert.equal(secondSlot.slots.find(slot => slot.id === 'Story_Slot1').level, 47);
  const otherBytes = saveFixture({ slotName: 'Story_Slot2', level: 19, playerType: 'EPBGameModePlayer::Zangetsu', characterName: 'Another nickname' });
  const otherResponse = await fetch(`${report.url}/api/import?name=another-character.sav`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: otherBytes });
  assert.equal(otherResponse.status, 200);
  const other = await otherResponse.json();
  assert.equal(other.snapshot.roleLabel, 'Zangetsu');
  assert.equal(other.snapshot.collectionSupported, false);
  assert.equal(other.slots.find(slot => slot.id === 'Story_Slot0').roleLabel, 'Miriam');
  assert.equal(other.slots.find(slot => slot.id === 'Story_Slot1').roleLabel, 'Miriam');
  assert.equal(other.slots.find(slot => slot.id === 'Story_Slot2').roleLabel, 'Zangetsu');
  assert.equal(other.slots.find(slot => slot.id === 'Story_Slot2').level, 19);
  assert.ok(other.snapshot.entries.length < 10);
  assert.equal((await (await fetch(`${report.url}/api/edit/options`)).json()).supported, false);
  const selectResponse = await fetch(`${report.url}/api/select`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slotId: 'Story_Slot0' }) });
  assert.equal(selectResponse.status, 200);
  assert.deepEqual(bytes, before); assert.deepEqual(await fs.readFile(path.join(home, 'data/local/imports/Story_Slot0.sav')), bytes);
  const editOptionsResponse = await fetch(`${report.url}/api/edit/options`);
  assert.equal(editOptionsResponse.status, 200);
  const editOptions = await editOptionsResponse.json();
  assert.equal(editOptions.supported, true);
  const previewResponse = await fetch(`${report.url}/api/edit/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'imported', slotId: 'Story_Slot0', baseHash: editOptions.baseHash, changes: [{ id: 'Potion', quantity: 7 }] }) });
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  const exportResponse = await fetch(`${report.url}/api/edit/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: preview.token }) });
  assert.equal(exportResponse.status, 200);
  const exported = await exportResponse.json();
  const editedResponse = await fetch(`${report.url}${exported.downloadUrl}`);
  assert.equal(editedResponse.status, 200);
  const { readBloodstainedSave } = await import('../src/bloodstained-save.mjs');
  assert.equal(readBloodstainedSave(Buffer.from(await editedResponse.arrayBuffer())).inventory.find(item => item.id === 'Potion').quantity, 7);
  assert.equal(exported.backupFile, undefined);
  await assert.rejects(fs.stat(path.join(home, 'data/local/edit-backups')), {code:'ENOENT'});
  assert.deepEqual(await fs.readFile(path.join(home, 'data/local/imports/Story_Slot0.sav')), bytes);
  assert.equal((await (await fetch(`${report.url}/api/features`)).json()).nativeSavePicker, true);
  assert.equal(editOptions.directSave.supported, false, 'a browser-uploaded copy has no trusted original path');
  // Exercise direct writes only against a separate synthetic game directory.
  const gameDirectory = path.join(temporary, 'no-saves');
  await fs.mkdir(gameDirectory);
  const gameFile = path.join(gameDirectory, 'Story_Slot0.sav');
  await fs.writeFile(gameFile, bytes);
  const gameResponse = await fetch(`${report.url}/api/source`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'game' }) });
  assert.equal(gameResponse.status, 200);
  const gameOptions = await (await fetch(`${report.url}/api/edit/options`)).json();
  assert.equal(gameOptions.directSave.filePath, gameFile);
  const commitPreview = await (await fetch(`${report.url}/api/edit/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'game', slotId: 'Story_Slot0', baseHash: gameOptions.baseHash, changes: [{ id: 'Potion', quantity: 6 }] }) })).json();
  const commitResponse = await fetch(`${report.url}/api/edit/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: commitPreview.token }) });
  assert.equal(commitResponse.status, 200);
  const committed = await commitResponse.json();
  assert.equal(committed.saved, true);
  assert.equal(readBloodstainedSave(await fs.readFile(gameFile)).inventory.find(item => item.id === 'Potion').quantity, 6);
  assert.equal(committed.backupFile, undefined);
  await assert.rejects(fs.stat(path.join(home, 'data/local/edit-backups')), {code:'ENOENT'});
  assert.equal(committed.state.snapshot.level, 48);
  await fetch(`${report.url}/api/source`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'imported' }) });
  await fs.unlink(gameFile);
  assert.deepEqual(await fs.readdir(portable), [name]);
  second = spawn(exe, [], { env, cwd: portable, windowsHide: true, stdio: 'ignore' });
  const focused = await until(async () => { const value = JSON.parse(await fs.readFile(reportFile, 'utf8')); return value.secondInstanceCount >= 1 && value; }, 'second launch focuses first window');
  assert.equal(focused.pid, report.pid); assert.equal(focused.windowCount, 1); await exited(second); second = null;
  await close();
  const resumed = await start(); assert.equal(resumed.source, 'imported'); assert.equal(resumed.error, null);
  assert.equal(resumed.snapshot.slotId, 'Story_Slot0'); await close();
  console.log('Desktop EXE smoke passed: standalone window, no Node/browser dependency, Unicode/spaces, multiple character slots and role restrictions, native-picker capability, import, edit preview, no automatic backup, copy download, direct save to isolated synthetic game file, single instance, close stops service, restart restores import.');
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
