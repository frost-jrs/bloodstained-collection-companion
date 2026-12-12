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
  const service = new SaveEditService(tracker, { backupDirectory, now: () => clock, gameProcesses: async () => [] });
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

async function prepare(f, quantity = 8) {
  const options = await f.service.options();
  return f.service.preview({ source: f.tracker.state.source, slotId: 'Story_Slot0', baseHash: options.baseHash, changes: [{ id: 'Potion', quantity }] });
}

test('direct save replaces the selected file, keeps verified original backup and is idempotent', async t => {
  const f = await fixture(t), preview = await prepare(f);
  assert.equal(preview.directSave.filePath, f.file);
  const result = await f.service.save(preview.token);
  assert.equal(result.saved, true);
  assert.equal(result.filePath, f.file);
  assert.deepEqual(await fs.readFile(result.backupFile), f.bytes);
  assert.equal(readBloodstainedSave(await fs.readFile(f.file)).inventory.find(item => item.id === 'Potion').quantity, 8);
  assert.deepEqual(await f.service.save(preview.token), result);
  assert.notEqual((await f.service.options()).baseHash, preview.baseHash);
  assert.deepEqual(await fs.readdir(path.dirname(f.file)), ['Story_Slot0.sav']);
});

test('running game, unavailable process query and last-moment source changes stop direct save', async t => {
  const f = await fixture(t), preview = await prepare(f);
  f.service.gameProcesses = async () => ['BloodstainedRotN-Win64-Shipping.exe'];
  await assert.rejects(f.service.save(preview.token), /仍在运行/);
  await assert.rejects(fs.stat(f.backupDirectory), { code: 'ENOENT' });
  f.service.gameProcesses = async () => { throw new Error('query failed'); };
  await assert.rejects(f.service.save(preview.token), /无法检查/);
  let checks = 0;
  const newer = saveFixture({ items: [{ id: 'Potion', quantity: 5, setIndex: 6 }] });
  f.service.gameProcesses = async () => { if (++checks === 2) await fs.writeFile(f.file, newer); return []; };
  await assert.rejects(f.service.save(preview.token), error => error.status === 409);
  assert.deepEqual(await fs.readFile(f.file), newer);
  assert.deepEqual(await fs.readdir(path.dirname(f.file)), ['Story_Slot0.sav']);
});

test('corrupt backup and linked target never overwrite the selected file', async t => {
  const f = await fixture(t), preview = await prepare(f);
  await fs.mkdir(f.backupDirectory);
  await fs.writeFile(path.join(f.backupDirectory, `Story_Slot0-${preview.baseHash}.sav`), 'bad backup');
  await assert.rejects(f.service.save(preview.token), /备份校验/);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
  const link = path.join(f.root, 'linked.sav'); await fs.link(f.file, link);
  await assert.rejects(f.service.save(preview.token), /硬链接/);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});

test('native-selected original can be saved; web upload copy cannot target an arbitrary path', async t => {
  const f = await fixture(t), directory = f.tracker.providers.imported.directory;
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'Story_Slot0.sav'), f.bytes);
  f.tracker.state.source = 'imported';
  let preview = await prepare(f);
  assert.equal(preview.directSave.supported, false);
  await assert.rejects(f.service.save(preview.token), /网页版上传/);
  f.tracker.providers.imported.selectExternalFile('Story_Slot0', f.file);
  preview = await prepare(f);
  const result = await f.service.save(preview.token);
  assert.equal(result.filePath, f.file);
  assert.deepEqual(await fs.readFile(path.join(directory, 'Story_Slot0.sav')), await fs.readFile(f.file));
  assert.deepEqual(await fs.readFile(result.backupFile), f.bytes);
});

test('HTTP direct-save endpoint accepts only a token and writes only the preselected source', async t => {
  const f = await fixture(t), config = { port: 0 };
  const server = createServer(f.tracker, config, { editService: f.service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); config.port = server.address().port;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${config.port}`;
  const post = value => fetch(origin + '/api/edit/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  const preview = await prepare(f);
  assert.equal((await post({ token: preview.token, path: f.file })).status, 400);
  const response = await post({ token: preview.token });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).saved, true);
  assert.equal(readBloodstainedSave(await fs.readFile(f.file)).inventory.find(item => item.id === 'Potion').quantity, 8);
});

test('native picker trusts only returned selection; later browser upload clears its write target', async t => {
  const f = await fixture(t), config = { port: 0 };
  let selections = 0;
  f.tracker.importDirectory = f.tracker.providers.imported.directory;
  f.tracker.setSource = async (source, slotId) => { Object.assign(f.tracker.state, { source, selectedSlot: slotId }); return f.tracker.state; };
  const server = createServer(f.tracker, config, { editService: f.service, selectSaveFile: async () => { selections++; return { filePath: f.file, bytes: await fs.readFile(f.file) }; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); config.port = server.address().port;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${config.port}`;
  const select = value => fetch(origin + '/api/import/select', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  assert.equal((await (await fetch(origin + '/api/features')).json()).nativeSavePicker, true);
  assert.equal((await select({ path: f.file })).status, 400);
  assert.equal(selections, 0);
  assert.equal((await select({})).status, 200);
  assert.equal((await f.service.options()).directSave.filePath, f.file);
  await fetch(origin + '/api/import?name=backup.sav', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f.bytes });
  assert.equal((await f.service.options()).directSave.supported, false);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});
