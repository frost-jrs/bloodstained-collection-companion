import { EventEmitter } from 'node:events';
import path from 'node:path';
import { FileSaveProvider, SLOT_PATTERN } from './file-provider.mjs';
import { loadCatalog } from './catalog.mjs';
import { VERSION, ROOT } from './config.mjs';
import { buildSnapshot } from './collection.mjs';
import { characterRole, slotCharacterMetadata } from './characters.mjs';

const errorMessage = error => `${error.code ? `${error.code}: ` : ''}${error.message}`;

export class CollectionTracker extends EventEmitter {
  constructor(config, provider = new FileSaveProvider(config.saveDirectory)) {
    super(); this.config = config; this.provider = provider; this.catalog = loadCatalog(config);
    this.importDirectory = config.importDirectory || path.join(ROOT, 'data/local/imports');
    this.providers = { game: provider, imported: new FileSaveProvider(this.importDirectory) };
    this.state = { version: VERSION, source: 'game', saveDirectory: config.saveDirectory, saveDirectorySource: config.saveDirectorySource || 'configured', gameSaveDirectorySource: config.saveDirectorySource || 'configured', slots: [], selectedSlot: config.slot, snapshot: null, error: null, checkedAt: null };
    this.fingerprint = ''; this.running = false; this.lastPayload = ''; this.slotMetadata = new Map();
    this.revision = 0; this.refreshPromise = null;
  }
  async refresh(force = false) {
    if (this.running) {
      // A forced caller waits for its fresh read, including after source changes.
      return force ? this.refreshPromise.then(() => this.refresh(true)) : this.refreshPromise;
    }
    this.running = true;
    const context = { provider: this.provider, source: this.state.source, selectedSlot: this.state.selectedSlot, revision: this.revision };
    this.refreshPromise = this.refreshState(force, context);
    return this.refreshPromise;
  }
  async refreshState(force, context) {
    const next = {}, saves = new Map(), failures = new Map();
    try {
      const listed = await context.provider.listSlots(), slots = new Array(listed.length);
      // Bound full-save reads. One unreadable slot must not hide other roles.
      for (let start = 0; start < listed.length; start += 4) {
        await Promise.all(listed.slice(start, start + 4).map(async (slot, index) => {
          const cacheKey = `${context.source}:${slot.id}`, fingerprint = `${slot.size}:${slot.modifiedAt}`;
          const cached = this.slotMetadata.get(cacheKey);
          let metadata = cached?.metadata;
          if (force || cached?.fingerprint !== fingerprint || metadata?.metadataError || !metadata) {
            try {
              const save = await context.provider.readSlot(slot.id);
              metadata = slotCharacterMetadata(save); saves.set(slot.id, save);
              // A concurrent replacement must not pin metadata to an old stat.
              if (!save.modifiedAt || save.modifiedAt === slot.modifiedAt) this.slotMetadata.set(cacheKey, { fingerprint, metadata });
              else this.slotMetadata.delete(cacheKey);
            } catch (error) {
              metadata = { ...characterRole(null), character: '', mode: null, level: null, metadataError: errorMessage(error) };
              failures.set(slot.id, error); this.slotMetadata.set(cacheKey, { fingerprint, metadata });
            }
          }
          slots[start + index] = { ...slot, ...metadata };
        }));
      }
      next.slots = slots;
      if (!slots.length) throw new Error('未找到主线或经典模式 2 存档。请点击“打开存档文件”选择 .sav，或在游戏中保存后选择“本机游戏存档”。');
      let selectedSlot = context.selectedSlot;
      if (!slots.some(s => s.id === selectedSlot)) selectedSlot = [...slots].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))[0].id;
      next.selectedSlot = selectedSlot;
      const slot = slots.find(s => s.id === selectedSlot), fingerprint = `${context.source}:${slot.id}:${slot.size}:${slot.modifiedAt}`;
      if (failures.has(selectedSlot)) throw failures.get(selectedSlot);
      if (force || fingerprint !== this.fingerprint || this.state.error || !this.state.snapshot) {
        const save = saves.get(slot.id) ?? await context.provider.readSlot(slot.id);
        next.snapshot = buildSnapshot(save, this.catalog);
        Object.assign(slot, slotCharacterMetadata(save)); next.fingerprint = fingerprint;
      }
      next.error = null;
    } catch (error) { next.error = errorMessage(error); }
    finally { this.running = false; }
    // A previous source/selection can finish reading, but cannot publish stale UI.
    if (context.revision !== this.revision) return this.state;
    if (next.selectedSlot && next.selectedSlot !== this.state.selectedSlot) this.state.snapshot = null;
    if (next.fingerprint !== undefined) { this.fingerprint = next.fingerprint; delete next.fingerprint; }
    Object.assign(this.state, next, { checkedAt: new Date().toISOString() });
    const payload = JSON.stringify({ ...this.state, checkedAt: null });
    if (payload !== this.lastPayload) { this.lastPayload = payload; this.emit('update', this.state); }
    return this.state;
  }
  async select(slotId) {
    if (!SLOT_PATTERN.test(slotId) || !this.state.slots.some(s => s.id === slotId)) throw new Error('无效或不存在的存档');
    if (this.state.selectedSlot !== slotId) {
      this.revision++; this.state.selectedSlot = slotId; this.state.snapshot = null; this.fingerprint = '';
    }
    return this.refresh(true);
  }
  async setSource(source, slotId) {
    if (!Object.hasOwn(this.providers, source)) throw new Error('无效的存档来源。');
    if (slotId !== undefined && !SLOT_PATTERN.test(slotId)) throw new Error('无效的存档槽位。');
    if (source !== this.state.source) {
      this.revision++; this.provider = this.providers[source]; this.state.source = source;
      this.state.saveDirectory = source === 'imported' ? this.importDirectory : this.config.saveDirectory;
      this.state.saveDirectorySource = source === 'imported' ? 'imported' : this.config.saveDirectorySource || 'configured';
      this.state.snapshot = null; this.state.slots = []; this.state.error = null; this.fingerprint = '';
    }
    if (slotId !== undefined && slotId !== this.state.selectedSlot) {
      this.revision++; this.state.selectedSlot = slotId; this.state.snapshot = null; this.fingerprint = '';
    }
    return this.refresh(true);
  }
  async start() {
    let gameSlots = [];
    try { gameSlots = await this.providers.game.listSlots(); } catch { /* Not installed or not saved yet. */ }
    if (!gameSlots.length) {
      try { if ((await this.providers.imported.listSlots()).length) await this.setSource('imported'); } catch { /* Upload remains available. */ }
    }
    this.timer = setInterval(() => this.refresh(), this.config.pollIntervalMs);
    return this.refresh(true);
  }
  stop() { clearInterval(this.timer); }
  async snapshotFor(slotId) {
    const revision = this.revision, provider = this.provider;
    if (slotId === this.state.selectedSlot) {
      await this.refresh(true);
      if (revision !== this.revision || slotId !== this.state.selectedSlot) throw new Error('存档来源或槽位已变化，请重试。');
      if (this.state.error) throw new Error(this.state.error);
      return this.state.snapshot;
    }
    const save = await provider.readSlot(slotId);
    if (revision !== this.revision) throw new Error('存档来源或槽位已变化，请重试。');
    return buildSnapshot(save, this.catalog);
  }
}
