import { EventEmitter } from 'node:events';
import { FileSaveProvider, SLOT_PATTERN } from './file-provider.mjs';
import { loadCatalog } from './catalog.mjs';
import { VERSION } from './config.mjs';
import { buildSnapshot } from './collection.mjs';
import path from 'node:path';
import { ROOT } from './config.mjs';
export class CollectionTracker extends EventEmitter {
  constructor(config, provider = new FileSaveProvider(config.saveDirectory)) {
    super(); this.config = config; this.provider = provider; this.catalog = loadCatalog(config);
    this.importDirectory = config.importDirectory || path.join(ROOT, 'data/local/imports');
    this.providers = { game: provider, imported: new FileSaveProvider(this.importDirectory) };
    this.state = { version: VERSION, source: 'game', saveDirectory: config.saveDirectory, slots: [], selectedSlot: config.slot, snapshot: null, error: null, checkedAt: null };
    this.fingerprint = ''; this.running = false; this.forceNext = false; this.lastPayload = ''; this.slotMetadata = new Map();
  }
  async refresh(force = false) {
    if (this.running) { this.forceNext ||= force; return this.state; }
    this.running = true;
    try {
      const slots = (await this.provider.listSlots()).map(slot => ({ ...slot, ...this.slotMetadata.get(slot.id) }));
      this.state.slots = slots;
      if (!slots.length) throw new Error('未找到主线存档。请点击“打开存档文件”选择 .sav，或在游戏中保存后选择“本机游戏存档”。');
      if (!slots.some(s => s.id === this.state.selectedSlot)) {
        this.state.selectedSlot = [...slots].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))[0].id;
        this.state.snapshot = null;
      }
      const slot = slots.find(s => s.id === this.state.selectedSlot);
      const fingerprint = `${slot.id}:${slot.size}:${slot.modifiedAt}`;
      if (force || fingerprint !== this.fingerprint || this.state.error) {
        const save = await this.provider.readSlot(slot.id);
        this.state.snapshot = buildSnapshot(save, this.catalog);
        const selected = slots.find(s => s.id === slot.id);
        selected.character = this.state.snapshot.character;
        selected.mode = this.state.snapshot.mode;
        this.slotMetadata.set(slot.id, { character: selected.character, mode: selected.mode });
        this.fingerprint = fingerprint;
      }
      this.state.error = null;
    } catch (error) { this.state.error = `${error.code ? `${error.code}: ` : ''}${error.message}`; }
    finally { this.running = false; this.state.checkedAt = new Date().toISOString(); }
    // Do not generate an SSE update every poll just because the check time changed.
    const payload = JSON.stringify({ ...this.state, checkedAt: null });
    if (payload !== this.lastPayload) { this.lastPayload = payload; this.emit('update', this.state); }
    if (this.forceNext) { this.forceNext = false; queueMicrotask(() => this.refresh(true)); }
    return this.state;
  }
  async select(slotId) {
    if (!SLOT_PATTERN.test(slotId) || !this.state.slots.some(s => s.id === slotId)) throw new Error('无效或不存在的主线存档');
    if (this.running) throw new Error('正在读取存档，请稍后重试');
    if (this.state.selectedSlot !== slotId) { this.state.selectedSlot = slotId; this.state.snapshot = null; this.fingerprint = ''; }
    return this.refresh(true);
  }
  async setSource(source, slotId) {
    if (!Object.hasOwn(this.providers, source)) throw new Error('无效的存档来源。');
    if (slotId !== undefined && !SLOT_PATTERN.test(slotId)) throw new Error('无效的主线槽位。');
    const deadline = Date.now() + 5000;
    while (this.running && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    if (this.running) throw new Error('正在读取存档，请稍后重试。');
    if (source !== this.state.source) {
      this.provider = this.providers[source]; this.state.source = source;
      this.state.saveDirectory = source === 'imported' ? this.importDirectory : this.config.saveDirectory;
      this.state.snapshot = null; this.state.slots = []; this.state.error = null;
      this.slotMetadata.clear(); this.fingerprint = '';
    }
    if (slotId !== undefined && slotId !== this.state.selectedSlot) {
      this.state.selectedSlot = slotId; this.state.snapshot = null; this.fingerprint = '';
    }
    return this.refresh(true);
  }
  async start() {
    // A save-only machine can resume previously imported copies after restart.
    let gameSlots = [];
    try { gameSlots = await this.providers.game.listSlots(); } catch { /* Not installed or not saved yet. */ }
    if (!gameSlots.length) {
      try { if ((await this.providers.imported.listSlots()).length) await this.setSource('imported'); } catch { /* The upload button remains available. */ }
    }
    this.timer = setInterval(() => this.refresh(), this.config.pollIntervalMs);
    return this.refresh(true);
  }
  stop() { clearInterval(this.timer); }
  async snapshotFor(slotId) {
    if (slotId === this.state.selectedSlot) { await this.refresh(true); if (this.state.error) throw new Error(this.state.error); return this.state.snapshot; }
    return buildSnapshot(await this.provider.readSlot(slotId), this.catalog);
  }
}
