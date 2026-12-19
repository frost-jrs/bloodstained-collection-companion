import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, VERSION, ASSET_ROOT, PACKAGED } from './config.mjs';
import { discoverGameDirectory, isGameDirectory } from './game-discovery.mjs';
import { resolveGameInstallation } from './game-installation.mjs';

export const localCatalogPath = root => path.join(root, 'data', 'local-game', 'catalog.json');
const json = text => JSON.parse(text.replace(/^\uFEFF/, ''));
const samePath = (a, b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
export async function readLocalCatalog(root = ROOT) {
  try {
    const catalog = json(await fs.readFile(localCatalogPath(root), 'utf8'));
    if (catalog.nativeFlagsVerified !== true || !catalog.entries?.length || !catalog.source?.game) return null;
    return catalog;
  } catch { return null; }
}
export async function gamePakSignature(gameDirectory) {
  const directory = path.join(gameDirectory, 'BloodstainedRotN', 'Content', 'Paks');
  const files = (await fs.readdir(directory)).filter(name => /^pakchunk\d+-WindowsNoEditor\.pak$/i.test(name)).sort();
  return Promise.all(files.map(async file => { const stat = await fs.stat(path.join(directory, file)); return { file, size: stat.size, mtimeMs: stat.mtimeMs }; }));
}
export async function saveGameDirectory(gameDirectory, { root = ROOT } = {}) {
  const file = path.join(root, 'config.json');
  let settings = {};
  try { settings = json(await fs.readFile(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('config.json must contain an object');
  const temporary = path.join(root, `.config-${process.pid}-${Date.now()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify({ ...settings, gameDirectory }, null, 2) + '\n', { flag: 'wx' });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}

/** Prepare first-run data; failures leave the previous complete catalogue intact. */
export async function prepareCatalog(config, { root = ROOT, force = false, persistGameDirectory = false, discover = discoverGameDirectory, extractor, log = console.error } = {}) {
  const cached = await readLocalCatalog(root);
  if (!force && cached?.editRulesVersion === 2 && (!config.gameDirectory || samePath(config.gameDirectory, cached.source.game)) && await isGameDirectory(cached.source.game)) {
    const signature = await gamePakSignature(cached.source.game);
    if (JSON.stringify(signature) === JSON.stringify(cached.source.paks)) return { status: 'ready', gameDirectory: cached.source.game, source: 'local-cache', entries: cached.entries.length, catalogPath: localCatalogPath(root) };
  }
  const installation = await resolveGameInstallation(config, { discover });
  const signature = await gamePakSignature(installation.gameDirectory);
  const importCatalog = extractor || (await import('../scripts/extract-game-catalog.mjs')).extractGameCatalog;
  log(`正在从本机游戏准备中文目录：${installation.gameDirectory}（${installation.source}）`);
  const generated = await importCatalog(installation.gameDirectory, { outputDirectory: path.join(root, 'data', 'local-game'), pakSignature: signature, log });
  if (persistGameDirectory) await saveGameDirectory(installation.gameDirectory, { root });
  return { status: 'imported', gameDirectory: installation.gameDirectory, source: installation.source, entries: generated.entries.length, localized: generated.nativeCounts?.localized, catalogPath: localCatalogPath(root) };
}

/** Read-only diagnosis: no imports, config changes, or browser launch. */
export async function diagnose(config, { root = ROOT, discover = discoverGameDirectory } = {}) {
  let installation, installationError = null;
  try {
    installation = config.gameDirectory ? await resolveGameInstallation(config) : await discover();
  } catch (error) { installationError = error.message; }
  let saveFiles = [], saveError = null;
  try { saveFiles = (await fs.readdir(config.saveDirectory)).filter(name => /^(?:Story|Classic2)_Slot\d+\.sav$/.test(name)); } catch (error) { saveError = error.code === 'ENOENT' ? '尚未找到存档目录，请先在游戏中保存，或使用 --save-dir 指定目录。' : error.message; }
  const catalog = await readLocalCatalog(root);
  let cacheMatchesGame = false;
  const detected = installation?.gameDirectory;
  if (detected && catalog && samePath(detected, catalog.source.game)) {
    try { cacheMatchesGame = JSON.stringify(await gamePakSignature(detected)) === JSON.stringify(catalog.source.paks); } catch { /* Report an unusable cache. */ }
  }
  return { version: VERSION, node: process.version, packaged: PACKAGED, platform: process.platform, configDirectory: root,
    game: { gameDirectory: detected || null, source: installation?.source || null, candidates: installation?.candidates || [], warnings: installation?.warnings || [], error: installationError },
    saves: { directory: config.saveDirectory, files: saveFiles, error: saveError },
    catalog: { kind: catalog ? 'local-game' : 'open-source-fallback', path: catalog ? localCatalogPath(root) : path.join(ASSET_ROOT, 'data/catalog.json'), entries: catalog?.entries.length || null, cacheMatchesGame },
    autoImport: config.autoImport,
  };
}
