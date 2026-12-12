import test from 'node:test';
import assert from 'node:assert/strict';
import { CollectionTracker } from '../src/tracker.mjs';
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
