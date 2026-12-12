import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ASSET_ROOT } from './config.mjs';
const ALLOWED_KEYS = new Set(['name', 'nameEn', 'description', 'notes', 'locations', 'collectionScope', 'categoryLabel']);
export function loadCatalog(config = {}) {
  const localCatalog = path.join(ROOT, 'data/local-game/catalog.json');
  const file = config.useLocalCatalog !== false && fs.existsSync(localCatalog) ? localCatalog : path.join(ASSET_ROOT, 'data/catalog.json');
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entries = catalog.entries;
  if (!Array.isArray(entries) || !entries.length) throw new Error('Catalog is missing or empty');
  const byId = new Map();
  for (const item of entries) {
    if (!item.id || !item.category || byId.has(item.id)) throw new Error(`Invalid/duplicate catalog entry: ${item.id}`);
    byId.set(item.id, { ...item, name: item.name || item.nameEn || item.id, nameEn: item.nameEn || item.name || item.id, locations: item.locations || [] });
  }
  if (config.catalogOverrides) {
    const file = path.resolve(ROOT, config.catalogOverrides);
    const local = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const patch of local.entries || []) {
      const original = byId.get(patch.id);
      if (!original) throw new Error(`Catalog override refers to unknown ID: ${patch.id}`);
      for (const [key, value] of Object.entries(patch)) if (ALLOWED_KEYS.has(key)) original[key] = value;
    }
  }
  if (config.locationData) {
    const locations = JSON.parse(fs.readFileSync(path.resolve(ROOT, config.locationData), 'utf8'));
    for (const [id, list] of Object.entries(locations.items || {})) if (byId.has(id)) byId.get(id).locations = list;
  }
  return { ...catalog, entries: [...byId.values()] };
}
