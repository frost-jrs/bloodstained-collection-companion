import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInventoryData, parseShardPossession, readBloodstainedSave } from '../src/bloodstained-save.mjs';
import { SaveFormatError } from '../src/gvas.mjs';

const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const str = s => Buffer.concat([i32(Buffer.byteLength(s) + 1), Buffer.from(s), Buffer.from([0])]);
const none = () => str('None');
function tag(name, type, data, detail = Buffer.alloc(0)) {
  return Buffer.concat([str(name), str(type), i32(data.length), i32(0), detail, Buffer.from([0]), data]);
}
function inventoryFixture() {
  const arrays = [];
  const item = (id, quantity, flags = Buffer.alloc(16)) => Buffer.concat([str(id), i32(quantity), i32(0), flags]);
  for (let set = 0; set < 15; set++) {
    if (set === 0) arrays.push(i32(2), item('SoldWeapon', 0), item('UncertainWeapon', 0));
    else if (set === 10) arrays.push(i32(1), item('HeldShard', 1));
    else arrays.push(i32(0));
  }
  return Buffer.concat([
    ...Array.from({ length: 129 }, () => str('None')), ...arrays,
    Buffer.from([1]), i32(0), Buffer.from([4]),
  ]);
}
function mapTag(name, entries) {
  return tag(name, 'MapProperty', Buffer.concat([
    i32(0), i32(entries.length), ...entries.flatMap(([key, value]) => [str(key), i32(value)]),
  ]), Buffer.concat([str('NameProperty'), str('IntProperty')]));
}
function saveFixture() {
  const inv = inventoryFixture();
  const shard = Buffer.concat(Array.from({ length: 6 }, () => Buffer.concat([none(), i32(0)])));
  const record = Buffer.concat([
    mapTag('m_TotalItem', [['SoldWeapon', 1], ['HeldShard', 1], ['DiscoveredOnlyShard', 1]]), none(), i32(0),
  ]);
  const info = Buffer.concat([
    tag('SlotName', 'StrProperty', str('Story_Slot0')),
    tag('Level', 'IntProperty', i32(12)), none(),
  ]);
  const byteArray = (name, bytes) => tag(name, 'ArrayProperty', Buffer.concat([i32(bytes.length), bytes]), str('ByteProperty'));
  return Buffer.concat([
    Buffer.from('GVAS'), i32(2), i32(522), u16(4), u16(22), u16(3), i32(0), str('++UE4+Release-4.22'), i32(3), i32(0),
    str('/Script/ProjectBlood.PBSaveGameData'),
    tag('Info', 'StructProperty', info, Buffer.concat([str('PBSaveGameDataInfo'), Buffer.alloc(16)])),
    byteArray('InventoryData', inv), byteArray('ShardPossession', shard), byteArray('GameRecord', record), none(),
  ]);
}

test('historically obtained zero-quantity weapons remain collected; shard discovery alone is insufficient', () => {
  const source = saveFixture(), original = Buffer.from(source);
  const parsed = readBloodstainedSave(source);
  const sold = parsed.inventory.find(x => x.id === 'SoldWeapon');
  assert.equal(sold.quantity, 0);
  assert.equal(sold.acquiredFlag, false);
  assert.equal(sold.acquired, true);
  assert.equal(parsed.inventory.find(x => x.id === 'UncertainWeapon').acquired, null);
  assert.equal(parsed.shards.find(x => x.id === 'HeldShard').acquired, true);
  assert.equal(parsed.records.totalItem.DiscoveredOnlyShard, 1);
  assert.equal(parsed.shards.some(x => x.id === 'DiscoveredOnlyShard'), false);
  assert.equal(parsed.equipmentSlots.length, 129);
  assert.deepEqual(source, original);
});

test('native XOR encoding produces the same collection and never mutates encrypted input', () => {
  const decoded = saveFixture();
  const encoded = Buffer.from(decoded.map((value, offset) => value ^ ((offset + 0x3a) % 0xff)));
  const original = Buffer.from(encoded);
  assert.deepEqual(readBloodstainedSave(encoded).inventory, readBloodstainedSave(decoded).inventory);
  assert.deepEqual(encoded, original);
});

test('truncated or unsupported inventory layouts fail rather than manufacturing missing items', () => {
  const valid = inventoryFixture();
  assert.equal(parseInventoryData(valid).items.length, 3);
  assert.throws(() => parseInventoryData(valid.subarray(0, -1)), SaveFormatError);
  const incompatible = Buffer.from(valid); incompatible[incompatible.length - 1] = 99;
  assert.throws(() => parseInventoryData(incompatible), /end marker/);
});

test('shard rank, skill toggle, and enum attributes survive separate native property groups', () => {
  const finishGroup = () => Buffer.concat([none(), i32(0)]);
  const state = (rank, grade) => Buffer.concat([
    tag('Rank', 'IntProperty', i32(rank)), tag('Grade', 'IntProperty', i32(grade)),
    tag('Equipped', 'BoolProperty', Buffer.alloc(0), Buffer.from([0])),
    tag('GradeValue', 'FloatProperty', f32(2.5)), tag('RankValue', 'FloatProperty', f32(1)), none(),
  ]);
  const structMap = (name, id, value) => tag(name, 'MapProperty', Buffer.concat([
    i32(0), i32(1), str(id), value,
  ]), Buffer.concat([str('NameProperty'), str('StructProperty')]));
  const skill = Buffer.concat([
    tag('IsOn', 'BoolProperty', Buffer.alloc(0), Buffer.from([1])),
    tag('shard', 'NameProperty', str('Doublejump')),
    tag('PossessionData', 'StructProperty', state(1, 1), Buffer.concat([str('PBShardPossessionData'), Buffer.alloc(16)])),
    none(),
  ]);
  const enumAttributes = tag('m_UpStatus', 'MapProperty', Buffer.concat([
    i32(0), i32(1), str('EEnchantShardAttribute::STR'), f32(2.5),
  ]), Buffer.concat([str('ByteProperty'), str('FloatProperty')]));
  const source = Buffer.concat([
    finishGroup(), structMap('m_Possession', 'Ceruleansplash', state(3, 4)), finishGroup(),
    finishGroup(), finishGroup(), finishGroup(),
    structMap('m_Skill', 'Doublejump', skill), enumAttributes,
    structMap('m_Possession', 'KnifeMastery', state(9, 2)), finishGroup(),
  ]);
  const parsed = parseShardPossession(source);
  assert.deepEqual(parsed.shards.map(x => [x.id, x.rank, x.grade]), [
    ['Ceruleansplash', 3, 4], ['KnifeMastery', 9, 2], ['Doublejump', 1, 1],
  ]);
  assert.equal(parsed.shards.find(x => x.id === 'Doublejump').isOn, true);
  assert.deepEqual(parsed.attributes, [{ name: 'EEnchantShardAttribute::STR', value: 2.5 }]);
  assert.throws(() => parseShardPossession(source.subarray(0, -1)), SaveFormatError);
});
