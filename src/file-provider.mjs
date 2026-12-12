import fs from 'node:fs/promises';
import path from 'node:path';
import { readBloodstainedSave } from './bloodstained-save.mjs';
export const SLOT_PATTERN = /^Story_Slot\d{1,3}$/;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Provider interface: listSlots(), readSlot(slotId). Future providers can use IPC from an in-game bridge. */
export class FileSaveProvider {
  constructor(directory) { this.directory = directory; }
  fileFor(id) {
    if (!SLOT_PATTERN.test(id)) throw new Error('Only Story_Slot<number> main-story saves are supported');
    return path.join(this.directory, `${id}.sav`);
  }
  async listSlots() {
    const names = await fs.readdir(this.directory);
    const slots = [];
    for (const fileName of names.filter(n => /^Story_Slot\d{1,3}\.sav$/.test(n))) {
      const stat = await fs.stat(path.join(this.directory, fileName));
      if (!stat.isFile()) continue;
      const id = fileName.slice(0, -4);
      slots.push({ id, name: `主线存档 ${Number(id.slice(10)) + 1}`, fileName, modifiedAt: stat.mtime.toISOString(), size: stat.size });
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
