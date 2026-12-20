import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { classic2Fixture } from './helpers/classic2-fixture.mjs';
import { saveFixture } from './helpers/save-fixture.mjs';
import { parseGvas, propertyLayout } from '../src/gvas.mjs';
import { readBloodstainedSave } from '../src/bloodstained-save.mjs';
import { buildEditedSave, getEditCapabilities } from '../src/save-editor.mjs';
import { buildSnapshot } from '../src/collection.mjs';
import { CollectionTracker } from '../src/tracker.mjs';
import { SaveEditService } from '../src/save-edit-service.mjs';
import { importSave } from '../src/imported-saves.mjs';
import { createServer } from '../src/server.mjs';

test('Classic II reads seven consumables and edits only their bytes plus checksum', () => {
  for (const encoded of [true,false]) for (const checksum of [true,false]) {
    const input=classic2Fixture({encoded,checksum}), before=Buffer.from(input);
    const save=readBloodstainedSave(input), snapshot=buildSnapshot(save,{});
    assert.equal(snapshot.kind,'classic2'); assert.equal(snapshot.entries.length,44);
    assert.deepEqual(snapshot.entries.slice(0,7).map(e=>e.name),['药剂','乙醚','符咒','消耗品 4（名称待确认）','掠夺指环','荷鲁斯之眼','传送石']);
    assert.equal(snapshot.collectionSupported,false);
    assert.equal(getEditCapabilities(save).entries[0].maxQuantity,99);
    const result=buildEditedSave(input,save.inventory.slice(0,7).map(item=>({id:item.id,quantity:99})));
    assert.deepEqual(readBloodstainedSave(result.buffer).consumableCounts,Array(7).fill(99));
    assert.deepEqual(input,before);
    const a=parseGvas(input),b=parseGvas(result.buffer),tag=propertyLayout(a.properties.Info).get('ConsumableCounts');
    const restored=Buffer.from(b.document.buffer);
    a.document.buffer.copy(restored,tag.valueStart+4,tag.valueStart+4,tag.valueStart+32);
    assert.deepEqual(restored.subarray(0,a.document.propertiesEnd),a.document.buffer.subarray(0,a.document.propertiesEnd));
    if(checksum) assert.deepEqual(createHash('md5').update(result.buffer.subarray(0,-16)).digest(),result.buffer.subarray(-16));
    const zero=buildEditedSave(result.buffer,[{id:'Classic2Consumable1',quantity:0}]);
    assert.equal(readBloodstainedSave(zero.buffer).consumableCounts[0],0);
    assert.deepEqual(buildEditedSave(input,[{id:'Classic2Consumable1',quantity:1}]).buffer,input);
  }
});
test('Classic II rejects invalid quantities, identities, schema and checksum', () => {
  const input=classic2Fixture();
  for(const quantity of [-1,100,1.5,'99',NaN]) assert.throws(()=>buildEditedSave(input,[{id:'Classic2Consumable1',quantity}]),/0–99/);
  assert.throws(()=>buildEditedSave(input,[{id:'Potion',quantity:9}]),/未知/);
  assert.throws(()=>buildEditedSave(input,[{id:'Classic2Consumable1',quantity:9},{id:'Classic2Consumable1',quantity:8}]),/重复/);
  assert.throws(()=>buildEditedSave(input,[{id:'Classic2Consumable1',quantity:9,unlock:true}]),/只能/);
  assert.throws(()=>readBloodstainedSave(classic2Fixture({counts:[1,2]})),/结构/);
  assert.throws(()=>readBloodstainedSave(classic2Fixture({slotName:'Story_Slot0'})),/无效/);
  assert.throws(()=>buildEditedSave(classic2Fixture({version:123}),[{id:'Classic2Consumable1',quantity:9}]),/版本/);
  const bad=Buffer.from(input);bad[bad.length-1]^=1;
  assert.throws(()=>buildEditedSave(bad,[{id:'Classic2Consumable1',quantity:9}]),/MD5/);
});
test('Classic II integrates discovery, HTTP preview, export, direct save, conflicts and imports', async t => {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'bloodstained-classic2-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const bytes=classic2Fixture(),file=path.join(directory,'Classic2_Slot0.sav');
  await fs.writeFile(file,bytes);await fs.writeFile(path.join(directory,'Story_Slot0.sav'),saveFixture());
  const tracker=new CollectionTracker({saveDirectory:directory,importDirectory:path.join(directory,'imports'),slot:'Classic2_Slot0',pollIntervalMs:1500,useLocalCatalog:false});
  const state=await tracker.refresh(true);
  assert.equal(state.error,null);assert.equal(state.slots.length,2);assert.equal(state.slots.find(s=>s.id==='Classic2_Slot0').roleId,'dominique');
  assert.equal(state.snapshot.entries.length,44);
  const service=new SaveEditService(tracker,{gameProcesses:async()=>[]}), server=createServer(tracker,tracker.config,{editService:service});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{service.close();server.closeAllConnections();server.close();});
  tracker.config.port=server.address().port;
  const url='http://127.0.0.1:'+server.address().port;
  const options=await (await fetch(url+'/api/edit/options')).json();assert.equal(options.supported,true);
  const response=await fetch(url+'/api/edit/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'game',slotId:'Classic2_Slot0',baseHash:options.baseHash,changes:[{id:'Classic2Consumable1',quantity:99},{id:'Classic2Coins',quantity:50000},{id:'Classic2Remnants',quantity:1000},{id:'Classic2Page1',unlock:true},{id:'Classic2Attack1',unlock:true}]})});
  assert.equal(response.status,200);const preview=await response.json();
  await service.export(preview.token);
  assert.equal(readBloodstainedSave(service.download(preview.token).buffer).consumableCounts[0],99);
  assert.deepEqual(await fs.readFile(file),bytes);
  await service.save(preview.token);assert.equal(readBloodstainedSave(await fs.readFile(file)).consumableCounts[0],99);
  const saved=readBloodstainedSave(await fs.readFile(file));
  assert.equal(saved.info.raw.Coins,50000);assert.equal(saved.info.raw.Remnants,1000);
  assert.equal(saved.info.raw.TotalCoins,110);assert.equal(saved.info.raw.TotalRemnants,121);
  assert.equal(saved.info.raw.HasLogaethPage[0],true);assert.equal(saved.info.raw.OwnedAttackShards[0],true);
  assert.deepEqual((await fs.readdir(directory)).sort(),['Classic2_Slot0.sav','Story_Slot0.sav']);
  const next=await service.options();
  const stale=await service.preview({source:'game',slotId:'Classic2_Slot0',baseHash:next.baseHash,changes:[{id:'Classic2Consumable2',quantity:99}]});
  await fs.writeFile(file,bytes);await assert.rejects(service.save(stale.token),/改变/);
  const imported=await importSave(bytes,'classic-backup.sav',tracker.importDirectory);assert.equal(imported.slotId,'Classic2_Slot0');
  await tracker.setSource('imported','Classic2_Slot0');assert.equal((await service.options()).directSave.supported,false);
  const provider=tracker.providers.imported;provider.selectExternalFile('Classic2_Slot0',file);assert.equal((await service.options()).directSave.supported,true);
});

test('Classic II resources update current balances while retaining lifetime records and other properties', () => {
  for(const encoded of [true,false]) for(const present of [true,false]) {
    const input=classic2Fixture({encoded,...(present?{coins:17,remnants:121}:{})});
    const before=Buffer.from(input), requests=[{id:'Classic2Coins',quantity:999999},{id:'Classic2Remnants',quantity:888888},{id:'Classic2Consumable3',quantity:77}];
    const result=buildEditedSave(input,requests), original=parseGvas(input).properties, edited=parseGvas(result.buffer).properties;
    const expected=structuredClone(original);
    expected.Info.Coins=999999;expected.Info.Remnants=888888;expected.Info.ConsumableCounts[2]=77;
    assert.deepEqual(JSON.parse(JSON.stringify(edited)),expected);
    assert.deepEqual(input,before);
    assert.equal(edited.Info.TotalCoins,110);assert.equal(edited.Info.TotalRemnants,121);
    const zero=buildEditedSave(result.buffer,[{id:'Classic2Coins',quantity:0},{id:'Classic2Remnants',quantity:0}]);
    assert.equal(readBloodstainedSave(zero.buffer).inventory.find(i=>i.id==='Classic2Coins').quantity,0);
    assert.equal(readBloodstainedSave(zero.buffer).inventory.find(i=>i.id==='Classic2Remnants').quantity,0);
    assert.deepEqual(createHash('md5').update(result.buffer.subarray(0,-16)).digest(),result.buffer.subarray(-16));
  }
  for(const id of ['Classic2Coins','Classic2Remnants']) for(const quantity of [-1,1000000,0.5,'9']) {
    assert.throws(()=>buildEditedSave(classic2Fixture(),[{id,quantity}]),/0–999999/);
  }
});

test('Classic II pages and all shard groups unlock independently without changing equipment or progress', () => {
  for (const encoded of [true,false]) for (const checksum of [true,false]) {
    const input=classic2Fixture({encoded,checksum}),before=Buffer.from(input),save=readBloodstainedSave(input);
    const caps=getEditCapabilities(save),targets=caps.entries.filter(e=>e.editKind==='unlock');
    assert.equal(targets.length,35);assert.equal(targets.filter(e=>e.currentUnlocked).length,2);
    const result=buildEditedSave(input,[...targets.map(e=>({id:e.id,unlock:true})),{id:'Classic2Coins',quantity:1000},{id:'Classic2Consumable1',quantity:99}]);
    const expected=JSON.parse(JSON.stringify(parseGvas(input).properties));
    for(const [field,n] of [['HasLogaethPage',16],['OwnedAttackShards',9],['OwnedPassiveShards',3],['OwnedAbilityShards',7]])expected.Info[field]=Array(n).fill(true);
    expected.Info.Coins=1000;expected.Info.ConsumableCounts[0]=99;
    assert.deepEqual(JSON.parse(JSON.stringify(parseGvas(result.buffer).properties)),expected);
    assert.deepEqual(input,before);assert.equal(result.changes.filter(e=>e.editKind==='unlock').length,33);
    assert.deepEqual(buildEditedSave(result.buffer,targets.map(e=>({id:e.id,unlock:true}))).buffer,result.buffer);
    const pages=buildSnapshot(readBloodstainedSave(result.buffer),{}).summary.find(g=>g.category==='classic2_pages');
    assert.equal(pages.obtained,16);assert.equal(pages.total,16);
    if(checksum)assert.deepEqual(createHash('md5').update(result.buffer.subarray(0,-16)).digest(),result.buffer.subarray(-16));
  }
  const input=classic2Fixture();
  for(const request of [{id:'Classic2Page1',quantity:1},{id:'Classic2Page1',unlock:false},{id:'Classic2Attack1',unlock:true,quantity:1}])assert.throws(()=>buildEditedSave(input,[request]),/只支持/);
  assert.throws(()=>buildEditedSave(input,[{id:'Classic2Page17',unlock:true}]),/未知/);
  assert.throws(()=>buildEditedSave(input,[{id:'Classic2Page1',unlock:true},{id:'Classic2Page1',unlock:true}]),/重复/);
  assert.throws(()=>readBloodstainedSave(classic2Fixture({pages:[true]})),/解锁结构/);
  const missing=classic2Fixture({pages:null});
  assert.equal(getEditCapabilities(readBloodstainedSave(missing)).entries.filter(e=>e.id.startsWith('Classic2Page')).length,0);
  assert.throws(()=>buildEditedSave(missing,[{id:'Classic2Page1',unlock:true}]),/未知/);
});

test('Classic II destination edits preserve unrelated state across growing and shrinking names', () => {
  const start='Levels/Region_1/Town01/Classic2_Region1_Town01',target='Levels/Region_10/DungeonEntrance_Final/Classic2_Region10_DungeonEntranceFinal';
  for(const encoded of [true,false])for(const checksum of [true,false]){
    const input=classic2Fixture({encoded,checksum,stageName:start,history:[start,target,'Levels/Cinematics/Intro/Classic2_Intro_Cinematic']});
    const option=getEditCapabilities(readBloodstainedSave(input)).entries.find(e=>e.editKind==='destination');
    assert.deepEqual(option.choices.map(c=>c.value),[start,target]);
    const result=buildEditedSave(input,[{id:'Classic2Destination',destination:target},{id:'Classic2Coins',quantity:900},{id:'Classic2Page1',unlock:true}]);
    const expected=JSON.parse(JSON.stringify(parseGvas(input).properties));
    expected.Info.StageName=target;expected.Info.Coins=900;expected.Info.HasLogaethPage[0]=true;
    assert.deepEqual(JSON.parse(JSON.stringify(parseGvas(result.buffer).properties)),expected);
    assert.equal(buildSnapshot(readBloodstainedSave(result.buffer),{}).roomId,target);
    const back=buildEditedSave(result.buffer,[{id:'Classic2Destination',destination:start}]);
    assert.equal(readBloodstainedSave(back.buffer).info.roomId,start);
    if(checksum)assert.deepEqual(createHash('md5').update(back.buffer.subarray(0,-16)).digest(),back.buffer.subarray(-16));
    for(const destination of ['../System_Slot','Levels/Region_2/Map03/Classic2_Region2_Map03','Levels/Cinematics/Intro/Classic2_Intro_Cinematic'])assert.throws(()=>buildEditedSave(input,[{id:'Classic2Destination',destination}]),/只能选择/);
    assert.throws(()=>buildEditedSave(input,[{id:'Classic2Destination',destination:target,quantity:1}]),/只能选择/);
    assert.deepEqual(buildEditedSave(input,[{id:'Classic2Destination',destination:start}]).buffer,input);
  }
});
