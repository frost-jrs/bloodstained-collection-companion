import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { prepareCatalog, diagnose, gamePakSignature } from '../src/setup.mjs';

async function fixture(t) {
  const parent = path.resolve(os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'bloodstained-portable-'));
  t.after(async () => {
    const relative = path.relative(parent, root);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    await fs.rm(root, { recursive: true, force: true });
  });
  const defaults = { gameDirectory: null, saveDirectory: '%LOCALAPPDATA%/BloodstainedRotN/Saved/SaveGames', slot: 'Story_Slot0', port: 18766, pollIntervalMs: 1500, autoImport: true };
  await fs.writeFile(path.join(root, 'config.example.json'), JSON.stringify(defaults));
  const env = { LOCALAPPDATA: path.join(root, 'user-data') };
  return { root, env, config: loadConfig({}, { root, env }) };
}
async function fakeGame(root) {
  const game = path.join(root, 'Library with spaces', '游戏目录');
  const paks = path.join(game, 'BloodstainedRotN', 'Content', 'Paks');
  await fs.mkdir(paks, { recursive: true });
  await fs.writeFile(path.join(paks, 'pakchunk0-WindowsNoEditor.pak'), 'fixture');
  return game;
}
const discovered = gameDirectory => async () => ({ gameDirectory, source: 'test-steam-library', warnings: [], candidates: [] });
const noLog = () => {};

test('config resolves relative paths from the checkout and honors CLI > environment > local config', async t => {
  const {root,env}=await fixture(t);
  await fs.writeFile(path.join(root,'config.json'),'\ufeff'+JSON.stringify({gameDirectory:'./local-game',saveDirectory:'./saves',port:18767}));
  const local=loadConfig({}, {root,env});assert.equal(local.gameDirectory,path.join(root,'local-game'));assert.equal(local.saveDirectory,path.join(root,'saves'));
  const environment=loadConfig({}, {root,env:{...env,BLOODSTAINED_GAME_DIR:'./env-game'}});assert.equal(environment.gameDirectory,path.join(root,'env-game'));
  const cli=loadConfig({gameDirectory:'./chosen-game'}, {root,env:{...env,BLOODSTAINED_GAME_DIR:'./env-game'}});assert.equal(cli.gameDirectory,path.join(root,'chosen-game'));
  assert.equal(cli.port,18767);assert.equal(cli.gameDirectorySource,'command-line');
  assert.equal(loadConfig({gameDirectory:null},{root,env}).gameDirectory,null);
});
test('save directory source compares resolved paths so an explicit default is still the default source',async t=>{
  const {root,env,config}=await fixture(t);
  assert.equal(config.saveDirectorySource,'default');
  await fs.writeFile(path.join(root,'config.json'),JSON.stringify({saveDirectory:'%LOCALAPPDATA%/BloodstainedRotN/Saved/SaveGames'}));
  assert.equal(loadConfig({}, {root,env}).saveDirectorySource,'default');
  await fs.writeFile(path.join(root,'config.json'),JSON.stringify({saveDirectory:config.saveDirectory}));
  assert.equal(loadConfig({}, {root,env}).saveDirectorySource,'default','the resolved default remains the default even when explicitly configured');
  const custom=path.join(root,'isolated-preview-saves');
  await fs.writeFile(path.join(root,'config.json'),JSON.stringify({saveDirectory:custom}));
  assert.equal(loadConfig({}, {root,env}).saveDirectorySource,'configured');
  assert.equal(loadConfig({saveDirectory:config.saveDirectory}, {root,env}).saveDirectorySource,'default');
  assert.equal(loadConfig({saveDirectory:custom}, {root,env}).saveDirectorySource,'configured');
});
test('fresh checkout imports automatically, reuses matching data, and preserves manual config options', async t => {
  const {root,config}=await fixture(t),game=await fakeGame(root);let imports=0;
  const extractor=async(g,{outputDirectory,pakSignature})=>{
    imports++;assert.equal(g,game);await fs.mkdir(outputDirectory,{recursive:true});
    const catalogue={nativeFlagsVerified:true,editRulesVersion:1,source:{game:g,paks:pakSignature},entries:[{id:'test'}],nativeCounts:{localized:1}};
    await fs.writeFile(path.join(outputDirectory,'catalog.json'),JSON.stringify(catalogue));return catalogue;
  };
  const options={root,discover:discovered(game),extractor,log:noLog};
  assert.equal((await prepareCatalog(config,options)).status,'imported');
  assert.equal((await prepareCatalog(config,options)).status,'ready');assert.equal(imports,1);
  await fs.writeFile(path.join(root,'config.json'),JSON.stringify({port:18770,slot:'Story_Slot2'}));
  await prepareCatalog({...config,gameDirectory:game},{...options,force:true,persistGameDirectory:true});
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,'config.json'),'utf8')),{port:18770,slot:'Story_Slot2',gameDirectory:game});
});
test('changed PAKs invalidate the cached directory and a failed import keeps the last complete catalogue', async t => {
  const {root,config}=await fixture(t),game=await fakeGame(root),out=path.join(root,'data/local-game');
  await fs.mkdir(out,{recursive:true});const before=JSON.stringify({nativeFlagsVerified:true,source:{game,paks:await gamePakSignature(game)},entries:[{id:'old'}]});
  await fs.writeFile(path.join(out,'catalog.json'),before);
  await fs.appendFile(path.join(game,'BloodstainedRotN/Content/Paks/pakchunk0-WindowsNoEditor.pak'),'changed');
  await assert.rejects(()=>prepareCatalog(config,{root,discover:discovered(game),extractor:async()=>{throw new Error('Unsupported PAK version');},log:noLog}),/Unsupported PAK version/);
  assert.equal(await fs.readFile(path.join(out,'catalog.json'),'utf8'),before);
});
test('bad explicit path does not silently switch installations or save a broken config', async t => {
  const {root,config}=await fixture(t);
  await assert.rejects(()=>prepareCatalog({...config,gameDirectory:path.join(root,'not-a-game')},{root,persistGameDirectory:true,discover:async()=>{throw new Error('must not discover');},log:noLog}),/不是有效/);
  await assert.rejects(()=>fs.stat(path.join(root,'config.json')),{code:'ENOENT'});
});
test('doctor reports a missing game and saves without generating files', async t => {
  const {root,config}=await fixture(t);
  const report=await diagnose(config,{root,discover:discovered(null)});
  assert.equal(report.game.gameDirectory,null);assert.equal(report.catalog.kind,'open-source-fallback');assert.ok(report.saves.error);
  await assert.rejects(()=>fs.stat(path.join(root,'data')),{code:'ENOENT'});
  await assert.rejects(()=>fs.stat(path.join(root,'config.json')),{code:'ENOENT'});
});
