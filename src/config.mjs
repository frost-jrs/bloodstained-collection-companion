import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { isSea } from 'node:sea';
export const ASSET_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PACKAGED = isSea() || Boolean(process.versions.electron);
export const ROOT = PACKAGED ? path.resolve(process.env.BLOODSTAINED_APP_HOME || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'BloodstainedCollectionCompanion')) : ASSET_ROOT;
export const VERSION = '0.5.1';
export function expandEnv(value, env = process.env) {
  return value.replace(/%([^%]+)%/g, (_, name) => {
    const key = Object.keys(env).find(k => k.toLowerCase() === name.toLowerCase());
    if (key) return env[key];
    if (name.toLowerCase() === 'localappdata') return path.join(os.homedir(), 'AppData', 'Local');
    throw new Error(`Environment variable not set: ${name}`);
  });
}
export function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
export function loadConfig(overrides = {}, { root = ROOT, assetRoot = root === ROOT ? ASSET_ROOT : root, env = process.env } = {}) {
  const defaults = readJson(path.join(assetRoot, 'config.example.json'));
  const configFile = path.join(root, 'config.json');
  const local = fs.existsSync(configFile) ? readJson(configFile) : {};
  const environment = env.BLOODSTAINED_GAME_DIR ? { gameDirectory: env.BLOODSTAINED_GAME_DIR } : {};
  const config = { ...defaults, ...local, ...environment, ...overrides };
  const resolve = value => path.resolve(root, expandEnv(value, env));
  if (typeof config.saveDirectory !== 'string' || !config.saveDirectory.trim()) throw new Error('saveDirectory must be a non-empty path');
  config.saveDirectory = resolve(config.saveDirectory);
  const defaultSaveDirectory = resolve(defaults.saveDirectory);
  const sameSaveDirectory = process.platform === 'win32' ? config.saveDirectory.toLowerCase() === defaultSaveDirectory.toLowerCase() : config.saveDirectory === defaultSaveDirectory;
  config.saveDirectorySource = sameSaveDirectory ? 'default' : 'configured';
  if (config.gameDirectory !== null && config.gameDirectory !== '' && typeof config.gameDirectory !== 'string') throw new Error('gameDirectory must be null (automatic) or a path');
  config.gameDirectory = config.gameDirectory ? resolve(config.gameDirectory) : null;
  config.importDirectory = path.join(root, 'data/local/imports');
  config.gameDirectorySource = Object.hasOwn(overrides, 'gameDirectory') ? 'command-line' : environment.gameDirectory ? 'environment' : config.gameDirectory ? 'config.json' : 'automatic';
  if (typeof config.autoImport !== 'boolean') throw new Error('autoImport must be true or false');
  config.port = Number(config.port); config.pollIntervalMs = Number(config.pollIntervalMs);
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error('port must be between 1024 and 65535');
  if (!Number.isFinite(config.pollIntervalMs) || config.pollIntervalMs < 300) throw new Error('pollIntervalMs must be at least 300');
  return config;
}
