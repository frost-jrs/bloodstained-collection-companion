import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { applicationFiles, createZip } from './build-exe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const hash = data => createHash('sha256').update(data).digest('hex');
export const EXE_NAME = 'BloodstainedCollectionCompanion-win-x64.exe';
export const ZIP_NAME = 'BloodstainedCollectionCompanion-win-x64.zip';

async function desktopSources(directory = path.join(ROOT, 'desktop')) {
  const files = [];
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, item.name);
    if (item.isDirectory()) files.push(...await desktopSources(full));
    else if (item.name.endsWith('.mjs')) files.push(path.relative(ROOT, full).replaceAll('\\', '/'));
  }
  return files;
}

export async function auditDesktopArchive(archive) {
  const asar = require('@electron/asar');
  const allowed = new Set([...await applicationFiles(), ...await desktopSources(), 'package.json', 'desktop/assets/icon.png']);
  const files = [];
  for (const item of asar.listPackage(archive)) {
    const name = item.replace(/^[/\\]/, '').replaceAll('\\', '/');
    const stat = asar.statFile(archive, path.normalize(name));
    if (stat.files) continue;
    if (!allowed.has(name)) throw new Error(`Unexpected packaged file: ${name}`);
    if (name !== 'package.json' && hash(asar.extractFile(archive, path.normalize(name))) !== hash(await fs.readFile(path.join(ROOT, name)))) throw new Error(`Packaged source differs from the project: ${name}`);
    files.push(name);
  }
  for (const required of ['desktop/main.mjs', 'src/config.mjs', 'web/index.html', 'web/app.js', 'web/styles.css', 'data/catalog.json', 'THIRD_PARTY_NOTICES.md']) {
    if (!files.includes(required)) throw new Error(`Desktop resource missing: ${required}`);
  }
  return files;
}

export async function buildDesktop() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows desktop application on Windows x64.');
  const metadata = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const builderPackage = require.resolve('electron-builder/package.json');
  const builder = JSON.parse(await fs.readFile(builderPackage, 'utf8'));
  const binary = typeof builder.bin === 'string' ? builder.bin : builder.bin['electron-builder'];
  const output = path.join(ROOT, 'build/desktop-output');
  if (!output.startsWith(ROOT + path.sep)) throw new Error('Build output must remain inside the project.');
  for (const entry of await fs.readdir(path.join(ROOT, 'desktop/licenses'), { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:txt|md)$/.test(entry.name)) throw new Error(`Unexpected launcher license resource: ${entry.name}`);
  }
  process.env.electron_config_cache ||= path.join(ROOT, 'runtime/electron-cache');
  // Electron's package downloads its verified runtime on first use if necessary.
  const electronDirectory = path.dirname(require('electron'));
  const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', ELECTRON_BUILDER_CACHE: process.env.ELECTRON_BUILDER_CACHE || path.join(ROOT, 'runtime/electron-builder-cache') };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, [path.resolve(path.dirname(builderPackage), binary), '--config', 'electron-builder.config.cjs', '--config.electronDist', electronDirectory, '--win', 'portable', '--x64', '--publish', 'never'], { cwd: ROOT, env, stdio: 'inherit', windowsHide: true });
  const archive = path.join(output, 'win-unpacked/resources/app.asar');
  const packagedFiles = await auditDesktopArchive(archive);
  const runtime = path.join(output, 'win-unpacked');
  const electronLicense = await fs.readFile(path.join(runtime, 'LICENSE.electron.txt')).catch(() => fs.readFile(path.join(runtime, 'LICENSE')));
  const chromiumLicense = await fs.readFile(path.join(runtime, 'LICENSES.chromium.html'));
  if (!electronLicense.toString().includes('Electron') || chromiumLicense.length < 10000) throw new Error('Full Electron / Chromium licenses are missing.');
  const exe = await fs.readFile(path.join(output, EXE_NAME));
  const entries = [[EXE_NAME, exe], ['README.md', await fs.readFile(path.join(ROOT, 'README.md'))], ['licenses/Electron-LICENSE.txt', electronLicense], ['licenses/LICENSES.chromium.html', chromiumLicense]];
  for (const name of await fs.readdir(path.join(ROOT, 'desktop/licenses'))) entries.push([`licenses/launcher/${name}`, await fs.readFile(path.join(ROOT, 'desktop/licenses', name))]);
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs/BUILDING.md', 'docs/ARCHITECTURE.md', 'data/SOURCES.md', ...(await applicationFiles()).filter(file => file.startsWith('data/upstream/'))]) entries.push([file, await fs.readFile(path.join(ROOT, file))]);
  entries.push(['docs/MAINTENANCE.md', await fs.readFile(path.join(ROOT, 'docs/MAINTENANCE.md'))]);
  const zip = createZip(entries), dist = path.join(ROOT, 'dist');
  await fs.mkdir(dist, { recursive: true });
  await fs.copyFile(path.join(output, EXE_NAME), path.join(dist, EXE_NAME));
  await fs.writeFile(path.join(dist, ZIP_NAME), zip);
  await fs.writeFile(path.join(dist, 'SHA256SUMS.txt'), `${hash(exe)}  ${EXE_NAME}\n${hash(zip)}  ${ZIP_NAME}\n`);
  await fs.writeFile(path.join(output, 'package-audit.json'), JSON.stringify({ version: metadata.version, electron: metadata.devDependencies.electron, files: packagedFiles, exeSha256: hash(exe), zipSha256: hash(zip) }, null, 2));
  console.log(`\nDesktop v${metadata.version} built with Electron ${metadata.devDependencies.electron}\nEXE: ${path.join(dist, EXE_NAME)}\nZIP: ${path.join(dist, ZIP_NAME)}\nSHA-256: ${hash(exe)}\nAudited application files: ${packagedFiles.length}`);
  return { exe: path.join(dist, EXE_NAME), zip: path.join(dist, ZIP_NAME), version: metadata.version };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildDesktop().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}
