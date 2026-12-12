import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { saveFixture } from '../tests/helpers/save-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'bloodstained-exe-'));
let child;
try {
  const portable = path.join(temp, '独立 EXE with spaces'), home = path.join(temp, '用户数据');
  await fs.mkdir(portable); await fs.mkdir(home);
  const name = 'BloodstainedCollectionCompanion-cli-win-x64.exe', exe = path.join(portable, name);
  await fs.copyFile(path.resolve(process.argv[2] || path.join(root, 'dist/cli', name)), exe);
  // The child has no Node.js in PATH, no sidecar files, no game and no game saves.
  const env = { ...process.env, PATH: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), BLOODSTAINED_APP_HOME: home };
  delete env.NODE_PATH; delete env.NODE_OPTIONS; delete env.BLOODSTAINED_GAME_DIR;
  const missingGame = path.join(temp, 'no-game'), missingSaves = path.join(temp, 'no-saves');
  const doctor = JSON.parse(execFileSync(exe, ['doctor', '--game-dir', missingGame, '--save-dir', missingSaves], { env, cwd: portable, encoding: 'utf8', windowsHide: true }));
  assert.equal(doctor.packaged, true); assert.equal(doctor.configDirectory, home);
  assert.equal(doctor.catalog.kind, 'open-source-fallback');
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  async function start() {
    let output = '';
    child = spawn(exe, ['serve', '--open', 'false', '--port', String(port), '--game-dir', missingGame, '--save-dir', missingSaves], { env, cwd: portable, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error(`EXE stopped: ${output}`);
      try { return await (await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(1000) })).json(); }
      catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    throw new Error(`EXE did not start: ${output}`);
  }
  async function stop() {
    if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
    child = null;
  }
  const initial = await start(); assert.equal(initial.source, 'game'); assert.equal(initial.snapshot, null);
  const bytes = saveFixture(), before = Buffer.from(bytes);
  const response = await fetch(`${url}/api/import?name=renamed-backup.sav`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
  assert.equal(response.status, 200);
  const imported = await response.json(); assert.equal(imported.error, null); assert.equal(imported.source, 'imported');
  assert.equal(imported.snapshot.slotId, 'Story_Slot0');
  assert.ok(imported.snapshot.entries.length >= 938); assert.equal(imported.snapshot.diagnostics.nativeFlagsVerified, false);
  assert.ok(imported.snapshot.entries.some(entry => entry.id === 'SoldWeapon' && entry.status === 'obtained'));
  assert.ok((await (await fetch(`${url}/app.js`)).text()).includes('/api/import'));
  assert.ok((await (await fetch(`${url}/api/export?format=csv`)).text()).includes('SoldWeapon'));
  assert.deepEqual(bytes, before);
  assert.deepEqual(await fs.readFile(path.join(home, 'data/local/imports/Story_Slot0.sav')), bytes);
  assert.deepEqual(await fs.readdir(portable), [name]);
  await stop();
  const resumed = await start(); assert.equal(resumed.source, 'imported'); assert.equal(resumed.error, null);
  assert.equal(resumed.snapshot.slotId, 'Story_Slot0'); await stop();
  console.log('Standalone EXE smoke passed: no Node PATH, no sidecars, Unicode/spaces, no game, import, fallback catalogue, UI assets, CSV, restart.');
} finally {
  if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
  const relative = path.relative(path.resolve(os.tmpdir()), path.resolve(temp));
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  await fs.rm(temp, { recursive: true, force: true });
}
