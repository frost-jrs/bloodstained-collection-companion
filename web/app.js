/* Local, dependency-free UI. All save/catalog text is inserted with textContent. */
"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const categoryColors = ["#c3a0ed", "#d5b783", "#8bb9cc", "#b0bd8c", "#d09eab", "#9eabdf", "#caad92", "#8fbeb0"];
  const categorySymbols = ["✦", "◇", "♧", "◈", "✧", "◊", "❖", "⌁"];
  const statusLabels = { missing: "未收集", obtained: "已收集", unknown: "待确认" };
  const state = {
    status: null,
    snapshot: null,
    selectedSlot: "",
    filter: "missing",
    category: "all",
    showDlc: false,
    summariesExpanded: false,
    range: "all",
    rangeUserSet: false,
    query: "",
    visibleLimit: 150,
    expanded: new Set(),
    connected: false,
    loading: true,
    stale: false,
    error: "",
    requestId: 0,
    page: "collection",
    toastTimer: null,
    initialComplete: false,
    currentSource: "game",
    actionInProgress: false,
    miriamView: null,
    features: { nativeSavePicker: false },
    featuresLoaded: false,
    editor: {
      enabled: false, busy: false, exporting: false, saving: false, pendingStatus: null, completed: false, saveMode: "copy", options: null, entries: new Map(),
      drafts: new Map(), invalid: new Map(), preview: null, signature: "", conflict: "", error: "", session: 0,
    },
  };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function printable(value) {
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "object") {
      try { return JSON.stringify(value); } catch { return "—"; }
    }
    return String(value);
  }

  function finite(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function formatNumber(value) { return finite(value).toLocaleString("zh-CN"); }

  function formatDate(value) {
    if (!value) return "未知";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("zh-CN", { hour12: false });
  }

  function entries() { return Array.isArray(state.snapshot?.entries) ? state.snapshot.entries : []; }
  function classic2View() { return state.snapshot?.kind === "classic2"; }
  function recordView() { return state.snapshot?.collectionSupported === false; }
  function roleDisplay(value) {
    return ({ miriam: "米利亚姆（Miriam）", zangetsu: "斩月（Zangetsu）" })[value?.roleId] || value?.roleLabel || "角色未识别";
  }
  function modeLabel(value) {
    if (!value) return "";
    const mode = String(value).split("::").at(-1);
    return ({ Normal: "普通主线", Randomizer: "随机模式" })[mode] || mode;
  }

  function rangedEntries() { return entries().filter((entry) => recordView() || state.range !== "native" || entry.countsTowardNativeCompletion === true); }

  function scopedEntries() { return rangedEntries().filter((entry) => recordView() || state.showDlc || entry.collectionScope !== "dlc"); }

  function summaries() {
    const groups = new Map();
    for (const summary of state.snapshot?.summary || []) {
      groups.set(summary.category, { category: summary.category, label: summary.label || summary.category, total: 0, obtained: 0, missing: 0, unknown: 0 });
    }
    for (const item of scopedEntries()) {
      const category = item.category || "other";
      if (!groups.has(category)) groups.set(category, { category, label: item.categoryLabel || category, total: 0, obtained: 0, missing: 0, unknown: 0 });
      const group = groups.get(category);
      group.total += 1;
      const status = normalizedStatus(item);
      group[status] += 1;
    }
    return [...groups.values()].filter((group) => group.total > 0).map((group) => ({ ...group, percent: group.total ? group.obtained / group.total * 100 : 0 }));
  }

  function normalizedStatus(item) { return Object.hasOwn(statusLabels, item.status) ? item.status : "unknown"; }

  function categoryStyle(category) {
    const index = Math.max(0, summaries().findIndex((summary) => summary.category === category));
    return { color: categoryColors[index % categoryColors.length], symbol: categorySymbols[index % categorySymbols.length] };
  }

  function showToast(message) {
    $("toast").textContent = message;
    $("toast").hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4200);
  }

  function setConnection(connected) {
    state.connected = connected;
    $("connection").className = `connection${connected ? "" : " disconnected"}`;
    $("connection-text").textContent = connected ? state.currentSource === "imported" ? "手动存档已连接" : "存档监听中" : state.initialComplete ? "等待重新连接" : "正在连接";
  }

  function setLoading(loading) {
    state.loading = loading || state.actionInProgress;
    const blocked = state.loading || state.editor.busy || state.editor.exporting;
    $("refresh-button").disabled = blocked;
    $("refresh-button").classList.toggle("busy", state.loading);
    $("slot-select").disabled = blocked || !state.status?.slots?.length;
    $("source-select").disabled = blocked;
    $("import-save-button").disabled = blocked;
    $("collection-content").setAttribute("aria-busy", String(state.loading));
    renderEditor();
  }

  function saveSignature() {
    return state.snapshot ? `${state.currentSource}|${state.snapshot.slotId || state.selectedSlot}|${state.snapshot.modifiedAt || ""}` : "";
  }

  function hasDrafts() { return state.editor.drafts.size > 0 || state.editor.invalid.size > 0; }

  function closeEditPreview() {
    const dialog = $("edit-preview-dialog");
    if (dialog.open) dialog.close();
  }

  function resetEditor() {
    const editor = state.editor;
    ++editor.session;
    editor.enabled = false;
    editor.busy = false;
    editor.exporting = false;
    editor.saving = false;
    editor.pendingStatus = null;
    editor.completed = false;
    editor.options = null;
    editor.entries.clear();
    editor.drafts.clear();
    editor.invalid.clear();
    editor.preview = null;
    editor.signature = "";
    editor.conflict = "";
    editor.error = "";
    closeEditPreview();
  }

  function discardEditing(action) {
    if (state.editor.busy || state.editor.exporting) return false;
    if (hasDrafts() && !window.confirm(`${action}会丢弃尚未保存的修改，是否继续？`)) return false;
    if (state.editor.enabled) resetEditor();
    return true;
  }

  function invalidateEditor() {
    const editor = state.editor;
    if (editor.saving || !editor.enabled || !editor.signature || editor.signature === saveSignature() && !state.stale) return;
    if (!editor.conflict) showToast("存档来源或内容已变化，待修改已冻结。请重新读取后编辑。");
    editor.conflict = "存档来源或内容已变化，无法继续保存这批修改。请保留需要的修改记录，点击“重新读取并编辑”后重新设置数量。";
    editor.preview = null;
    closeEditPreview();
  }

  function editError(error) {
    const message = error?.message || printable(error);
    if (/409|已变化|已更改|重新读取|changed|hash|过期|expired|conflict/i.test(message)) {
      state.editor.conflict = message;
      state.editor.preview = null;
      closeEditPreview();
    } else state.editor.error = message;
    renderEditor();
  }

  async function editRequest(path, body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(path, { cache: "no-store", signal: controller.signal, ...(body === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }) });
      const payload = await actionResponse(response);
      if (!payload || typeof payload !== "object") throw new Error("存档编辑服务返回了无效数据。");
      return payload;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("存档编辑请求超时，请重新尝试。");
      throw error;
    } finally { clearTimeout(timeout); }
  }

  async function startEditing() {
    if (!state.snapshot || (recordView() && !classic2View()) || state.stale || state.loading || state.editor.busy || state.editor.exporting) return;
    resetEditor();
    const editor = state.editor;
    editor.enabled = true;
    editor.busy = true;
    editor.signature = saveSignature();
    const session = editor.session;
    setLoading(false);
    try {
      const options = await editRequest(`/api/edit/options?slot=${encodeURIComponent(state.snapshot.slotId || state.selectedSlot)}`);
      if (session !== editor.session) return;
      if (editor.signature !== saveSignature()) throw new Error("读取期间存档已变化，请重新读取后编辑。");
      if (options.source !== state.currentSource || options.slotId !== (state.snapshot.slotId || state.selectedSlot) || !options.baseHash || !Array.isArray(options.entries)) throw new Error("编辑服务返回的存档身份不匹配，请重新读取后编辑。");
      editor.options = options;
      editor.entries = new Map(options.entries.map((entry) => [entry.id, entry]));
      if (!options.supported) editor.error = options.reason || "此存档暂不支持编辑。";
    } catch (error) { if (session === editor.session) editError(error); }
    finally {
      if (session === editor.session) { editor.busy = false; setLoading(false); renderCollections(); }
    }
  }

  function itemName(id) {
    const item = entries().find((entry) => entry.id === id) || state.editor.entries.get(id);
    return item?.name || item?.nameEn || id;
  }

  function clearDraft(id) {
    state.editor.drafts.delete(id);
    state.editor.invalid.delete(id);
    state.editor.preview = null;
    state.editor.error = "";
    renderEditor();
    renderCollections();
  }

  function renderEditor() {
    const editor = state.editor;
    const blocked = editor.busy || editor.exporting || state.loading;
    for (const [id, category] of [["edit-unlock-pages", "classic2_pages"], ["edit-unlock-shards", state.category]]) {
      const button = $(id);
      button.hidden = !classic2View() || !editor.enabled || id === "edit-unlock-shards" && !["classic2_attack", "classic2_passive", "classic2_ability"].includes(category);
      button.disabled = blocked || editor.saving || state.stale || Boolean(editor.conflict) || !editor.options?.supported || !Array.from(editor.entries.values()).some(e => e.editable && e.editKind === "unlock" && !e.currentUnlocked && !editor.drafts.has(e.id) && entries().some(i => i.id === e.id && i.category === category));
    }
    const toggle = $("edit-toggle");
    toggle.textContent = editor.busy ? "正在读取编辑规则…" : editor.enabled ? "退出编辑" : "开启编辑";
    toggle.disabled = blocked || !state.snapshot || (recordView() && !classic2View()) || state.stale && !editor.enabled;
    toggle.title = recordView() && !classic2View() ? "当前角色的物品可用性尚未核验，仅支持查看存档记录；数量编辑只对 Miriam 开放。" : "";
    $("editor-role-note").hidden = !recordView() || classic2View();
    $("editor-role-note").textContent = `当前游戏角色：${roleDisplay(state.snapshot)}。数量编辑仅对游戏角色为米利亚姆（Miriam）的存档开放，与存档昵称无关。`;
    toggle.setAttribute("aria-pressed", String(editor.enabled));
    $("editor-content").hidden = !editor.enabled;
    $("edit-column-heading").hidden = !editor.enabled;
    $("table-wrap").classList.toggle("editing", editor.enabled);
    const error = editor.conflict || editor.error;
    const errorBox = $("editor-error");
    errorBox.hidden = !error;
    errorBox.replaceChildren();
    if (error) errorBox.append(document.createTextNode(error));
    if (editor.conflict && !blocked) {
      const reload = element("button", "subtle-button", "重新读取并编辑");
      reload.type = "button";
      reload.addEventListener("click", async () => {
        if (!discardEditing("重新读取")) return;
        render();
        await requestStatus(state.selectedSlot, { force: true });
        if (!state.stale) await startEditing();
      });
      errorBox.append(reload);
    }
    const options = editor.options;
    $("editor-status").textContent = editor.busy ? "正在读取此存档的可编辑条目…" : options?.supported ? `编辑绑定：${options.source === "imported" ? "手动打开的存档" : "游戏存档"} · ${options.slotId}。${options.directSave?.supported ? "可直接保存到选中文件，不会自动备份。" : "此来源可另存修改副本。"}筛选只影响显示，待修改清单会保留。` : "当前编辑尚不可用。";
    $("edit-draft-count").textContent = `${editor.drafts.size ? `${editor.drafts.size} 项待修改` : "尚无待修改"}${editor.invalid.size ? ` · ${editor.invalid.size} 项输入需修正` : ""}`;
    $("edit-clear").disabled = blocked || !hasDrafts();
    $("edit-preview").disabled = blocked || !editor.drafts.size || Boolean(editor.invalid.size || editor.conflict || !options?.supported || state.stale);
    const draftDetails = $("edit-draft-details");
    draftDetails.hidden = !hasDrafts();
    $("edit-draft-summary").textContent = `待修改清单（${editor.drafts.size} 项${editor.invalid.size ? `，另有 ${editor.invalid.size} 项输入需修正` : ""}）`;
    const draftList = $("edit-draft-list");
    draftList.replaceChildren();
    for (const id of new Set([...editor.drafts.keys(), ...editor.invalid.keys()])) {
      const option = editor.entries.get(id);
      const li = element("li");
      const target = editor.invalid.has(id) ? "输入需修正" : option?.editKind === "unlock" ? "解锁" : editor.drafts.get(id);
      li.append(element("span", "", `${itemName(id)} · ${id}：${option?.editKind === "unlock" ? "未解锁" : printable(option?.editKind === "destination" ? option.currentValue : option?.currentQuantity)} → ${target}`));
      const undo = element("button", "draft-undo", "撤销");
      undo.type = "button";
      undo.disabled = blocked;
      undo.setAttribute("aria-label", `撤销 ${itemName(id)} 的修改`);
      undo.addEventListener("click", () => clearDraft(id));
      li.append(undo);
      draftList.append(li);
    }
  }

  function makeEditCell(item) {
    const editor = state.editor;
    const option = editor.entries.get(item.id);
    const cell = element("td", "edit-cell");
    if (!option?.editable || !editor.options?.supported) {
      const reason = editor.busy ? "正在读取…" : option?.reason || editor.options?.reason || "此条目暂不支持编辑";
      const label = element("span", "edit-unavailable", reason);
      label.title = reason;
      cell.append(label);
      return cell;
    }
    if (option.editKind === "destination") {
      const select = element("select", "destination-select");
      select.setAttribute("aria-label", "读档场景（实验，仅已访问区域）");
      for (const choice of option.choices || []) {
        const entry = element("option", "", choice.label);
        entry.value = choice.value;
        select.append(entry);
      }
      select.value = editor.drafts.get(item.id) || option.currentValue;
      select.disabled = Boolean(editor.conflict || editor.busy || editor.exporting);
      select.addEventListener("change", () => {
        if (select.value === option.currentValue) editor.drafts.delete(item.id);
        else editor.drafts.set(item.id, select.value);
        editor.preview = null;
        editor.error = "";
        renderEditor();
      });
      const undo = element("button", "draft-undo", "撤销");
      undo.type = "button";
      undo.disabled = select.disabled || !editor.drafts.has(item.id);
      undo.addEventListener("click", () => clearDraft(item.id));
      cell.append(select, undo, element("span", "quantity-editor-hint", "仅切换读档场景，出生点和门锁未验证。"), element("code", "item-id", option.currentValue));
      return cell;
    }
    if (option.editKind === "unlock") {
      const unlocked = option.currentUnlocked ?? finite(option.currentQuantity) > 0;
      const group = element("div", "quantity-editor");
      const unlock = element("button", "subtle-button unlock-button", unlocked ? "已解锁" : editor.drafts.has(item.id) ? "待解锁" : option.unlockLabel || "解锁");
      unlock.type = "button";
      unlock.disabled = Boolean(unlocked || editor.conflict || editor.busy || editor.exporting || editor.drafts.has(item.id));
      unlock.setAttribute("aria-label", `${item.name || item.nameEn || item.id}：${unlocked ? "已解锁" : "解锁"}`);
      unlock.addEventListener("click", () => {
        editor.drafts.set(item.id, true);
        editor.preview = null;
        editor.error = "";
        renderEditor();
        renderCollections();
      });
      group.append(unlock);
      if (editor.drafts.has(item.id)) {
        const undo = element("button", "draft-undo", "撤销");
        undo.type = "button";
        undo.disabled = Boolean(editor.busy || editor.exporting);
        undo.addEventListener("click", () => clearDraft(item.id));
        group.append(undo);
      }
      cell.append(group, element("span", "quantity-editor-hint", option.help || "此能力使用解锁状态，不设置持有数量。"));
      return cell;
    }
    const group = element("div", "quantity-editor");
    const input = element("input", "quantity-input");
    input.type = "number";
    input.inputMode = "numeric";
    input.min = String(option.minQuantity ?? 1);
    input.max = String(option.maxQuantity);
    input.step = "1";
    input.autocomplete = "off";
    input.value = editor.invalid.has(item.id) ? editor.invalid.get(item.id) : String(editor.drafts.has(item.id) ? editor.drafts.get(item.id) : option.currentQuantity ?? 0);
    input.setAttribute("aria-label", `${item.name || item.nameEn || item.id} 的最终持有数量`);
    input.title = `最终持有数量 ${option.minQuantity ?? 1}–${option.maxQuantity}${option.isShard ? "；Grade 随数量变化，Rank 保留" : ""}`;
    input.disabled = Boolean(editor.conflict || editor.busy || editor.exporting);
    input.classList.toggle("has-change", editor.drafts.has(item.id));
    input.setAttribute("aria-invalid", String(editor.invalid.has(item.id)));
    const undo = element("button", "draft-undo", "撤销");
    undo.type = "button";
    undo.title = "恢复当前存档中的数量";
    undo.disabled = !editor.drafts.has(item.id) && !editor.invalid.has(item.id) || editor.busy || editor.exporting;
    undo.addEventListener("click", () => clearDraft(item.id));
    const hint = element("span", "quantity-editor-hint", `${option.minQuantity ?? 1}–${option.maxQuantity}`);
    input.addEventListener("input", () => {
      const raw = input.value;
      const quantity = Number(raw);
      const valid = /^\d+$/.test(raw) && Number.isSafeInteger(quantity) && quantity >= (option.minQuantity ?? 1) && quantity <= option.maxQuantity;
      editor.preview = null;
      editor.error = "";
      if (!valid) {
        editor.invalid.set(item.id, raw);
        editor.drafts.delete(item.id);
        input.setCustomValidity(`请输入 ${option.minQuantity ?? 1}–${option.maxQuantity} 之间的整数。`);
        hint.textContent = `请输入 ${option.minQuantity ?? 1}–${option.maxQuantity}`;
      } else {
        editor.invalid.delete(item.id);
        input.setCustomValidity("");
        hint.textContent = `${option.minQuantity ?? 1}–${option.maxQuantity}`;
        if (quantity === option.currentQuantity) editor.drafts.delete(item.id); else editor.drafts.set(item.id, quantity);
      }
      input.setAttribute("aria-invalid", String(!valid));
      input.classList.toggle("has-change", editor.drafts.has(item.id));
      undo.disabled = !editor.drafts.has(item.id) && !editor.invalid.has(item.id);
      renderEditor();
    });
    group.append(input, undo);
    if (option.isShard && (option.canUnlock !== false) && !option.currentQuantity) {
      const unlock = element("button", "draft-undo unlock-button", option.unlockLabel || "解锁");
      unlock.type = "button";
      unlock.title = "以 1 个碎片解锁；保留现有强化等级、装备状态及使魔经验。";
      unlock.disabled = Boolean(editor.conflict || editor.busy || editor.exporting || editor.drafts.has(item.id));
      unlock.addEventListener("click", () => {
        editor.drafts.set(item.id, 1);
        editor.invalid.delete(item.id);
        editor.preview = null;
        editor.error = "";
        renderEditor();
        renderCollections();
      });
      group.append(unlock);
    }
    cell.append(group, hint);
    if (option.help) cell.append(element("span", "quantity-editor-hint edit-rule-help", option.help));
    return cell;
  }

  async function previewEdits() {
    const editor = state.editor;
    if (!editor.drafts.size || editor.invalid.size || editor.busy || editor.exporting || editor.conflict || !editor.options?.supported) return;
    editor.busy = true;
    editor.error = "";
    editor.preview = null;
    const session = editor.session;
    const options = editor.options;
    const changes = [...editor.drafts].map(([id, quantity]) => editor.entries.get(id)?.editKind === "unlock" ? { id, unlock: true } : editor.entries.get(id)?.editKind === "destination" ? { id, destination: quantity } : { id, quantity });
    setLoading(false);
    renderCollections();
    try {
      const preview = await editRequest("/api/edit/preview", { source: options.source, slotId: options.slotId, baseHash: options.baseHash, changes });
      if (session !== editor.session || editor.conflict) return;
      if (!preview.token || !Array.isArray(preview.changes) || preview.baseHash !== options.baseHash || preview.slotId !== options.slotId || preview.source !== options.source) throw new Error("修改预览与当前存档不匹配，请重新读取后编辑。");
      editor.preview = preview;
      renderEditPreview();
      $("edit-preview-dialog").showModal();
    } catch (error) { if (session === editor.session) editError(error); }
    finally { if (session === editor.session) { editor.busy = false; setLoading(false); renderCollections(); } }
  }

  function renderEditPreview() {
    const editor = state.editor;
    const preview = editor.preview;
    const rows = $("edit-preview-rows");
    rows.replaceChildren();
    for (const change of preview?.changes || []) {
      const row = element("tr");
      const name = element("td");
      name.append(element("strong", "", itemName(change.id)), element("code", "item-id", change.id));
      const unlocking = change.editKind === "unlock" || change.action === "unlock";
      row.append(name, element("td", "", unlocking ? change.before ? "已解锁" : "未解锁" : printable(change.before)), element("td", "preview-after", unlocking ? "已解锁" : printable(change.after)), element("td", "", change.editKind === "destination" ? "切换读档场景" : unlocking ? "解锁能力" : /add|insert|create|新增/i.test(change.action) ? "新增条目" : "设置数量"));
      rows.append(row);
    }
    const warnings = $("edit-preview-warnings");
    warnings.replaceChildren();
    for (const warning of preview?.warnings || []) warnings.append(element("p", "", warning?.message || printable(warning)));
    $("edit-export-result").replaceChildren();
    $("edit-export-result").hidden = true;
    $("edit-preview-error").textContent = "";
    $("edit-preview-error").hidden = true;
    editor.completed = false;
    editor.saveMode = (preview?.directSave || editor.options?.directSave)?.supported ? "direct" : "copy";
    $("edit-preview-back").textContent = "返回编辑";
    renderSaveMode();
  }

  function renderSaveMode() {
    const editor = state.editor;
    const directSave = editor.preview?.directSave || editor.options?.directSave;
    if (!directSave?.supported) editor.saveMode = "copy";
    const busy = editor.exporting || editor.saving;
    $("edit-save-modes").hidden = editor.completed;
    $("edit-mode-direct").disabled = !directSave?.supported || busy || editor.completed;
    $("edit-mode-copy").disabled = busy || editor.completed;
    $("edit-mode-direct").checked = editor.saveMode === "direct";
    $("edit-mode-copy").checked = editor.saveMode === "copy";
    const target = $("edit-save-target");
    target.hidden = editor.completed;
    target.replaceChildren();
    if (editor.saveMode === "direct") {
      target.append(element("strong", "", "将直接写入此文件："), element("code", "", directSave.filePath || "目标路径不可用"));
      target.append(element("p", "", "请先完全退出游戏。程序会检查文件变化，确认后覆盖原文件，不自动备份。"));
    } else {
      target.append(element("p", "", "自行选择修改副本的保存位置，原文件保持不变。"));
      if (!directSave?.supported) target.append(element("p", "", directSave?.reason || "此来源没有可验证的原文件路径。要直接保存，请选择游戏存档来源，或在桌面版使用“打开存档文件”。"));
    }
    $("edit-export").disabled = busy || editor.completed || !editor.preview;
    $("edit-export").textContent = editor.completed ? "已保存" : busy ? editor.saving ? "正在保存…" : "正在验证并生成副本…" : editor.saveMode === "direct" ? "确认直接保存" : "生成并另存 .sav";
  }

  function saveDownload(url, filename) {
    const resolved = new URL(url, window.location.href);
    if (resolved.origin !== window.location.origin || !resolved.pathname.startsWith("/api/edit/")) throw new Error("服务返回的存档下载地址无效。");
    const link = element("a", "edit-download-link", "另存修改后的 .sav");
    link.href = resolved.href;
    link.download = filename || "Bloodstained-modified.sav";
    return link;
  }

  async function exportEdits() {
    const editor = state.editor;
    if (!editor.preview || editor.exporting || editor.conflict) return;
    if (editor.preview.expiresAt && new Date(editor.preview.expiresAt).getTime() <= Date.now()) {
      editor.preview = null;
      closeEditPreview();
      editor.error = "修改预览已过期，请重新预览后保存。";
      renderEditor();
      return;
    }
    const direct = editor.saveMode === "direct";
    if (direct && !(editor.preview.directSave || editor.options?.directSave)?.supported) return;
    editor.exporting = true;
    editor.saving = direct;
    editor.pendingStatus = null;
    const intendedSource = editor.options.source;
    const intendedSlot = editor.options.slotId;
    ++state.requestId;
    const session = editor.session;
    renderSaveMode();
    $("edit-preview-close").disabled = true;
    $("edit-preview-back").disabled = true;
    $("edit-preview-error").hidden = true;
    setLoading(false);
    try {
      const result = await editRequest(direct ? "/api/edit/save" : "/api/edit/export", { token: editor.preview.token });
      if (session !== editor.session || editor.conflict) return;
      const output = $("edit-export-result");
      if (direct) {
        if (result.saved !== true) throw new Error("服务未确认存档已经保存，请刷新后核对文件。");
        editor.drafts.clear();
        editor.invalid.clear();
        editor.preview = null;
        editor.options = null;
        editor.entries.clear();
        editor.signature = "";
        editor.completed = true;
        output.replaceChildren(element("strong", "", "修改已保存，可启动游戏读取此存档。"));
        if (result.filePath) output.append(element("p", "", `保存位置：${result.filePath}`));
        output.append(element("p", "", "如果游戏提示云存档冲突，请核对时间和进度，避免旧云存档覆盖本次修改。"));
        for (const warning of result.warnings || []) output.append(element("p", "save-result-warning", warning?.message || printable(warning)));
        output.hidden = false;
        $("edit-preview-back").textContent = "完成";
        const pending = editor.pendingStatus;
        editor.pendingStatus = null;
        editor.saving = false;
        if (result.state) applyStatus(result.state);
        else await requestStatus(result.slotId || state.selectedSlot, { quiet: true, force: true });
        if (pending && ((pending.currentSource || pending.source) !== intendedSource || (pending.selectedSlot || pending.snapshot?.slotId) !== intendedSlot)) applyStatus(pending);
        if (state.currentSource !== intendedSource || state.selectedSlot !== intendedSlot) {
          editor.enabled = false;
          output.append(element("p", "", "保存期间当前存档选择发生了变化。上述文件已保存；编辑其他存档前请重新开启编辑。"));
          showToast("存档已保存。当前已切换存档，编辑前请核对来源。");
          return;
        }
        editor.signature = saveSignature();
        try {
          const options = await editRequest(`/api/edit/options?slot=${encodeURIComponent(state.snapshot?.slotId || state.selectedSlot)}`);
          if (session !== editor.session) return;
          if (options.source !== state.currentSource || options.slotId !== state.selectedSlot || !options.baseHash || !Array.isArray(options.entries)) throw new Error("保存后读取的存档身份不匹配，请重新读取后编辑。");
          editor.options = options;
          editor.entries = new Map(options.entries.map((entry) => [entry.id, entry]));
          editor.signature = saveSignature();
        } catch (error) {
          editor.enabled = false;
          showToast(`存档已保存。再次编辑前请重新读取：${error.message}`);
          return;
        }
        showToast("存档已保存，无需手动替换。");
      } else {
        const link = saveDownload(result.downloadUrl, result.filename || editor.preview.filename);
        output.replaceChildren(element("strong", "", "修改副本已生成。请在保存窗口中选择新文件位置。"), link);
        output.append(element("p", "", "原存档未被覆盖。退出游戏后再手动应用副本；如果取消了保存，可点击上方链接再次另存。"));
        output.hidden = false;
        link.click();
      }
    } catch (error) {
      if (session !== editor.session) return;
      $("edit-preview-error").textContent = `无法${direct ? "直接保存" : "生成修改存档"}：${error.message}`;
      $("edit-preview-error").hidden = false;
      $("edit-export").disabled = false;
      if (/已变化|已更改|重新读取|changed|hash|conflict/i.test(error.message)) editError(error);
    } finally {
      if (session === editor.session) {
        editor.exporting = false;
        editor.saving = false;
        const pending = editor.pendingStatus;
        editor.pendingStatus = null;
        if (pending) applyStatus(pending);
        $("edit-preview-close").disabled = false;
        $("edit-preview-back").disabled = false;
        setLoading(false);
        renderCollections();
        renderSaveMode();
      }
    }
  }

  async function requestStatus(slot = state.selectedSlot, { quiet = false, force = false } = {}) {
    if (state.actionInProgress || state.editor.saving) return;
    const requestId = ++state.requestId;
    if (!quiet) setLoading(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const query = new URLSearchParams();
      if (slot) query.set("slot", slot);
      if (force) query.set("refresh", "1");
      const response = await fetch(`/api/status${query.size ? `?${query}` : ""}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error(`读取失败（HTTP ${response.status}）`);
      const payload = await response.json();
      if (requestId !== state.requestId) return;
      applyStatus(payload);
    } catch (error) {
      if (requestId !== state.requestId) return;
      state.error = error.name === "AbortError" ? "读取超时，稍后将再次尝试。" : `无法连接本地服务：${error.message}`;
      state.stale = Boolean(state.snapshot);
      state.initialComplete = true;
      render();
      setConnection(false);
    } finally {
      clearTimeout(timeout);
      if (requestId === state.requestId) setLoading(false);
    }
  }

  function applyStatus(payload) {
    if (!payload || typeof payload !== "object") throw new Error("本地服务返回了无效数据");
    const previousSignature = state.snapshot ? `${state.snapshot.slotId}|${state.snapshot.modifiedAt}` : "";
    const previousRecordView = recordView();
    state.status = payload;
    state.currentSource = payload.currentSource || payload.source || state.currentSource;
    state.initialComplete = true;
    state.error = payload.error ? printable(payload.error) : "";
    state.selectedSlot = payload.selectedSlot || payload.snapshot?.slotId || state.selectedSlot;
    if (payload.snapshot && Array.isArray(payload.snapshot.entries)) {
      state.snapshot = payload.snapshot;
      const hasNativeFlags = Boolean(payload.snapshot.diagnostics?.nativeFlagsVerified);
      if (recordView()) {
        if (!previousRecordView) {
          state.miriamView = { filter: state.filter, range: state.range, rangeUserSet: state.rangeUserSet };
          state.filter = "all"; state.category = "all";
        }
        state.range = "all";
      } else {
        if (previousRecordView) {
          Object.assign(state, state.miriamView || { filter: "missing", rangeUserSet: false });
          state.category = "all";
        }
        if (!state.rangeUserSet || !hasNativeFlags) state.range = hasNativeFlags ? "native" : "all";
      }
      const signature = `${payload.snapshot.slotId}|${payload.snapshot.modifiedAt}`;
      if (signature !== previousSignature) {
        state.expanded.clear();
        state.visibleLimit = 150;
      }
    } else if (!state.error) {
      state.snapshot = null;
    }
    state.stale = Boolean(state.error && state.snapshot);
    invalidateEditor();
    render();
  }

  function renderSlots() {
    const select = $("slot-select");
    const slots = Array.isArray(state.status?.slots) ? state.status.slots : [];
    select.replaceChildren();
    if (!slots.length) {
      select.append(element("option", "", state.initialComplete ? "未找到可读取的存档" : "正在查找存档…"));
      select.disabled = true;
      return;
    }
    for (const slot of slots) {
      const label = slot.name || slot.fileName || slot.id;
      const role = roleDisplay(slot);
      const level = Number.isInteger(slot.level) ? ` · Lv.${slot.level}` : "";
      const option = element("option", "", `${label} · ${role}${level}${slot.mode ? ` · ${modeLabel(slot.mode)}` : ""}${slot.metadataError ? " · 读取异常" : ""}`);
      if (slot.metadataError) option.title = slot.metadataError;
      option.value = slot.id;
      select.append(option);
    }
    select.value = state.selectedSlot || slots[0].id;
    select.disabled = state.loading || state.editor.busy || state.editor.exporting;
  }

  function renderSave() {
    renderSlots();
    const testMode = state.status?.runtimeMode === "test";
    $("test-mode-banner").hidden = !testMode;
    const sourceKind = state.currentSource === "imported" ? "手动打开的存档" : state.status?.saveDirectorySource === "configured" ? "自定义目录存档" : "本机默认游戏存档";
    $("source-select").options[0].textContent = state.status?.gameSaveDirectorySource === "configured" ? "自定义目录存档" : "本机默认游戏存档";
    const sourceFile = state.snapshot?.fileName || state.selectedSlot && `${state.selectedSlot}.sav` || "尚未选择槽位";
    const selectedFile = state.status?.saveFilePath || state.status?.slots?.find((slot) => slot.id === state.selectedSlot)?.filePath;
    $("source-location").textContent = `${testMode ? "测试预览 · " : ""}当前读取：${sourceKind} · ${selectedFile || `${state.status?.saveDirectory || "目录尚未确定"} · ${sourceFile}`}`;
    $("source-select").value = state.currentSource;
    $("source-select").disabled = state.loading || state.editor.busy || state.editor.exporting;
    $("save-sync-hint").textContent = state.currentSource === "imported" ? state.features.nativeSavePicker ? "正在读取手动打开的存档 · 请核对文件路径" : "正在查看上传副本 · 游戏保存后请重新打开文件以更新" : "游戏内保存后自动更新 · 不读取游戏内存";
    $("import-save-note").textContent = state.features.nativeSavePicker ? "支持主线 .sav 文件，最大 32 MB。桌面版可直接保存到打开的原文件，也可另存副本。" : "支持主线 .sav 文件，最大 32 MB。浏览器上传会创建本机副本；要直接保存原文件，请使用游戏存档来源或桌面版。";
    if (state.connected) setConnection(true);
    const snapshot = state.snapshot;
    const meta = $("save-meta");
    meta.replaceChildren();
    if (snapshot) {
      const values = [["游戏角色", roleDisplay(snapshot)], ["存档昵称", (snapshot.nickname ?? snapshot.character) || "未写入"], ["等级", snapshot.level], ["模式", modeLabel(snapshot.mode)], ["房间", snapshot.roomId]];
      for (const [label, value] of values) {
        if (value === undefined || value === null || value === "") continue;
        if (meta.childNodes.length) meta.append(element("span", "meta-separator"));
        const part = element("span", "", label);
        part.append(element("span", "meta-value", printable(value)));
        meta.append(part);
      }
      if (!meta.childNodes.length) meta.append(element("span", "", snapshot.fileName || "存档已读取"));
      $("last-updated").textContent = `${state.stale ? "保留的快照 · " : "存档保存于 "}${formatDate(snapshot.modifiedAt)}`;
    } else {
      meta.append(element("span", "", state.error ? "存档读取失败" : state.initialComplete ? "暂无存档数据" : "等待读取"));
      $("last-updated").textContent = "尚未同步";
    }
    if (state.status?.version) $("version").textContent = `v${String(state.status.version).replace(/^v/i, "")}`;
    const nativeFlags = Boolean(snapshot?.diagnostics?.nativeFlagsVerified);
    const records = recordView();
    $("range-select").disabled = records;
    $("show-dlc").disabled = records;
    $("range-select").options[1].textContent = records ? "当前角色存档记录" : "全部目录";
    $("range-select").options[0].disabled = records || !nativeFlags;
    $("range-select").options[0].textContent = nativeFlags ? "游戏计数候选" : "游戏计数候选（需本机物品表）";
    $("range-select").value = state.range;
    $("coverage-heading").textContent = records ? `${roleDisplay(snapshot)} · 存档记录视图` : "目录覆盖率 ≠ 游戏原生收集率";
    $("coverage-title").textContent = records ? "记录概览" : "目录覆盖";
    $("collection-title").textContent = records ? "存档物品记录 " : "收藏清单 ";
    $("coverage-description").textContent = classic2View() ? "消耗品可设为 0–99，金币和遗骸可设为 0–999999。书页与攻击、被动、能力碎片支持单项解锁，开启编辑后可批量解锁书页或当前碎片分类。第 4 项消耗品名称待确认；Remnants 是否为所指恶魔心脏需对照游戏。游戏实际携带上限待验证。" : records ? "当前角色的完整目录与可使用物品尚未核验。这里只显示存档中实际存在的物品和碎片，不套用 Miriam 的缺失清单，也不计算完整收藏百分比。存档中存在不等于已验证该角色可以使用。" : nativeFlags ? "已从本机游戏物品表读取计数字段，默认按该字段筛选；百分比供核对，尚未逐项验证与游戏内统计一致。证据不足的记录标为“待确认”。" : "当前工具目录含派生技能、其他角色和 DLC，尚未核实原生统计范围。存档证据不足的记录标为“待确认”。";
    $("catalog-badge").textContent = classic2View() ? "经典模式 2 · 物品、书页与碎片" : records ? "仅当前角色实际记录 · 非完整目录" : nativeFlags ? "中文目录 · 已读取游戏计数字段" : "已确认收集 / 当前工具目录";
    $("scope-description").textContent = classic2View() ? "显示消耗品、资源、16 个书页及三类碎片持有状态" : records ? "显示实际记录，包括 DLC；不据此推断角色适用性" : nativeFlags && state.range === "native" ? "只显示游戏表标记计入的候选项" : "全部目录可能包含派生技能及其他角色";
    $("save-directory").textContent = state.status?.saveDirectory || "尚未取得存档目录";
    $("export-json").disabled = !snapshot || state.stale;
    $("export-csv").disabled = !snapshot || state.stale;
  }

  function renderMessages() {
    const banner = $("error-banner");
    banner.hidden = !state.error;
    banner.replaceChildren();
    if (state.error) {
      banner.append(element("strong", "", state.stale ? "当前数据可能已过期。" : "暂时无法读取存档。"));
      banner.append(document.createTextNode(` ${state.error}`));
      if (state.stale) banner.append(element("div", "", `下方保留最近一次成功读取的快照：${state.snapshot.fileName || state.snapshot.slotId || "未知存档"}。`));
    }
    const warnings = $("warnings");
    warnings.replaceChildren();
    const messages = Array.isArray(state.snapshot?.warnings) ? state.snapshot.warnings : [];
    if (messages.length) {
      const panel = element("div", "banner warning-banner");
      const details = element("details");
      details.append(element("summary", "", `${messages.length} 条数据说明 · 点击查看统计范围与读取提示`));
      for (const warning of messages) details.append(element("p", "", typeof warning === "object" && warning?.message ? warning.message : printable(warning)));
      panel.append(details);
      warnings.append(panel);
    }
  }

  function setCategory(category) {
    state.category = category;
    state.visibleLimit = 150;
    state.expanded.clear();
    if (state.page !== "collection") setPage("collection");
    renderCollections();
    renderEditor();
  }

  function renderSummaries() {
    const data = summaries();
    const cards = $("summary-cards");
    const navigation = $("category-navigation");
    const select = $("category-select");
    cards.replaceChildren();
    navigation.replaceChildren();
    select.replaceChildren();
    const allOption = element("option", "", "全部类别");
    allOption.value = "all";
    select.append(allOption);
    if (!data.some((summary) => summary.category === state.category)) state.category = "all";
    if (!data.length && !state.initialComplete) {
      for (let index = 0; index < 4; index += 1) cards.append(element("div", "summary-skeleton"));
    }
    data.forEach((summary, index) => {
      const color = categoryColors[index % categoryColors.length];
      const category = summary.category;
      const label = summary.label || category;
      const total = finite(summary.total);
      const obtained = finite(summary.obtained);
      const missing = finite(summary.missing);
      const percent = Math.max(0, Math.min(100, finite(summary.percent, total ? obtained / total * 100 : 0)));
      const unknown = Math.max(0, total - obtained - missing);
      const option = element("option", "", label);
      option.value = category;
      select.append(option);
      const nav = element("button", `category-nav${state.category === category ? " active" : ""}`);
      nav.type = "button";
      nav.style.setProperty("--category-color", color);
      nav.setAttribute("aria-pressed", String(state.category === category));
      nav.append(element("span", "category-dot"), element("span", "", label), element("span", "category-nav-count", recordView() ? `${formatNumber(total)} 项` : `${formatNumber(obtained)} / ${formatNumber(total)}`));
      nav.addEventListener("click", () => setCategory(state.category === category ? "all" : category));
      navigation.append(nav);
      const card = element("button", `summary-card${state.category === category ? " active" : ""}`);
      card.type = "button";
      card.style.setProperty("--category-color", color);
      card.setAttribute("aria-label", recordView() ? `${label}：${total} 项存档记录；点击筛选` : `${label}：已收集 ${obtained}，共 ${total}，未收集 ${missing}${unknown ? `，待确认 ${unknown}` : ""}；点击筛选`);
      card.setAttribute("aria-pressed", String(state.category === category));
      if (index >= 6 && !state.summariesExpanded && state.category !== category) card.hidden = true;
      const heading = element("div", "summary-card-heading");
      heading.append(element("span", "category-dot"), element("span", "", label));
      const progress = element("div", "summary-card-progress");
      if (recordView()) progress.append(element("strong", "", formatNumber(total)), element("span", "", "项存档记录"));
      else progress.append(element("strong", "", formatNumber(obtained)), element("span", "", `/ ${formatNumber(total)}`), element("span", "summary-card-percent", `${percent.toFixed(1)}%`));
      const track = element("div", "progress-track");
      const fill = element("div", "progress-fill");
      fill.style.width = `${percent}%`;
      track.append(fill);
      track.hidden = recordView();
      card.append(heading, progress, track, element("div", "summary-card-footer", recordView() ? "仅列存档记录，不计算完整收藏率" : `尚缺 ${formatNumber(missing)}${unknown ? ` · ${formatNumber(unknown)} 待确认` : ""}`));
      card.addEventListener("click", () => setCategory(state.category === category ? "all" : category));
      cards.append(card);
    });
    select.value = state.category;
    $("toggle-summaries").hidden = data.length <= 6;
    $("toggle-summaries").textContent = state.summariesExpanded ? "收起类别 ↑" : `展开全部 ${data.length} 个类别 ↓`;
    $("toggle-summaries").setAttribute("aria-expanded", String(state.summariesExpanded));
  }

  function matchingEntries() {
    const query = state.query.trim().toLocaleLowerCase();
    return scopedEntries().filter((item) => {
      if (state.category !== "all" && item.category !== state.category) return false;
      if (query && ![item.name, item.nameEn, item.id, item.categoryLabel].some((value) => value && String(value).toLocaleLowerCase().includes(query))) return false;
      return true;
    });
  }

  function addDetail(dl, label, value, fullWidth = false) {
    if (value === null || value === undefined || value === "") return;
    const group = element("div", `detail-group${fullWidth ? " full-width" : ""}`);
    group.append(element("dt", "", label), element("dd", "", printable(value)));
    dl.append(group);
  }

  const guides = new Map(Object.entries({
    all: [196, "游戏总览"], potion: [202, "消耗品图鉴"], food: [203, "料理图鉴"],
    ingredients: [204, "食材图鉴"], materials: [205, "素材图鉴"], key: [206, "贵重物品图鉴"],
    book: [207, "书籍图鉴"], weapon: [208, "武器图鉴"], bullet: [209, "子弹图鉴"],
    head_armor: [210, "头部图鉴"], body_armor: [211, "身体图鉴"], accessory: [212, "饰品图鉴"],
    scarves: [213, "围巾图鉴"], conjure_shards: [214, "触发碎片"], manipulative_shards: [215, "效果碎片"],
    directional_shards: [216, "定向碎片"], passive_shards: [217, "附魔碎片"],
    familiar_shards: [218, "使魔碎片"], skill_shards: [219, "技能碎片"],
    seed: [240, "商店一览"], monsters: [220, "恶魔图鉴"], map: [221, "全地图"], areas: [198, "地点对照"]
  }));
  function guideLink(category) {
    const [page, title] = guides.get(category) || guides.get("all");
    const a = element("a", "guide-link", title + " ↗");
    a.href = "https://gamegene.cn/wiki/" + page;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.title = "在浏览器打开 GameGene · " + title;
    return a;
  }

  function renderGuides() {
    const category = state.category;
    $("guide-links").hidden = classic2View();
    $("guide-links").replaceChildren(guideLink(category), guideLink(category === "seed" ? "ingredients" : "monsters"), guideLink("map"), guideLink("areas"));
    const check = $("shard-check");
    const eligible = state.snapshot?.roleId === "miriam" && state.snapshot.diagnostics?.nativeFlagsVerified &&
      (!state.snapshot.mode || state.snapshot.mode === "EPBGameModeType::Normal") && !state.stale;
    const shards = eligible ? entries().filter(i => i.countsTowardNativeCompletion && i.category.endsWith("_shards")) : [];
    check.hidden = !shards.length || category !== "all" && !category.endsWith("_shards");
    const list = $("shard-list");
    list.replaceChildren();
    if (check.hidden) return;
    const held = shards.filter(i => i.quantity > 0);
    const gaps = held.filter(i => !i.historyTotal);
    $("shard-summary").textContent = "Shardmaster · 全部计数候选   持有 " + held.length + "/" + shards.length + "   ·   已持有但无累计记录 " + gaps.length;
    $("shard-advice").textContent = "对照当前背包与存档累计记录，独立于列表筛选。累计记录不能证明 Steam 成就状态。可在 Steam 联机时尝试游戏内掉落或合成，完成吸收后存档，再回来核对。";
    for (const item of [...shards.filter(i => !i.quantity), ...gaps]) {
      const li = element("li", "", (item.quantity ? "缺累计记录" : "当前未持有") + " · " + item.name + " (" + item.id + ") ");
      li.append(guideLink(item.category));
      list.append(li);
    }
  }

  function makeDetails(item) {
    const dl = element("dl", "entry-detail");
    const group = element("div", "detail-group full-width");
    const link = element("dd");
    link.append(guideLink(item.category), guideLink("map"));
    group.append(element("dt", "", "GameGene · 获取途径"), link);
    dl.append(group);
    addDetail(dl, "物品 ID", item.id);
    addDetail(dl, "英文名称", item.nameEn);
    addDetail(dl, "收藏范围", item.collectionScope === "dlc" ? "已核实为 DLC 条目" : item.collectionScope === "base" ? "本体物品表条目" : "原生收集率归属尚未核实");
    addDetail(dl, "游戏计数字段", item.countsTowardNativeCompletion === true ? "物品表标记为计入；尚待对照游戏统计" : item.countsTowardNativeCompletion === false ? "物品表标记为不计入" : "尚未核实，请勿据此推算游戏内百分比");
    if (item.listedInArchive !== undefined && item.listedInArchive !== null) addDetail(dl, "图鉴字段", item.listedInArchive ? "物品表标记为图鉴条目" : "物品表未标记为图鉴条目");
    addDetail(dl, "数据来源 / 获取说明", item.source, true);
    const locations = Array.isArray(item.locations) ? item.locations : [];
    if (locations.length) {
      const group = element("div", "detail-group full-width");
      const list = element("ul");
      for (const location of locations) {
        const text = typeof location === "object" && location !== null ? (location.description || location.name || location.roomId || printable(location)) : printable(location);
        list.append(element("li", "", text));
      }
      const dd = element("dd");
      dd.append(list);
      group.append(element("dt", "", "位置记录"), dd);
      dl.append(group);
    } else addDetail(dl, "位置记录", "当前目录尚未提供经过验证的位置。", true);
    addDetail(dl, "说明", Array.isArray(item.notes) ? item.notes.join("；") : item.notes, true);
    if (Array.isArray(item.evidence) && item.evidence.length) {
      const group = element("div", "detail-group full-width");
      const evidence = element("ul");
      for (const itemEvidence of item.evidence) evidence.append(element("li", "", printable(itemEvidence)));
      const dd = element("dd");
      dd.append(evidence);
      group.append(element("dt", "", "判定证据"), dd);
      dl.append(group);
    }
    return dl;
  }

  function renderRows(filtered) {
    const tbody = $("collection-rows");
    tbody.replaceChildren();
    const visible = filtered.slice(0, state.visibleLimit);
    visible.forEach((item, index) => {
      const key = `${item.category}:${item.id}:${index}`;
      const expanded = state.expanded.has(key);
      const status = normalizedStatus(item);
      const style = categoryStyle(item.category);
      const row = element("tr", `item-row${expanded ? " expanded" : ""}`);
      row.style.setProperty("--category-color", style.color);
      const nameCell = element("td");
      const button = element("button", "item-title");
      button.type = "button";
      const detailId = `entry-detail-${index}`;
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute("aria-controls", detailId);
      const title = element("span");
      const name = item.name || item.nameEn || item.id || "未命名物品";
      title.append(element("span", "item-name", name));
      if (item.nameEn && item.nameEn !== name) title.append(element("span", "item-english", item.nameEn));
      button.append(element("span", "item-symbol", style.symbol), title, element("span", "expand-chevron", "›"));
      nameCell.append(button);
      const categoryCell = element("td", "category-label", item.categoryLabel || item.category || "未分类");
      const statusCell = element("td");
      statusCell.append(element("span", `status-badge ${status}`, statusLabels[status]));
      const quantityCell = element("td", "quantity", printable(item.quantity));
      const shardLevel = item.rank !== null && item.rank !== undefined || item.grade !== null && item.grade !== undefined ? `${printable(item.rank)} / ${printable(item.grade)}` : "—";
      const levelCell = element("td", "shard-level", shardLevel);
      if (shardLevel !== "—") levelCell.title = "强化等级 Rank / 持有品级 Grade";
      const idCell = element("td");
      idCell.append(element("code", "item-id", item.id || "—"));
      row.append(nameCell, categoryCell, statusCell, quantityCell, levelCell, idCell);
      if (state.editor.enabled) row.append(makeEditCell(item));
      const detailRow = element("tr", "detail-row");
      detailRow.id = detailId;
      detailRow.hidden = !expanded;
      const detailCell = element("td");
      detailCell.colSpan = state.editor.enabled ? 7 : 6;
      detailCell.append(makeDetails(item));
      detailRow.append(detailCell);
      button.addEventListener("click", () => {
        if (state.expanded.has(key)) state.expanded.delete(key); else state.expanded.add(key);
        const open = state.expanded.has(key);
        row.classList.toggle("expanded", open);
        button.setAttribute("aria-expanded", String(open));
        detailRow.hidden = !open;
      });
      tbody.append(row, detailRow);
    });
    $("visible-count").textContent = `显示 ${formatNumber(visible.length)} / ${formatNumber(filtered.length)} 条`;
    $("show-more").hidden = visible.length >= filtered.length;
    $("show-more").textContent = `显示更多（还有 ${formatNumber(filtered.length - visible.length)} 条）`;
  }

  function renderCollections() {
    renderSummaries();
    renderGuides();
    const base = matchingEntries();
    const counts = { missing: 0, obtained: 0, unknown: 0, all: base.length };
    for (const item of base) counts[normalizedStatus(item)] += 1;
    for (const [status, count] of Object.entries(counts)) $("count-" + status).textContent = formatNumber(count);
    const allMissing = scopedEntries().filter((item) => normalizedStatus(item) === "missing").length;
    const knownDlc = rangedEntries().filter((item) => item.collectionScope === "dlc").length;
    $("dlc-count").textContent = `(${formatNumber(knownDlc)})`;
    $("nav-missing").textContent = state.snapshot ? formatNumber(recordView() ? entries().length : allMissing) : "—";
    const filtered = state.filter === "all" ? base : base.filter((item) => normalizedStatus(item) === state.filter);
    $("result-count").textContent = state.snapshot ? formatNumber(filtered.length) : "—";
    document.querySelectorAll(".status-filter").forEach((button) => {
      const active = button.dataset.status === state.filter;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
      if (button.dataset.status === "missing") { button.disabled = recordView(); button.title = recordView() ? "当前角色的完整缺失目录尚未核验" : ""; }
    });
    const initialLoading = !state.initialComplete && !state.snapshot;
    $("loading-state").hidden = !initialLoading;
    $("empty-state").hidden = initialLoading || filtered.length > 0;
    $("table-wrap").hidden = filtered.length === 0;
    $("list-footer").hidden = filtered.length === 0;
    if (!state.snapshot) {
      $("empty-title").textContent = state.error ? "存档暂时无法读取" : "还没有可显示的存档";
      $("empty-description").textContent = state.error ? "上方显示了具体原因。可点击“打开存档文件”读取主线存档，或选择自动来源后刷新。" : "请先在游戏中完成一次保存，或点击“打开存档文件”选择主线 .sav 存档；无需安装游戏。";
      $("clear-filters").hidden = true;
    } else {
      const isComplete = !recordView() && state.filter === "missing" && !state.query && state.category === "all" && counts.unknown === 0;
      $("empty-title").textContent = recordView() ? "没有匹配的存档记录" : isComplete ? "当前目录中没有未收集记录" : "没有匹配的内容";
      $("empty-description").textContent = recordView() ? "仅显示当前角色存档中实际存在的条目；没有记录不表示该角色缺失或能够使用对应物品。" : isComplete ? "这只反映当前工具目录及筛选范围，不代表游戏内原生收集率已满。" : "试试其他名称、物品 ID 或筛选条件；待确认记录可在对应标签中查看。";
      $("clear-filters").hidden = false;
    }
    $("list-description").textContent = classic2View() ? "物品数量、书页与碎片持有状态；开启编辑后可解锁，保存前请核对预览。" : recordView() ? "当前角色的实际存档记录；可使用物品与完整目录尚未核验。" : state.filter === "unknown" ? "这些条目的存档信息尚不足以判定是否收集。" : state.stale ? "正在显示保留的存档快照，请留意上方读取提示。" : "从缺失的内容开始，补全你的收藏。";
    renderRows(filtered);
  }

  function render() {
    renderSave();
    renderMessages();
    renderCollections();
    renderEditor();
  }

  function setPage(page) {
    state.page = page;
    const collection = page === "collection";
    $("collection-content").hidden = !collection;
    $("map-content").hidden = collection;
    $("collection-tab").classList.toggle("active", collection);
    $("map-tab").classList.toggle("active", !collection);
    $("collection-tab").removeAttribute("aria-current");
    $("map-tab").removeAttribute("aria-current");
    $(collection ? "collection-tab" : "map-tab").setAttribute("aria-current", "page");
    $("page-title").replaceChildren(document.createTextNode(collection ? "收藏图鉴" : "探索地图"), element("span", "title-period", "."));
  }

  async function selectSlot(slotId) {
    if (state.actionInProgress || slotId === state.selectedSlot) return;
    if (!discardEditing("切换存档")) { $("slot-select").value = state.selectedSlot; return; }
    const previous = state.selectedSlot;
    state.selectedSlot = slotId;
    setLoading(true);
    try {
      const response = await fetch("/api/select", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slotId }) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await requestStatus(slotId);
    } catch (error) {
      state.selectedSlot = previous;
      state.error = `切换存档失败：${error.message}`;
      state.stale = Boolean(state.snapshot);
      render();
      showToast("未能切换存档，已保留原有数据。");
    } finally { setLoading(false); }
  }

  async function actionResponse(response) {
    let payload;
    try { payload = await response.json(); } catch { throw new Error(`本机服务返回了无效响应（HTTP ${response.status}）`); }
    if (!response.ok) throw new Error(payload.error ? payload.error.message || printable(payload.error) : `HTTP ${response.status}`);
    return payload;
  }

  async function selectSource(source) {
    if (state.actionInProgress || source === state.currentSource) return;
    if (!discardEditing("切换存档来源")) { $("source-select").value = state.currentSource; return; }
    state.actionInProgress = true;
    ++state.requestId;
    setLoading(true);
    try {
      const response = await fetch("/api/source", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source }) });
      applyStatus(await actionResponse(response));
    } catch (error) {
      state.error = `切换存档来源失败：${error.message}`;
      render();
      showToast("未能切换来源，已保留原有数据。");
    } finally { state.actionInProgress = false; setLoading(false); }
  }

  async function importSave(file) {
    if (!file || state.actionInProgress) return;
    if (!discardEditing("打开存档文件")) { $("import-save-input").value = ""; return; }
    state.actionInProgress = true;
    ++state.requestId;
    setLoading(true);
    try {
      if (!/\.sav$/i.test(file.name)) throw new Error("请选择 .sav 存档文件，工具会验证是否为受支持的主线存档。");
      if (file.size > 32 * 1024 * 1024) throw new Error("文件超过 32 MB，请确认选择的是主线存档。");
      if (file.size === 0) throw new Error("文件为空，请选择有效的主线存档。");
      const response = await fetch(`/api/import?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
      applyStatus(await actionResponse(response));
      showToast("存档副本已在本机打开。游戏保存后，请重新打开文件以更新。");
    } catch (error) {
      state.error = `打开存档失败：${error.message}`;
      render();
      showToast("未能打开存档，已保留原有数据。");
    } finally {
      $("import-save-input").value = "";
      state.actionInProgress = false;
      setLoading(false);
    }
  }

  async function loadFeatures() {
    if (state.featuresLoaded) return;
    try {
      const response = await fetch("/api/features", { cache: "no-store" });
      const features = await actionResponse(response);
      state.features = { nativeSavePicker: features?.nativeSavePicker === true };
    } catch { state.features = { nativeSavePicker: false }; }
    state.featuresLoaded = true;
    renderSave();
  }

  async function openSave() {
    if (state.actionInProgress || state.editor.exporting || state.editor.busy) return;
    await loadFeatures();
    if (!state.features.nativeSavePicker) { $("import-save-input").click(); return; }
    if (!discardEditing("打开存档文件")) return;
    state.actionInProgress = true;
    ++state.requestId;
    setLoading(true);
    try {
      const response = await fetch("/api/import/select", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result = await actionResponse(response);
      if (result.canceled) return;
      applyStatus(result);
      showToast("存档已打开。保存前请核对原文件路径并退出游戏。");
    } catch (error) {
      state.error = `打开存档失败：${error.message}`;
      render();
      showToast("未能打开存档，已保留原有数据。");
    } finally {
      state.actionInProgress = false;
      setLoading(false);
    }
  }

  function exportSnapshot(format) {
    if (!state.snapshot || state.stale) return;
    const slot = state.snapshot.slotId || state.selectedSlot;
    const link = element("a");
    link.href = `/api/export?slot=${encodeURIComponent(slot)}&format=${format}`;
    link.download = `bloodstained-${slot || "collection"}.${format}`;
    document.body.append(link);
    link.click();
    link.remove();
  }

  function connectEvents() {
    if (!("EventSource" in window)) return;
    const source = new EventSource("/api/events");
    source.addEventListener("open", () => { setConnection(true); });
    source.addEventListener("error", () => { setConnection(false); });
    const onUpdate = (event) => {
      try {
        const payload = JSON.parse(event.data);
        // A direct write publishes its own tracker update before the response arrives.
        // Defer updates during that write, then apply any selection made in another tab.
        if (state.editor.saving) { state.editor.pendingStatus = payload; return; }
        // The server owns the selected slot; update events can reflect a selection in another tab.
        applyStatus(payload);
        setLoading(false);
        setConnection(true);
      } catch { requestStatus(state.selectedSlot, { quiet: true }); }
    };
    source.addEventListener("update", onUpdate);
    source.addEventListener("message", onUpdate);
    window.addEventListener("beforeunload", () => source.close(), { once: true });
  }

  $("refresh-button").addEventListener("click", () => {
    if (!discardEditing("重新读取存档")) return;
    render();
    requestStatus(state.selectedSlot, { force: true });
  });
  $("slot-select").addEventListener("change", (event) => selectSlot(event.target.value));
  $("source-select").addEventListener("change", (event) => selectSource(event.target.value));
  $("import-save-button").addEventListener("click", openSave);
  $("import-save-input").addEventListener("change", (event) => importSave(event.target.files?.[0]));
  $("search-input").addEventListener("input", (event) => { state.query = event.target.value; state.visibleLimit = 150; state.expanded.clear(); renderCollections(); });
  $("category-select").addEventListener("change", (event) => setCategory(event.target.value));
  $("show-dlc").addEventListener("change", (event) => { state.showDlc = event.target.checked; state.visibleLimit = 150; state.expanded.clear(); renderCollections(); });
  $("range-select").addEventListener("change", (event) => { state.range = event.target.value; state.rangeUserSet = true; state.visibleLimit = 150; state.expanded.clear(); renderSave(); renderCollections(); });
  $("toggle-summaries").addEventListener("click", () => { state.summariesExpanded = !state.summariesExpanded; renderSummaries(); });
  document.querySelectorAll(".status-filter").forEach((button) => button.addEventListener("click", () => { state.filter = button.dataset.status; state.visibleLimit = 150; state.expanded.clear(); renderCollections(); }));
  $("clear-filters").addEventListener("click", () => { state.query = ""; state.category = "all"; state.filter = "all"; state.visibleLimit = 150; state.expanded.clear(); $("search-input").value = ""; renderCollections(); });
  $("show-more").addEventListener("click", () => { state.visibleLimit += 150; renderCollections(); });
  $("export-json").addEventListener("click", () => exportSnapshot("json"));
  $("export-csv").addEventListener("click", () => exportSnapshot("csv"));
  $("edit-toggle").addEventListener("click", () => {
    if (state.editor.enabled) {
      if (!discardEditing("退出编辑")) return;
      render();
    } else startEditing();
  });
  $("edit-clear").addEventListener("click", () => {
    if (!hasDrafts() || state.editor.busy || state.editor.exporting) return;
    if (!window.confirm("清空全部尚未保存的修改？")) return;
    state.editor.drafts.clear();
    state.editor.invalid.clear();
    state.editor.preview = null;
    state.editor.error = "";
    render();
  });
  for (const id of ["edit-unlock-pages", "edit-unlock-shards"]) $(id).addEventListener("click", () => {
    if ($(id).disabled || $(id).hidden) return;
    const category = id === "edit-unlock-pages" ? "classic2_pages" : state.category;
    for (const item of entries().filter(e => e.category === category)) {
      const option = state.editor.entries.get(item.id);
      if (option?.editable && option.editKind === "unlock" && !option.currentUnlocked) state.editor.drafts.set(item.id, true);
    }
    state.editor.preview = null;
    state.editor.error = "";
    render();
  });
  $("edit-preview").addEventListener("click", previewEdits);
  $("edit-export").addEventListener("click", exportEdits);
  for (const mode of ["direct", "copy"]) $("edit-mode-" + mode).addEventListener("change", (event) => {
    if (!event.target.checked || state.editor.exporting || state.editor.completed) return;
    state.editor.saveMode = mode;
    $("edit-preview-error").hidden = true;
    renderSaveMode();
  });
  $("edit-preview-close").addEventListener("click", closeEditPreview);
  $("edit-preview-back").addEventListener("click", closeEditPreview);
  $("edit-preview-dialog").addEventListener("cancel", (event) => { if (state.editor.exporting) event.preventDefault(); });
  window.addEventListener("beforeunload", (event) => {
    if (!hasDrafts()) return;
    event.preventDefault();
    event.returnValue = "";
  });
  $("collection-tab").addEventListener("click", () => setPage("collection"));
  $("map-tab").addEventListener("click", () => setPage("map"));
  $("back-to-collection").addEventListener("click", () => setPage("collection"));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) requestStatus(state.selectedSlot, { quiet: true }); });
  setInterval(() => { if (!document.hidden && !state.connected && !state.loading) requestStatus(state.selectedSlot, { quiet: true }); }, 15000);
  const mapLinks = element("p");
  mapLinks.append(guideLink("map"), guideLink("areas"));
  $("back-to-collection").before(mapLinks);
  render();
  loadFeatures();
  requestStatus().finally(connectEvents);
})();
