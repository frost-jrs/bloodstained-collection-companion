#!/usr/bin/env node
/**
 * Regenerate the offline catalogue from pinned MIT-licensed upstream snapshots.
 * No network or npm dependencies are needed. Never reads/writes player saves.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'data', 'upstream');
const upstream = JSON.parse((await readFile(path.join(sourceDir, 'sources.json'), 'utf8')).replace(/^\uFEFF/, ''));
const itemSource = await readFile(path.join(sourceDir, 'BloodSaved.ItemId.cs'), 'utf8');
const randomizerSource = await readFile(path.join(sourceDir, 'TrueRandomization.Item.py'), 'utf8');
const sha256 = text => createHash('sha256').update(text).digest('hex');
const itemUrl = `https://github.com/jeromydean/bloodsaved/blob/${upstream.bloodsavedCommit}/src/BloodSaved.Parsing/Enums/ItemId.cs`;
const dlcUrl = `https://github.com/Lakifume/True-Randomization/blob/${upstream.randomizerCommit}/_randomizer/Item.py`;

const categories = {
  Weapon: ['weapon', '武器'],
  Bullet: ['bullet', '弹药'],
  BodyArmor: ['body_armor', '身体装备'],
  HeadArmor: ['head_armor', '头部装备'],
  Accessory: ['accessory', '饰品'],
  Scarves: ['scarves', '围巾'],
  Potion: ['potion', '药品'],
  Food: ['food', '料理'],
  Materials: ['materials', '素材'],
  Ingredients: ['ingredients', '食材'],
  Seed: ['seed', '种子'],
  Key: ['key', '重要物品及配方'],
  Book: ['book', '借阅书籍'],
  ConjureShards: ['conjure_shards', '召唤碎片'],
  ManipulativeShards: ['manipulative_shards', '操控碎片'],
  DirectionalShards: ['directional_shards', '定向碎片'],
  PassiveShards: ['passive_shards', '被动碎片'],
  FamiliarShards: ['familiar_shards', '使魔碎片'],
  SkillShards: ['skill_shards', '技能碎片'],
};

// Decode only C# string escapes used in literal attributes. No eval.
function decodeCSharpString(value) {
  return value.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2,4}|[\\"'0abfnrtv])/g, (_, escape) => {
    if (escape[0] === 'u' || escape[0] === 'x') return String.fromCharCode(parseInt(escape.slice(1), 16));
    return ({ '\\': '\\', '"': '"', "'": "'", 0: '\0', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' })[escape];
  });
}

function attributeString(attributes, name) {
  const match = attributes.match(new RegExp(`\\b${name}\\("((?:[^"\\\\]|\\\\.)*)"\\)`));
  return match ? decodeCSharpString(match[1]) : null;
}

// Only exact IDs named by upstream del_*_dlc() functions are marked DLC.
// Absence from these functions does not prove a base-game or completion entry.
const dlcItems = new Map();
for (const match of randomizerSource.matchAll(/^def del_(\w+)_dlc\(\):\r?\n([\s\S]*?)(?=^def |$(?![\s\S]))/gm)) {
  const line = randomizerSource.slice(0, match.index).split('\n').length;
  for (const itemMatch of match[2].matchAll(/datatable\["PB_DT_ItemMaster"\]\["([^"\r\n]+)"\]\["ItemType"\]/g)) {
    dlcItems.set(itemMatch[1], { group: match[1], line });
  }
}
if (dlcItems.size < 40) throw new Error(`DLC source format changed: found only ${dlcItems.size} verified IDs.`);

const entries = [];
const identifiers = new Set();
for (const match of itemSource.matchAll(/\[((?:[^\]"\\]|"(?:[^"\\]|\\.)*"|\\.)+)\]\s*([A-Za-z_][A-Za-z_0-9]*)\s*,?/g)) {
  const [, attributes, enumId] = match;
  const categoryMatch = attributes.match(/\bItemCategory\(ItemCategory\.(\w+)\)/);
  const name = attributeString(attributes, 'ItemName');
  if (!categoryMatch || name === null) continue;
  const categorySpec = categories[categoryMatch[1]];
  if (!categorySpec) throw new Error(`Unknown upstream category ${categoryMatch[1]}`);
  const id = attributeString(attributes, 'ItemId') ?? enumId;
  if (identifiers.has(id)) throw new Error(`Duplicate catalogue ID: ${id}`);
  identifiers.add(id);
  const [category, categoryLabel] = categorySpec;
  const dlc = dlcItems.get(id);
  entries.push({
    id,
    name,
    nameEn: name,
    category,
    categoryLabel,
    description: attributeString(attributes, 'ItemDescription') ?? '',
    collectionScope: dlc ? 'dlc' : 'unknown',
    countsTowardNativeCompletion: null,
    ...(dlc ? { dlcGroup: dlc.group, scopeEvidence: `${dlcUrl}#L${dlc.line}` } : {}),
    locations: [],
    source: itemUrl,
  });
}

const expected = (itemSource.match(/\bItemName\("/g) ?? []).length;
if (entries.length !== expected || entries.length < 800) {
  throw new Error(`Incomplete catalogue parse: ${entries.length} entries vs. ${expected} ItemName attributes.`);
}

const catalog = {
  schemaVersion: 1,
  source: {
    name: 'BloodSaved item catalogue and True Randomization DLC identification',
    url: itemUrl,
    commit: upstream.bloodsavedCommit,
    sha256: sha256(itemSource),
    dlcIdentification: { url: dlcUrl, commit: upstream.randomizerCommit, sha256: sha256(randomizerSource) },
  },
  license: 'MIT; see data/upstream/BloodSaved.LICENSE.txt and data/upstream/TrueRandomization.LICENSE.txt',
  collectionMetric: {
    kind: 'catalogue_coverage',
    nativeCompletionVerified: false,
    explanation: '目录收集比例，不等同游戏原生收藏率。目录包含 DLC、其他角色、书籍及技能派生条目；除已核实 DLC 外均标记 unknown。只有从本地 PB_DT_ItemMaster 读取 NotCountAsCompleteness 等字段并核验版本后，才能声明原生 100% 清单。',
  },
  entries,
};
const destination = path.join(root, 'data', 'catalog.json');
await writeFile(destination, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
const counts = Object.fromEntries(Object.values(categories).map(([id]) => [id, entries.filter(item => item.category === id).length]));
console.log(JSON.stringify({ destination, entries: entries.length, dlc: entries.filter(item => item.collectionScope === 'dlc').length, categories: counts }, null, 2));
