import { saveCharacterRole } from './characters.mjs';

const EVIDENCE_LABELS = {
  'inventory-quantity': '背包数量大于 0',
  'game-record-with-inventory-entry': '库存条目与历史获得计数相互印证',
  'shard-possession': '碎片持有/强化记录',
  'record-only': '只有图鉴/累计记录，不能确认曾获得',
};
// UE FName identifiers are case-insensitive. Preserve spelling for diagnostics;
// normalize only lookup keys, never remove accents or use fuzzy name matching.
export const itemKey = value => String(value).normalize('NFC').toLowerCase();
export function buildSnapshot(save, catalog) {
  if (save.kind === 'classic2') return classic2Snapshot(save);
  const inventory = new Map(save.inventory.map(i => [itemKey(i.id), i]));
  for (const shard of save.shards) inventory.set(itemKey(shard.id), shard);
  const warnings = [], totalItem = new Map(Object.entries(save.records.totalItem).map(([k,v]) => [itemKey(k),v]));
  const nativeFlagsVerified = catalog.nativeFlagsVerified === true;
  const role = saveCharacterRole(save), isMiriam = role.collectionSupported;
  const normal = /::Normal$/i.test(save.info.gameMode || '::Normal');
  if (!isMiriam) warnings.push(`此存档角色为 ${role.roleLabel}。该角色目录未验证，仅显示存档记录，不能据此推断角色可使用的全部物品。`);
  if (!normal) warnings.push(`当前模式为 ${save.info.gameMode}，目录可获取性和原版位置提示可能不适用。`);
  if (isMiriam) warnings.push(nativeFlagsVerified
    ? '已读取本机物品表的游戏计数字段，可筛选计数候选。该比例尚未与游戏原生统计逐项核验，DLC、角色、派生技能仍需按范围核对。'
    : '统计为目录覆盖率，不等同游戏原生收藏率。目录包含 DLC、借阅书籍、其他角色或派生技能；请结合范围筛选。');
  const visibleCatalog = isMiriam ? catalog.entries : catalog.entries.filter(item => [item.id, ...(item.aliases || [])].some(id => inventory.has(itemKey(id))));
  const entries = visibleCatalog.map(item => {
    const keys = [item.id, ...(item.aliases || [])].map(itemKey);
    const record = keys.map(k => inventory.get(k)).find(Boolean), history = Math.max(0, ...keys.map(k => totalItem.get(k) ?? 0));
    const evidence = [...(record?.evidence ?? [])];
    let status;
    if (record?.acquired === true || (record && history > 0)) {
      status = 'obtained';
      if (record && history > 0 && !evidence.includes('game-record-with-inventory-entry')) evidence.push('game-record-with-inventory-entry');
    }
    else if (record || history > 0 || !isMiriam || !normal) status = 'unknown';
    else status = 'missing';
    if (!record && history > 0) evidence.push('record-only');
    return {
      ...item, saveId: record?.id ?? null, status, quantity: record?.quantity ?? 0, rank: record?.rank ?? null, grade: record?.grade ?? null,
      historyTotal: history, evidence, evidenceLabels: evidence.map(key => EVIDENCE_LABELS[key] || key),
      acquiredFlag: record?.acquiredFlag ?? null, firstConsumed: record?.firstConsumed ?? null,
      notes: [item.notes, item.collectionScope === 'dlc' ? '属于已核实 DLC；是否安装对应内容需另行核对。' : '',
        status === 'unknown' ? '现有证据不足，未计入已获得或确认缺失。' : '',
        item.category === 'skill_shards' ? '此类包含被动碎片强化派生技能，不能与游戏碎片收藏分母直接相加。' : ''].filter(Boolean).join(' '),
    };
  });
  const known = new Set(entries.flatMap(e => [e.id, ...(e.aliases || [])].map(itemKey))), unmatched = [];
  for (const item of inventory.values()) {
    if (known.has(itemKey(item.id))) continue;
    unmatched.push(item.id);
    entries.push({ id: item.id, name: item.id, nameEn: item.id, category: 'unmapped', categoryLabel: '未映射存档条目',
      status: item.acquired ? 'obtained' : 'unknown', quantity: item.quantity, rank: item.rank ?? null, grade: item.grade ?? null,
      collectionScope: 'unknown', countsTowardNativeCompletion: null, historyTotal: item.historyTotal || 0,
      evidence: item.evidence, evidenceLabels: (item.evidence || []).map(k => EVIDENCE_LABELS[k] || k),
      locations: [], source: 'local-save', notes: '当前目录没有此 ID，已保留存档证据。' });
  }
  if (unmatched.length) warnings.push(`存档中 ${unmatched.length} 个 ID 尚未映射目录，列入“未映射存档条目”，不会丢弃。`);
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.category)) groups.set(entry.category, { category: entry.category, label: entry.categoryLabel, total: 0, obtained: 0, missing: 0, unknown: 0 });
    const group = groups.get(entry.category); group.total++; group[entry.status]++;
  }
  const summary = [...groups.values()].map(g => ({ ...g, percent: Number((g.obtained / g.total * 100).toFixed(1)) }));
  return {
    schemaVersion: 1, slotId: save.slotId || save.info.slotName, fileName: save.fileName || `${save.info.slotName}.sav`,
    modifiedAt: save.modifiedAt || null, character: save.info.characterName || role.roleLabel,
    nickname: save.info.characterName || '',
    ...role, mode: save.info.gameMode, roomId: save.info.roomId, areaId: save.info.areaId,
    level: save.info.level, mapCompleteness: save.info.mapCompleteness, position: save.map.position,
    summary, entries, warnings,
    diagnostics: { ...save.diagnostics, nativeCompletionVerified: false, nativeFlagsVerified, catalogMode: nativeFlagsVerified ? 'local-game' : 'open-source', catalogEntries: catalog.entries.length,
      displayedEntries: entries.length, unmappedIds: unmatched, catalogSource: catalog.source || catalog.sources,
      metric: !isMiriam ? 'save_records' : nativeFlagsVerified ? 'native_flag_candidates' : 'catalogue_coverage', nativeCounts: catalog.nativeCounts || null },
  };
}
import { classic2Snapshot } from './classic2-save.mjs';
