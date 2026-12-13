import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { saveFixture, i32 } from './helpers/save-fixture.mjs';
import { buildEditedSave, getEditCapabilities } from '../src/save-editor.mjs';
import { parseGvas, decodeSave, SaveFormatError, BinaryReader, readProperties } from '../src/gvas.mjs';
import { readBloodstainedSave } from '../src/bloodstained-save.mjs';

const str = s => Buffer.concat([i32(Buffer.byteLength(s) + 1), Buffer.from(s), Buffer.from([0])]);
const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const none = () => str('None');
const tag = (name, type, bytes, extra = Buffer.alloc(0)) => Buffer.concat([str(name), str(type), i32(bytes.length), i32(0), extra, Buffer.from([0]), bytes]);
const rule = { source: 'local-game:PB_DT_ShardMaster', minGrade: 1, maxGrade: 9, minRank: 1, maxRank: 9,
  minGradeValue: 18, maxGradeValue: 27, minRankValue: 1, maxRankValue: 2,
  enchantAttribute: 'EEnchantShardAttribute::STR', skillName: 'SkilledPassive', isSkilled: false };
const catalog = { entries: [
  { id: 'Rice', category: 'ingredients' }, { id: 'Iron', category: 'materials' },
  { id: 'WheatSeed', category: 'seed' }, { id: 'Dish', category: 'food' },
  { id: 'Ether', category: 'potion', editRule: { maxQuantity: 9 } },
  { id: 'Sword', category: 'weapon' }, { id: 'Key', category: 'key' },
  { id: 'DlcSword', category: 'weapon', collectionScope: 'dlc' },
  { id: 'Ceruleansplash', aliases: ['CeruleanAlias'], category: 'conjure_shards', editRule: rule },
  { id: 'SummonAme', category: 'conjure_shards', editRule: rule },
  { id: 'FireCannon', category: 'directional_shards', editRule: rule },
  { id: 'Bloodsteel', category: 'conjure_shards', editRule: rule },
  { id: 'Reflectionray', category: 'directional_shards', editRule: rule },
  { id: 'Passive', category: 'passive_shards', editRule: rule },
  { id: 'Manipulative', category: 'manipulative_shards', editRule: rule },
  { id: 'Familiar', category: 'familiar_shards', editRule: rule },
  { id: 'Doublejump', category: 'skill_shards', editRule: rule },
  { id: 'HighJump', category: 'skill_shards', editRule: rule },
  { id: 'SkilledPassive', category: 'skill_shards', editRule: { ...rule, minGrade: 1, maxGrade: 1 } },
] };
function sections(input, changes = {}, { unknown = false } = {}) {
  const parsed = parseGvas(input), output = [], buffer = parsed.document.buffer;
  let offset = 0;
  for (const [name, layout] of parsed.document.tags) {
    if (!Object.hasOwn(changes, name)) continue;
    const payload = ['InventoryData', 'ShardPossession', 'GameRecord', 'StatusData'].includes(name) ? Buffer.concat([i32(changes[name].length), changes[name]]) : changes[name];
    const header = Buffer.from(buffer.subarray(layout.start, layout.valueStart)); header.writeInt32LE(payload.length, layout.sizeOffset - layout.start);
    output.push(buffer.subarray(offset, layout.start), header, payload); offset = layout.end;
  }
  if (unknown) output.push(buffer.subarray(offset, parsed.document.propertiesEnd - none().length), tag('FutureSection', 'FutureProperty', Buffer.from([91, 12, 247, 43])), none());
  else output.push(buffer.subarray(offset));
  return Buffer.concat(output);
}
function inventory(items, marker = 1) {
  const groups = Array.from({ length: 15 }, () => []);
  for (const item of items) groups[item.setIndex].push(item);
  return Buffer.concat([...Array.from({ length: 129 }, () => str('None')),
    ...groups.flatMap(items => [i32(items.length), ...items.map(item => Buffer.concat([
      str(item.id), i32(item.quantity), i32(item.index ?? 0), item.flags ?? Buffer.alloc(16),
    ]))]), Buffer.from([marker]), i32(0), Buffer.from([4])]);
}
function possession({ grade = 2, rank = 3, gradeValue = 19.125, rankValue = 1.25, duplicate = false, extraAttributes = false } = {}) {
  const state = Buffer.concat([tag('Rank', 'IntProperty', i32(rank)), tag('Grade', 'IntProperty', i32(grade)),
    tag('Equipped', 'BoolProperty', Buffer.alloc(0), Buffer.from([1])),
    tag('GradeValue', 'FloatProperty', f32(gradeValue)), tag('RankValue', 'FloatProperty', f32(rankValue)),
    tag('FutureShardField', 'FutureProperty', Buffer.from([81, 29, 196])), none()]);
  const entries = duplicate ? [str('Ceruleansplash'), state, str('ceruleansplash'), state] : [str('Ceruleansplash'), state];
  const map = tag('m_Possession', 'MapProperty', Buffer.concat([i32(0), i32(duplicate ? 2 : 1), ...entries]), Buffer.concat([str('NameProperty'), str('StructProperty')]));
  const attribute = tag('m_UpStatus', 'MapProperty', Buffer.concat([i32(0), i32(1), str('EEnchantShardAttribute::STR'), f32(1)]), Buffer.concat([str('ByteProperty'), str('FloatProperty')]));
  const end = () => Buffer.concat([none(), i32(0)]);
  return Buffer.concat([end(), map, ...(extraAttributes ? [attribute] : []), end(),
    ...(extraAttributes ? [attribute] : []), end(), end(), end(), end()]);
}
function fixture(options = {}) {
  const flags = Buffer.from('0102030405060708090a0b0c0d0e0f10', 'hex');
  const items = options.items ?? [{ id: 'Rice', quantity: 0, setIndex: 7, index: 7, flags },
    { id: 'Ceruleansplash', quantity: 2, setIndex: 10, index: 4, flags }];
  const info = Buffer.concat([tag('SlotName', 'StrProperty', str('Story_Slot0')), tag('Version', 'IntProperty', i32(options.version ?? 250310)),
    tag('PlayerType', 'NameProperty', str(options.playerType ?? 'EPBGameModePlayer::Miriam')),
    tag('GameModeType', 'NameProperty', str(options.gameMode ?? 'EPBGameModeType::Normal')), none()]);
  return sections(saveFixture(), { Info: info, InventoryData: inventory(items, options.marker ?? 1), ShardPossession: possession(options) }, { unknown: true });
}
function seal(buffer, { encoded = true, checksum = true } = {}) {
  let output = Buffer.concat([buffer, Buffer.alloc(4)]);
  if (encoded) output = output.map((v, i) => v ^ ((i + 0x3a) % 0xff));
  return checksum ? Buffer.concat([output, createHash('md5').update(output).digest()]) : output;
}
const edit = (bytes, changes, c = catalog) => buildEditedSave(bytes, changes, { catalog: c });
const item = (save, id) => save.inventory.find(x => x.id === id);
const rawTag = (parsed, name) => { const tag = parsed.document.tags.get(name); return parsed.document.buffer.subarray(tag.start, tag.end); };

test('zero edits are byte-identical for plain, XOR, and native checksummed files', () => {
  for (const source of [fixture(), seal(fixture(), { encoded: false }), seal(fixture())]) {
    const original = Buffer.from(source);
    assert.deepEqual(edit(source, []).buffer, source);
    assert.deepEqual(edit(source, [{ id: 'Ceruleansplash', quantity: 2 }]).buffer, source);
    assert.deepEqual(source, original);
  }
});

test('existing zero quantity changes preserve flags, indexes, unknown fields, history and every unrelated tag', () => {
  const source = fixture(), before = parseGvas(source), result = edit(source, [{ id: 'Rice', quantity: 12 }]), after = parseGvas(result.buffer);
  assert.deepEqual(result.changes, [{ id: 'Rice', before: 0, after: 12, action: 'update', category: 'ingredients' }]);
  const old = readBloodstainedSave(source), next = readBloodstainedSave(result.buffer);
  assert.equal(item(next, 'Rice').quantity, 12);
  assert.equal(item(next, 'Rice').index, 7);
  assert.equal(item(next, 'Rice').flags, item(old, 'Rice').flags);
  for (const name of before.document.tags.keys()) if (name !== 'InventoryData') assert.deepEqual(rawTag(after, name), rawTag(before, name), name);
  assert.deepEqual(next.records, old.records);
});

test('new material, ingredient, seed and food entries use correct groups and independent flags', () => {
  const source = fixture(), result = edit(source, [{ id: 'Iron', quantity: 23 }, { id: 'WheatSeed', quantity: 4 }, { id: 'Dish', quantity: 2 }]);
  const save = readBloodstainedSave(result.buffer);
  assert.equal(item(save, 'Iron').setIndex, 7); assert.equal(item(save, 'Iron').index, 8);
  assert.equal(item(save, 'Iron').flags, '00000000010000000000000000000000');
  assert.equal(item(save, 'WheatSeed').index, 9); assert.equal(item(save, 'WheatSeed').flags, '00000000000000000000000000000000');
  assert.equal(item(save, 'Dish').setIndex, 6); assert.equal(item(save, 'Dish').firstConsumed, false);
  assert.equal(item(save, 'Dish').flags, '00000000000000000100000000000000');
  assert.deepEqual(save.records, readBloodstainedSave(source).records);
  assert.equal(item(save, 'Iron').acquired, true);
});

test('existing shard edits synchronize inventory Grade and GradeValue, preserving Rank, equipped and unknown fields', () => {
  const source = fixture(), result = edit(source, [{ id: 'CeruleanAlias', quantity: 9 }]), save = readBloodstainedSave(result.buffer);
  const shard = save.shards.find(x => x.id === 'Ceruleansplash');
  assert.equal(shard.quantity, 9); assert.equal(shard.grade, 9); assert.equal(shard.gradeValue, 27);
  assert.equal(shard.rank, 3); assert.equal(shard.rankValue, 1.25); assert.equal(shard.equipped, true);
  const unknown = tag('FutureShardField', 'FutureProperty', Buffer.from([81, 29, 196]));
  assert.ok(parseGvas(result.buffer).properties.ShardPossession.includes(unknown));
  assert.equal(item(save, 'Ceruleansplash').index, 4);
  assert.equal(item(save, 'Ceruleansplash').flags, item(readBloodstainedSave(source), 'Ceruleansplash').flags);
});

test('new shards append into existing and absent possession maps and survive a second edit', () => {
  const source = fixture(), first = edit(source, [{ id: 'SummonAme', quantity: 3 }, { id: 'FireCannon', quantity: 4 }]);
  const save = readBloodstainedSave(first.buffer);
  for (const [id, q, setIndex] of [['SummonAme', 3, 10], ['FireCannon', 4, 12]]) {
    const shard = save.shards.find(x => x.id === id);
    assert.equal(shard.quantity, q); assert.equal(shard.grade, q); assert.equal(shard.rank, 1);
    assert.equal(shard.rankValue, 1); assert.equal(shard.equipped, false);
    assert.equal(shard.gradeValue, Math.fround(18 + 9 * (q - 1) / 8)); assert.equal(item(save, id).setIndex, setIndex);
  }
  const second = edit(first.buffer, [{ id: 'SummonAme', quantity: 1 }]);
  assert.equal(readBloodstainedSave(second.buffer).shards.find(x => x.id === 'SummonAme').grade, 1);
  assert.equal(readBloodstainedSave(second.buffer).inventory.filter(x => x.id === 'SummonAme').length, 1);
});

test('directional tables with minRank 3 still serialize native possession Rank 1 and their minimum rank value', () => {
  const c = { entries: catalog.entries.map(x => x.id === 'FireCannon' ? { ...x, editRule: { ...rule, minRank: 3, minRankValue: 3, maxRankValue: 9 } } : x) };
  const result = edit(fixture(), [{ id: 'FireCannon', quantity: 2 }], c);
  const shard = readBloodstainedSave(result.buffer).shards.find(x => x.id === 'FireCannon');
  assert.equal(shard.rank, 1); assert.equal(shard.rankValue, 3);
  assert.equal(getEditCapabilities(readBloodstainedSave(result.buffer), c).entries.find(x => x.id === 'FireCannon').editable, true);
});

test('native encoded MD5 is verified and recalculated over the encoded body after insertion', () => {
  const source = seal(fixture()), original = Buffer.from(source), result = edit(source, [{ id: 'FireCannon', quantity: 7 }, { id: 'Iron', quantity: 5 }]);
  assert.notEqual(result.buffer.length, source.length);
  assert.equal(result.buffer.subarray(0, 4).toString('ascii') === 'GVAS', false);
  assert.deepEqual(createHash('md5').update(result.buffer.subarray(0, -16)).digest(), result.buffer.subarray(-16));
  const doc = parseGvas(result.buffer).document;
  assert.equal(doc.buffer.readUInt32LE(doc.propertiesEnd), 0);
  assert.equal(readBloodstainedSave(result.buffer).shards.find(x => x.id === 'FireCannon').quantity, 7);
  assert.deepEqual(source, original);
  const broken = Buffer.from(source); broken[broken.length - 1] ^= 1;
  assert.throws(() => edit(broken, [{ id: 'Rice', quantity: 2 }]), /MD5/);
  assert.throws(() => edit(Buffer.concat([fixture(), Buffer.alloc(7)]), []), /尾部/);
  assert.deepEqual(edit(result.buffer, []).buffer, result.buffer);
});

test('invalid requests, duplicate aliases, wrong groups and unsupported formats fail before writing', () => {
  const source = fixture();
  for (const quantity of [0, -1, 1.2, NaN, Infinity, '2', 100]) assert.throws(() => edit(source, [{ id: 'Rice', quantity }]), SaveFormatError);
  assert.throws(() => edit(source, [{ id: 'Ether', quantity: 10 }]), /1–9/);
  assert.throws(() => edit(source, [{ id: 'Missing', quantity: 2 }]), /未知/);
  assert.throws(() => edit(source, [{ id: 'Rice', quantity: 2, rank: 9 }]), /只能包含/);
  assert.throws(() => edit(source, [{ id: 'Ceruleansplash', quantity: 2 }, { id: 'CeruleanAlias', quantity: 3 }]), /重复修改/);
  assert.throws(() => edit(source, [{ id: 'Key', quantity: 1 }]), /暂不支持/);
  for (const options of [{ version: 123 }, { playerType: 'EPBGameModePlayer::Zangetsu' }, { gameMode: 'EPBGameModeType::Randomizer' }]) assert.throws(() => edit(fixture(options), [{ id: 'Rice', quantity: 2 }]), SaveFormatError);
  assert.throws(() => edit(fixture({ items: [{ id: 'Rice', quantity: 1, setIndex: 0 }] }), [{ id: 'Rice', quantity: 2 }]), /分组/);
  assert.throws(() => edit(fixture({ items: [{ id: 'Rice', quantity: 1, setIndex: 7 }, { id: 'rice', quantity: 1, setIndex: 7 }] }), [{ id: 'Rice', quantity: 2 }]), /重复/);
});

test('shard rules, grade consistency, valid floats and duplicate possession IDs are required', () => {
  const noRules = { entries: catalog.entries.map(x => ({ ...x, editRule: undefined })) };
  assert.throws(() => edit(fixture(), [{ id: 'Ceruleansplash', quantity: 3 }], noRules), /缺少经过验证/);
  assert.throws(() => edit(fixture({ grade: 3 }), [{ id: 'Ceruleansplash', quantity: 3 }]), /不一致/);
  assert.throws(() => edit(fixture({ gradeValue: 0 }), [{ id: 'Ceruleansplash', quantity: 3 }]), /不匹配/);
  assert.throws(() => edit(fixture({ rankValue: 0 }), [{ id: 'Ceruleansplash', quantity: 3 }]), /不匹配/);
  assert.throws(() => edit(fixture({ duplicate: true }), [{ id: 'Ceruleansplash', quantity: 3 }]), /重复/);
  assert.doesNotThrow(() => edit(fixture({ extraAttributes: true }), [{ id: 'Ceruleansplash', quantity: 3 }]));
});

test('unowned DLC grants are unavailable; an existing DLC item retains quantity editing', () => {
  const absent = getEditCapabilities(readBloodstainedSave(fixture()), catalog).entries.find(x => x.id === 'DlcSword');
  assert.equal(absent.editable, false); assert.match(absent.reason, /DLC/);
  assert.throws(() => edit(fixture(), [{ id: 'DlcSword', quantity: 1 }]), /DLC/);
  const source = fixture({ items: [{ id: 'DlcSword', quantity: 1, setIndex: 0 }] });
  assert.equal(item(readBloodstainedSave(edit(source, [{ id: 'DlcSword', quantity: 2 }]).buffer), 'DlcSword').quantity, 2);
});

test('opaque inventory bytes 6 and 9 survive edits without changing Miriam role authorization', () => {
  for (const marker of [6, 9]) {
    const result = edit(fixture({ marker }), [{ id: 'Rice', quantity: 2 }]);
    assert.equal(readBloodstainedSave(result.buffer).diagnostics.inventorySeparatorByte, marker);
    assert.equal(getEditCapabilities(readBloodstainedSave(result.buffer), catalog).supported, true);
    assert.doesNotThrow(() => edit(result.buffer, [{ id: 'Rice', quantity: 3 }]));
  }
});

test('manipulative, passive and familiar shards support unlock and Grade edits while preserving experience and caches', () => {
  const source = fixture(), before = parseGvas(source);
  const first = edit(source, ['Manipulative', 'Passive', 'Familiar'].map(id => ({ id, quantity: 1 })));
  const firstSave = readBloodstainedSave(first.buffer);
  for (const [id, setIndex] of [['Manipulative', 11], ['Passive', 13], ['Familiar', 14]]) {
    const shard = firstSave.shards.find(x => x.id === id);
    assert.equal(shard.quantity, 1); assert.equal(shard.rank, 1); assert.equal(shard.gradeValue, 18);
    assert.equal(item(firstSave, id).setIndex, setIndex);
  }
  const second = edit(first.buffer, ['Manipulative', 'Passive', 'Familiar'].map(id => ({ id, quantity: 9 })));
  const next = readBloodstainedSave(second.buffer);
  for (const id of ['Manipulative', 'Passive', 'Familiar']) {
    const shard = next.shards.find(x => x.id === id);
    assert.equal(shard.quantity, 9); assert.equal(shard.grade, 9); assert.equal(shard.gradeValue, 27); assert.equal(shard.rank, 1);
  }
  assert.deepEqual(rawTag(parseGvas(second.buffer), 'StatusData'), rawTag(before, 'StatusData'), 'familiar experience is byte-identical');
  assert.deepEqual(next.shardState.attributes, readBloodstainedSave(source).shardState.attributes);
});

test('skill unlock synchronizes inventory, nested possession and StatusData exactly once, preserving unrelated status fields', () => {
  const source = seal(fixture()), before = parseGvas(source);
  const result = edit(source, [{ id: 'Doublejump', unlock: true }, { id: 'HighJump', unlock: true }, { id: 'Passive', quantity: 1 }]);
  const save = readBloodstainedSave(result.buffer), after = parseGvas(result.buffer);
  for (const id of ['Doublejump', 'HighJump']) {
    const shard = save.shards.find(x => x.id === id);
    assert.equal(shard.source, 'ShardPossession.m_Skill'); assert.equal(shard.quantity, 1); assert.equal(shard.grade, 1);
    assert.equal(shard.rank, 1); assert.equal(shard.isOn, false); assert.equal(shard.linkedShard, id);
    assert.equal(shard.gradeValue, 18); assert.equal(shard.rankValue, 1); assert.equal(item(save, id).setIndex, 15);
    assert.ok(save.shardState.currentSkillShardList.some(x => x.key === id && x.value === true));
  }
  const status = bytes => { const r = new BinaryReader(bytes); return readProperties(r); };
  const oldStatus = status(before.properties.StatusData), nextStatus = status(after.properties.StatusData);
  assert.deepEqual(nextStatus.FamiliarTotalExperience, oldStatus.FamiliarTotalExperience);
  for (const name of before.document.tags.keys()) if (!['InventoryData', 'ShardPossession', 'StatusData'].includes(name)) assert.deepEqual(rawTag(after, name), rawTag(before, name), name);
  assert.deepEqual(edit(result.buffer, [{ id: 'Doublejump', unlock: true }]).buffer, result.buffer);
  assert.deepEqual(createHash('md5').update(result.buffer.subarray(0, -16)).digest(), result.buffer.subarray(-16));
  assert.throws(() => edit(source, [{ id: 'Doublejump', quantity: 1 }]), /只支持解锁/);
  assert.throws(() => edit(source, [{ id: 'Doublejump', unlock: false }]), /只支持解锁/);
  assert.throws(() => edit(source, [{ id: 'Doublejump', unlock: true, quantity: 1 }]), /只支持解锁/);
  assert.throws(() => edit(source, [{ id: 'SkilledPassive', unlock: true }]), /派生/);
});

test('unlock is blocked when the skill status map is unavailable; active passive cache has a precise reason', () => {
  const noStatus = sections(fixture(), { StatusData: Buffer.concat([none(), i32(0)]) });
  assert.throws(() => edit(noStatus, [{ id: 'Doublejump', unlock: true }]), /CurrentSkillShardList/);
  const source = edit(fixture(), [{ id: 'Passive', quantity: 1 }]).buffer, parsed = parseGvas(source);
  const attribute = tag('m_UpStatus', 'MapProperty', Buffer.concat([i32(0), i32(1), str('EEnchantShardAttribute::STR'), f32(18)]), Buffer.concat([str('ByteProperty'), str('FloatProperty')]));
  const shards = parsed.properties.ShardPossession;
  const active = sections(source, { ShardPossession: Buffer.concat([shards.subarray(0, -none().length - 4), attribute, none(), i32(0)]) });
  assert.throws(() => edit(active, [{ id: 'Passive', quantity: 2 }]), /属性缓存当前生效/);
  const staleRules = { entries: catalog.entries.map(x => x.id === 'Passive' ? { ...x, editRule: { ...rule, enchantAttribute: undefined } } : x) };
  assert.throws(() => edit(source, [{ id: 'Passive', quantity: 2 }], staleRules), /刷新本机目录/);
  const shardBytes = Buffer.from(parsed.properties.ShardPossession);
  const rankTag = tag('Rank', 'IntProperty', i32(1)), rankPosition = shardBytes.indexOf(rankTag, shardBytes.indexOf(str('Passive')));
  assert.ok(rankPosition >= 0); shardBytes.writeInt32LE(9, rankPosition + rankTag.length - 4);
  const rankValueTag = tag('RankValue', 'FloatProperty', f32(1)), valuePosition = shardBytes.indexOf(rankValueTag, rankPosition);
  assert.ok(valuePosition >= 0); shardBytes.writeFloatLE(2, valuePosition + rankValueTag.length - 4);
  const rank9 = sections(source, { ShardPossession: shardBytes });
  assert.throws(() => edit(rank9, [{ id: 'Passive', quantity: 2 }]), /Rank 9.*派生/);
});

const localDirectory = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'BloodstainedRotN/Saved/SaveGames');

test('a yekindar nickname does not block Miriam, and a miriam nickname cannot authorize Zangetsu edits', () => {
  const miriam = saveFixture({ characterName: 'yekindar', items: [{ id: 'Ether', quantity: 1, setIndex: 6 }] });
  assert.equal(getEditCapabilities(readBloodstainedSave(miriam), catalog).supported, true);
  const changed = buildEditedSave(miriam, [{ id: 'Ether', quantity: 2 }], { catalog });
  assert.equal(readBloodstainedSave(changed.buffer).info.characterName, 'yekindar');
  assert.equal(readBloodstainedSave(changed.buffer).inventory.find(item => item.id === 'Ether').quantity, 2);
  const zangetsu = saveFixture({ playerType: 'EPBGameModePlayer::Zangetsu', characterName: 'miriam' });
  const capabilities = getEditCapabilities(readBloodstainedSave(zangetsu), catalog);
  assert.equal(capabilities.supported, false);
  assert.equal(capabilities.entries.filter(entry => entry.editable).length, 0);
  assert.throws(() => buildEditedSave(zangetsu, [{ id: 'Ether', quantity: 2 }], { catalog }), /仅支持 Miriam/);
});
const localCatalogFile = new URL('../data/local-game/catalog.json', import.meta.url);
test('local real saves can be edited only in memory; unrelated sections and source file hashes stay unchanged', {
  skip: !localDirectory || !fs.existsSync(localDirectory) || !fs.existsSync(localCatalogFile),
}, () => {
  const c = JSON.parse(fs.readFileSync(localCatalogFile, 'utf8'));
  if (c.editRulesVersion !== 2) return;
  for (const name of fs.readdirSync(localDirectory).filter(n => /^Story_Slot\d+\.sav$/.test(n))) {
    const filename = path.join(localDirectory, name), source = fs.readFileSync(filename), hash = createHash('sha256').update(source).digest('hex');
    const capabilities = getEditCapabilities(readBloodstainedSave(source), c); if (!capabilities.supported) continue;
    const shards = capabilities.entries.filter(x => x.editable && x.isShard && x.editKind === 'quantity');
    const held = shards.find(x => x.currentQuantity > 0);
    const missing = shards.find(x => x.action === 'add');
    const changes = [];
    if (held) changes.push({ id: held.id, quantity: held.currentQuantity === 9 ? 8 : held.currentQuantity + 1 });
    if (missing) changes.push({ id: missing.id, quantity: 1 });
    assert.ok(changes.length, 'expected at least one editable shard');
    const output = buildEditedSave(source, changes, { catalog: c }).buffer, before = parseGvas(source), after = parseGvas(output);
    const updated = readBloodstainedSave(output);
    for (const change of changes) assert.equal(updated.shards.find(item => item.id.toLowerCase() === change.id.toLowerCase())?.grade, change.quantity);
    for (const name of before.document.tags.keys()) if (!['InventoryData', 'ShardPossession'].includes(name)) assert.deepEqual(rawTag(after, name), rawTag(before, name), name);
    assert.deepEqual(createHash('md5').update(output.subarray(0, -16)).digest(), output.subarray(-16));
    assert.deepEqual(buildEditedSave(source, [], { catalog: c }).buffer, source);
    assert.equal(createHash('sha256').update(fs.readFileSync(filename)).digest('hex'), hash);
  }
});
