import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { discoverGameDirectory, isGameDirectory, parseVdf, windowsRegistryRoots } from '../src/game-discovery.mjs';

const quote = value => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const options = roots => ({ env: {}, registryRoots: [], extraSteamRoots: roots, includeDefaultRoots: false });
async function temporary(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bloodstained-discovery-'));
  t.after(() => {
    const relative = path.relative(path.resolve(os.tmpdir()), directory);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    return rm(directory, { recursive: true, force: true });
  });
  return directory;
}
test('Windows registry paths use explicit UTF-8 JSON rather than a regional console code page', async () => {
  const warnings = [];
  const roots = await windowsRegistryRoots(warnings, async (command, args, options) => {
    assert.equal(command, 'powershell.exe');assert.equal(options.windowsHide, true);assert.equal(options.encoding, 'utf8');
    assert.ok(args.at(-1).includes('[Console]::OutputEncoding'));assert.ok(args.at(-1).includes('Registry32'));
    return { stdout: JSON.stringify({ roots: [{ path: 'D:\\游戏 工具\\Steam', source: 'test-registry' }], warnings: [] }) };
  });
  assert.deepEqual(roots, [{path:'D:\\游戏 工具\\Steam',source:'test-registry'}]);assert.deepEqual(warnings,[]);
  assert.deepEqual(await windowsRegistryRoots(warnings, async()=>{throw new Error('Registry unavailable');}),[]);
  assert.ok(warnings.some(w=>w.includes('Registry unavailable')));
});
async function steamFile(root, name, text) {
  await mkdir(path.join(root, 'steamapps'), { recursive: true });
  await writeFile(path.join(root, 'steamapps', name), text);
}
async function game(library, folder = 'Bloodstained Ritual of the Night', pak = 'pakchunk0-WindowsNoEditor.pak') {
  const directory = path.join(library, 'steamapps', 'common', folder);
  const paks = path.join(directory, 'BloodstainedRotN', 'Content', 'Paks');
  await mkdir(paks, { recursive: true });
  await writeFile(path.join(paks, pak), 'test fixture, not game data');
  return directory;
}

test('Valve metadata supports Unicode, spaces, escaped quotes/backslashes, bare values, comments, BOM, and safe keys', () => {
  const metadata = parseVdf('\ufeff// leading comment\n"libraryfolders" { "0" { "path" "D:\\\\游戏 库\\\\Steam" "label" "say \\"hi\\"" } 1 "another library" }\n"__proto__" { "polluted" true }');
  assert.equal(metadata.libraryfolders['0'].path, 'D:\\游戏 库\\Steam');
  assert.equal(metadata.libraryfolders['0'].label, 'say "hi"');
  assert.equal(metadata.libraryfolders['1'], 'another library');
  assert.equal(Object.getPrototypeOf(metadata), null);
  assert.equal({}.polluted, undefined);
  assert.equal(parseVdf('key "C:\\Unknown"').key, 'C:\\Unknown');
});

test('Valve metadata fails safely on damaged input and resource limits', () => {
  for (const value of ['"key"', 'key { a b', '}', '{ key value }', 'key "unfinished', 'key value\0']) {
    assert.throws(() => parseVdf(value));
  }
  assert.throws(() => parseVdf('key value', { maxBytes: 3 }), /size limit/);
  assert.throws(() => parseVdf('a b c d', { maxTokens: 3 }), /token limit/);
  assert.throws(() => parseVdf('a { b { c d } }', { maxDepth: 1 }), /nesting limit/);
  assert.throws(() => parseVdf('key value', { maxDepth: 0 }), /positive integer/);
});

test('modern Steam libraries find manifest installation folders on another drive/library', async t => {
  const root = await temporary(t);
  const steam = path.join(root, 'Steam 安装');
  const emptyLibrary = path.join(root, 'empty library');
  const targetLibrary = path.join(root, '另一个盘 游戏库');
  const expected = await game(targetLibrary, '赤痕 Custom Folder');
  await steamFile(steam, 'libraryfolders.vdf', `"libraryfolders" { "0" { "path" ${quote(emptyLibrary)} } // comment\n "1" { "path" ${quote(targetLibrary)} "apps" { "692850" "123" } } }`);
  await steamFile(targetLibrary, 'appmanifest_692850.acf', '"AppState" { "appid" "692850" "installdir" "赤痕 Custom Folder" }');
  const result = await discoverGameDirectory(options([steam]));
  assert.equal(result.gameDirectory, expected);
  assert.match(result.source, /appmanifest 692850/);
  assert.equal(result.warnings.length, 0);
  assert.equal(result.candidates.filter(candidate => candidate.valid).length, 1);
});

test('old direct library paths and case-insensitive registry/environment names are supported', async t => {
  const root = await temporary(t);
  const steam = path.join(root, 'Steam');
  const library = path.join(root, 'Old Library');
  const expected = await game(library);
  await steamFile(steam, 'libraryfolders.vdf', `"LibraryFolders" { "TimeNextStatsReport" "0" "1" ${quote(library)} }`);
  const result = await discoverGameDirectory({ ...options([]), env: { steam_path: steam }, registryRoots: [steam] });
  assert.equal(result.gameDirectory, expected);
  assert.match(result.source, /environment:STEAM_PATH/);
  assert.equal(result.candidates.filter(candidate => candidate.path === expected).length, 1);
});

test('official PAK validation rejects directories with only mods or a similarly named subdirectory', async t => {
  const root = await temporary(t);
  const modOnly = await game(root, 'Only Mods', 'custom-mod.pak');
  assert.equal(await isGameDirectory(modOnly), false);
  assert.equal(await isGameDirectory(path.join(root, 'missing')), false);
  assert.equal(await isGameDirectory(''), false);
  assert.equal(await isGameDirectory(null), false);
  await mkdir(path.join(modOnly, 'BloodstainedRotN', 'Content', 'Paks', 'pakchunk0-WindowsNoEditor.pak'));
  assert.equal(await isGameDirectory(modOnly), false);
  const official = await game(root, 'Official');
  assert.equal(await isGameDirectory(official), true);
});

test('absent games return diagnostics without throwing and damaged metadata preserves fallback discovery', async t => {
  const root = await temporary(t);
  const steam = path.join(root, 'Steam');
  await steamFile(steam, 'libraryfolders.vdf', 'libraryfolders { unfinished');
  const absent = await discoverGameDirectory(options([steam]));
  assert.equal(absent.gameDirectory, null);
  assert.equal(absent.source, null);
  assert.ok(absent.candidates.length);
  assert.equal(absent.warnings.length, 1);
  assert.match(absent.warnings[0], /libraryfolders.vdf/);
  const expected = await game(steam);
  const fallback = await discoverGameDirectory(options([steam]));
  assert.equal(fallback.gameDirectory, expected);
  assert.equal(fallback.warnings.length, 1);
});

test('manifest traversal, absolute folders, and wrong app IDs are rejected', async t => {
  const root = await temporary(t);
  for (const [index, manifest] of [
    '"AppState" { "appid" "692850" "installdir" "../escape" }',
    '"AppState" { "appid" "692850" "installdir" "C:\\\\absolute" }',
    '"AppState" { "appid" "12345" "installdir" "Other game" }',
  ].entries()) {
    const steam = path.join(root, `Steam ${index}`);
    await steamFile(steam, 'appmanifest_692850.acf', manifest);
    const result = await discoverGameDirectory(options([steam]));
    assert.equal(result.gameDirectory, null);
    assert.equal(result.warnings.length, 1);
    assert.equal(result.candidates.length, 1);
  }
});

test('oversized metadata is bounded and discovery continues', async t => {
  const root = await temporary(t);
  await steamFile(root, 'libraryfolders.vdf', ' '.repeat(2 * 1024 * 1024 + 1));
  const result = await discoverGameDirectory(options([root]));
  assert.equal(result.gameDirectory, null);
  assert.match(result.warnings[0], /size limit/);
});

test('library discovery has a bounded candidate count for excessive numeric entries', async t => {
  const root = await temporary(t);
  const libraries = Array.from({ length: 200 }, (_, index) => `${quote(String(index))} ${quote(path.join(root, `library ${index}`))}`).join('\n');
  await steamFile(root, 'libraryfolders.vdf', `"libraryfolders" { ${libraries} }`);
  const result = await discoverGameDirectory(options([root]));
  assert.ok(result.candidates.length <= 128);
  assert.ok(result.warnings.includes('Steam library limit reached'));
});
