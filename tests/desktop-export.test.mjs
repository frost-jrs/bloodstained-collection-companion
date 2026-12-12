import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { exportRequest, validateExportPath } from '../desktop/export-policy.mjs';

test('desktop downloads accept only local JSON or CSV report endpoints', () => {
  const origin = 'http://127.0.0.1:23456';
  assert.deepEqual(exportRequest(`${origin}/api/export?slot=Story_Slot0&format=csv`, origin), { url: `${origin}/api/export?slot=Story_Slot0&format=csv`, format: 'csv' });
  for (const url of ['https://example.com/api/export?format=csv', `${origin}/api/import`, `${origin}/api/export?format=sav`, `${origin}/api/export?format=json&redirect=x`, 'invalid']) assert.equal(exportRequest(url, origin), null);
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
