import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ROOT } from './config.mjs';
import { SLOT_PATTERN } from './file-provider.mjs';
import { readBloodstainedSave } from './bloodstained-save.mjs';
import { buildEditedSave, getEditCapabilities } from './save-editor.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const TOKEN = /^[a-f0-9]{48}$/;
const TTL = 10 * 60 * 1000;

export class SaveEditError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** Edits are isolated artifacts. This service never writes to either save provider. */
export class SaveEditService {
  constructor(tracker, { backupDirectory = path.join(ROOT, 'data/local/edit-backups'), now = Date.now } = {}) {
    this.tracker = tracker;
    this.backupDirectory = backupDirectory;
    this.now = now;
    this.previews = new Map();
  }
  prune() {
    for (const [key, value] of this.previews) if (value.expiresAt <= this.now()) this.previews.delete(key);
  }
  async source(source, slotId) {
    if (!['game', 'imported'].includes(source) || !SLOT_PATTERN.test(slotId)) throw new SaveEditError('无效的存档来源或槽位。');
    if (source !== this.tracker.state.source || slotId !== this.tracker.state.selectedSlot) throw new SaveEditError('存档来源或槽位已切换，请重新开始编辑。', 409);
    const provider = this.tracker.providers?.[source];
    if (typeof provider?.readSlotBytes !== 'function') throw new SaveEditError('此数据源不支持离线存档编辑。');
    const result = await provider.readSlotBytes(slotId);
    // Recheck selection after asynchronous I/O, including a concurrently completed import.
    if (source !== this.tracker.state.source || slotId !== this.tracker.state.selectedSlot) throw new SaveEditError('读取期间存档来源已切换，请重新开始编辑。', 409);
    const save = readBloodstainedSave(result.bytes);
    if (save.info.slotName !== slotId) throw new SaveEditError('文件名与存档内部槽位不一致，请通过“打开存档文件”重新导入。');
    return { ...result, save, hash: digest(result.bytes) };
  }
  async options(slotId = this.tracker.state.selectedSlot) {
    const source = this.tracker.state.source;
    const original = await this.source(source, slotId);
    return { ...getEditCapabilities(original.save, this.tracker.catalog), source, slotId, baseHash: original.hash };
  }
  async preview(request) {
    if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).some(key => !['source', 'slotId', 'baseHash', 'changes'].includes(key))) throw new SaveEditError('无效的编辑请求。');
    const { source, slotId, baseHash, changes } = request;
    if (typeof baseHash !== 'string' || !/^[a-f0-9]{64}$/.test(baseHash)) throw new SaveEditError('缺少原存档校验值，请重新读取。');
    if (!Array.isArray(changes) || changes.length < 1 || changes.length > 500) throw new SaveEditError('每次请修改 1 至 500 项物品。');
    const original = await this.source(source, slotId);
    if (original.hash !== baseHash) throw new SaveEditError('原存档已被游戏或同步程序修改，请重新读取后编辑。', 409);
    const edited = buildEditedSave(original.bytes, changes, { catalog: this.tracker.catalog });
    if (!edited.changes.length) throw new SaveEditError('目标数量与原存档相同，没有需要保存的修改。');
    this.prune();
    // Bounded memory, even if a client repeatedly asks to preview large saves.
    const size = original.bytes.length + edited.buffer.length;
    if (size > 64 * 1024 * 1024) throw new SaveEditError('修改后的存档超过支持的大小。');
    while (this.previews.size >= 4 || [...this.previews.values()].reduce((sum, item) => sum + item.original.length + item.buffer.length, 0) + size > 128 * 1024 * 1024) this.previews.delete(this.previews.keys().next().value);
    const token = randomBytes(24).toString('hex'), expiresAt = this.now() + TTL;
    const value = { token, source, slotId, baseHash, original: Buffer.from(original.bytes), buffer: Buffer.from(edited.buffer), changes: edited.changes, warnings: edited.warnings || [], filename: `${slotId}.sav`, expiresAt, prepared: false };
    this.previews.set(token, value);
    return this.describe(value);
  }
  describe(value) {
    const { token, source, slotId, baseHash, changes, warnings, filename, expiresAt } = value;
    return { token, source, slotId, baseHash, changes, warnings, filename, expiresAt: new Date(expiresAt).toISOString() };
  }
  get(token) {
    this.prune();
    if (typeof token !== 'string' || !TOKEN.test(token) || !this.previews.has(token)) throw new SaveEditError('修改预览已失效，请重新预览。', 410);
    return this.previews.get(token);
  }
  async export(token) {
    const value = this.get(token);
    const current = await this.source(value.source, value.slotId);
    if (current.hash !== value.baseHash) throw new SaveEditError('原存档已改变，已阻止保存过期修改。请重新读取后编辑。', 409);
    await fs.mkdir(this.backupDirectory, { recursive: true });
    const backupFile = path.join(this.backupDirectory, `${value.slotId}-${value.baseHash}.sav`);
    try { await fs.writeFile(backupFile, value.original, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (digest(await fs.readFile(backupFile)) !== value.baseHash) throw new SaveEditError('同名原档备份校验失败，已停止导出。');
    }
    value.prepared = true;
    return { ...this.describe(value), backupFile, outputHash: digest(value.buffer), downloadUrl: `/api/edit/download?token=${value.token}` };
  }
  download(token) {
    const value = this.get(token);
    if (!value.prepared) throw new SaveEditError('请先确认修改预览再导出存档。', 409);
    return { buffer: value.buffer, filename: value.filename, outputHash: digest(value.buffer) };
  }
  close() { this.previews.clear(); }
}
