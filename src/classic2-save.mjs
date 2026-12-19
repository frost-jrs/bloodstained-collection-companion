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
  return { kind: 'classic2', header, info: { slotName: info.SlotName, gameMode: 'Classic II', roomId: info.StageName, raw: info },
    consumableCounts: [...counts], inventory: [...counts.map((quantity, i) => ({ id: `Classic2Consumable${i + 1}`, name: labels[i], quantity, category: 'classic2_consumables', maxQuantity: 99 })), ...resources],
    shards: [], records: { totalItem: {} }, map: { position: null }, diagnostics: { saveVersion: info.Version } };
}
export function classic2Capabilities(save) {
  const h = save.header;
  const supported = h.saveVersion === 2 && [517, 522].includes(h.packageVersion) && h.engine.major === 4 && h.engine.minor === 22 && h.engine.patch === 3 && save.diagnostics.saveVersion === 250310;
  const reason = supported ? null : '此经典模式 2 存档版本尚未验证写入';
  return { supported, reason, entries: save.inventory.map(item => ({ id: item.id, name: item.name, currentQuantity: item.quantity, editable: supported,
    reason, editKind: 'quantity', minQuantity: 0, maxQuantity: item.maxQuantity, action: 'update', isShard: false })) };
}
export function classic2Snapshot(save) {
  const entries = save.inventory.map(item => ({ ...item, nameEn: item.id, categoryLabel: item.category === 'classic2_currency' ? '经典模式 2 · 货币与遗骸' : '经典模式 2 · 消耗品',
    status: item.quantity > 0 ? 'obtained' : 'missing', locations: [], evidence: ['classic2-count'], evidenceLabels: ['ConsumableCounts 数量'],
    notes: quantityNotes }));
  const summary = ['classic2_consumables', 'classic2_currency'].map(category => {
    const items = entries.filter(e => e.category === category), obtained = items.filter(e => e.quantity > 0).length;
    return { category, label: items[0].categoryLabel, total: items.length, obtained, missing: items.length - obtained, unknown: 0 };
  });
  return { schemaVersion: 1, slotId: save.slotId || save.info.slotName, fileName: save.fileName || `${save.info.slotName}.sav`, modifiedAt: save.modifiedAt || null,
    kind: 'classic2', roleId: 'dominique', roleLabel: '多米尼克', collectionSupported: false, nickname: '', character: '多米尼克', mode: 'Classic II', roomId: save.info.roomId,
    entries, summary,
    warnings: ['消耗品支持 0–99，金币和遗骸支持 0–999999。只修改当前数量，累计获得记录保留。', quantityNotes], diagnostics: { ...save.diagnostics, metric: 'save_records', nativeFlagsVerified: false } };
}
export function editClassic2Save(input, requests, parsed) {
  const save = readClassic2Save(parsed), caps = classic2Capabilities(save);
  if (!caps.supported) fail(caps.reason);
  const { buffer, propertiesEnd } = parsed.document, trailing = buffer.length - propertiesEnd;
  if (![0, 4, 20].includes(trailing) || (trailing && buffer.readUInt32LE(propertiesEnd) !== 0)) fail('不支持的存档尾部格式');
  if (trailing === 20 && !createHash('md5').update(input.subarray(0, -16)).digest().equals(input.subarray(-16))) fail('存档 MD5 校验失败');
  const layout = propertyLayout(parsed.properties.Info).get('ConsumableCounts');
  let output = Buffer.from(buffer.subarray(0, trailing === 20 ? -16 : buffer.length));
  const seen = new Set(), changes = [], additions = [];
  for (const request of requests) {
    if (!request || typeof request.id !== 'string' || Object.keys(request).some(k => !['id', 'quantity'].includes(k))) fail('经典模式 2 修改条目只能包含 id 和 quantity');
    const index = save.inventory.findIndex(item => item.id === request.id);
    if (index < 0) fail('未知经典模式 2 消耗品');
    if (seen.has(index)) fail('重复修改消耗品');
    seen.add(index);
    const item = save.inventory[index];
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
  if (additions.length) {
    const info = parsed.document.tags.get('Info'), added = Buffer.concat(additions);
    // Default-valued UE fields may be absent. Insert their tags before Info's None.
    const at = info.end - str('None').length;
    output.writeInt32LE(info.size + added.length, info.sizeOffset);
    output = Buffer.concat([output.subarray(0, at), added, output.subarray(at)]);
  }
  if (parsed.header.encoded) for (let i = 0; i < output.length; i++) output[i] ^= (i + 0x3a) % 0xff;
  const result = trailing === 20 ? Buffer.concat([output, createHash('md5').update(output).digest()]) : output;
  const verified = readClassic2Save(parseGvas(result));
  for (const change of changes) if (verified.inventory.find(e => e.id === change.id)?.quantity !== change.after) fail('经典模式 2 写入回读失败');
  return { buffer: result, changes, warnings: [quantityNotes, '只修改当前数量，不增加累计获得或兑换记录，不保证触发成就。请退出游戏后保存并重新读档确认。'] };
}
