import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { gzipSync, gunzipSync, inflateRawSync } from 'node:zlib';
import { applicationFiles, createPayload, createZip, removePeSignature } from '../scripts/build-exe.mjs';
const { checkedPath, decodePayload, prepareApplication, verifyDirectory } = createRequire(import.meta.url)('../scripts/sea-bootstrap.cjs');

test('EXE payload includes only distributable application assets and complete notices', async () => {
  const files = await applicationFiles();
  assert.ok(files.includes('data/catalog.json'));
  assert.ok(files.includes('scripts/extract-game-catalog.mjs'));
  assert.ok(files.includes('data/upstream/BloodSaved.LICENSE.txt'));
  assert.ok(files.every(name => !/^(?:runtime|data\/local|data\/local-game)\//.test(name) && name !== 'config.json' && !name.endsWith('.sav')));
  const payload = decodePayload(await createPayload({ version: '0.2.0', nodeLicense: 'Test Node license' }));
  assert.ok(payload.files.find(file => file.path === 'licenses/Node-LICENSE.txt'));
  assert.ok(payload.files.find(file => file.path === 'launcher.cjs').data.toString().includes("import('./src/cli.mjs')"));
});

test('embedded paths cannot escape or alias the extraction directory', () => {
  for (const unsafe of ['../x', '/x', 'C:/x', 'a\\b', 'a//b', 'a/./b', 'a/../b', 'x.', 'x ', '']) assert.throws(() => checkedPath(path.resolve('cache'), unsafe));
  assert.equal(checkedPath(path.resolve('cache'), 'src/cli.mjs'), path.resolve('cache/src/cli.mjs'));
});

test('cached EXE files are checked, corruption recovers without touching existing files', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'bloodstained-sea-'));
  try {
    const compressed = await createPayload({ version: '0.2.0', nodeLicense: 'Test Node license' });
    const payload = decodePayload(compressed), first = prepareApplication(compressed, home);
    assert.equal(prepareApplication(compressed, home), first);
    assert.ok(verifyDirectory(first, payload.files));
    await fs.writeFile(path.join(first, 'launcher.cjs'), 'tampered');
    const repaired = prepareApplication(compressed, home);
    assert.notEqual(repaired, first);
    assert.ok(verifyDirectory(repaired, payload.files));
    assert.equal(await fs.readFile(path.join(first, 'launcher.cjs'), 'utf8'), 'tampered');
  } finally {
    const relative = path.relative(path.resolve(os.tmpdir()), path.resolve(home));
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('payload checksum failures are rejected before application execution', async () => {
  const payload = JSON.parse(gunzipSync(await createPayload({ version: '0.2.0', nodeLicense: 'Test Node license' })));
  payload.files[0].data = Buffer.from('tampered').toString('base64');
  assert.throws(() => decodePayload(gzipSync(JSON.stringify(payload))), /checksum mismatch/);
});

test('ZIP includes valid local and central records with exact executable bytes', () => {
  const text = Buffer.from('a portable application\n'), zip = createZip([['app.exe', text]]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const size = zip.readUInt32LE(18), nameLength = zip.readUInt16LE(26);
  assert.equal(zip.subarray(30, 30 + nameLength).toString(), 'app.exe');
  assert.deepEqual(inflateRawSync(zip.subarray(30 + nameLength, 30 + nameLength + size)), text);
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt32LE(zip.readUInt32LE(end + 16)), 0x02014b50);
});

test('PE signature removal clears Authenticode directory and trims trailing certificate', () => {
  const pe = Buffer.alloc(1024); pe.write('MZ'); pe.writeUInt32LE(64, 0x3c); pe.write('PE\0\0', 64); pe.writeUInt16LE(0x20b, 88);
  pe.writeUInt32LE(900, 88 + 112 + 32); pe.writeUInt32LE(124, 88 + 112 + 36);
  const stripped = removePeSignature(pe);
  assert.equal(stripped.length, 900); assert.equal(stripped.readUInt32LE(88 + 112 + 32), 0); assert.equal(stripped.readUInt32LE(88 + 112 + 36), 0);
});
