import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readBloodstainedSave } from './bloodstained-save.mjs';
import { SLOT_PATTERN } from './file-provider.mjs';
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

export function validateSave(bytes, originalName) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32 || bytes.length > MAX_IMPORT_BYTES) throw new Error('请选择有效的主线或经典模式 2 存档，文件大小须在 32 字节至 32 MB 之间。');
  if (typeof originalName !== 'string' || !originalName.toLowerCase().endsWith('.sav')) throw new Error('请选择 .sav 存档文件。');
  let parsed;
  try { parsed = readBloodstainedSave(bytes); } catch (error) { throw new Error(`无法识别此存档：${error.message}`); }
  const slotId = parsed.info.slotName;
  if (!SLOT_PATTERN.test(slotId)) throw new Error('此文件不是受支持的 Story_Slot 或 Classic2_Slot 存档。');
  return { slotId, originalName: path.win32.basename(originalName).slice(0, 256), character: parsed.info.characterName };
}
// Browser uploads have no original filesystem path.
export async function importSave(bytes, originalName, directory) {
  const result = validateSave(bytes, originalName);
  const { slotId } = result;
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.${slotId}-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, bytes, { flag: 'wx' });
    await fs.rename(temporary, path.join(directory, `${slotId}.sav`));
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  return result;
}
