import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { importSave, MAX_IMPORT_BYTES } from '../src/imported-saves.mjs';
import { CollectionTracker } from '../src/tracker.mjs';
import { createServer } from '../src/server.mjs';
import { saveFixture } from './helpers/save-fixture.mjs';
async function temporary(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'bloodstained-import-'));
  t.after(async()=>{const rel=path.relative(path.resolve(os.tmpdir()),root);assert.ok(rel&&!rel.startsWith('..')&&!path.isAbsolute(rel));await fs.rm(root,{recursive:true,force:true});});
  return root;
}
test('imports validate content before writing and use the serialized slot, not the external file name',async t=>{
  const root=await temporary(t),source=saveFixture(),before=Buffer.from(source),directory=path.join(root,'imports');
  const imported=await importSave(source,'..\\renamed-backup.sav',directory);
  assert.equal(imported.slotId,'Story_Slot0');assert.equal(imported.originalName,'renamed-backup.sav');
  assert.deepEqual(await fs.readFile(path.join(directory,'Story_Slot0.sav')),source);assert.deepEqual(source,before);
  // Reopening a newer copy of the same slot must work on Windows as well.
  await importSave(source,'another-backup.sav',directory);
  await assert.rejects(()=>importSave(source.subarray(0,40),'bad.sav',directory),/无法识别/);
  await assert.rejects(()=>importSave(saveFixture({slotName:'..\\escape'}),'bad.sav',directory),/不是受支持/);
  await assert.rejects(()=>importSave(source,'not-a-save.txt',directory),/\.sav/);
  await assert.rejects(()=>importSave(Buffer.alloc(MAX_IMPORT_BYTES+1),'huge.sav',directory),/32 MB/);
  assert.deepEqual(await fs.readFile(path.join(directory,'Story_Slot0.sav')),before);
  assert.deepEqual(await fs.readdir(directory),['Story_Slot0.sav']);
});
test('save-only HTTP workflow imports, exports, switches sources and resumes imported copies',async t=>{
  const root=await temporary(t),settings={saveDirectory:path.join(root,'not-installed'),importDirectory:path.join(root,'imports'),slot:'Story_Slot0',pollIntervalMs:1500,useLocalCatalog:false};
  const tracker=new CollectionTracker(settings);await tracker.refresh();
  const config={port:18768},server=createServer(tracker,config);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  config.port=server.address().port;const url=`http://127.0.0.1:${config.port}`;
  t.after(async()=>{tracker.stop();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});});
  const bytes=saveFixture();
  const response=await fetch(`${url}/api/import?name=personal-backup.sav`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:bytes});
  assert.equal(response.status,200);const status=await response.json();assert.equal(status.source,'imported');assert.equal(status.selectedSlot,'Story_Slot0');assert.equal(status.error,null);
  assert.ok(status.snapshot.entries.some(e=>e.id==='SoldWeapon'&&e.status==='obtained'));assert.equal(status.snapshot.diagnostics.nativeFlagsVerified,false);
  assert.equal((await fetch(`${url}/api/export?format=csv`)).status,200);
  const second=await fetch(`${url}/api/import?name=slot-two-backup.sav`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:saveFixture({slotName:'Story_Slot1'})});
  assert.equal(second.status,200);const selected=await second.json();assert.equal(selected.selectedSlot,'Story_Slot1');assert.equal(selected.snapshot.slotId,'Story_Slot1');
  assert.equal((await fetch(`${url}/api/import?name=bad.sav`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:Buffer.alloc(64)})).status,400);
  assert.equal((await fetch(`${url}/api/import?name=bad.sav`,{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/octet-stream'},body:bytes})).status,403);
  assert.deepEqual(await fs.readFile(path.join(settings.importDirectory,'Story_Slot0.sav')),bytes);
  const changed=await fetch(`${url}/api/source`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'game'})});assert.equal(changed.status,200);assert.equal((await changed.json()).source,'game');
  assert.equal((await fetch(`${url}/api/source`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'../other'})})).status,400);
  const resumed=new CollectionTracker(settings);await resumed.start();try{assert.equal(resumed.state.source,'imported');assert.equal(resumed.state.error,null);}finally{resumed.stop();}
});
