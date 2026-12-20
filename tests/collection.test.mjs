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
  assert.deepEqual(snapshot.entries.map(e=>e.id),['sold-sword']);
  assert.equal(snapshot.roleId,'zangetsu');assert.equal(snapshot.roleLabel,'Zangetsu');assert.equal(snapshot.collectionSupported,false);
  assert.equal(snapshot.entries.some(e=>e.status==='missing'),false);
  assert.equal(snapshot.diagnostics.metric,'save_records');
  assert.ok(snapshot.warnings.some(w=>w.includes('Zangetsu')));
  assert.ok(snapshot.warnings.some(w=>w.includes('不能据此推断角色可使用的全部物品')));
});

test('role identity uses the player enum; nicknames and unknown characters never imply Miriam support', () => {
  const save=input(); save.info.characterName='Zangetsu';
  const miriam=buildSnapshot(save,catalog);
  assert.equal(miriam.roleId,'miriam');assert.equal(miriam.collectionSupported,true);assert.equal(miriam.character,'Zangetsu');
  for(const [name,id] of [['Aurora','aurora'],['Bloodless','bloodless'],['UnknownHero','unknown']]){
    save.info.playerType=`EPBGameModePlayer::${name}`;save.info.characterName='Miriam';
    save.inventory.push({id:`${name}-exclusive`,quantity:1,acquired:true,evidence:['inventory-quantity']});
    const result=buildSnapshot(save,catalog);
    assert.equal(result.roleId,id);assert.equal(result.collectionSupported,false);
    assert.ok(result.entries.some(e=>e.id===`${name}-exclusive`&&e.category==='unmapped'));
    assert.equal(result.entries.some(e=>e.id==='discovered-shard'),false);
    assert.equal(result.entries.some(e=>e.id==='missing-sword'),false);
    if(id==='unknown')assert.ok(result.roleLabel.includes('EPBGameModePlayer::UnknownHero'));
  }
});

test('other-character catalogue matching preserves aliases and actual shard records only', () => {
  const save=input();save.info.playerType='EPBGameModePlayer::Bloodless';save.inventory=[];
  save.shards=[{id:'ACTUAL_SHARD',quantity:1,grade:1,acquired:true,evidence:['shard-possession']}];
  const c={entries:[{id:'CanonicalShard',aliases:['actual_shard'],name:'Shard',category:'conjure_shards',categoryLabel:'碎片'},
    {id:'discovered-shard',name:'Discovery',category:'conjure_shards'}]};
  const result=buildSnapshot(save,c);
  assert.deepEqual(result.entries.map(e=>e.id),['CanonicalShard']);
  assert.equal(result.entries[0].saveId,'ACTUAL_SHARD');assert.equal(result.entries[0].status,'obtained');
  assert.equal(result.diagnostics.unmappedIds.length,0);
});

test('opaque inventory separator values never override the actual player enum',()=>{
  for(const separator of [1,6,9]){
    const save=input();save.diagnostics.inventorySeparatorByte=separator;save.info.characterName='Zangetsu';
    const result=buildSnapshot(save,catalog);
    assert.equal(result.playerType,'EPBGameModePlayer::Miriam');assert.equal(result.roleId,'miriam');
    assert.equal(result.collectionSupported,true);assert.equal(result.entries.length,3);
  }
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
    if(snapshot.kind === 'classic2') {
      assert.equal(snapshot.entries.filter(e=>e.editKind!=='destination').length,44);
      assert.equal(snapshot.diagnostics.nativeFlagsVerified,false);
      continue;
    }
    assert.deepEqual(snapshot.diagnostics.unmappedIds,[],slot.id);
    assert.equal(snapshot.diagnostics.nativeFlagsVerified,true);
  }
});
