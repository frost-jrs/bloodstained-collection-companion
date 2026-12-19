import fs from 'node:fs/promises';
import path from 'node:path';
import { readBloodstainedSave } from './bloodstained-save.mjs';
export const SLOT_PATTERN = /^(?:Story|Classic2)_Slot\d{1,3}$/;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Provider interface: listSlots(), readSlot(slotId). Future providers can use IPC from an in-game bridge. */
export class FileSaveProvider {
  constructor(directory) { this.directory = directory; this.selectedFiles = new Map(); }
  // Only the desktop's native file picker supplies these paths. HTTP clients
  // cannot nominate a filesystem path or enable writes to an uploaded copy.
  selectExternalFile(id, file) {
    if (!SLOT_PATTERN.test(id) || !path.isAbsolute(file)) throw new Error('Invalid selected save');
    this.selectedFiles.set(id, path.resolve(file));
  }
  fileFor(id) {
    if (!SLOT_PATTERN.test(id)) throw new Error('Only Story_Slot or Classic2_Slot saves are supported');
    return this.selectedFiles.get(id) || path.join(this.directory, `${id}.sav`);
  }
  async listSlots() {
    const names = await fs.readdir(this.directory).catch(error => {
      if (error.code === 'ENOENT' && this.selectedFiles.size) return [];
      throw error;
    });
    for (const id of this.selectedFiles.keys()) {
      if (!names.includes(id + '.sav')) names.push(id + '.sav');
    }
    const slots = [];
    for (const fileName of names.filter(n => /^(?:Story|Classic2)_Slot\d{1,3}\.sav$/.test(n))) {
      const id = fileName.slice(0, -4);
      const filePath = this.fileFor(id);
      const stat = await fs.stat(filePath).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!stat) continue;
      if (!stat.isFile()) continue;
      slots.push({ id, name: `${id.startsWith('Classic2_') ? '经典模式 2' : '主线'}存档 ${Number(id.split('_Slot')[1]) + 1}`, fileName, filePath, modifiedAt: stat.mtime.toISOString(), size: stat.size });
    }
    return slots.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }
  async readSlotBytes(id) {
    const file = this.fileFor(id);
    let lastError;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const handle = await fs.open(file, 'r');
        let before, after, bytes;
        try {
          before = await handle.stat();
          if (before.size > 32 * 1024 * 1024) throw new Error('Save exceeds 32 MB safety limit');
          bytes = await handle.readFile();
          after = await handle.stat();
        } finally { await handle.close(); }
        const current = await fs.stat(file);
        if (before.mtimeMs !== after.mtimeMs || before.size !== after.size || current.mtimeMs !== after.mtimeMs || current.size !== bytes.length || (before.ino && current.ino !== before.ino)) throw new Error('Game is currently writing/replacing this save');
        return { bytes, fileName: path.basename(file), modifiedAt: current.mtime.toISOString(), slotId: id };
      } catch (error) { lastError = error; if (attempt < 3) await wait(150 * (attempt + 1)); }
    }
    throw lastError;
  }
  async readSlot(id) {
    const { bytes, ...metadata } = await this.readSlotBytes(id);
    return { ...readBloodstainedSave(bytes), ...metadata };
  }
}
