'use strict';
// SEA can execute only CommonJS at its embedded entry point. Release the
// read-only application files into a verified, per-version user cache, then
// let the ordinary file loader handle the existing ESM application.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createRequire } = require('node:module');
const sea = require('node:sea');

function sha256(data) { return crypto.createHash('sha256').update(data).digest('hex'); }

function checkedPath(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes(':') || relative.startsWith('/') || relative.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part))) {
    throw new Error(`Unsafe embedded application path: ${relative}`);
  }
  const destination = path.resolve(root, relative);
  if (!destination.startsWith(path.resolve(root) + path.sep)) throw new Error('Embedded file escapes application directory');
  return destination;
}

function decodePayload(compressed) {
  const payload = JSON.parse(zlib.gunzipSync(compressed, { maxOutputLength: 32 * 1024 * 1024 }));
  if (payload.schema !== 1 || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(payload.version) || !Array.isArray(payload.files) || !payload.files.length) throw new Error('Invalid embedded application manifest');
  const seen = new Set();
  const files = payload.files.map(entry => {
    checkedPath(path.resolve('payload-validation'), entry.path);
    const key = entry.path.toLowerCase();
    if (seen.has(key)) throw new Error(`Duplicate embedded path: ${entry.path}`);
    seen.add(key);
    const data = Buffer.from(entry.data, 'base64');
    if (!/^[a-f\d]{64}$/.test(entry.sha256) || sha256(data) !== entry.sha256) throw new Error(`Embedded file checksum mismatch: ${entry.path}`);
    return { path: entry.path, sha256: entry.sha256, data };
  });
  if (!seen.has('launcher.cjs') || !seen.has('package.json')) throw new Error('Embedded application entry point is missing');
  return { ...payload, files, digest: sha256(compressed) };
}

function verifyDirectory(directory, files) {
  try {
    const info = fs.lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) return false;
    for (const entry of files) {
      const destination = checkedPath(directory, entry.path);
      // Do not follow a junction/symlink in a cache directory.
      let ancestor = path.dirname(destination);
      while (ancestor !== directory) {
        const parent = fs.lstatSync(ancestor);
        if (!parent.isDirectory() || parent.isSymbolicLink()) return false;
        ancestor = path.dirname(ancestor);
      }
      const item = fs.lstatSync(destination);
      if (!item.isFile() || item.isSymbolicLink() || sha256(fs.readFileSync(destination)) !== entry.sha256) return false;
    }
    return true;
  } catch { return false; }
}

function prepareApplication(compressed, appHome) {
  const payload = decodePayload(compressed);
  const versions = path.resolve(appHome, 'app');
  fs.mkdirSync(versions, { recursive: true });
  const destination = path.join(versions, `${payload.version}-${payload.digest.slice(0, 20)}`);
  if (verifyDirectory(destination, payload.files)) return destination;
  const staging = fs.mkdtempSync(path.join(versions, '.extract-'));
  try {
    for (const entry of payload.files) {
      const file = checkedPath(staging, entry.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, entry.data, { flag: 'wx' });
    }
    if (!verifyDirectory(staging, payload.files)) throw new Error('Extracted application verification failed');
    try { fs.renameSync(staging, destination); return destination; }
    catch (error) {
      // A second instance may have completed extraction first. If the existing
      // cache was changed, leave it alone and use our freshly verified copy.
      if (verifyDirectory(destination, payload.files)) {
        if (path.dirname(path.resolve(staging)) !== versions) throw new Error('Invalid extraction cleanup path');
        fs.rmSync(staging, { recursive: true, force: true });
        return destination;
      }
      if (!fs.existsSync(destination)) throw error;
      const recovered = `${destination}-recovered-${crypto.randomUUID()}`;
      fs.renameSync(staging, recovered);
      return recovered;
    }
  } catch (error) {
    // staging was created by this invocation and always remains inside versions.
    if (path.dirname(staging) === versions) fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

function boot() {
  const appHome = path.resolve(process.env.BLOODSTAINED_APP_HOME || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'BloodstainedCollectionCompanion'));
  const directory = prepareApplication(Buffer.from(sea.getAsset('application.gz')), appHome);
  const applicationRequire = createRequire(path.join(directory, 'package.json'));
  // SEA already supplies [exe, exe, ...userArguments], matching the CLI's
  // process.argv.slice(2). Loading a real .cjs file gives import() a file loader.
  Promise.resolve(applicationRequire('./launcher.cjs')).catch(error => {
    console.error(`Bloodstained Collection Companion: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}

if (sea.isSea()) {
  try { boot(); } catch (error) { console.error(`Bloodstained Collection Companion: ${error.stack || error.message}`); process.exitCode = 1; }
} else {
  module.exports = { sha256, checkedPath, decodePayload, verifyDirectory, prepareApplication };
}
