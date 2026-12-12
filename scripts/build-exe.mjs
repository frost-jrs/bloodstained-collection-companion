import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HASH = data => createHash('sha256').update(data).digest('hex');
const EXE_NAME = 'BloodstainedCollectionCompanion-cli-win-x64.exe';

export async function applicationFiles(root = ROOT) {
  const sources = (await fs.readdir(path.join(root, 'src'))).filter(name => name.endsWith('.mjs')).map(name => `src/${name}`);
  const upstreamLicenses = (await fs.readdir(path.join(root, 'data/upstream'))).filter(name => name.endsWith('.LICENSE.txt')).map(name => `data/upstream/${name}`);
  // Explicit allowlist: no save files, config.json, generated game resources,
  // runtime reports, credentials, or arbitrary untracked files can enter an EXE.
  return [...sources, 'scripts/extract-game-catalog.mjs', 'web/index.html', 'web/app.js', 'web/styles.css', 'config.example.json', 'data/catalog.json', 'data/SOURCES.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', ...upstreamLicenses].sort();
}

export async function createPayload({ root = ROOT, version, nodeLicense }) {
  const files = [];
  for (const relative of await applicationFiles(root)) {
    const data = await fs.readFile(path.join(root, relative));
    files.push({ path: relative, sha256: HASH(data), data: data.toString('base64') });
  }
  const additional = {
    'package.json': JSON.stringify({ name: 'bloodstained-collection-companion', version, private: true, type: 'module' }),
    'launcher.cjs': "'use strict';\nmodule.exports = import('./src/cli.mjs');\n",
    'licenses/Node-LICENSE.txt': nodeLicense,
  };
  for (const [relative, contents] of Object.entries(additional)) {
    const data = Buffer.from(contents);
    files.push({ path: relative, sha256: HASH(data), data: data.toString('base64') });
  }
  return gzipSync(JSON.stringify({ schema: 1, version, node: process.version, files }));
}

export function removePeSignature(input) {
  const data = Buffer.from(input);
  if (data.length < 64 || data.toString('ascii', 0, 2) !== 'MZ') throw new Error('The Node runtime is not a Windows PE executable');
  const pe = data.readUInt32LE(0x3c), optional = pe + 24;
  if (optional + 160 > data.length || data.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('Invalid PE header');
  const magic = data.readUInt16LE(optional);
  if (![0x10b, 0x20b].includes(magic)) throw new Error('Unsupported PE optional header');
  const certDirectory = optional + (magic === 0x20b ? 112 : 96) + 8 * 4;
  const certificateOffset = data.readUInt32LE(certDirectory), certificateSize = data.readUInt32LE(certDirectory + 4);
  data.fill(0, certDirectory, certDirectory + 8);
  data.writeUInt32LE(0, optional + 64); // PE checksum becomes stale after injection.
  // Authenticode certificates are normally the last bytes in node.exe.
  if (certificateOffset > optional + 160 && certificateOffset + certificateSize === data.length) return data.subarray(0, certificateOffset);
  return data;
}

// Reject runtimes requiring redistributables or other third-party DLLs.
export function peImports(data) {
  if (data.toString('ascii', 0, 2) !== 'MZ') throw new Error('Invalid PE executable');
  const pe = data.readUInt32LE(0x3c), optional = pe + 24;
  if (data.toString('ascii', pe, pe + 4) !== 'PE\0\0' || data.readUInt16LE(optional) !== 0x20b) throw new Error('Expected a Windows x64 PE executable');
  const count = data.readUInt16LE(pe + 6), sectionTable = optional + data.readUInt16LE(pe + 20);
  const offset = rva => {
    for (let i = 0; i < count; i++) {
      const section = sectionTable + i * 40, start = data.readUInt32LE(section + 12);
      if (rva >= start && rva < start + Math.max(data.readUInt32LE(section + 8), data.readUInt32LE(section + 16))) return data.readUInt32LE(section + 20) + rva - start;
    }
    throw new Error(`Unmapped PE address: ${rva}`);
  };
  const imports = [];
  for (const [directoryIndex, stride, nameField] of [[1, 20, 12], [13, 32, 4]]) {
    const rva = data.readUInt32LE(optional + 112 + directoryIndex * 8);
    if (!rva) continue;
    let cursor = offset(rva);
    while (data.subarray(cursor, cursor + stride).some(Boolean)) {
      const start = offset(data.readUInt32LE(cursor + nameField)), end = data.indexOf(0, start);
      if (end < start || end - start > 256) throw new Error('Invalid PE DLL name');
      imports.push(data.toString('ascii', start, end).toUpperCase()); cursor += stride;
    }
  }
  return [...new Set(imports)].sort();
}

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// A small standard ZIP writer keeps build dependencies limited to postject.
export function createZip(entries) {
  const local = [], central = [];
  let offset = 0, centralSize = 0;
  for (const [filename, contents] of entries) {
    const name = Buffer.from(filename), data = Buffer.from(contents), compressed = deflateRawSync(data), crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(8, 8);
    header.writeUInt16LE(33, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26);
    local.push(header, name, compressed);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50); record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6); record.writeUInt16LE(0x800, 8); record.writeUInt16LE(8, 10);
    record.writeUInt16LE(33, 14); record.writeUInt32LE(crc, 16); record.writeUInt32LE(compressed.length, 20); record.writeUInt32LE(data.length, 24); record.writeUInt16LE(name.length, 28); record.writeUInt32LE(offset, 42);
    central.push(record, name); centralSize += record.length + name.length;
    offset += header.length + name.length + compressed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

async function runtimeLicense(buildDirectory) {
  if (process.env.BLOODSTAINED_NODE_LICENSE) return fs.readFile(path.resolve(process.env.BLOODSTAINED_NODE_LICENSE), 'utf8');
  const cached = path.join(buildDirectory, `Node-${process.version}-LICENSE.txt`);
  try { return await fs.readFile(cached, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const url = `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`;
  console.log(`Downloading the full Node.js license: ${url}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Cannot obtain Node.js license (${response.status}). Set BLOODSTAINED_NODE_LICENSE to a local copy of this version's full LICENSE file.`);
  const text = await response.text();
  if (text.length < 10000 || !text.includes('Node.js') || !text.includes('Permission is hereby granted')) throw new Error('The downloaded Node.js license is incomplete');
  await fs.writeFile(cached, text);
  return text;
}

export async function buildExe() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows x64 EXE on Windows x64.');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major !== 24 || minor < 8) throw new Error('The EXE build requires Node.js 24.8 or newer within the 24.x LTS line. Node.js 24.24.0 is the tested version.');
  const { default: postject } = await import('postject').catch(() => { throw new Error('Missing build dependency: run npm ci first. End users do not need npm or Node.js.'); });
  const { version } = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const buildDirectory = path.join(ROOT, 'build'), dist = path.join(ROOT, 'dist/cli');
  await fs.mkdir(buildDirectory, { recursive: true }); await fs.mkdir(dist, { recursive: true });
  const nodeLicense = await runtimeLicense(buildDirectory);
  if (nodeLicense.length < 10000 || !nodeLicense.includes('Node.js') || !nodeLicense.includes('Permission is hereby granted')) throw new Error('The full Node.js runtime license is required');
  const runtime = await fs.readFile(process.execPath), imports = peImports(runtime);
  const systemDlls = new Set(['ADVAPI32.DLL','BCRYPT.DLL','CRYPT32.DLL','DBGHELP.DLL','IPHLPAPI.DLL','KERNEL32.DLL','NTDLL.DLL','OLE32.DLL','PSAPI.DLL','RPCRT4.DLL','SHELL32.DLL','USER32.DLL','USERENV.DLL','VERSION.DLL','WINMM.DLL','WS2_32.DLL']);
  if (imports.some(name => !systemDlls.has(name))) throw new Error(`Runtime depends on DLLs outside the supported Windows system list: ${imports.join(', ')}`);
  console.log(`Windows system DLLs: ${imports.join(', ')}`);
  const payload = await createPayload({ version, nodeLicense });
  const payloadFile = path.join(buildDirectory, 'application.gz'), blob = path.join(buildDirectory, 'application.blob'), config = path.join(buildDirectory, 'sea-config.json');
  await fs.writeFile(payloadFile, payload);
  await fs.writeFile(config, JSON.stringify({ main: path.join(ROOT, 'scripts/sea-bootstrap.cjs'), output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, execArgvExtension: 'none', assets: { 'application.gz': payloadFile } }, null, 2));
  execFileSync(process.execPath, ['--experimental-sea-config', config], { cwd: ROOT, stdio: 'inherit', windowsHide: true });
  const exe = path.join(dist, EXE_NAME);
  await fs.writeFile(exe, removePeSignature(runtime));
  await postject.inject(exe, 'NODE_SEA_BLOB', await fs.readFile(blob), { sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2' });
  // This runs the actual packaged ESM CLI, catching loader/argv errors at build time.
  execFileSync(exe, ['help'], { cwd: dist, stdio: 'inherit', windowsHide: true, env: { ...process.env, BLOODSTAINED_APP_HOME: path.join(buildDirectory, 'smoke-home') } });
  const exeData = await fs.readFile(exe), zipName = 'BloodstainedCollectionCompanion-cli-win-x64.zip';
  const entries = [[EXE_NAME, exeData], ['README.md', await fs.readFile(path.join(ROOT, 'README.md'))], ['licenses/Node-LICENSE.txt', nodeLicense]];
  for (const relative of ['LICENSE', 'THIRD_PARTY_NOTICES.md', ...(await applicationFiles()).filter(name => name.startsWith('data/upstream/'))]) entries.push([relative, await fs.readFile(path.join(ROOT, relative))]);
  const zipData = createZip(entries);
  await fs.writeFile(path.join(dist, zipName), zipData);
  await fs.writeFile(path.join(dist, 'SHA256SUMS.txt'), `${HASH(exeData)}  ${EXE_NAME}\n${HASH(zipData)}  ${zipName}\n`);
  console.log(`\nBuilt ${exe}\nZIP: ${path.join(dist, zipName)}\nSHA-256: ${HASH(exeData)}\nNode runtime: ${process.version} (${process.platform}-${process.arch})\nApplication payload: ${payload.length} bytes`);
  return { exe, zip: path.join(dist, zipName), version };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildExe().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}
