import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { saveFixture } from './helpers/save-fixture.mjs';
import { FileSaveProvider } from '../src/file-provider.mjs';
import { SaveEditService } from '../src/save-edit-service.mjs';
import { readBloodstainedSave } from '../src/bloodstained-save.mjs';
import { createServer } from '../src/server.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bloodstained-edit-service-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('bloodstained-edit-service-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const directory = path.join(root, 'saves'), backupDirectory = path.join(root, 'backups');
  await fs.mkdir(directory);
  const bytes = saveFixture({ items: [{ id: 'Potion', quantity: 3, setIndex: 6 }] });
  const file = path.join(directory, 'Story_Slot0.sav'); await fs.writeFile(file, bytes);
  const tracker = new EventEmitter();
  tracker.state = { source: 'game', selectedSlot: 'Story_Slot0' };
  tracker.providers = { game: new FileSaveProvider(directory), imported: new FileSaveProvider(path.join(root, 'imports')) };
  tracker.catalog = JSON.parse(await fs.readFile(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  let clock = Date.now();
  const service = new SaveEditService(tracker, { backupDirectory, now: () => clock });
  return { root, file, bytes, tracker, service, backupDirectory, advance: ms => { clock += ms; } };
}

test('preview is read-only; export backs up original bytes and returns a separately validated save', async t => {
  const f = await fixture(t);
  const options = await f.service.options();
  assert.equal(options.supported, true);
  const preview = await f.service.preview({ source: 'game', slotId: 'Story_Slot0', baseHash: options.baseHash, changes: [{ id: 'Potion', quantity: 8 }] });
  await assert.rejects(fs.stat(f.backupDirectory), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
  assert.throws(() => f.service.download(preview.token), /预览/);
  const exported = await f.service.export(preview.token);
  assert.deepEqual(await fs.readFile(exported.backupFile), f.bytes);
  const artifact = f.service.download(preview.token);
  assert.equal(readBloodstainedSave(artifact.buffer).inventory.find(item => item.id === 'Potion').quantity, 8);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
  await f.service.export(preview.token);
  assert.equal((await fs.readdir(f.backupDirectory)).length, 1);
});

test('source changes, slot switches, expired tokens and corrupted existing backups stop export', async t => {
  const f = await fixture(t), options = await f.service.options();
  const request = { source: 'game', slotId: 'Story_Slot0', baseHash: options.baseHash, changes: [{ id: 'Potion', quantity: 8 }] };
  const preview = await f.service.preview(request);
  await fs.writeFile(f.file, saveFixture({ items: [{ id: 'Potion', quantity: 4, setIndex: 6 }] }));
  await assert.rejects(f.service.preview(request), error => error.status === 409);
  await assert.rejects(f.service.export(preview.token), error => error.status === 409);
  await fs.writeFile(f.file, f.bytes);
  f.tracker.state.source = 'imported';
  await assert.rejects(f.service.export(preview.token), error => error.status === 409);
  f.tracker.state.source = 'game';
  await fs.mkdir(f.backupDirectory);
  await fs.writeFile(path.join(f.backupDirectory, `Story_Slot0-${options.baseHash}.sav`), 'corrupted');
  await assert.rejects(f.service.export(preview.token), /备份校验/);
  f.advance(11 * 60 * 1000);
  assert.throws(() => f.service.download(preview.token), error => error.status === 410);
  await assert.rejects(f.service.preview({ ...request, changes: [], path: f.file }), /请求/);
});

test('HTTP edit flow validates JSON, guards conflicts and exposes only prepared token artifacts', async t => {
  const f = await fixture(t), config = { port: 0 };
  const server = createServer(f.tracker, config, { editService: f.service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  config.port = server.address().port;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${config.port}`;
  const post = (route, value) => fetch(origin + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  const options = await (await fetch(origin + '/api/edit/options')).json();
  assert.equal((await fetch(origin + '/api/edit/preview', { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await fetch(origin + '/api/edit/options', { headers: { Origin: 'https://untrusted.example' } })).status, 403);
  const response = await post('/api/edit/preview', { source: 'game', slotId: 'Story_Slot0', baseHash: options.baseHash, changes: [{ id: 'Potion', quantity: 9 }] });
  assert.equal(response.status, 200);
  const preview = await response.json();
  assert.equal((await fetch(origin + `/api/edit/download?token=${preview.token}`)).status, 409);
  assert.equal((await post('/api/edit/export', { token: preview.token, path: 'C:/Windows' })).status, 400);
  const exported = await (await post('/api/edit/export', { token: preview.token })).json();
  const download = await fetch(origin + exported.downloadUrl);
  assert.equal(download.status, 200);
  assert.ok(download.headers.get('content-disposition').includes('Story_Slot0.sav'));
  assert.equal(readBloodstainedSave(Buffer.from(await download.arrayBuffer())).inventory.find(item => item.id === 'Potion').quantity, 9);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});

test('backend rejects editing a Zangetsu save nicknamed miriam before any backup or save is written', async t => {
  const f = await fixture(t);
  const original = saveFixture({ playerType: 'EPBGameModePlayer::Zangetsu', characterName: 'miriam' });
  await fs.writeFile(f.file, original);
  const options = await f.service.options();
  assert.equal(options.supported, false);
  assert.equal(options.entries.filter(entry => entry.editable).length, 0);
  await assert.rejects(f.service.preview({ source: 'game', slotId: 'Story_Slot0', baseHash: options.baseHash, changes: [{ id: 'Potion', quantity: 1 }] }), /仅支持 Miriam/);
  assert.deepEqual(await fs.readFile(f.file), original);
  await assert.rejects(fs.stat(f.backupDirectory), { code: 'ENOENT' });
});
