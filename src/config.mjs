import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = '0.1.0';
export function expandEnv(value) {
  return value.replace(/%([^%]+)%/g, (_, name) => {
    const key = Object.keys(process.env).find(k => k.toLowerCase() === name.toLowerCase());
    if (key) return process.env[key];
    if (name.toLowerCase() === 'localappdata') return path.join(os.homedir(), 'AppData', 'Local');
    throw new Error(`Environment variable not set: ${name}`);
  });
}
export function loadConfig(overrides = {}) {
  const defaults = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  const configFile = path.join(ROOT, 'config.json');
  const config = { ...defaults, ...(fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {}), ...overrides };
  config.saveDirectory = path.resolve(expandEnv(config.saveDirectory));
  config.gameDirectory = path.resolve(expandEnv(config.gameDirectory));
  config.port = Number(config.port); config.pollIntervalMs = Number(config.pollIntervalMs);
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error('port must be between 1024 and 65535');
  if (!Number.isFinite(config.pollIntervalMs) || config.pollIntervalMs < 300) throw new Error('pollIntervalMs must be at least 300');
  return config;
}
