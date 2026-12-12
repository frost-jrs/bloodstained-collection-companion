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

  function rangedEntries() { return entries().filter((entry) => state.range !== "native" || entry.countsTowardNativeCompletion === true); }

  function scopedEntries() { return rangedEntries().filter((entry) => state.showDlc || entry.collectionScope !== "dlc"); }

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
    $("connection-text").textContent = connected ? state.currentSource === "imported" ? "本机副本已连接" : "存档监听中" : state.initialComplete ? "等待重新连接" : "正在连接";
  }

  function setLoading(loading) {
    state.loading = loading || state.actionInProgress;
    $("refresh-button").disabled = state.loading;
    $("refresh-button").classList.toggle("busy", state.loading);
    $("slot-select").disabled = state.loading || !state.status?.slots?.length;
    $("source-select").disabled = state.loading;
    $("import-save-button").disabled = state.loading;
    $("collection-content").setAttribute("aria-busy", String(state.loading));
  }

  async function requestStatus(slot = state.selectedSlot, { quiet = false, force = false } = {}) {
    if (state.actionInProgress) return;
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
    state.status = payload;
    state.currentSource = payload.currentSource || payload.source || state.currentSource;
    state.initialComplete = true;
    state.error = payload.error ? printable(payload.error) : "";
    state.selectedSlot = payload.selectedSlot || payload.snapshot?.slotId || state.selectedSlot;
    if (payload.snapshot && Array.isArray(payload.snapshot.entries)) {
      state.snapshot = payload.snapshot;
      const hasNativeFlags = Boolean(payload.snapshot.diagnostics?.nativeFlagsVerified);
      if (!state.rangeUserSet || !hasNativeFlags) state.range = hasNativeFlags ? "native" : "all";
      const signature = `${payload.snapshot.slotId}|${payload.snapshot.modifiedAt}`;
      if (signature !== previousSignature) {
        state.expanded.clear();
        state.visibleLimit = 150;
      }
    } else if (!state.error) {
      state.snapshot = null;
    }
    state.stale = Boolean(state.error && state.snapshot);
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
      const option = element("option", "", `${label}${slot.character ? ` · ${slot.character}` : ""}${slot.mode ? ` · ${slot.mode}` : ""}`);
      option.value = slot.id;
      select.append(option);
    }
    select.value = state.selectedSlot || slots[0].id;
    select.disabled = state.loading;
  }

  function renderSave() {
    renderSlots();
    $("source-select").value = state.currentSource;
    $("source-select").disabled = state.loading;
    $("save-sync-hint").textContent = state.currentSource === "imported" ? "正在查看导入副本 · 游戏保存后请重新打开文件以更新" : "游戏内保存后自动更新 · 不读取游戏内存";
    if (state.connected) setConnection(true);
    const snapshot = state.snapshot;
    const meta = $("save-meta");
    meta.replaceChildren();
    if (snapshot) {
      const values = [["名称", snapshot.character], ["等级", snapshot.level], ["模式", snapshot.mode], ["房间", snapshot.roomId]];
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
    $("range-select").options[0].disabled = !nativeFlags;
    $("range-select").options[0].textContent = nativeFlags ? "游戏计数候选" : "游戏计数候选（需本机物品表）";
    $("range-select").value = state.range;
    $("coverage-description").textContent = nativeFlags ? "已从本机游戏物品表读取计数字段，默认按该字段筛选；百分比供核对，尚未逐项验证与游戏内统计一致。证据不足的记录标为“待确认”。" : "当前工具目录含派生技能、其他角色和 DLC，尚未核实原生统计范围。存档证据不足的记录标为“待确认”。";
    $("catalog-badge").textContent = nativeFlags ? "中文目录 · 已读取游戏计数字段" : "已确认收集 / 当前工具目录";
    $("scope-description").textContent = nativeFlags && state.range === "native" ? "只显示游戏表标记计入的候选项" : "全部目录可能包含派生技能及其他角色";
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
      nav.append(element("span", "category-dot"), element("span", "", label), element("span", "category-nav-count", `${formatNumber(obtained)} / ${formatNumber(total)}`));
      nav.addEventListener("click", () => setCategory(state.category === category ? "all" : category));
      navigation.append(nav);
      const card = element("button", `summary-card${state.category === category ? " active" : ""}`);
      card.type = "button";
      card.style.setProperty("--category-color", color);
      card.setAttribute("aria-label", `${label}：已收集 ${obtained}，共 ${total}，未收集 ${missing}${unknown ? `，待确认 ${unknown}` : ""}；点击筛选`);
      card.setAttribute("aria-pressed", String(state.category === category));
      if (index >= 6 && !state.summariesExpanded && state.category !== category) card.hidden = true;
      const heading = element("div", "summary-card-heading");
      heading.append(element("span", "category-dot"), element("span", "", label));
      const progress = element("div", "summary-card-progress");
      progress.append(element("strong", "", formatNumber(obtained)), element("span", "", `/ ${formatNumber(total)}`), element("span", "summary-card-percent", `${percent.toFixed(1)}%`));
      const track = element("div", "progress-track");
      const fill = element("div", "progress-fill");
      fill.style.width = `${percent}%`;
      track.append(fill);
      card.append(heading, progress, track, element("div", "summary-card-footer", `尚缺 ${formatNumber(missing)}${unknown ? ` · ${formatNumber(unknown)} 待确认` : ""}`));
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

  function makeDetails(item) {
    const dl = element("dl", "entry-detail");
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
      const detailRow = element("tr", "detail-row");
      detailRow.id = detailId;
      detailRow.hidden = !expanded;
      const detailCell = element("td");
      detailCell.colSpan = 6;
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
    const base = matchingEntries();
    const counts = { missing: 0, obtained: 0, unknown: 0, all: base.length };
    for (const item of base) counts[normalizedStatus(item)] += 1;
    for (const [status, count] of Object.entries(counts)) $("count-" + status).textContent = formatNumber(count);
    const allMissing = scopedEntries().filter((item) => normalizedStatus(item) === "missing").length;
    const knownDlc = rangedEntries().filter((item) => item.collectionScope === "dlc").length;
    $("dlc-count").textContent = `(${formatNumber(knownDlc)})`;
    $("nav-missing").textContent = state.snapshot ? formatNumber(allMissing) : "—";
    const filtered = state.filter === "all" ? base : base.filter((item) => normalizedStatus(item) === state.filter);
    $("result-count").textContent = state.snapshot ? formatNumber(filtered.length) : "—";
    document.querySelectorAll(".status-filter").forEach((button) => {
      const active = button.dataset.status === state.filter;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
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
      const isComplete = state.filter === "missing" && !state.query && state.category === "all" && counts.unknown === 0;
      $("empty-title").textContent = isComplete ? "当前目录中没有未收集记录" : "没有匹配的内容";
      $("empty-description").textContent = isComplete ? "这只反映当前工具目录及筛选范围，不代表游戏内原生收集率已满。" : "试试其他名称、物品 ID 或筛选条件；待确认记录可在对应标签中查看。";
      $("clear-filters").hidden = false;
    }
    $("list-description").textContent = state.filter === "unknown" ? "这些条目的存档信息尚不足以判定是否收集。" : state.stale ? "正在显示保留的存档快照，请留意上方读取提示。" : "从缺失的内容开始，补全你的收藏。";
    renderRows(filtered);
  }

  function render() {
    renderSave();
    renderMessages();
    renderCollections();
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
    if (!response.ok) throw new Error(payload.error ? printable(payload.error) : `HTTP ${response.status}`);
    return payload;
  }

  async function selectSource(source) {
    if (state.actionInProgress || source === state.currentSource) return;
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

  $("refresh-button").addEventListener("click", () => requestStatus(state.selectedSlot, { force: true }));
  $("slot-select").addEventListener("change", (event) => selectSlot(event.target.value));
  $("source-select").addEventListener("change", (event) => selectSource(event.target.value));
  $("import-save-button").addEventListener("click", () => $("import-save-input").click());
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
  $("collection-tab").addEventListener("click", () => setPage("collection"));
  $("map-tab").addEventListener("click", () => setPage("map"));
  $("back-to-collection").addEventListener("click", () => setPage("collection"));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) requestStatus(state.selectedSlot, { quiet: true }); });
  setInterval(() => { if (!document.hidden && !state.connected && !state.loading) requestStatus(state.selectedSlot, { quiet: true }); }, 15000);
  render();
  requestStatus().finally(connectEvents);
})();
