import { createHash } from 'node:crypto';
import { BinaryReader, parseGvas, propertyLayout, readProperties, SaveFormatError } from './gvas.mjs';
import { INVENTORY_SETS, readBloodstainedSave } from './bloodstained-save.mjs';

// Format reference: BloodSaved, MIT, commit 126be28ec24c978ad2390ea166c5a5a18073edbf.
// Preserve unrelated raw bytes instead of serializing the collection snapshot.
const CATEGORY_SET = Object.freeze({ weapon: 0, bullet: 1, body_armor: 2, head_armor: 3, accessory: 4,
  scarves: 5, potion: 6, food: 6, materials: 7, ingredients: 7, seed: 7,
  conjure_shards: 10, manipulative_shards: 11, directional_shards: 12,
  passive_shards: 13, familiar_shards: 14, skill_shards: 15 });
const STORY_SHARDS = new Set(['bloodsteel', 'reflectionray', 'aquastream', 'dimensionshift']);
const NATIVE_SKILLS = new Set(['doublejump', 'invert', 'deepsinker', 'highjump', 'shortcut']);
const key = id => id.toLocaleLowerCase('en-US');
const fail = message => { throw new SaveFormatError(message); };
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const str = value => {
  const wide = /[^\x00-\x7f]/.test(value), bytes = Buffer.from(`${value}\0`, wide ? 'utf16le' : 'utf8');
  return Buffer.concat([i32(wide ? -bytes.length / 2 : bytes.length), bytes]);
};
const none = () => str('None');
const tag = (name, type, bytes, extra = Buffer.alloc(0)) => Buffer.concat([str(name), str(type), i32(bytes.length), i32(0), extra, Buffer.from([0]), bytes]);
const interpolate = (a, b, n, min, max) => Math.fround(a + (b - a) * (n - min) / (max - min));
const close = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 2e-6);

function indexCatalog(catalog) {
  if (!Array.isArray(catalog?.entries)) fail('物品目录不可用');
  const lookup = new Map();
  for (const item of catalog.entries) {
    if (typeof item.id !== 'string' || !item.id || typeof item.category !== 'string') fail('物品目录条目无效');
    for (const id of [item.id, ...(item.aliases ?? [])]) {
      if (typeof id !== 'string' || !id) fail('物品目录别名无效');
      const previous = lookup.get(key(id));
      if (previous && previous !== item) fail(`物品目录 ID 或别名重复：${id}`);
      lookup.set(key(id), item);
    }
  }
  return lookup;
}
function saveSupport(save) {
  const h = save?.header, info = save?.info;
  if (h?.className !== '/Script/ProjectBlood.PBSaveGameData' || h.saveVersion !== 2 || ![517, 522].includes(h.packageVersion) ||
      h.engine?.major !== 4 || h.engine.minor !== 22 || h.engine.patch !== 3) return '仅支持已验证的 UE4 4.22.3 主线存档格式';
  if (!/^Story_Slot\d{1,3}$/.test(info?.slotName ?? '')) return '仅支持主线 Story_Slot 存档';
  if (info.playerType !== 'EPBGameModePlayer::Miriam') return '仅支持 Miriam 主线角色';
  if (info.gameMode && info.gameMode !== 'EPBGameModeType::Normal') return '随机模式和特殊模式暂不支持编辑';
  if (save.diagnostics.saveVersion !== undefined && save.diagnostics.saveVersion !== 250310) return '此游戏存档版本尚未验证写入';
  return null;
}
function shardRule(item) {
  const rule = item.editRule;
  if (rule?.source !== 'local-game:PB_DT_ShardMaster') return null;
  if (!['minGrade', 'maxGrade', 'minRank', 'maxRank'].every(k => Number.isInteger(rule[k])) ||
      rule.minGrade !== 1 || rule.maxGrade !== 9 || rule.minRank < 1 || rule.minRank > 9 || rule.maxRank !== 9) return null;
  // PB_DT_ShardMaster.minRank is 3 for some directional shards even though
  // native possession Rank starts at 1; their saved RankValue still uses the
  // minRankValue/maxRankValue endpoints over possession ranks 1 through 9.
  if (!['minGradeValue', 'maxGradeValue', 'minRankValue', 'maxRankValue'].every(k => Number.isFinite(rule[k]))) return null;
  return rule;
}

/** JSON-safe availability. Historical collection evidence is not a quantity. */
export function getEditCapabilities(save, catalog) {
  if (save.kind === 'classic2') return classic2Capabilities(save);
  indexCatalog(catalog);
  const reason = saveSupport(save), inventory = new Map(), possession = new Map(), duplicate = new Set();
  for (const item of save.inventory ?? []) {
    const id = key(item.id); if (inventory.has(id)) duplicate.add(id); inventory.set(id, item);
  }
  for (const shard of save.shards ?? []) {
    const id = key(shard.id); if (possession.has(id)) duplicate.add(id); possession.set(id, shard);
  }
  const entries = catalog.entries.map(item => {
    const aliases = [...new Set([item.id, ...(item.aliases ?? [])].map(key))];
    const held = aliases.map(id => inventory.get(id)).find(Boolean), shard = aliases.map(id => possession.get(id)).find(Boolean);
    const isShard = item.category.endsWith('_shards'), isSkill = item.category === 'skill_shards', setIndex = CATEGORY_SET[item.category];
    let why = reason;
    if (!why && setIndex === undefined) why = '剧情重要物品、书籍和隐藏条目暂不支持编辑';
    if (!why && aliases.some(id => duplicate.has(id))) why = '存档中有重复物品 ID，不能安全编辑';
    if (!why && held && held.setIndex !== setIndex) why = '存档分组与物品目录类别不一致';
    if (!why && !held && item.collectionScope === 'dlc') why = 'DLC 新增的资源与角色依赖尚未验证，暂不支持新增';
    const rule = isShard ? shardRule(item) : null;
    if (!why && isSkill && !NATIVE_SKILLS.has(key(item.id))) why = '此条目是被动碎片 Rank 9 派生的永久技能或其他角色能力，需通过对应碎片的游戏内强化获得';
    if (!why && isShard && !rule) why = '缺少经过验证的本机碎片参数，请安装游戏并刷新目录';
    if (!why && isShard && !held && item.listedInArchive === false) why = '此条目不在米利亚姆原生图鉴中，尚未验证其角色或特殊模式依赖；已持有时可编辑';
    if (!why && isShard && Boolean(held) !== Boolean(shard?.source)) why = '碎片库存与持有记录不完整，暂不支持修复';
    if (!why && isShard && !isSkill && held) {
      if (shard.source !== 'ShardPossession.m_Possession' || shard.saveCategory !== INVENTORY_SETS[setIndex] ||
          shard.grade !== held.quantity || !Number.isInteger(shard.rank) || shard.rank < 1 || shard.rank > 9 ||
          !Number.isInteger(shard.grade) || shard.grade < 0 || shard.grade > 9) why = '碎片库存、Grade、Rank 或分组不一致';
      else if (!close(shard.gradeValue, interpolate(rule.minGradeValue, rule.maxGradeValue, shard.grade, 1, 9)) ||
               !close(shard.rankValue, interpolate(rule.minRankValue, rule.maxRankValue, shard.rank, 1, 9))) why = '碎片参数与当前游戏表不匹配，可能来自其他版本或模组';
    }
    if (!why && item.category === 'passive_shards') {
      if (typeof rule.enchantAttribute !== 'string' || typeof rule.skillName !== 'string') why = '缺少被动碎片的属性及派生技能参数，请刷新本机目录';
      else if (shard && (shard.rank === 9 || (save.shardState?.skills ?? []).some(s => key(s.id) === key(rule.skillName)))) why = '此被动碎片已达到 Rank 9 或关联永久技能，派生技能的等级联动尚未验证，暂不修改；未派生的碎片可编辑';
      else {
        const cached = (save.shardState?.attributes ?? []).filter(a => key(a.name) === key(rule.enchantAttribute));
        if (rule.minGradeValue !== rule.maxGradeValue && cached.some(a => a.value !== 0)) why = '此被动碎片的属性缓存当前生效；请先在游戏中卸下并存档，再编辑数量，以保留已验证的属性状态';
      }
    }
    if (!why && isSkill) {
      const skills = save.shardState?.currentSkillShardList;
      if (!Array.isArray(skills)) why = '存档缺少 StatusData.CurrentSkillShardList，无法安全解锁能力';
      else if (skills.filter(s => aliases.includes(key(s.key))).length > 1) why = '技能启用记录包含重复 ID';
      else if (held && (shard.source !== 'ShardPossession.m_Skill' || shard.grade !== held.quantity ||
          key(shard.linkedShard ?? '') !== key(held.id) || !skills.some(s => aliases.includes(key(s.key)) && s.value === true))) why = '技能库存、持有和启用记录不一致，暂不自动修复';
      else if (!held && skills.some(s => aliases.includes(key(s.key)))) why = '技能启用记录已存在但库存缺失，暂不自动修复';
    }
    const nativeMax = item.editRule?.maxQuantity;
    const maxQuantity = isSkill ? 1 : isShard ? 9 : Number.isInteger(nativeMax) && nativeMax > 0 ? Math.min(99, nativeMax) : item.category === 'potion' ? 9 : 99;
    const help = isSkill ? '解锁将同步技能库存、碎片持有和启用记录；不修改剧情事件、地图或 Boss 状态。已解锁的技能不会重复添加。'
      : item.category === 'familiar_shards' ? '使魔碎片确实有数量（Grade，1–9）；使魔经验和等级另存。解锁即获得 1 个，保留现有经验、Rank 和装备状态。'
      : item.category === 'passive_shards' ? '修改数量及 GradeValue，保留 Rank。已生效的属性缓存和 Rank 9 派生技能需要额外联动，未验证的状态会具体说明。'
      : STORY_SHARDS.has(key(item.id)) ? '这会授予碎片能力，但不代替剧情、Boss 或地图进度条件，可能提前改变探索流程。' : null;
    return { id: item.id, category: item.category, editable: !why, reason: why ?? null, minQuantity: 1, maxQuantity,
      isShard, editKind: isSkill ? 'unlock' : 'quantity', currentUnlocked: (held?.quantity ?? 0) > 0,
      canUnlock: isShard && !(held?.quantity > 0) && !why, help, currentQuantity: held?.quantity ?? 0,
      action: held ? 'update' : 'add', ...(shard?.rank !== undefined ? { rank: shard.rank } : {}) };
  });
  return { supported: !reason, reason, entries };
}

function replace(buffer, edits) {
  const sorted = edits.filter(Boolean).sort((a, b) => a.start - b.start), parts = [];
  let offset = 0;
  for (const edit of sorted) {
    if (edit.start < offset || edit.end < edit.start || edit.end > buffer.length) fail('内部写入区段重叠');
    parts.push(buffer.subarray(offset, edit.start), edit.bytes); offset = edit.end;
  }
  return Buffer.concat([...parts, buffer.subarray(offset)]);
}
function propertyBytes(buffer, layout, payload) {
  const header = Buffer.from(buffer.subarray(layout.start, layout.valueStart));
  header.writeInt32LE(payload.length, layout.sizeOffset - layout.start);
  return Buffer.concat([header, payload]);
}
function inventoryDocument(buffer) {
  const r = new BinaryReader(buffer), sets = [], items = [];
  for (let i = 0; i < 129; i++) r.string();
  for (let setIndex = 0; setIndex < 15; setIndex++) {
    const start = r.offset, count = r.count(100000), entries = [];
    for (let i = 0; i < count; i++) {
      const entryStart = r.offset, id = r.string(), quantityOffset = r.offset, quantity = r.i32(), index = r.i32(); r.bytes(16);
      const item = { id, quantity, index, setIndex, start: entryStart, end: r.offset, quantityOffset };
      entries.push(item); items.push(item);
    }
    sets.push({ start, end: r.offset, entries });
  }
  r.u8(); // Preserve the opaque InventoryData separator byte.
  const start = r.offset, count = r.count(100000), entries = [];
  for (let i = 0; i < count; i++) {
    const entryStart = r.offset, id = r.string(), quantityOffset = r.offset, quantity = r.i32(), index = r.i32();
    const rank = r.i32(), gradeValue = r.f32(), rankValue = r.f32(), unknown = r.i32();
    const item = { id, quantity, index, setIndex: 15, start: entryStart, end: r.offset, quantityOffset, rank, gradeValue, rankValue, unknown };
    entries.push(item); items.push(item);
  }
  sets.push({ start, end: r.offset, entries });
  if (r.u8() !== 4 || r.offset !== r.end) fail('技能库存尾部无效');
  return { sets, items };
}
function newFlags(item) {
  // BloodSaved InventoryFlagBytes.DefaultForNewInInventory. No first-food bonus.
  const flags = Buffer.alloc(16);
  if (item.category === 'food') flags[8] = 1;
  else if (item.category !== 'seed') {
    flags[4] = 1;
    if (!['materials', 'accessory'].includes(item.category) && key(item.id) !== 'corn') flags[8] = 1;
  }
  return flags;
}
function editInventory(buffer, changes, catalogById) {
  const doc = inventoryDocument(buffer), edits = [];
  for (let setIndex = 0; setIndex < 16; setIndex++) {
    const set = doc.sets[setIndex], list = changes.filter(c => CATEGORY_SET[c.category] === setIndex);
    if (!list.length) continue;
    const modifications = [], additions = [];
    let nextIndex = Math.max(-1, ...set.entries.map(item => item.index)) + 1;
    for (const change of list) {
      const existing = set.entries.find(item => key(item.id) === key(change.actualId));
      if (existing) modifications.push({ start: existing.quantityOffset - set.start, end: existing.quantityOffset + 4 - set.start, bytes: i32(change.after) });
      else {
        if (nextIndex > 2147483647) fail('物品索引超出范围');
        const item = catalogById.get(key(change.id)), rule = shardRule(item);
        const state = setIndex === 15 ? Buffer.concat([i32(1), f32(rule.minGradeValue), f32(rule.minRankValue), i32(0)]) : newFlags(item);
        additions.push(Buffer.concat([str(change.actualId), i32(change.after), i32(nextIndex++), state]));
      }
    }
    modifications.push({ start: 0, end: 4, bytes: i32(set.entries.length + additions.length) });
    const existingBytes = replace(buffer.subarray(set.start, set.end), modifications);
    edits.push({ start: set.start, end: set.end, bytes: Buffer.concat([existingBytes, ...additions]) });
  }
  return replace(buffer, edits);
}

function shardDocument(buffer) {
  const r = new BinaryReader(buffer), groups = [], seen = new Set();
  if (r.string() !== 'None' || r.i32() !== 0) fail('碎片区段前缀无效');
  for (let groupIndex = 0; groupIndex < 5; groupIndex++) {
    const group = { maps: new Map() };
    for (let n = 0; n < 32; n++) {
      const start = r.offset, name = r.string();
      if (name === 'None') { if (r.i32() !== 0) fail('碎片区段终止符无效'); group.terminator = start; break; }
      const type = r.string(), sizeOffset = r.offset, size = r.count(32 * 1024 * 1024), index = r.i32();
      if (type !== 'MapProperty' || index !== 0) fail('不支持的碎片属性');
      const keyType = r.string(), valueType = r.string(), guid = r.u8();
      if (guid > 1) fail('碎片属性 GUID 无效'); if (guid) r.bytes(16);
      const valueStart = r.offset, end = valueStart + size, v = new BinaryReader(buffer, valueStart, end);
      const removed = v.count(100000); for (let i = 0; i < removed; i++) v.string();
      const countOffset = v.offset, count = v.count(100000), entries = [];
      for (let i = 0; i < count; i++) {
        const entryStart = v.offset, id = v.string(), fields = valueType === 'StructProperty' ? readProperties(v) : v.f32();
        const identity = `${name}:${valueType === 'StructProperty' ? '' : `${groupIndex}:`}${key(id)}`;
        if (seen.has(identity)) fail('碎片持有记录包含重复 ID'); seen.add(identity);
        entries.push({ id, fields, start: entryStart, end: v.offset });
      }
      if (v.offset !== end) fail('碎片属性长度无效');
      if (group.maps.has(name)) fail('碎片映射属性重复');
      group.maps.set(name, { start, end, valueStart, sizeOffset, type, keyType, valueType, countOffset, count, entries }); r.offset = end;
    }
    if (group.terminator === undefined) fail('碎片区段缺少终止符'); groups.push(group);
  }
  if (r.offset !== r.end) fail('碎片区段尾部无效');
  return groups;
}
function newShardState(quantity, rule) {
  return Buffer.concat([tag('Rank', 'IntProperty', i32(1)), tag('Grade', 'IntProperty', i32(quantity)),
    tag('Equipped', 'BoolProperty', Buffer.alloc(0), Buffer.from([0])),
    tag('GradeValue', 'FloatProperty', f32(interpolate(rule.minGradeValue, rule.maxGradeValue, quantity, 1, 9))),
    tag('RankValue', 'FloatProperty', f32(rule.minRankValue)), none()]);
}
function editShards(buffer, changes, catalogById) {
  const groups = shardDocument(buffer), edits = [];
  for (const [category, groupIndex] of [['conjure_shards', 0], ['directional_shards', 1], ['familiar_shards', 2], ['manipulative_shards', 3], ['passive_shards', 4], ['skill_shards', 4]]) {
    const list = changes.filter(c => c.category === category); if (!list.length) continue;
    const isSkill = category === 'skill_shards', mapName = isSkill ? 'm_Skill' : 'm_Possession';
    const group = groups[groupIndex], map = group.maps.get(mapName), modifications = [], additions = [];
    if (map && (map.keyType !== 'NameProperty' || map.valueType !== 'StructProperty')) fail('不支持的碎片持有映射');
    for (const change of list) {
      const rule = shardRule(catalogById.get(key(change.id))), existing = map?.entries.find(entry => key(entry.id) === key(change.actualId));
      if (existing) {
        const fields = propertyLayout(existing.fields);
        for (const [name, bytes] of [['Grade', i32(change.after)], ['GradeValue', f32(interpolate(rule.minGradeValue, rule.maxGradeValue, change.after, 1, 9))]]) {
          const field = fields.get(name);
          if (!field || field.size !== 4 || field.type !== (name === 'Grade' ? 'IntProperty' : 'FloatProperty')) fail('碎片字段格式无效');
          modifications.push({ start: field.valueStart - map.valueStart, end: field.end - map.valueStart, bytes });
        }
      } else {
        const state = newShardState(change.after, rule);
        const skill = isSkill ? Buffer.concat([tag('IsOn', 'BoolProperty', Buffer.alloc(0), Buffer.from([0])),
          tag('shard', 'NameProperty', str(change.actualId)),
          tag('PossessionData', 'StructProperty', state, Buffer.concat([str('PBShardPossessionData'), Buffer.alloc(16)])), none()]) : state;
        additions.push(Buffer.concat([str(change.actualId), skill]));
      }
    }
    if (map) {
      modifications.push({ start: map.countOffset - map.valueStart, end: map.countOffset + 4 - map.valueStart, bytes: i32(map.count + additions.length) });
      const payload = Buffer.concat([replace(buffer.subarray(map.valueStart, map.end), modifications), ...additions]);
      edits.push({ start: map.start, end: map.end, bytes: propertyBytes(buffer, map, payload) });
    } else {
      const payload = Buffer.concat([i32(0), i32(additions.length), ...additions]);
      edits.push({ start: group.terminator, end: group.terminator, bytes: tag(mapName, 'MapProperty', payload, Buffer.concat([str('NameProperty'), str('StructProperty')])) });
    }
  }
  return replace(buffer, edits);
}
function editStatus(buffer, changes) {
  const list = changes.filter(c => c.category === 'skill_shards');
  if (!list.length) return buffer;
  const r = new BinaryReader(buffer), values = readProperties(r), layout = propertyLayout(values).get('CurrentSkillShardList');
  if (r.i32() !== 0 || r.offset !== r.end || layout?.type !== 'MapProperty' || layout.keyType !== 'NameProperty' || layout.valueType !== 'BoolProperty') fail('技能启用记录格式尚未验证');
  const m = new BinaryReader(buffer, layout.valueStart, layout.end), removed = m.count(100000);
  for (let i = 0; i < removed; i++) m.string();
  const countOffset = m.offset, count = m.count(100000), seen = new Set();
  for (let i = 0; i < count; i++) { const id = key(m.string()); if (seen.has(id)) fail('技能启用记录包含重复 ID'); seen.add(id); if (m.u8() > 1) fail('技能启用记录布尔值无效'); }
  if (m.offset !== m.end || list.some(c => seen.has(key(c.actualId)))) fail('技能启用记录已存在或长度不一致');
  const payload = Buffer.concat([buffer.subarray(layout.valueStart, countOffset), i32(count + list.length), buffer.subarray(countOffset + 4, layout.end),
    ...list.map(c => Buffer.concat([str(c.actualId), Buffer.from([1])]))]);
  return replace(buffer, [{ start: layout.start, end: layout.end, bytes: propertyBytes(buffer, layout, payload) }]);
}
function trailerInfo(input, document) {
  const { buffer, propertiesEnd } = document, remaining = buffer.length - propertiesEnd;
  if (remaining === 0) return { padding: Buffer.alloc(0), checksum: false };
  if (![4, 20].includes(remaining) || buffer.readUInt32LE(propertiesEnd) !== 0) fail('不支持的存档尾部格式');
  if (remaining === 20 && !createHash('md5').update(input.subarray(0, -16)).digest().equals(input.subarray(-16))) fail('存档 MD5 校验失败，请重新导入未损坏的存档');
  return { padding: Buffer.alloc(4), checksum: remaining === 20 };
}

/** Pure in-memory writer. It never opens or overwrites any file. */
export function buildEditedSave(input, requests, { catalog } = {}) {
  if (!Array.isArray(requests) || requests.length > 1000) fail('修改列表无效或过长');
  const parsed = parseGvas(input);
  if (parsed.header.className === CLASSIC2_CLASS) return editClassic2Save(input, requests, parsed);
  const save = readBloodstainedSave(input), capabilities = getEditCapabilities(save, catalog);
  if (!capabilities.supported) fail(capabilities.reason);
  const trailer = trailerInfo(input, parsed.document), lookup = indexCatalog(catalog), seen = new Set(), changes = [];
  const caps = new Map(capabilities.entries.map(entry => [key(entry.id), entry]));
  // Inspect all native maps, including duplicate possession IDs masked by the read model.
  shardDocument(parsed.properties.ShardPossession);
  for (const request of requests) {
    if (!request || typeof request.id !== 'string' || !Object.keys(request).every(k => ['id', 'quantity', 'unlock'].includes(k))) fail('修改条目只能包含 id 和 quantity，技能解锁使用 id 和 unlock');
    const item = lookup.get(key(request.id)); if (!item) fail(`未知物品 ID：${request.id}`);
    const identity = key(item.id); if (seen.has(identity)) fail(`重复修改物品：${item.id}`); seen.add(identity);
    const cap = caps.get(identity); if (!cap.editable) fail(`${item.id}：${cap.reason}`);
    let quantity;
    if (cap.editKind === 'unlock') {
      if (request.unlock !== true || Object.hasOwn(request, 'quantity')) fail(`${item.id} 只支持解锁（unlock: true），不编辑技能数量`);
      quantity = cap.currentUnlocked ? cap.currentQuantity : 1;
    } else {
      if (Object.hasOwn(request, 'unlock')) fail(`${item.id} 请使用 quantity 设置碎片数量，解锁等于数量 1`);
      quantity = request.quantity;
      if (!Number.isSafeInteger(quantity) || quantity < cap.minQuantity || quantity > cap.maxQuantity) fail(`${item.id} 数量必须为 ${cap.minQuantity}–${cap.maxQuantity} 的正整数`);
    }
    const aliases = new Set([item.id, ...(item.aliases ?? [])].map(key)), held = save.inventory.find(entry => aliases.has(key(entry.id)));
    if (quantity !== cap.currentQuantity) changes.push({ id: item.id, actualId: held?.id ?? item.id, before: cap.currentQuantity, after: quantity, action: cap.action, category: item.category,
      ...(cap.editKind === 'unlock' ? { editKind: 'unlock' } : {}) });
  }
  if (!changes.length) return { buffer: Buffer.from(input), changes: [], warnings: [] };
  const p = parsed.properties, sections = new Map([
    ['InventoryData', editInventory(p.InventoryData, changes, lookup)],
  ]);
  if (changes.some(c => c.category.endsWith('_shards'))) sections.set('ShardPossession', editShards(p.ShardPossession, changes, lookup));
  if (changes.some(c => c.category === 'skill_shards')) sections.set('StatusData', editStatus(p.StatusData, changes));
  const edits = [];
  for (const [name, section] of sections) {
    const layout = parsed.document.tags.get(name);
    if (layout?.type !== 'ArrayProperty' || layout.innerType !== 'ByteProperty') fail(`不支持的 ${name} 区段`);
    edits.push({ start: layout.start, end: layout.end, bytes: propertyBytes(parsed.document.buffer, layout, Buffer.concat([i32(section.length), section])) });
  }
  let output = replace(parsed.document.buffer.subarray(0, parsed.document.propertiesEnd), edits);
  output = Buffer.concat([output, trailer.padding]);
  if (parsed.header.encoded) for (let i = 0; i < output.length; i++) output[i] ^= (i + 0x3a) % 0xff;
  if (trailer.checksum) output = Buffer.concat([output, createHash('md5').update(output).digest()]);
  const verified = readBloodstainedSave(output), afterCaps = getEditCapabilities(verified, catalog);
  for (const change of changes) {
    const after = afterCaps.entries.find(entry => entry.id === change.id);
    if (!after?.editable || after.currentQuantity !== change.after) fail(`写入后验证失败：${change.id}`);
  }
  trailerInfo(output, parseGvas(output).document);
  return { buffer: output, changes: changes.map(({ actualId, ...change }) => change), warnings: [
    '修改库存不会触发游戏事件、料理首次食用奖励或成就；游戏内收藏率仍需实际读档核验。',
    ...(changes.some(c => c.category.endsWith('_shards')) ? ['碎片按本机游戏表重算 GradeValue；Rank、RankValue 和装备状态保留，新碎片从 Rank 1 开始。'] : []),
    ...(changes.some(c => c.category === 'familiar_shards') ? ['使魔数量对应 Grade；StatusData 中独立保存的使魔经验保持不变，新使魔从初始经验开始。'] : []),
    ...(changes.some(c => c.category === 'skill_shards' || STORY_SHARDS.has(key(c.id))) ? ['能力解锁不修改剧情、Boss 或地图标记，可能提前改变探索流程；已解锁能力不重复添加。'] : []),
  ] };
}
import { CLASSIC2_CLASS, classic2Capabilities, editClassic2Save } from './classic2-save.mjs';
