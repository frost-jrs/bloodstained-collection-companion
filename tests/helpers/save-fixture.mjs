// Synthetic UE4 fixture. Contains no player data or game resources.
export const i32=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b;};
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b;};
const str=s=>Buffer.concat([i32(Buffer.byteLength(s)+1),Buffer.from(s),Buffer.from([0])]);
const none=()=>str('None');
const tag=(name,type,data,detail=Buffer.alloc(0))=>Buffer.concat([str(name),str(type),i32(data.length),i32(0),detail,Buffer.from([0]),data]);
export function saveFixture({slotName='Story_Slot0'}={}) {
  const arrays=[];const item=(id,q)=>Buffer.concat([str(id),i32(q),i32(0),Buffer.alloc(16)]);
  for(let set=0;set<15;set++) {
    if(set===0)arrays.push(i32(2),item('SoldWeapon',0),item('UncertainWeapon',0));
    else if(set===10)arrays.push(i32(1),item('HeldShard',1));
    else arrays.push(i32(0));
  }
  const inv=Buffer.concat([...Array.from({length:129},()=>str('None')),...arrays,Buffer.from([1]),i32(0),Buffer.from([4])]);
  const shards=Buffer.concat(Array.from({length:6},()=>Buffer.concat([none(),i32(0)])));
  const entries=[['SoldWeapon',1],['HeldShard',1],['DiscoveredOnlyShard',1]];
  const record=Buffer.concat([tag('m_TotalItem','MapProperty',Buffer.concat([i32(0),i32(entries.length),...entries.flatMap(([key,value])=>[str(key),i32(value)])]),Buffer.concat([str('NameProperty'),str('IntProperty')])),none(),i32(0)]);
  const info=Buffer.concat([tag('SlotName','StrProperty',str(slotName)),tag('Level','IntProperty',i32(12)),none()]);
  const bytes=(name,data)=>tag(name,'ArrayProperty',Buffer.concat([i32(data.length),data]),str('ByteProperty'));
  return Buffer.concat([Buffer.from('GVAS'),i32(2),i32(522),u16(4),u16(22),u16(3),i32(0),str('++UE4+Release-4.22'),i32(3),i32(0),str('/Script/ProjectBlood.PBSaveGameData'),tag('Info','StructProperty',info,Buffer.concat([str('PBSaveGameDataInfo'),Buffer.alloc(16)])),bytes('InventoryData',inv),bytes('ShardPossession',shards),bytes('GameRecord',record),none()]);
}
