import test from 'node:test';
import assert from 'node:assert/strict';
import { CollectionTracker } from '../src/tracker.mjs';
import { slotCharacterMetadata } from '../src/characters.mjs';
const save={info:{slotName:'Story_Slot0',playerType:'EPBGameModePlayer::Miriam',gameMode:'EPBGameModeType::Normal',characterName:'test'},inventory:[],shards:[],records:{totalItem:{}},map:{position:null},diagnostics:{}};
test('partial writes preserve the previous successful snapshot; a later retry recovers', async()=>{
  let fail=false,reads=0;
  const provider={listSlots:async()=>[{id:'Story_Slot0',size:123,modifiedAt:'2026-12-01T00:00:00Z'}],readSlot:async()=>{reads++;if(fail)throw new Error('Incomplete save');return save;}};
  const tracker=new CollectionTracker({slot:'Story_Slot0',saveDirectory:'unused',pollIntervalMs:1500},provider);
  await tracker.refresh();const previous=tracker.state.snapshot;
  fail=true;await tracker.refresh(true);assert.equal(tracker.state.snapshot,previous);assert.match(tracker.state.error,/Incomplete/);
  fail=false;await tracker.refresh();assert.equal(tracker.state.error,null);assert.equal(reads,3);
  await assert.rejects(()=>tracker.select('../other'));
});

const slot=(id,revision=0)=>({id,size:123+revision,modifiedAt:`2026-12-01T00:00:0${revision}Z`});
const roleSave=(id,role,nickname='Miriam')=>({...save,info:{...save.info,slotName:id,playerType:`EPBGameModePlayer::${role}`,characterName:nickname}});
const trackerFor=provider=>new CollectionTracker({slot:'Story_Slot0',saveDirectory:'unused',pollIntervalMs:1500},provider);
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};

test('slot metadata preserves the actual parsed level independently of the role and nickname',()=>{
  const first=roleSave('Story_Slot0','Miriam','Miriam');first.info.level=48;
  const second=roleSave('Story_Slot1','Miriam','Miriam');second.info.level=47;
  assert.equal(slotCharacterMetadata(first).level,48);
  assert.equal(slotCharacterMetadata(second).level,47);
  assert.equal(slotCharacterMetadata(first).roleLabel,'Miriam');
});

test('cached slot levels stay with their files when switching slots and imported sources',async()=>{
  let revision=0;const reads=[];
  const withLevel=(id,level)=>{const value=roleSave(id,'Miriam');value.info.level=level;return value;};
  const game={listSlots:async()=>[slot('Story_Slot0',revision),slot('Story_Slot1')],readSlot:async id=>{
    reads.push(id);return withLevel(id,id==='Story_Slot0'?48+revision:47);
  }};
  const tracker=trackerFor(game);await tracker.refresh();
  assert.deepEqual(tracker.state.slots.map(value=>value.level),[48,47]);
  assert.equal(tracker.state.snapshot.level,48);
  await tracker.refresh();assert.equal(reads.length,2,'unchanged metadata is cached without losing levels');
  await tracker.select('Story_Slot1');assert.equal(tracker.state.snapshot.level,47);
  assert.deepEqual(tracker.state.slots.map(value=>value.level),[48,47]);
  tracker.providers.imported={listSlots:async()=>[slot('Story_Slot0'),slot('Story_Slot1')],readSlot:async id=>withLevel(id,12)};
  await tracker.setSource('imported');assert.equal(tracker.state.snapshot.level,12);
  assert.deepEqual(tracker.state.slots.map(value=>value.level),[12,12]);
  await tracker.setSource('game');assert.equal(tracker.state.snapshot.level,47);
  assert.deepEqual(tracker.state.slots.map(value=>value.level),[48,47],'the imported sample cannot leak into game metadata');
  revision=1;await tracker.refresh();
  assert.deepEqual(tracker.state.slots.map(value=>value.level),[49,47],'changed file metadata refreshes an unselected slot');
  assert.equal(tracker.state.snapshot.level,47);
});

test('first refresh scans all slot identities, including unselected and unknown roles, without trusting nicknames',async()=>{
  const roles=['Miriam','Zangetsu','Aurora','Bloodless','Alfred'];const reads=[];
  const provider={listSlots:async()=>roles.map((_,i)=>slot(`Story_Slot${i}`)),readSlot:async id=>{reads.push(id);return roleSave(id,roles[Number(id.slice(10))],'Zangetsu');}};
  const tracker=trackerFor(provider);await tracker.refresh();
  assert.equal(reads.length,5);assert.deepEqual(tracker.state.slots.map(s=>s.roleId),['miriam','zangetsu','aurora','bloodless','unknown']);
  assert.deepEqual(tracker.state.slots.slice(0,4).map(s=>s.roleLabel),roles.slice(0,4));
  assert.ok(tracker.state.slots[4].roleLabel.includes('EPBGameModePlayer::Alfred'));
  assert.equal(tracker.state.slots[0].collectionSupported,true);assert.equal(tracker.state.slots[1].collectionSupported,false);
  assert.equal(tracker.state.snapshot.roleId,'miriam');assert.equal(tracker.state.snapshot.character,'Zangetsu');
  await tracker.refresh();assert.equal(reads.length,5,'unchanged fingerprints reuse role metadata');
});

test('a contradictory marker cannot label a fallback Miriam enum as a supported Miriam slot',async()=>{
  const provider={listSlots:async()=>[slot('Story_Slot0')],readSlot:async id=>({...roleSave(id,'Miriam','Zangetsu'),diagnostics:{characterMarker:6}})};
  const tracker=trackerFor(provider);await tracker.refresh();
  assert.equal(tracker.state.slots[0].roleId,'unknown');assert.equal(tracker.state.slots[0].collectionSupported,false);
  assert.match(tracker.state.slots[0].roleLabel,/角色标记 6/);assert.equal(tracker.state.snapshot.roleId,'unknown');
});

test('a broken unselected slot has its own metadata error and does not hide good roles',async()=>{
  let broken=true;
  const provider={listSlots:async()=>[slot('Story_Slot0'),slot('Story_Slot1'),slot('Story_Slot2')],readSlot:async id=>{
    if(id==='Story_Slot1'&&broken)throw new Error('Damaged slot');return roleSave(id,id==='Story_Slot0'?'Miriam':'Aurora');}};
  const tracker=trackerFor(provider);await tracker.refresh();
  assert.equal(tracker.state.error,null);assert.equal(tracker.state.slots[1].roleId,'unknown');
  assert.match(tracker.state.slots[1].metadataError,/Damaged/);assert.equal(tracker.state.slots[2].roleLabel,'Aurora');
  broken=false;await tracker.refresh();assert.equal(tracker.state.slots[1].metadataError,null);assert.equal(tracker.state.slots[1].roleId,'aurora');
});

test('size and modification changes invalidate unselected metadata, and source keys isolate identical slot names',async()=>{
  let revision=0;const reads=[];
  const game={listSlots:async()=>[slot('Story_Slot0'),slot('Story_Slot1',revision)],readSlot:async id=>{reads.push(id);return roleSave(id,id==='Story_Slot0'?'Miriam':revision?'Aurora':'Zangetsu');}};
  const tracker=trackerFor(game);await tracker.refresh();assert.equal(reads.length,2);
  revision=1;await tracker.refresh();assert.equal(reads.length,3);assert.equal(tracker.state.slots[1].roleId,'aurora');
  tracker.providers.imported={listSlots:async()=>[slot('Story_Slot0'),slot('Story_Slot1',1)],readSlot:async id=>roleSave(id,'Bloodless')};
  await tracker.setSource('imported');assert.deepEqual(tracker.state.slots.map(s=>s.roleId),['bloodless','bloodless']);
  await tracker.setSource('game');assert.deepEqual(tracker.state.slots.map(s=>s.roleId),['miriam','aurora']);
});

test('source switches during metadata reads cannot publish the old role into the new source',async()=>{
  const entered=defer(),release=defer();let first=true;
  const game={listSlots:async()=>[slot('Story_Slot0')],readSlot:async id=>{if(first){first=false;entered.resolve();await release.promise;}return roleSave(id,'Miriam');}};
  const tracker=trackerFor(game);tracker.providers.imported={listSlots:async()=>[slot('Story_Slot0')],readSlot:async id=>roleSave(id,'Aurora')};
  const updates=[];tracker.on('update',state=>updates.push({source:state.source,role:state.snapshot?.roleId}));
  const old=tracker.refresh();await entered.promise;const switched=tracker.setSource('imported');release.resolve();await Promise.all([old,switched]);
  assert.equal(tracker.state.source,'imported');assert.equal(tracker.state.snapshot.roleId,'aurora');
  assert.deepEqual(updates,[{source:'imported',role:'aurora'}]);
});

test('changing the selection during a pending poll never publishes the previously selected snapshot',async()=>{
  let block=false;const entered=defer(),release=defer();
  const provider={listSlots:async()=>[slot('Story_Slot0'),slot('Story_Slot1')],readSlot:async id=>{
    if(block&&id==='Story_Slot0'){block=false;entered.resolve();await release.promise;}return roleSave(id,id==='Story_Slot0'?'Miriam':'Zangetsu');}};
  const tracker=trackerFor(provider);await tracker.refresh();const updates=[];tracker.on('update',s=>updates.push(s.snapshot?.roleId));
  block=true;const pending=tracker.refresh(true);await entered.promise;const selected=tracker.select('Story_Slot1');release.resolve();await Promise.all([pending,selected]);
  assert.equal(tracker.state.selectedSlot,'Story_Slot1');assert.equal(tracker.state.snapshot.roleId,'zangetsu');assert.deepEqual(updates,['zangetsu']);
});
