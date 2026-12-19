import { createHash } from 'node:crypto';
import { saveFixture, i32 } from './save-fixture.mjs';
const str = s => Buffer.concat([i32(Buffer.byteLength(s) + 1), Buffer.from(s), Buffer.from([0])]);
const tag = (name, type, data, extra = Buffer.alloc(0)) => Buffer.concat([str(name), str(type), i32(data.length), i32(0), extra, Buffer.from([0]), data]);
export function classic2Fixture({ counts = [1,0,0,0,0,2,0], coins, remnants, slotName = 'Classic2_Slot0', encoded = true, checksum = true, version = 250310 } = {}) {
  const base = saveFixture();
  const classStart = base.indexOf(Buffer.from('/Script/ProjectBlood.PBSaveGameData')) - 4;
  const info = Buffer.concat([tag('Version','IntProperty',i32(version)), tag('SlotName','StrProperty',str(slotName)),
    tag('ConsumableCounts','ArrayProperty',Buffer.concat([i32(counts.length),...counts.map(i32)]),str('IntProperty')),
    ...(coins === undefined ? [] : [tag('Coins','IntProperty',i32(coins))]),
    ...(remnants === undefined ? [] : [tag('Remnants','IntProperty',i32(remnants))]),
    tag('TotalCoins','IntProperty',i32(110)),tag('TotalRemnants','IntProperty',i32(121)),
    tag('TotalDeaths','IntProperty',i32(3)),str('None')]);
  let output = Buffer.concat([base.subarray(0,classStart),str('/Script/ProjectBlood.PBC2SaveGameData'),
    tag('Info','StructProperty',info,Buffer.concat([str('PBC2SaveGameDataInfo'),Buffer.alloc(16)])),str('None'),Buffer.alloc(4)]);
  if (encoded) for(let i=0;i<output.length;i++) output[i]^=(i+0x3a)%0xff;
  if (checksum) output=Buffer.concat([output,createHash('md5').update(output).digest()]);
  return output;
}
