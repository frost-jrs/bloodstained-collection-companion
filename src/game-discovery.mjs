import { open, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const APP_ID = '692850';
const GAME_FOLDER = 'Bloodstained Ritual of the Night';
const MAX_VDF_BYTES = 2 * 1024 * 1024;
const MAX_STEAM_ROOTS = 64;
const MAX_LIBRARIES = 128;
const MAX_CANDIDATES = 256;
const OFFICIAL_PAK = /^pakchunk\d+-WindowsNoEditor\.pak$/i;

/** Parse Valve KeyValues, including escaped strings, bare tokens, and // comments.
 * Bounds keep damaged or unexpectedly large Steam metadata from blocking setup.
 * Null-prototype objects also keep arbitrary metadata keys from changing prototypes.
 */
export function parseVdf(text, { maxBytes = MAX_VDF_BYTES, maxDepth = 32, maxTokens = 100000 } = {}) {
  if (typeof text !== 'string') throw new TypeError('Steam metadata must be text');
  for (const [name, value] of Object.entries({ maxBytes, maxDepth, maxTokens })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be a positive integer`);
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('Steam metadata exceeds the size limit');
  if (text.includes('\0')) throw new Error('Steam metadata contains a NUL character');
  let position = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let tokens = 0;
  function next() {
    while (position < text.length) {
      if (/\s/.test(text[position])) { position++; continue; }
      if (text[position] === '/' && text[position + 1] === '/') {
        position = text.indexOf('\n', position + 2);
        if (position < 0) position = text.length;
        continue;
      }
      break;
    }
    if (position >= text.length) return null;
    if (++tokens > maxTokens) throw new Error('Steam metadata exceeds the token limit');
    const character = text[position++];
    if (character === '{' || character === '}') return { brace: character };
    if (character === '"') {
      let value = '';
      while (position < text.length) {
        const current = text[position++];
        if (current === '"') return { value };
        if (current === '\\' && position < text.length) {
          const escaped = text[position++];
          const escapes = { '"': '"', '\\': '\\', n: '\n', r: '\r', t: '\t' };
          value += Object.hasOwn(escapes, escaped) ? escapes[escaped] : `\\${escaped}`;
        } else value += current;
      }
      throw new Error('Unterminated quoted Steam metadata value');
    }
    const start = position - 1;
    while (position < text.length && !/[\s{}"]/.test(text[position])) {
      if (text[position] === '/' && text[position + 1] === '/') break;
      position++;
    }
    return { value: text.slice(start, position) };
  }
  function object(depth, nested) {
    if (depth > maxDepth) throw new Error('Steam metadata exceeds the nesting limit');
    const result = Object.create(null);
    while (true) {
      const key = next();
      if (!key) {
        if (nested) throw new Error('Unclosed Steam metadata object');
        return result;
      }
      if (key.brace === '}') {
        if (!nested) throw new Error('Unexpected closing Steam metadata brace');
        return result;
      }
      if (key.brace) throw new Error('Expected a Steam metadata key');
      const value = next();
      if (!value || value.brace === '}') throw new Error(`Missing Steam metadata value for ${key.value}`);
      result[key.value] = value.brace === '{' ? object(depth + 1, true) : value.value;
    }
  }
  return object(0, false);
}

function property(object, name) {
  if (!object || typeof object !== 'object') return undefined;
  const key = Object.keys(object).find(key => key.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : object[key];
}

function environmentValue(env, name) {
  return property(env, name);
}

async function readVdf(file) {
  const handle = await open(file, 'r');
  try {
    if ((await handle.stat()).size > MAX_VDF_BYTES) throw new Error('Steam metadata exceeds the size limit');
    const buffer = Buffer.alloc(MAX_VDF_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > MAX_VDF_BYTES) throw new Error('Steam metadata exceeds the size limit');
    return parseVdf(buffer.toString('utf8', 0, size));
  } finally { await handle.close(); }
}

/** Only inspect the known Paks directory, never scan whole drives or mod folders. */
export async function isGameDirectory(directory) {
  if (typeof directory !== 'string' || !directory.trim() || directory.includes('\0')) return false;
  try {
    const entries = await readdir(path.join(directory, 'BloodstainedRotN', 'Content', 'Paks'), { withFileTypes: true });
    return entries.some(entry => entry.isFile() && OFFICIAL_PAK.test(entry.name));
  } catch { return false; }
}

// reg.exe uses the system code page when redirected. Read Unicode registry values
// through .NET and explicitly emit UTF-8 JSON, including on non-UTF-8 Windows.
export async function windowsRegistryRoots(warnings, run = execFileAsync) {
  const script = `
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$roots = @(); $issues = @()
$queries = @(
  @{ Hive = 'CurrentUser'; View = 'Default'; Value = 'SteamPath'; Source = 'registry:HKCU/Software/Valve/Steam:SteamPath' },
  @{ Hive = 'LocalMachine'; View = 'Registry32'; Value = 'InstallPath'; Source = 'registry:HKLM/Software/Valve/Steam:InstallPath' }
)
foreach ($query in $queries) {
  $base = $null; $key = $null
  try {
    $hive = [Microsoft.Win32.RegistryHive]([Enum]::Parse([Microsoft.Win32.RegistryHive], $query.Hive))
    $view = [Microsoft.Win32.RegistryView]([Enum]::Parse([Microsoft.Win32.RegistryView], $query.View))
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
    $key = $base.OpenSubKey('Software\\Valve\\Steam', $false)
    if ($null -ne $key) {
      $value = $key.GetValue($query.Value)
      if ($value -is [string] -and $value.Length -gt 0) { $roots += @{ path = $value; source = $query.Source } }
    }
  } catch { $issues += ('Cannot read ' + $query.Source + ': ' + $_.Exception.Message) }
  finally { if ($null -ne $key) { $key.Dispose() }; if ($null -ne $base) { $base.Dispose() } }
}
ConvertTo-Json -InputObject @{ roots = @($roots); warnings = @($issues) } -Compress
`;
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 6000, maxBuffer: 65536, encoding: 'utf8',
    });
    const result = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
    warnings.push(...(result.warnings || []).filter(value => typeof value === 'string'));
    return (result.roots || []).filter(value => typeof value.path === 'string' && typeof value.source === 'string');
  } catch (error) { warnings.push(`Cannot read Steam registry: ${error.message}`); return []; }
}

function defaultSteamRoots(platform, env) {
  const roots = [];
  if (platform === 'win32') {
    for (const name of ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA']) {
      const base = environmentValue(env, name);
      if (base) roots.push({ path: path.join(base, 'Steam'), source: `default:${name}` });
    }
    const drive = environmentValue(env, 'SystemDrive') || 'C:';
    roots.push({ path: path.join(`${drive}\\`, 'Program Files (x86)', 'Steam'), source: 'default:Program Files (x86)' });
    roots.push({ path: path.join(`${drive}\\`, 'Program Files', 'Steam'), source: 'default:Program Files' });
  } else {
    const home = environmentValue(env, 'HOME') || os.homedir();
    const directories = platform === 'darwin'
      ? [path.join(home, 'Library', 'Application Support', 'Steam')]
      : [path.join(home, '.steam', 'steam'), path.join(home, '.local', 'share', 'Steam'), path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam')];
    for (const directory of directories) roots.push({ path: directory, source: 'default:Steam' });
  }
  return roots;
}

/** Discover installed Steam app 692850 from Steam roots, libraries, and manifests.
 * registryRoots, extraSteamRoots, and includeDefaultRoots support isolated tests
 * and portable Steam installs; passing registryRoots (even []) skips reg.exe.
 * Errors become diagnostics, so the companion can still use its bundled catalog.
 */
export async function discoverGameDirectory({
  env = process.env, platform = process.platform, registryRoots,
  extraSteamRoots = [], includeDefaultRoots = true,
} = {}) {
  const warnings = [];
  const candidates = [];
  const roots = [];
  const rootKeys = new Set();
  const libraryKeys = new Set();
  const candidateKeys = new Set();
  const keyFor = directory => platform === 'win32' ? directory.toLowerCase() : directory;
  function normalize(directory) {
    if (typeof directory !== 'string' || !directory.trim() || directory.length > 32768 || directory.includes('\0')) return null;
    return path.resolve(directory.trim());
  }
  function addRoot(entry, fallbackSource) {
    const directory = normalize(typeof entry === 'string' ? entry : entry?.path);
    if (!directory) return;
    const key = keyFor(directory);
    if (rootKeys.has(key)) return;
    if (roots.length >= MAX_STEAM_ROOTS) { if (!warnings.includes('Steam root limit reached')) warnings.push('Steam root limit reached'); return; }
    rootKeys.add(key);
    roots.push({ path: directory, source: typeof entry === 'object' && entry?.source ? entry.source : fallbackSource });
  }
  for (const name of ['STEAM_PATH', 'STEAM_DIR', 'STEAM_HOME', 'STEAM_INSTALL_PATH']) {
    const directory = environmentValue(env, name);
    if (directory) addRoot(directory, `environment:${name}`);
  }
  const registered = registryRoots === undefined
    ? (platform === 'win32' ? await windowsRegistryRoots(warnings) : [])
    : registryRoots;
  for (const entry of registered ?? []) addRoot(entry, 'registry');
  for (const entry of extraSteamRoots ?? []) addRoot(entry, 'extra-steam-root');
  if (includeDefaultRoots) for (const entry of defaultSteamRoots(platform, env)) addRoot(entry, 'default:Steam');

  const libraries = [];
  function addLibrary(directory, source) {
    const normalized = normalize(directory);
    if (!normalized) return;
    const key = keyFor(normalized);
    if (libraryKeys.has(key)) return;
    if (libraries.length >= MAX_LIBRARIES) { if (!warnings.includes('Steam library limit reached')) warnings.push('Steam library limit reached'); return; }
    libraryKeys.add(key);
    libraries.push({ path: normalized, source });
  }
  for (const root of roots) {
    addLibrary(root.path, root.source);
    const file = path.join(root.path, 'steamapps', 'libraryfolders.vdf');
    try {
      const data = await readVdf(file);
      const folders = property(data, 'libraryfolders');
      if (!folders || typeof folders !== 'object') throw new Error('Missing libraryfolders object');
      for (const [index, value] of Object.entries(folders)) {
        if (!/^\d+$/.test(index)) continue;
        const directory = typeof value === 'string' ? value : property(value, 'path');
        addLibrary(directory, `Steam library (${root.source})`);
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') warnings.push(`${file}: ${error.message}`);
    }
  }

  async function candidate(directory, source) {
    const normalized = normalize(directory);
    if (!normalized || candidateKeys.has(keyFor(normalized))) return;
    if (candidates.length >= MAX_CANDIDATES) return;
    candidateKeys.add(keyFor(normalized));
    candidates.push({ path: normalized, source, valid: await isGameDirectory(normalized) });
  }
  for (const library of libraries) {
    const file = path.join(library.path, 'steamapps', `appmanifest_${APP_ID}.acf`);
    try {
      const data = await readVdf(file);
      const app = property(data, 'AppState');
      const appId = property(app, 'appid');
      const installDirectory = property(app, 'installdir');
      if (appId !== undefined && appId !== APP_ID) throw new Error(`Manifest app ID is not ${APP_ID}`);
      // Steam's installdir is one directory name, never an absolute or traversal path.
      if (typeof installDirectory !== 'string' || !installDirectory.trim() || installDirectory === '.' || installDirectory === '..' || /[\\/\0]/.test(installDirectory) || path.isAbsolute(installDirectory) || /^[A-Za-z]:/.test(installDirectory)) {
        throw new Error('Invalid manifest installdir');
      }
      await candidate(path.join(library.path, 'steamapps', 'common', installDirectory), `Steam appmanifest ${APP_ID} (${library.source})`);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') warnings.push(`${file}: ${error.message}`);
    }
    // A valid game directory can survive a missing or damaged Steam manifest.
    await candidate(path.join(library.path, 'steamapps', 'common', GAME_FOLDER), `Steam common folder (${library.source})`);
  }
  const found = candidates.find(candidate => candidate.valid);
  return { gameDirectory: found?.path ?? null, source: found?.source ?? null, candidates, warnings };
}
