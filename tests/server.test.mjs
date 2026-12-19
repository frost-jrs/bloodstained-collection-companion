import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer, snapshotCsv } from '../src/server.mjs';
import { FileSaveProvider } from '../src/file-provider.mjs';
test('slot paths cannot escape the save directory',()=>{
  const provider = new FileSaveProvider('C:/saves');
  for (const value of ['../System_Slot','..\\Story_Slot0','Story_Slot0.sav','Classic_Slot0','Classic2_Slot0/extra','Story_Slot0/extra',null]) assert.throws(()=>provider.fileFor(value));
  assert.ok(provider.fileFor('Classic2_Slot0').endsWith('Classic2_Slot0.sav'));
});
test('CSV protects spreadsheet formulas and properly quotes Unicode text',()=>{
  const csv=snapshotCsv({entries:[{id:'=cmd()',name:'中文,"名称"'}]});
  assert.ok(csv.includes('"\'=cmd()"'));assert.ok(csv.includes('"中文,""名称"""'));assert.equal(csv[0],'\ufeff');
});
test('local HTTP API serves real contract and rejects foreign origins and unknown routes',async()=>{
  const tracker = new EventEmitter();
  tracker.state={selectedSlot:'Story_Slot0',snapshot:{slotId:'Story_Slot0',entries:[]},error:null};
  tracker.refresh=async()=>tracker.state;tracker.snapshotFor=async()=>tracker.state.snapshot;
  const config={port:18768};const server=createServer(tracker,config);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  config.port=server.address().port;const url=`http://127.0.0.1:${config.port}`;
  try{
    assert.equal((await (await fetch(`${url}/api/status`)).json()).selectedSlot,'Story_Slot0');
    assert.equal((await fetch(`${url}/api/status`,{headers:{Origin:'https://untrusted.example'}})).status,403);
    assert.equal((await fetch(`${url}/api/select`,{method:'POST',body:'{}'})).status,415);
    assert.equal((await fetch(`${url}/api/export?format=invalid`)).status,400);
    assert.equal((await fetch(`${url}/api/file?path=C:/Windows`)).status,404);
    const csv=await fetch(`${url}/api/export?format=csv`);assert.equal(csv.status,200);assert.ok(csv.headers.get('content-disposition').includes('Story_Slot0'));
    const html=await fetch(url);assert.equal(html.status,200);assert.ok((await html.text()).includes('收藏'));
  }finally{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
});
