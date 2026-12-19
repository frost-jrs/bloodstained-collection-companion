import { BinaryReader, parseGvas, readProperties, SaveFormatError } from './gvas.mjs';

// These are the native InventoryData sets, not the catalogue's finer categories.
export const INVENTORY_SETS = Object.freeze([
  'weapon', 'bullet', 'body_armor', 'head_armor', 'accessory', 'scarves',
  'consumable', 'material', 'key', 'book', 'conjure_shard',
  'manipulative_shard', 'directional_shard', 'passive_shard', 'familiar_shard',
]);

function bufferSection(value, name) {
  if (!Buffer.isBuffer(value)) throw new SaveFormatError(`Missing or unsupported ${name} section`);
  return new BinaryReader(value);
}
function endOfSection(r, section) {
  if (r.offset !== r.end) throw new SaveFormatError(`Unconsumed ${section} data`, r.offset);
}
function nullPadding(r, name) {
  if (r.u32() !== 0) throw new SaveFormatError(`Invalid ${name} padding`, r.offset - 4);
}
function nonnegative(r, name) {
  const value = r.i32();
  if (value < 0) throw new SaveFormatError(`Negative ${name}`, r.offset - 4);
  return value;
}
function finite(value, name, r) {
  if (!Number.isFinite(value)) throw new SaveFormatError(`Invalid ${name}`, r.offset - 4);
  return value;
}

/** Parse the native byte array structurally; item IDs are never found by string scanning. */
export function parseInventoryData(buffer) {
  const r = bufferSection(buffer, 'InventoryData');
  // Includes the current equipment layout and shortcut presets. Do not call every
  // nonempty slot "currently equipped": the exact 129-slot layout is not modelled.
  const equipmentSlots = Array.from({ length: 129 }, () => r.string());
  const items = [];
  for (let setIndex = 0; setIndex < INVENTORY_SETS.length; setIndex++) {
    const count = r.count(100000);
    for (let i = 0; i < count; i++) {
      const id = r.string(), quantity = nonnegative(r, 'inventory quantity'), index = nonnegative(r, 'inventory index');
      if (!id || id === 'None') throw new SaveFormatError('Invalid inventory item ID', r.offset);
      const flags = r.bytes(16);
      items.push({
        id, quantity, index, setIndex, saveCategory: INVENTORY_SETS[setIndex],
        flags: flags.toString('hex'), firstConsumed: flags[0] !== 0,
        // Upstream calls offset 4 "acquired". It is zero for many genuinely
        // acquired weapons in real saves, so it is exposed but not trusted alone.
        acquiredFlag: flags[4] !== 0, inStoreFlag: flags[8] !== 0,
      });
    }
  }
  const inventorySeparatorByte = r.u8(); // Opaque _magicByte1 in BloodSaved; NOT a role ID.
  const skillItems = [];
  const count = r.count(100000);
  for (let i = 0; i < count; i++) {
    const id = r.string(), quantity = nonnegative(r, 'skill quantity'), index = nonnegative(r, 'skill index');
    skillItems.push({
      id, quantity, index, saveCategory: 'skill_shard', setIndex: 15,
      rank: nonnegative(r, 'skill rank'), gradeValue: finite(r.f32(), 'skill grade value', r),
      rankValue: finite(r.f32(), 'skill rank value', r), unknown: r.i32(),
    });
  }
  const endMarker = r.u8();
  if (endMarker !== 4) throw new SaveFormatError(`Unsupported InventoryData end marker ${endMarker}`, r.offset - 1);
  endOfSection(r, 'InventoryData');
  return { items: [...items, ...skillItems], equipmentSlots, inventorySeparatorByte, endMarker };
}

/** ShardPossession contains five independent tagged-property groups. */
function shardGroup(r) {
  const out = Object.create(null);
  for (let propertyCount = 0; propertyCount < 32; propertyCount++) {
    const name = r.string();
    if (name === 'None') { nullPadding(r, 'ShardPossession'); return out; }
    const type = r.string(), size = r.count(32 * 1024 * 1024), index = r.i32();
    if (type !== 'MapProperty' || index !== 0) throw new SaveFormatError(`Unsupported shard property ${name}/${type}`, r.offset);
    const keyType = r.string(), valueType = r.string(), hasGuid = r.u8();
    if (hasGuid > 1) throw new SaveFormatError('Invalid shard property GUID flag', r.offset - 1);
    if (hasGuid) r.bytes(16);
    r.ensure(size);
    const end = r.offset + size, v = new BinaryReader(r.buffer, r.offset, end);
    if (!['NameProperty', 'ByteProperty'].includes(keyType)) throw new SaveFormatError(`Unsupported shard map key ${keyType}`, v.offset);
    // m_UpStatus declares ByteProperty but serializes enum names as FStrings.
    // This is a game-specific detail, not a generic ByteProperty assumption.
    const removed = v.count(100000);
    for (let i = 0; i < removed; i++) v.string();
    const count = v.count(100000), entries = [];
    for (let i = 0; i < count; i++) {
      const key = v.string();
      let value;
      if (valueType === 'StructProperty') value = readProperties(v);
      else if (name === 'm_UpStatus' && valueType === 'FloatProperty') value = finite(v.f32(), 'shard attribute', v);
      else throw new SaveFormatError(`Unsupported shard map ${name}/${valueType}`, v.offset);
      entries.push({ key, value });
    }
    endOfSection(v, `ShardPossession.${name}`);
    if (Object.hasOwn(out, name)) throw new SaveFormatError(`Duplicate shard map ${name}`, r.offset);
    out[name] = entries;
    r.offset = end;
  }
  throw new SaveFormatError('Too many shard properties', r.offset);
}

export function parseShardPossession(buffer) {
  const r = bufferSection(buffer, 'ShardPossession');
  if (r.string() !== 'None') throw new SaveFormatError('Invalid ShardPossession prefix', 0);
  nullPadding(r, 'ShardPossession prefix');
  const shards = [], attributes = [];
  const groups = ['conjure_shard', 'directional_shard', 'familiar_shard', 'manipulative_shard', 'passive_shard'];
  for (const category of groups) {
    const properties = shardGroup(r);
    for (const name of Object.keys(properties)) if (!['m_Possession', 'm_Skill', 'm_UpStatus'].includes(name)) {
      throw new SaveFormatError(`Unsupported shard field ${name}`, r.offset);
    }
    for (const { key: id, value } of properties.m_Possession ?? []) {
      shards.push({
        id, saveCategory: category, rank: value.Rank, quantity: value.Grade,
        grade: value.Grade, equipped: value.Equipped, gradeValue: value.GradeValue,
        rankValue: value.RankValue, source: 'ShardPossession.m_Possession',
      });
    }
    for (const { key: id, value } of properties.m_Skill ?? []) {
      const data = value.PossessionData ?? {};
      shards.push({
        id, saveCategory: 'skill_shard', rank: data.Rank, quantity: data.Grade,
        grade: data.Grade, equipped: data.Equipped, isOn: value.IsOn,
        gradeValue: data.GradeValue, rankValue: data.RankValue, linkedShard: value.shard,
        source: 'ShardPossession.m_Skill',
      });
    }
    attributes.push(...(properties.m_UpStatus ?? []).map(({ key, value }) => ({ name: key, value })));
  }
  endOfSection(r, 'ShardPossession');
  return { shards, attributes };
}

export function parseGameRecord(buffer) {
  const r = bufferSection(buffer, 'GameRecord'), properties = readProperties(r);
  nullPadding(r, 'GameRecord');
  endOfSection(r, 'GameRecord');
  return properties;
}
function countMap(entries) {
  const out = Object.create(null);
  for (const { key, value } of entries ?? []) {
    if (typeof key !== 'string' || !Number.isInteger(value) || value < 0) throw new SaveFormatError('Invalid GameRecord counter map');
    out[key] = value;
  }
  return out;
}

/**
 * Read-only game adapter. Never creates a save writer or mutates the input.
 * Historical collection and current possession are deliberately separate.
 */
export function readBloodstainedSave(input) {
  const parsed = parseGvas(input);
  const { header, properties: p } = parsed;
  if (header.className === CLASSIC2_CLASS) return readClassic2Save(parsed);
  if (header.className !== '/Script/ProjectBlood.PBSaveGameData' || !p.Info || !Buffer.isBuffer(p.InventoryData)) {
    throw new SaveFormatError('Only Bloodstained Story_Slot saves are supported; System/Classic saves are not collection saves');
  }
  const rawInventory = parseInventoryData(p.InventoryData), possession = parseShardPossession(p.ShardPossession);
  let status = null;
  if (Buffer.isBuffer(p.StatusData)) {
    const r = bufferSection(p.StatusData, 'StatusData');
    status = readProperties(r); nullPadding(r, 'StatusData'); endOfSection(r, 'StatusData');
  }
  const rawRecords = parseGameRecord(p.GameRecord);
  const totalItem = countMap(rawRecords.m_TotalItem), totalConsumed = countMap(rawRecords.m_TotalItemConsumed);
  const inventory = rawInventory.items.map(item => {
    const historyTotal = totalItem[item.id] ?? 0;
    const evidence = [];
    if (item.quantity > 0) evidence.push('inventory-quantity');
    if (historyTotal > 0) evidence.push('game-record-with-inventory-entry');
    return { ...item, historyTotal, acquired: evidence.length ? true : null, evidence };
  });
  const shardMap = new Map(inventory.filter(i => i.setIndex >= 10).map(item => [item.id, { ...item, grade: item.quantity }]));
  for (const shard of possession.shards) {
    const item = shardMap.get(shard.id);
    const evidence = [...(item?.evidence ?? [])];
    if ((shard.quantity ?? 0) > 0 || (shard.rank ?? 0) > 0) evidence.push('shard-possession');
    shardMap.set(shard.id, {
      ...item, ...shard, quantity: item?.quantity ?? shard.quantity ?? 0,
      historyTotal: totalItem[shard.id] ?? 0, acquired: evidence.length ? true : null, evidence,
    });
  }
  const rawInfo = p.Info;
  const info = {
    ...rawInfo, slotName: rawInfo.SlotName, characterName: rawInfo.CharacterName ?? '',
    playerType: rawInfo.PlayerType ?? 'EPBGameModePlayer::Miriam', level: rawInfo.Level,
    gameMode: rawInfo.GameModeType, mapCompleteness: rawInfo.MapCompleteness,
    roomId: p.RoomID ?? rawInfo.RoomID, areaId: p.AreaID ?? rawInfo.AreaID,
    savedAt: rawInfo.DateTime, hasDLCs: rawInfo.HasDLCs ?? [],
  };
  return {
    header, info, inventory, shards: [...shardMap.values()],
    equipmentSlots: rawInventory.equipmentSlots,
    shardState: { attributes: possession.attributes, skills: possession.shards.filter(s => s.source === 'ShardPossession.m_Skill'),
      currentSkillShardList: status?.CurrentSkillShardList ?? null },
    records: { totalItem, totalConsumed, totalKill: countMap(rawRecords.m_TotalKill), raw: rawRecords },
    map: { roomStates: p.m_RoomInfo ?? [], roomId: info.roomId, areaId: info.areaId, position: p.PCInfo?.Location ?? null },
    diagnostics: {
      inventoryEntries: inventory.length, shardEntries: shardMap.size,
      inventorySeparatorByte: rawInventory.inventorySeparatorByte, saveVersion: rawInfo.Version,
      collectionEvidence: 'Current quantities, retained inventory entries plus positive GameRecord counts, and ShardPossession. GameRecord-only shard IDs are discovery hints, not proof of acquisition.',
    },
  };
}
import { CLASSIC2_CLASS, readClassic2Save } from './classic2-save.mjs';
