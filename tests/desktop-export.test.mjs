import { isGuideUrl } from '../desktop/export-policy.mjs';
test('external guides accept exact GameGene pages only', () => {
  for (const id of [196, 198, 202, 208, 219, 220, 221, 240]) assert.ok(isGuideUrl('https://gamegene.cn/wiki/' + id));
  for (const url of ['https://gamegene.cn.evil.test/wiki/208', 'file:///wiki/208', 'https://gamegene.cn/wiki/208?to=elsewhere', 'https://gamegene.cn/wiki/999']) assert.equal(isGuideUrl(url), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { exportRequest, validateExportPath, validateEditedSavePath } from '../desktop/export-policy.mjs';

test('desktop downloads accept only local JSON or CSV report endpoints', () => {
  const origin = 'http://127.0.0.1:23456';
  assert.deepEqual(exportRequest(`${origin}/api/export?slot=Story_Slot0&format=csv`, origin), { url: `${origin}/api/export?slot=Story_Slot0&format=csv`, format: 'csv' });
  for (const url of ['https://example.com/api/export?format=csv', `${origin}/api/import`, `${origin}/api/export?format=sav`, `${origin}/api/export?format=json&redirect=x`, 'invalid']) assert.equal(exportRequest(url, origin), null);
});

test('edited save downloads require a local opaque token and a new unprotected destination', async () => {
  const origin = 'http://127.0.0.1:23456', token = 'a'.repeat(48);
  assert.equal(exportRequest(`${origin}/api/edit/download?token=${token}`, origin).format, 'sav');
  for (const url of [`${origin}/api/edit/download?token=../save`, `${origin}/api/edit/download?token=${token}&path=x`, `${origin}/api/edit/download?token=${token}&token=${token}`, `https://example.com/api/edit/download?token=${token}`]) assert.equal(exportRequest(url, origin), null);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bloodstained-save-export-'));
  try {
    const protectedDirectory = path.join(directory, 'originals'); await fs.mkdir(protectedDirectory);
    const output = path.join(directory, 'edited.sav');
    assert.equal(await validateEditedSavePath(output, [protectedDirectory]), output);
    await assert.rejects(validateEditedSavePath(path.join(protectedDirectory, 'new.sav'), [protectedDirectory]), /另存/);
    await assert.rejects(validateEditedSavePath(path.join(directory, 'report.json'), []), /扩展名/);
    await fs.writeFile(output, 'original');
    await assert.rejects(validateEditedSavePath(output, []), /已经存在/);
    assert.equal(await fs.readFile(output, 'utf8'), 'original');
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('bloodstained-save-export-'));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('desktop export rejects saves, protected directories, aliases and overwrites', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'bloodstained-desktop-export-'));
  try {
    const saves = path.join(temporary, 'saves'), imports = path.join(temporary, 'imports');
    await fs.mkdir(saves); await fs.mkdir(imports);
    const protectedDirectories = [saves, imports];
    const permitted = path.join(temporary, 'report.json');
    assert.equal(await validateExportPath(permitted, 'json', protectedDirectories), permitted);
    for (const file of [path.join(saves, 'report.json'), path.join(imports, 'nested/report.json'), path.join(temporary, 'Story_Slot0.sav'), path.join(temporary, 'Story_Slot0.sav.json'), path.join(temporary, 'report.csv')]) {
      await assert.rejects(validateExportPath(file, 'json', protectedDirectories));
    }
    await fs.writeFile(permitted, 'existing report');
    await assert.rejects(validateExportPath(permitted, 'json', protectedDirectories), /已经存在/);
    assert.equal(await fs.readFile(permitted, 'utf8'), 'existing report');
    const alias = path.join(temporary, 'alias');
    await fs.symlink(saves, alias, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(validateExportPath(path.join(alias, 'report.json'), 'json', protectedDirectories), /存档目录/);
  } finally {
    const expectedParent = path.resolve(os.tmpdir());
    const absoluteTarget = path.resolve(temporary);
    assert.equal(path.dirname(absoluteTarget), expectedParent);
    assert.ok(path.basename(absoluteTarget).startsWith('bloodstained-desktop-export-'));
    await fs.rm(absoluteTarget, { recursive: true, force: true });
  }
});
