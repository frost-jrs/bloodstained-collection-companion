import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { decodeSave, BinaryReader, parseGvas, SaveFormatError } from '../src/gvas.mjs';
test('invalid and truncated files fail with bounded format errors', () => {
  assert.throws(() => decodeSave(Buffer.alloc(31)), SaveFormatError);
  assert.throws(() => decodeSave(Buffer.alloc(100)), SaveFormatError);
  const huge = Buffer.alloc(4); huge.writeInt32LE(2147483647);
  assert.throws(() => new BinaryReader(huge).string(), SaveFormatError);
  const bad = Buffer.from([2,0,0,0,65,65]);
  assert.throws(() => new BinaryReader(bad).string(), /Unterminated/);
});
test('wide FStrings preserve Chinese labels', () => {
  const text = Buffer.from('中文\0', 'utf16le'), prefix = Buffer.alloc(4); prefix.writeInt32LE(-3);
  assert.equal(new BinaryReader(Buffer.concat([prefix, text])).string(), '中文');
});
const local = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'BloodstainedRotN/Saved/SaveGames');
test('real local story saves parse without changing the bytes (optional integration)', { skip: !local || !fs.existsSync(local) }, () => {
  const files = fs.readdirSync(local).filter(n => /^Story_Slot\d+\.sav$/.test(n));
  assert.ok(files.length);
  for (const file of files) {
    const original = fs.readFileSync(path.join(local,file));
    const hash = crypto.createHash('sha256').update(original).digest('hex');
    const parsed = parseGvas(original);
    assert.equal(parsed.header.className, '/Script/ProjectBlood.PBSaveGameData');
    assert.ok(Buffer.isBuffer(parsed.properties.InventoryData));
    assert.ok(Buffer.isBuffer(parsed.properties.ShardPossession));
    assert.equal(crypto.createHash('sha256').update(original).digest('hex'),hash);
    assert.deepEqual(parseGvas(decodeSave(original).buffer).properties.Info, parsed.properties.Info);
    assert.throws(() => parseGvas(original.subarray(0, original.length - 64)), SaveFormatError);
  }
});
