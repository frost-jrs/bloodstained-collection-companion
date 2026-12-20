import { createHash } from 'node:crypto';
import { parseGvas, propertyLayout, SaveFormatError } from './gvas.mjs';

export const CLASSIC2_CLASS = '/Script/ProjectBlood.PBC2SaveGameData';
const fail = message => { throw new SaveFormatError(message); };
const labels = ['药剂', '乙醚', '符咒', '消耗品 4（名称待确认）', '掠夺指环', '荷鲁斯之眼', '传送石'];
const currencies = [
  { id: 'Classic2Coins', field: 'Coins', name: '金币', category: 'classic2_currency', maxQuantity: 999999 },
  { id: 'Classic2Remnants', field: 'Remnants', name: '遗骸／疑似恶魔心脏（Remnants）', category: 'classic2_currency', maxQuantity: 999999 },
];
const quantityNotes = '消耗品顺序由玩家实测确认，第 4 项名称未确认。Remnants 对应遗骸，是否为所指恶魔心脏需对照游戏确认。编辑上限不代表游戏实际携带上限。';
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const str = s => Buffer.concat([i32(Buffer.byteLength(s) + 1), Buffer.from(s), Buffer.from([0])]);
const unlockGroups = [
  { field: 'HasLogaethPage', count: 16, prefix: 'Classic2Page', name: '书页', category: 'classic2_pages', label: '经典模式 2 · 书页' },
  { field: 'OwnedAttackShards', count: 9, prefix: 'Classic2Attack', name: '攻击碎片', category: 'classic2_attack', label: '经典模式 2 · 攻击碎片' },
  { field: 'OwnedPassiveShards', count: 3, prefix: 'Classic2Passive', name: '被动碎片', category: 'classic2_passive', label: '经典模式 2 · 被动碎片' },
  { field: 'OwnedAbilityShards', count: 7, prefix: 'Classic2Ability', name: '能力碎片', category: 'classic2_ability', label: '经典模式 2 · 能力碎片' },
];
const unlockNotes = '按存档数组顺序编号，具体书页位置和碎片名称待映射。仅写入持有标记，不模拟商人交易或修改当前装备；剧情、结局和能力效果需实际读档核验。';
const stagePattern = /^Levels\/Region_\d{1,2}\/[A-Za-z0-9_]+\/Classic2_[A-Za-z0-9_]+$/;
const stageLabel = stage => stage.includes('DungeonEntranceFinal') ? '最终迷宫入口（非已验证 Boss 门前）' : stage.includes('DungeonFinal') ? '最终迷宫（落点待验证）' : stage.split('/').at(-1);
export function readClassic2Save(parsed) {
  const { header, properties: p } = parsed, info = p.Info;
  if (header.className !== CLASSIC2_CLASS || !/^Classic2_Slot\d{1,3}$/.test(info?.SlotName || '')) fail('无效的经典模式 2 存档');
  const counts = info.ConsumableCounts;
  const layout = propertyLayout(info)?.get('ConsumableCounts');
  if (layout?.type !== 'ArrayProperty' || layout.innerType !== 'IntProperty' || !Array.isArray(counts) || counts.length !== 7 || counts.some(n => !Number.isInteger(n) || n < 0)) fail('不支持的经典模式 2 消耗品结构');
  const resources = currencies.map(def => {
    const tag = propertyLayout(info).get(def.field), quantity = info[def.field] ?? 0;
    if (tag && (tag.type !== 'IntProperty' || tag.size !== 4 || !Number.isInteger(quantity) || quantity < 0)) fail('不支持的经典模式 2 资源结构');
    return { ...def, quantity };
  });
  const unlocks = unlockGroups.flatMap(group => {
    const tag = propertyLayout(info).get(group.field), values = info[group.field];
    if (!tag) return [];
    if (tag.type !== 'ArrayProperty' || tag.innerType !== 'BoolProperty' || tag.size !== group.count + 4 || !Array.isArray(values) || values.length !== group.count || values.some(v => typeof v !== 'boolean')) fail(`不支持的 ${group.field} 解锁结构`);
    return values.map((value, index) => ({ id: group.prefix + (index + 1), field: group.field, index, name: `${group.name} ${index + 1}`, category: group.category,
      categoryLabel: group.label, editKind: 'unlock', maxQuantity: 1, quantity: value ? 1 : 0 }));
  });
  const stageTag = propertyLayout(info).get('StageName');
  const destinations = Array.isArray(info.MapHistoryTotal) ? [...new Set([info.StageName, ...info.MapHistoryTotal])].filter(s => typeof s === 'string' && stagePattern.test(s)) : [];
  const travel = stageTag && ['NameProperty','StrProperty'].includes(stageTag.type) && stagePattern.test(info.StageName) && destinations.length ? [{
    id: 'Classic2Destination', name: '读档场景（实验）', category: 'classic2_travel', categoryLabel: '经典模式 2 · 读档场景',
    editKind: 'destination', currentValue: info.StageName, quantity: null, choices: destinations.map(value => ({ value, label: stageLabel(value) })),
  }] : [];
  return { kind: 'classic2', header, info: { slotName: info.SlotName, gameMode: 'Classic II', roomId: info.StageName, raw: info },
    consumableCounts: [...counts], inventory: [...counts.map((quantity, i) => ({ id: `Classic2Consumable${i + 1}`, name: labels[i], quantity, category: 'classic2_consumables', maxQuantity: 99 })), ...resources, ...unlocks, ...travel],
    shards: [], records: { totalItem: {} }, map: { position: null }, diagnostics: { saveVersion: info.Version } };
}
export function classic2Capabilities(save) {
  const h = save.header;
  const supported = h.saveVersion === 2 && [517, 522].includes(h.packageVersion) && h.engine.major === 4 && h.engine.minor === 22 && h.engine.patch === 3 && save.diagnostics.saveVersion === 250310;
  const reason = supported ? null : '此经典模式 2 存档版本尚未验证写入';
  return { supported, reason, entries: save.inventory.map(item => ({ id: item.id, name: item.name, currentQuantity: item.quantity, editable: supported,
    currentValue: item.currentValue, choices: item.choices,
    reason, editKind: item.editKind || 'quantity', currentUnlocked: item.editKind === 'unlock' ? item.quantity > 0 : undefined,
    help: item.editKind === 'unlock' ? '只支持解锁，保留已获得的书页与碎片。' : undefined,
    minQuantity: 0, maxQuantity: item.maxQuantity, action: item.editKind === 'unlock' ? 'unlock' : 'update', isShard: false })) };
}
export function classic2Snapshot(save) {
  const entries = save.inventory.map(item => ({ ...item, nameEn: item.id, categoryLabel: item.categoryLabel || (item.category === 'classic2_currency' ? '经典模式 2 · 货币与遗骸' : '经典模式 2 · 消耗品'),
    status: item.editKind === 'destination' ? 'unknown' : item.quantity > 0 ? 'obtained' : 'missing', locations: [], evidence: ['classic2-count'], evidenceLabels: ['经典模式 2 存档记录'],
    notes: item.editKind === 'destination' ? '仅修改 StageName。从存档已访问区域中选择，不修改出生点、区域显示名称、门锁、Boss 或剧情标记。实际落点及通行条件需实机验证，可能无法出现在 Boss 门前。' : item.editKind === 'unlock' ? unlockNotes : quantityNotes }));
  const summary = [...new Set(entries.map(item => item.category))].map(category => {
    const items = entries.filter(e => e.category === category), obtained = items.filter(e => e.quantity > 0).length;
    return { category, label: items[0].categoryLabel, total: items.length, obtained, missing: items.length - obtained, unknown: 0 };
  });
  return { schemaVersion: 1, slotId: save.slotId || save.info.slotName, fileName: save.fileName || `${save.info.slotName}.sav`, modifiedAt: save.modifiedAt || null,
    kind: 'classic2', roleId: 'dominique', roleLabel: '多米尼克', collectionSupported: false, nickname: '', character: '多米尼克', mode: 'Classic II', roomId: save.info.roomId,
    entries, summary,
    warnings: ['消耗品支持 0–99，金币和遗骸支持 0–999999。书页与三类碎片支持解锁，保留交易和装备记录。', quantityNotes, unlockNotes,
      ...unlockGroups.filter(g => !Object.hasOwn(save.info.raw, g.field)).map(g => `${g.label}字段缺失，暂不提供该分类编辑。`)], diagnostics: { ...save.diagnostics, metric: 'save_records', nativeFlagsVerified: false } };
}
export function editClassic2Save(input, requests, parsed) {
  const save = readClassic2Save(parsed), caps = classic2Capabilities(save);
  if (!caps.supported) fail(caps.reason);
  const { buffer, propertiesEnd } = parsed.document, trailing = buffer.length - propertiesEnd;
  if (![0, 4, 20].includes(trailing) || (trailing && buffer.readUInt32LE(propertiesEnd) !== 0)) fail('不支持的存档尾部格式');
  if (trailing === 20 && !createHash('md5').update(input.subarray(0, -16)).digest().equals(input.subarray(-16))) fail('存档 MD5 校验失败');
  const layout = propertyLayout(parsed.properties.Info).get('ConsumableCounts');
  let output = Buffer.from(buffer.subarray(0, trailing === 20 ? -16 : buffer.length));
  const seen = new Set(), changes = [], additions = [], replacements = [];
  for (const request of requests) {
    if (!request || typeof request.id !== 'string' || Object.keys(request).some(k => !['id', 'quantity', 'unlock', 'destination'].includes(k))) fail('修改条目只能包含 id 及对应的 quantity、unlock 或 destination');
    const index = save.inventory.findIndex(item => item.id === request.id);
    if (index < 0) fail('未知经典模式 2 消耗品');
    if (seen.has(index)) fail('重复修改消耗品');
    seen.add(index);
    const item = save.inventory[index];
    if (item.editKind === 'destination') {
      if (Object.keys(request).some(k => !['id','destination'].includes(k)) || typeof request.destination !== 'string' || !item.choices.some(c => c.value === request.destination)) fail('读档场景只能选择本存档已访问的受支持场景');
      if (request.destination === item.currentValue) continue;
      const tag = propertyLayout(parsed.properties.Info).get('StageName'), payload = str(request.destination);
      const prefix = Buffer.from(output.subarray(tag.start, tag.valueStart));
      prefix.writeInt32LE(payload.length, tag.sizeOffset - tag.start);
      replacements.push({ start: tag.start, end: tag.end, bytes: Buffer.concat([prefix, payload]) });
      changes.push({ id: request.id, before: item.currentValue, after: request.destination, action: 'destination', editKind: 'destination', category: item.category });
      continue;
    }
    if (Object.hasOwn(request, 'destination')) fail('此条目不支持场景修改');
    if (item.editKind === 'unlock') {
      if (request.unlock !== true || Object.hasOwn(request, 'quantity')) fail('书页及碎片只支持 unlock: true，不支持数量或取消解锁');
      if (item.quantity) continue;
      const tag = propertyLayout(parsed.properties.Info).get(item.field);
      output.writeUInt8(1, tag.valueStart + 4 + item.index);
      changes.push({ id: request.id, before: 0, after: 1, action: 'unlock', editKind: 'unlock', category: item.category });
      continue;
    }
    if (Object.hasOwn(request, 'unlock')) fail('消耗品与货币只能使用 quantity');
    if (!Number.isInteger(request.quantity) || request.quantity < 0 || request.quantity > item.maxQuantity) fail(`数量必须为 0–${item.maxQuantity} 的整数`);
    if (request.quantity === item.quantity) continue;
    if (index < 7) output.writeInt32LE(request.quantity, layout.valueStart + 4 + index * 4);
    else {
      const tag = propertyLayout(parsed.properties.Info).get(item.field);
      if (tag) output.writeInt32LE(request.quantity, tag.valueStart);
      else additions.push(Buffer.concat([str(item.field), str('IntProperty'), i32(4), i32(0), Buffer.from([0]), i32(request.quantity)]));
    }
    changes.push({ id: request.id, before: item.quantity, after: request.quantity, action: 'update', category: item.category });
  }
  if (!changes.length) return { buffer: Buffer.from(input), changes, warnings: [] };
  if (additions.length || replacements.length) {
    const info = parsed.document.tags.get('Info'), added = Buffer.concat(additions);
    // Default-valued UE fields may be absent. Insert their tags before Info's None.
    const at = info.end - str('None').length;
    output.writeInt32LE(info.size + added.length + replacements.reduce((n,r) => n + r.bytes.length - (r.end-r.start),0), info.sizeOffset);
    if (added.length) replacements.push({ start: at, end: at, bytes: added });
    for (const r of replacements.sort((a,b) => b.start-a.start)) output = Buffer.concat([output.subarray(0,r.start),r.bytes,output.subarray(r.end)]);
  }
  if (parsed.header.encoded) for (let i = 0; i < output.length; i++) output[i] ^= (i + 0x3a) % 0xff;
  const result = trailing === 20 ? Buffer.concat([output, createHash('md5').update(output).digest()]) : output;
  const verified = readClassic2Save(parseGvas(result));
  for (const change of changes) {
    const item = verified.inventory.find(e => e.id === change.id);
    if ((change.editKind === 'destination' ? item?.currentValue : item?.quantity) !== change.after) fail('经典模式 2 写入回读失败');
  }
  return { buffer: result, changes, warnings: [quantityNotes, ...(changes.some(c => c.editKind === 'unlock') ? [unlockNotes] : []),
    ...(changes.some(c => c.editKind === 'destination') ? ['实验性场景修改未验证实际出生点。门锁和剧情仍按原存档判定，显示的区域名称可能暂时保留旧值。'] : []),
    '不增加累计获得或兑换记录，不保证触发成就。请退出游戏后保存并重新读档确认。'] };
}
