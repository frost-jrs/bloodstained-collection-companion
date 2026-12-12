import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot } from '../src/collection.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadConfig } from '../src/config.mjs';
import { loadCatalog } from '../src/catalog.mjs';
import { FileSaveProvider } from '../src/file-provider.mjs';
function input() {
  return { info: { playerType: 'EPBGameModePlayer::Miriam', gameMode: 'EPBGameModeType::Normal', slotName: 'Story_Slot0' },
    inventory: [{id:'sold-sword',quantity:0,acquired:true,evidence:['game-record-with-inventory-entry']}], shards: [],
    records: { totalItem: {'sold-sword':1,'discovered-shard':1} },map:{position:null},diagnostics:{} };
}
const catalog = {entries: ['sold-sword','missing-sword','discovered-shard'].map(id => ({id,name:id,category:'weapon',categoryLabel:'武器',collectionScope:'unknown'}))};
test('collection distinguishes historical possession, missing, and insufficient evidence', () => {
  const snapshot = buildSnapshot(input(),catalog);
  assert.deepEqual(snapshot.entries.map(e=>[e.id,e.status]),[['sold-sword','obtained'],['missing-sword','missing'],['discovered-shard','unknown']]);
  assert.equal(snapshot.summary[0].obtained,1);assert.equal(snapshot.summary[0].unknown,1);assert.equal(snapshot.summary[0].missing,1);
  assert.equal(snapshot.diagnostics.nativeCompletionVerified,false);
});
test('other characters do not create a misleading list of missing Miriam collectibles', () => {
  const save = input();save.info.playerType='EPBGameModePlayer::Zangetsu';
  const snapshot = buildSnapshot(save,catalog);
  assert.equal(snapshot.entries[1].status,'unknown');
  assert.ok(snapshot.warnings.some(w=>w.includes('Zangetsu')));
});
test('unmapped save IDs survive catalogue changes', () => {
  const snapshot = buildSnapshot(input(),{entries:[]});
  assert.equal(snapshot.entries[0].id,'sold-sword');assert.equal(snapshot.entries[0].category,'unmapped');
});
test('native FName casing is matched without conflating accented or unrelated IDs', () => {
  const save=input();save.inventory=[{id:'Ribbon',quantity:0,acquired:null,evidence:[]}];save.records.totalItem={ribbon:1};
  const c={entries:[{id:'ribbon',name:'缎带',category:'head_armor',categoryLabel:'头部装备'}, {id:'Ribbón',name:'different',category:'head_armor',categoryLabel:'头部装备'}]};
  const result=buildSnapshot(save,c);
  assert.equal(result.entries[0].status,'obtained');assert.equal(result.entries[0].saveId,'Ribbon');
  assert.equal(result.entries[1].status,'missing');assert.equal(result.diagnostics.unmappedIds.length,0);
});
test('local extracted catalogue preserves native flags, localization, and all three save mappings', {skip:!fs.existsSync(path.join(ROOT,'data/local-game/catalog.json'))}, async()=>{
  const config=loadConfig(), c=loadCatalog(config);
  assert.equal(c.nativeFlagsVerified,true);
  const ids=new Set();
  for(const e of c.entries){
    assert.ok(!ids.has(e.id.toLowerCase()),`duplicate native ID: ${e.id}`);ids.add(e.id.toLowerCase());
    assert.equal(typeof e.countsTowardNativeCompletion,'boolean');
    assert.equal(e.countsTowardNativeCompletion,!e.nativeFlags.NotCountAsCompleteness);
  }
  assert.equal(c.entries.find(e=>e.id.toLowerCase()==='broadsword').name,'蓝玫瑰');
  assert.equal(c.entries.find(e=>e.id.toLowerCase()==='broadsword').nameEn,'Blue Rose');
  const provider=new FileSaveProvider(config.saveDirectory);
  if(!fs.existsSync(config.saveDirectory))return;
  for(const slot of await provider.listSlots()){
    const snapshot=buildSnapshot(await provider.readSlot(slot.id),c);
    assert.deepEqual(snapshot.diagnostics.unmappedIds,[],slot.id);
    assert.equal(snapshot.diagnostics.nativeFlagsVerified,true);
  }
});
