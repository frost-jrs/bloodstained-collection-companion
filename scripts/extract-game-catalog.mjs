#!/usr/bin/env node
// Read-only extraction of selected UE4.22 PAK-v8 resources. No game writes.
import { open, readdir, mkdir, writeFile, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { ROOT, ASSET_ROOT } from '../src/config.mjs';

const root = ASSET_ROOT;
const wanted = /^(?:BloodstainedRotN\/Content\/)?(?:Core\/DataTable\/(?:Item\/PB_DT_ItemMaster|PB_DT_ShardMaster)\.(?:uasset|uexp)|(?:Core\/StringTable|L10N\/(?:en|zh|zh-Hant)\/Core\/StringTable)\/PBMasterStringTable\.(?:uasset|uexp))$/i;
class Cursor {
  constructor(bytes) { this.bytes = bytes; this.p = 0; }
  u8() { return this.bytes.readUInt8(this.p++); }
  i32() { const result = this.bytes.readInt32LE(this.p); this.p += 4; return result; }
  u64() { const result = Number(this.bytes.readBigUInt64LE(this.p)); this.p += 8; if (!Number.isSafeInteger(result)) throw new Error('Unsafe PAK offset'); return result; }
  str() { const n = this.i32(); if (Math.abs(n) > 32768) throw new Error('Invalid PAK string length'); const wide = n < 0; const size = wide ? -n * 2 : n; const result = this.bytes.toString(wide ? 'utf16le' : 'utf8', this.p, this.p + size).replace(/\0$/, ''); this.p += size; return result; }
  name(names) { const index = this.i32(); const number = this.i32(); if (index < 0 || index >= names.length) throw new Error(`Invalid asset name index ${index}`); return names[index] + (number ? `_${number - 1}` : ''); }
}
async function exactRead(handle, at, size) {
  if (size < 0 || size > 64 * 1024 * 1024) throw new Error(`Resource too large: ${size}`);
  const bytes = Buffer.alloc(size);
  const result = await handle.read(bytes, 0, size, at);
  if (result.bytesRead !== size) throw new Error('Truncated PAK resource');
  return bytes;
}
async function selectedEntries(pakPath) {
  const handle = await open(pakPath, 'r');
  try {
    const stat = await handle.stat();
    const tail = await exactRead(handle, stat.size - 512, 512);
    const magic = Buffer.from([0xe1, 0x12, 0x6f, 0x5a]);
    const at = tail.lastIndexOf(magic);
    if (at < 17) throw new Error('Missing PAK footer');
    const version = tail.readUInt32LE(at + 4);
    if (version !== 8 || tail[at - 1] !== 0) throw new Error(`Only unencrypted PAK v8 is supported (got ${version})`);
    const offset = Number(tail.readBigUInt64LE(at + 8));
    const size = Number(tail.readBigUInt64LE(at + 16));
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + size > stat.size) throw new Error('Invalid PAK index range');
    const bytes = await exactRead(handle, offset, size);
    const hash = createHash('sha1').update(bytes).digest();
    if (!hash.equals(tail.subarray(at + 24, at + 44))) throw new Error('PAK index SHA-1 mismatch');
    const r = new Cursor(bytes);
    const mountPoint = r.str();
    const count = r.i32();
    if (count < 0 || count > 1000000) throw new Error('Invalid PAK entry count');
    const selected = [];
    for (let i = 0; i < count; i++) {
      const filename = r.str();
      const entry = { filename, offset: r.u64(), compressed: r.u64(), size: r.u64(), compression: r.u8(), blocks: [] };
      r.p += 20;
      if (entry.compression !== 0) {
        const blocks = r.i32();
        if (blocks < 0 || blocks > 100000) throw new Error('Invalid PAK compression blocks');
        for (let n = 0; n < blocks; n++) entry.blocks.push([r.u64(), r.u64()]);
      }
      entry.flags = r.u8();
      entry.blockSize = r.i32();
      entry.headerSize = 50 + (entry.compression !== 0 ? 4 + 16 * entry.blocks.length : 0);
      if (wanted.test(filename)) selected.push(entry);
    }
    if (r.p !== bytes.length) throw new Error(`PAK index format changed (${r.p}/${bytes.length})`);
    return { handle, selected, mountPoint, count, stat };
  } catch (error) { await handle.close(); throw error; }
}
async function extract(handle, entry) {
  if (entry.flags & 1) throw new Error(`Encrypted resource unsupported: ${entry.filename}`);
  let bytes;
  if (entry.compression === 0) bytes = await exactRead(handle, entry.offset + entry.headerSize, entry.size);
  else {
    if (entry.compression !== 1) throw new Error(`Only zlib resources supported: ${entry.filename}`);
    const parts = [];
    for (const [start, end] of entry.blocks) parts.push(inflateSync(await exactRead(handle, entry.offset + start, end - start), { maxOutputLength: 64 * 1024 * 1024 }));
    bytes = Buffer.concat(parts);
  }
  if (bytes.length !== entry.size) throw new Error(`Extracted size mismatch: ${entry.filename}`);
  return bytes;
}

export async function extractGameCatalog(game, { outputDirectory = path.join(ROOT, 'data', 'local-game'), pakSignature, log = console.log } = {}) {
const output = outputDirectory;
await mkdir(output, { recursive: true });
const pakDir = path.join(game, 'BloodstainedRotN', 'Content', 'Paks');
const files = (await readdir(pakDir)).filter(name => /^pakchunk\d+-WindowsNoEditor\.pak$/.test(name)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
const manifest = [];
const allPaks = [];
for (const file of files) {
  const { handle, selected, mountPoint, count, stat } = await selectedEntries(path.join(pakDir, file));
  allPaks.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
  try {
    for (const entry of selected) {
      const bytes = await extract(handle, entry);
      const relative = entry.filename.replaceAll('\\', '/').replace(/^BloodstainedRotN\/Content\//, '');
      if (relative.split('/').includes('..') || path.isAbsolute(relative)) throw new Error('Unsafe PAK resource path');
      const destination = path.join(output, relative);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
      manifest.push({ file, path: entry.filename, relative, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), pakSize: stat.size, pakMtime: stat.mtime.toISOString() });
      log(`${file}: ${relative} (${bytes.length})`);
    }
    log(`${file}: read ${count} index entries; ${selected.length} selected; mount=${mountPoint}`);
  } finally { await handle.close(); }
}
await writeFile(path.join(output, 'manifest.json'), `${JSON.stringify({ schemaVersion: 1, game, files: manifest }, null, 2)}\n`, 'utf8');

async function assetReader(relative) {
  const header = await readFile(path.join(output, `${relative}.uasset`));
  const data = await readFile(path.join(output, `${relative}.uexp`));
  const h = new Cursor(header);
  if (h.i32() !== -1641380927 || h.i32() !== -7) throw new Error('Unsupported UAsset summary');
  h.p = 20;
  const customVersions = h.i32();
  if (customVersions < 0 || customVersions > 1000) throw new Error('Invalid UAsset custom versions');
  h.p += customVersions * 20;
  h.i32(); // TotalHeaderSize
  h.str(); // FolderName
  h.i32(); // PackageFlags
  const count = h.i32();
  const namesOffset = h.i32();
  if (count < 1 || count > 100000 || namesOffset < h.p || namesOffset >= header.length) throw new Error('Invalid UAsset name map');
  h.p = namesOffset;
  const names = [];
  for (let i = 0; i < count; i++) { names.push(h.str()); h.p += 4; }
  return { names, reader: new Cursor(data), data };
}
function taggedProperties(r, names) {
  const props = {};
  while (true) {
    const name = r.name(names);
    if (name === 'None') return props;
    const type = r.name(names);
    const size = r.i32();
    r.i32(); // ArrayIndex
    if (size < 0 || size > 64 * 1024 * 1024) throw new Error(`Invalid ${name} property size`);
    let value;
    if (type === 'BoolProperty') value = Boolean(r.u8());
    if (type === 'ByteProperty' || type === 'EnumProperty') r.name(names);
    if (type === 'StructProperty') { r.name(names); r.p += 16; }
    if (type === 'ArrayProperty' || type === 'SetProperty') r.name(names);
    if (type === 'MapProperty') { r.name(names); r.name(names); }
    if (r.u8() !== 0) r.p += 16; // optional property GUID
    const end = r.p + size;
    if (end > r.bytes.length) throw new Error(`Truncated ${name} property`);
    if (type === 'StrProperty') value = r.str();
    else if (type === 'NameProperty' || type === 'EnumProperty' || type === 'ByteProperty' && size === 8) value = r.name(names);
    else if (type === 'IntProperty' || type === 'ObjectProperty') value = r.i32();
    else if (type === 'FloatProperty') value = r.bytes.readFloatLE(r.p);
    else if (type !== 'BoolProperty') value = { type, size }; // unrelated arrays/structs are skipped by their tagged size
    r.p = end;
    props[name] = value;
  }
}
async function readDataTable(asset, { minRows = 1 } = {}) {
  const { names, reader: r } = await assetReader(asset);
  const rootProps = taggedProperties(r, names);
  if (!Object.hasOwn(rootProps, 'RowStruct') || r.i32() !== 0) throw new Error('Unsupported DataTable root');
  const count = r.i32();
  if (count < minRows || count > 10000) throw new Error('Invalid native table count');
  const rows = [];
  for (let i = 0; i < count; i++) { const id = r.name(names); rows.push({ id, ...taggedProperties(r, names) }); }
  if (r.bytes.length - r.p !== 4) throw new Error(`Unexpected native item table tail: ${r.bytes.length - r.p}`);
  return rows;
}
async function readStrings(language) {
  const { names, reader: r } = await assetReader(`L10N/${language}/Core/StringTable/PBMasterStringTable`);
  taggedProperties(r, names);
  if (r.i32() !== 0) throw new Error('Unsupported StringTable root');
  const namespace = r.str();
  const count = r.i32();
  if (count < 1 || count > 100000) throw new Error('Invalid StringTable count');
  const strings = {};
  for (let i = 0; i < count; i++) { const key = r.str(); strings[key] = r.str(); }
  return { namespace, strings };
}
const rows = await readDataTable('Core/DataTable/Item/PB_DT_ItemMaster', { minRows: 100 });
const shardRows = await readDataTable('Core/DataTable/PB_DT_ShardMaster');
const shardById = new Map(shardRows.map(row => [row.id, row]));
await writeFile(path.join(output, 'shard-master.json'), `${JSON.stringify(shardRows, null, 2)}\n`, 'utf8');
await writeFile(path.join(output, 'item-master.json'), `${JSON.stringify(rows, null, 2)}\n`, 'utf8');
const zh = await readStrings('zh');
const en = await readStrings('en');
await writeFile(path.join(output, 'strings-zh.json'), `${JSON.stringify(zh, null, 2)}\n`, 'utf8');
await writeFile(path.join(output, 'strings-en.json'), `${JSON.stringify(en, null, 2)}\n`, 'utf8');
log(`Read ${rows.length} item rows and ${Object.keys(zh.strings).length} Chinese string keys.`);

// The native table is authoritative for IDs and flags; the open catalogue only
// contributes display-category refinements, verified DLC hints, and aliases.
const fallback = JSON.parse(await readFile(path.join(root, 'data', 'catalog.json'), 'utf8'));
const aliasKey = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]/gu, '');
const fallbackById = new Map(fallback.entries.map(item => [aliasKey(item.id), item]));
const fallbackByName = new Map(fallback.entries.map(item => [aliasKey(item.nameEn), item]));
const nativeCategories = {
  Weapon: ['weapon', '武器'], Bullet: ['bullet', '弹药'], Body: ['body_armor', '身体装备'],
  Head: ['head_armor', '头部装备'], Accessory1: ['accessory', '饰品'], Muffler: ['scarves', '围巾'],
  Potion: ['potion', '药品'], Food: ['food', '料理'], Ingredient: ['materials', '素材'],
  FoodStuff: ['ingredients', '食材'], Seed: ['seed', '种子'], Key: ['key', '重要物品及配方'],
  Book: ['book', '借阅书籍'], TriggerShard: ['conjure_shards', '召唤碎片'],
  EffectiveShard: ['manipulative_shards', '操控碎片'], DirectionalShard: ['directional_shards', '定向碎片'],
  EnchantShard: ['passive_shards', '被动碎片'], FamiliarShard: ['familiar_shards', '使魔碎片'],
  Skill: ['skill_shards', '技能碎片'], None: ['other', '隐藏及其他'],
};
const entries = rows.map(row => {
  const nativeType = row.ItemType.split('::').at(-1);
  const nameEn = en.strings[row.NameStrKey];
  const previous = fallbackById.get(aliasKey(row.id)) ?? (nameEn ? fallbackByName.get(aliasKey(nameEn)) : null);
  const category = nativeCategories[nativeType];
  if (!category) throw new Error(`Unrecognized native item type ${nativeType}`);
  for (const key of ['NotCountAsCompleteness', 'NotListedInArchive', 'IsDLC']) {
    if (typeof row[key] !== 'boolean') throw new Error(`Missing native Boolean flag ${row.id}.${key}`);
  }
  const verifiedDlc = row.IsDLC || previous?.collectionScope === 'dlc';
  const shard = shardById.get(row.id);
  const ruleFields = ['minGrade', 'maxGrade', 'minRank', 'maxRank', 'minGradeValue', 'maxGradeValue', 'minRankValue', 'maxRankValue'];
  const editRule = shard && ruleFields.every(key => Number.isFinite(shard[key]))
    ? { source: 'local-game:PB_DT_ShardMaster', ...Object.fromEntries(ruleFields.map(key => [key, shard[key]])),
      enchantAttribute: shard.EnchantAttribute, skillName: shard.SkillName, isSkilled: shard.IsSkilled }
    : Number.isInteger(row.max) && row.max > 0 ? { source: 'local-game:PB_DT_ItemMaster', maxQuantity: row.max } : null;
  return {
    id: row.id,
    ...(previous && previous.id !== row.id ? { aliases: [previous.id] } : {}),
    name: zh.strings[row.NameStrKey] ?? nameEn ?? previous?.nameEn ?? row.id,
    nameEn: nameEn ?? previous?.nameEn ?? row.id,
    category: category[0], categoryLabel: category[1],
    description: zh.strings[row.DescriptionStrKey] ?? en.strings[row.DescriptionStrKey] ?? previous?.description ?? '',
    collectionScope: verifiedDlc ? 'dlc' : 'base',
    countsTowardNativeCompletion: !row.NotCountAsCompleteness,
    listedInArchive: !row.NotListedInArchive,
    nativeFlags: { NotCountAsCompleteness: row.NotCountAsCompleteness, NotListedInArchive: row.NotListedInArchive, IsDLC: row.IsDLC },
    nativeType: row.ItemType,
    ...(editRule ? { editRule } : {}),
    nameKey: row.NameStrKey,
    descriptionKey: row.DescriptionStrKey,
    source: 'local-game:PB_DT_ItemMaster and L10N/zh/PBMasterStringTable',
    ...(previous?.collectionScope === 'dlc' && !row.IsDLC ? { scopeEvidence: previous.scopeEvidence, sourceNotes: '开源 DLC 专用函数明确引用此 ID；本地 IsDLC 未设为 true，原始旗标已保留。' } : {}),
    locations: [],
  };
});
const generated = {
  schemaVersion: 1,
  sourceKind: 'local-game',
  nativeFlagsVerified: true,
  editRulesVersion: 2,
  source: { game, type: 'read-only local PAK extraction', files: manifest, paks: pakSignature || allPaks.sort((a,b) => a.file.localeCompare(b.file, 'en')), openCatalogue: fallback.source },
  license: 'Locally extracted game data; personal use. Do not redistribute proprietary game resources. Open-source metadata licenses: see THIRD_PARTY_NOTICES.md.',
  collectionMetric: {
    kind: 'native_item_flags', nativeCompletionVerified: false, nativeFlagsVerified: true,
    explanation: '本机物品表已核实：范围按 NotCountAsCompleteness 筛选。表中未标记 DLC 的物品归普通组；不据此推断角色适用性。存档统计推导和游戏实际显示的百分比公式仍需交叉验证。',
  },
  nativeCounts: {
    total: entries.length,
    eligible: entries.filter(item => item.countsTowardNativeCompletion).length,
    eligibleShards: entries.filter(item => item.countsTowardNativeCompletion && item.category.endsWith('_shards')).length,
    nativeMarkedDlc: entries.filter(item => item.nativeFlags.IsDLC).length,
    localized: entries.filter(item => zh.strings[item.nameKey]).length,
    categories: Object.fromEntries(Object.values(nativeCategories).map(([category]) => [category, {
      total: entries.filter(item => item.category === category).length,
      eligible: entries.filter(item => item.category === category && item.countsTowardNativeCompletion).length,
    }])),
  },
  entries,
};
const temporary = path.join(output, `.catalog-${process.pid}-${Date.now()}.tmp`);
await writeFile(temporary, `${JSON.stringify(generated, null, 2)}\n`, 'utf8');
await rename(temporary, path.join(output, 'catalog.json'));
log(`Generated ${entries.length} local catalogue entries (${generated.nativeCounts.localized} Chinese names).`);
return generated;
}

// Importing this module is side-effect free; direct invocation remains supported.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { loadConfig } = await import('../src/config.mjs');
    const { resolveGameInstallation } = await import('../src/game-installation.mjs');
    if (process.argv.length > 3) throw new Error('Usage: node scripts/extract-game-catalog.mjs [game-directory]');
    const config = loadConfig(process.argv[2] ? { gameDirectory: process.argv[2] } : {});
    const installation = await resolveGameInstallation(config);
    console.error(`Game: ${installation.gameDirectory} (${installation.source})`);
    await extractGameCatalog(installation.gameDirectory);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
