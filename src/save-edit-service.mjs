import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ROOT } from './config.mjs';
import { SLOT_PATTERN } from './file-provider.mjs';
import { readBloodstainedSave } from './bloodstained-save.mjs';
import { buildEditedSave, getEditCapabilities } from './save-editor.mjs';
import { runningGameProcesses } from './game-process.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const TOKEN = /^[a-f0-9]{48}$/;
const TTL = 10 * 60 * 1000;

export class SaveEditError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** Preview in memory; export a copy or explicitly commit to a trusted source. */
export class SaveEditService {
  constructor(tracker, { backupDirectory = path.join(ROOT, 'data/local/edit-backups'), now = Date.now, gameProcesses = runningGameProcesses } = {}) {
    this.tracker = tracker;
    this.backupDirectory = backupDirectory;
    this.now = now;
    this.previews = new Map();
    this.gameProcesses = gameProcesses;
    this.saving = false;
  }
  directSave(source, slotId) {
    const provider = this.tracker.providers?.[source];
    const supported = typeof provider?.fileFor === 'function' && (source === 'game' || provider.selectedFiles?.has(slotId));
    return supported ? { supported: true, filePath: path.resolve(provider.fileFor(slotId)), reason: null }
      : { supported: false, filePath: null, reason: '网页版上传只保留副本，无法取得原文件路径。请使用桌面版“打开存档文件”，或切换到本机游戏存档。' };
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
    return { ...getEditCapabilities(original.save, this.tracker.catalog), source, slotId, baseHash: original.hash, directSave: this.directSave(source, slotId) };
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
    const value = { token, source, slotId, baseHash, original: Buffer.from(original.bytes), buffer: Buffer.from(edited.buffer), changes: edited.changes, warnings: edited.warnings || [], filename: `${slotId}.sav`, expiresAt, prepared: false, directSave: this.directSave(source, slotId) };
    this.previews.set(token, value);
    return this.describe(value);
  }
  describe(value) {
    const { token, source, slotId, baseHash, changes, warnings, filename, expiresAt, directSave } = value;
    return { token, source, slotId, baseHash, changes, warnings, filename, directSave, expiresAt: new Date(expiresAt).toISOString() };
  }
  get(token) {
    this.prune();
    if (typeof token !== 'string' || !TOKEN.test(token) || !this.previews.has(token)) throw new SaveEditError('修改预览已失效，请重新预览。', 410);
    return this.previews.get(token);
  }
  async backup(value) {
    await fs.mkdir(this.backupDirectory, { recursive: true });
    const backupFile = path.join(this.backupDirectory, `${value.slotId}-${value.baseHash}.sav`);
    try {
      const handle = await fs.open(backupFile, 'wx');
      try { await handle.writeFile(value.original); await handle.sync(); } finally { await handle.close(); }
    }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (digest(await fs.readFile(backupFile)) !== value.baseHash) throw new SaveEditError('同名原档备份校验失败，已停止保存。');
    }
    const backupStat = await fs.lstat(backupFile);
    if (!backupStat.isFile() || backupStat.isSymbolicLink() || backupStat.nlink > 1) throw new SaveEditError('原档备份必须是独立的普通文件，已停止保存。');
    if (digest(await fs.readFile(backupFile)) !== value.baseHash) throw new SaveEditError('原档备份校验失败，已停止保存。');
    return backupFile;
  }
  async export(token) {
    const value = this.get(token);
    const current = await this.source(value.source, value.slotId);
    if (current.hash !== value.baseHash) throw new SaveEditError('原存档已改变，已阻止保存过期修改。请重新读取后编辑。', 409);
    const backupFile = await this.backup(value);
    value.prepared = true;
    return { ...this.describe(value), backupFile, outputHash: digest(value.buffer), downloadUrl: `/api/edit/download?token=${value.token}` };
  }
  async assertGameClosed() {
    let running;
    try { running = await this.gameProcesses(); }
    catch { throw new SaveEditError('无法检查游戏进程，已停止直接保存。请关闭游戏后重试，或另存副本。', 409); }
    if (running.length) throw new SaveEditError('检测到赤痕游戏仍在运行。请完全退出游戏后再直接保存。', 409);
  }
  async save(token) {
    const value = this.get(token);
    if (value.committed) return value.committed;
    if (this.saving) throw new SaveEditError('已有存档正在保存，请稍后再试。', 409);
    this.saving = true;
    let temporary;
    try {
      const target = this.directSave(value.source, value.slotId);
      if (!target.supported || !value.directSave.supported || target.filePath !== value.directSave.filePath) throw new SaveEditError(target.reason || '选中的原文件已改变，请重新预览。', 409);
      await this.assertGameClosed();
      const validateSource = async () => {
        const current = await this.source(value.source, value.slotId);
        if (current.hash !== value.baseHash || this.directSave(value.source, value.slotId).filePath !== target.filePath) throw new SaveEditError('原存档或选中的文件已改变，已阻止覆盖。请重新读取后编辑。', 409);
        const stat = await fs.lstat(target.filePath);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1) throw new SaveEditError('直接保存只支持普通独立文件，不支持符号链接或硬链接。');
        return stat;
      };
      const before = await validateSource();
      const backupFile = await this.backup(value);
      temporary = path.join(path.dirname(target.filePath), `.bloodstained-${randomUUID()}.tmp`);
      const handle = await fs.open(temporary, 'wx', before.mode);
      try { await handle.writeFile(value.buffer); await handle.sync(); } finally { await handle.close(); }
      const staged = await fs.readFile(temporary);
      if (digest(staged) !== digest(value.buffer)) throw new SaveEditError('待保存文件校验失败，原存档未修改。');
      readBloodstainedSave(staged);
      await this.assertGameClosed();
      const final = await validateSource();
      if (before.ino !== final.ino || before.mtimeMs !== final.mtimeMs || before.size !== final.size) throw new SaveEditError('保存期间原文件被替换，已停止覆盖。', 409);
      // A same-directory rename publishes the fully flushed file atomically.
      // Never delete the original first or fall back to truncating it in place.
      await fs.rename(temporary, target.filePath);
      temporary = undefined;
      const result = { ...this.describe(value), saved: true, fileName: path.basename(target.filePath), filePath: target.filePath, backupFile, outputHash: digest(value.buffer) };
      value.committed = result;
      try {
        if (digest(await fs.readFile(target.filePath)) !== result.outputHash) result.warnings = [...result.warnings, '文件已保存，但随后又被其他程序改动；请核对云同步和当前存档内容。'];
      } catch { result.warnings = [...result.warnings, '文件已保存，但最终回读失败；请核对目标文件和备份。']; }
      if (value.source === 'imported') {
        // Keep the restart-visible imported copy current as well. A copy-cache
        // failure cannot undo or conceal a successful write to the original.
        const copy = path.join(this.tracker.providers.imported.directory, value.filename);
        if (path.resolve(copy) !== target.filePath) {
          const copyTemp = `${copy}.${randomUUID()}.tmp`;
          try { await fs.copyFile(target.filePath, copyTemp); await fs.rename(copyTemp, copy); }
          catch { result.warnings = [...result.warnings, '原文件已保存，但本机导入副本未能更新；下次请重新打开原文件。']; }
          finally { await fs.rm(copyTemp, { force: true }).catch(() => {}); }
        }
      }
      try { if (this.tracker.refresh) result.state = await this.tracker.refresh(true); }
      catch { result.warnings = [...result.warnings, '原文件已保存，界面刷新失败，请重新读取。']; }
      return result;
    } finally {
      if (temporary) await fs.rm(temporary, { force: true }).catch(() => {});
      this.saving = false;
    }
  }
  download(token) {
    const value = this.get(token);
    if (!value.prepared) throw new SaveEditError('请先确认修改预览再导出存档。', 409);
    return { buffer: value.buffer, filename: value.filename, outputHash: digest(value.buffer) };
  }
  close() { this.previews.clear(); }
}
