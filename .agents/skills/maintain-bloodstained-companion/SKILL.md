---
name: maintain-bloodstained-companion
description: 维护 frost-jrs/bloodstained-collection-companion 赤痕收藏助手。用于理解项目分层、排查槽位与角色识别、修改收藏和碎片规则、维护存档编辑及 Electron 界面、验证 Windows 打包。
---

# 赤痕收藏助手维护手册

在含有 `package.json`、`src/bloodstained-save.mjs` 和 `desktop/main.mjs` 的仓库根目录工作。下文路径均相对该目录。先核对当前分支和本地改动。本文以 v0.8.0 为基线，后续版本以当前源码、锁文件和测试为准。

经典模式 2 的 `Classic2_Slot<number>` 使用独立适配器 `src/classic2-save.mjs`，按存档类 `PBC2SaveGameData` 分派。开放 Info.ConsumableCounts 中 7 项整数的 0–99 编辑，及 Coins、Remnants 当前数量的 0–999999 编辑，不套用主线角色限制和物品目录。消耗品第 4 项名称、Remnants 是否为玩家所指恶魔心脏及游戏携带上限尚待实机验证。资源属性缺失按零读取，写入时补入标签并更新 Info 长度。保留 TotalCoins、TotalRemnants 累计记录。v0.7.0 通过 {id, unlock:true} 单向解锁 HasLogaethPage（16）、OwnedAttackShards（9）、OwnedPassiveShards（3）、OwnedAbilityShards（7）的 BoolProperty 标记。保留装备与剧情字段。数组缺失不开放该分类，数组结构异常拒绝解析。编号对应原始数组位置，名称与实机效果待验证。v0.8.0 场景请求使用 {id:Classic2Destination,destination:场景路径}。候选来自当前存档的 StageName 与 MapHistoryTotal，只允许普通区域路径。替换变长 FString 时维护属性与 Info 长度，保留出生点、门锁和剧情标记。最终迷宫入口不代表 Boss 门前精确位置，功能保持实验标注。修改相关逻辑时运行 `node --test tests/classic2.test.mjs`，保留其他属性、文件尾部和编码，重新计算原文件形式的 MD5。

## 换电脑后先跑通一条读取链路

开发建议使用 Windows x64、Node.js 24 LTS 和 npm。只运行发行版 EXE 无需开发环境。首次获取源码时执行以下两行，已有仓库可跳过。

```powershell
git clone https://github.com/frost-jrs/bloodstained-collection-companion.git
Set-Location bloodstained-collection-companion
```

```powershell
git status -sb
node --version
npm ci
npm test
```

没有游戏或真实存档也能验证读取。在仓库根目录执行以下命令生成一个合成槽位，预期看到 Lv.42。`wx` 会拒绝覆盖已有文件，重复启动只运行最后一行。

```powershell
node --input-type=module -e "import fs from 'node:fs'; import {saveFixture} from './tests/helpers/save-fixture.mjs'; fs.mkdirSync('build/demo',{recursive:true}); fs.writeFileSync('build/demo/Story_Slot0.sav',saveFixture({level:42}),{flag:'wx'})"
node src/cli.mjs serve --save-dir build/demo --open true
```

调试时保持游戏目录来源，确认目标位于 `build/demo`。用 Ctrl+C 停止服务。测试真实问题优先使用脱敏样本或副本，勿提交用户存档、日志、机器路径或提取缓存。

## 按数据走向理解分层

先追踪一个槽位如何变成一行物品，再追踪同一行如何写回。下表中省略目录的模块均位于 `src/`。

| 层级 | 阅读入口 | 职责与边界 |
| --- | --- | --- |
| 1 启动 | `cli.mjs`、`desktop/main.mjs`、`config.mjs` | CLI 与 Electron 共用后端和网页。网页默认端口 18766，桌面使用动态回环端口。 |
| 2 数据来源 | `file-provider.mjs`、`imported-saves.mjs`、`tracker.mjs` | 选择来源和槽位。CollectionTracker 默认每 1500 ms 轮询文件，按大小和修改时间刷新，切换时用 revision 丢弃过期结果。 |
| 3 存档解析 | `gvas.mjs` → `bloodstained-save.mjs` → `characters.mjs` | 解析 UE 属性与二进制段，转换为库存、碎片、历史和角色信息。保留原始结构供编辑。 |
| 4 物品目录 | `game-discovery.mjs`、`setup.mjs`、`catalog.mjs` | 独立准备可收集物品全集。自动发现游戏，按需从 PAK 提取，失败时回退内置英文目录。 |
| 5 收藏判断 | `collection.mjs` 的 `buildSnapshot` | 将存档和目录按内部 ID 及别名合并成 snapshot.entries，输出状态、证据和统计范围。中文同名项不能合并。 |
| 6 传输与展示 | `server.mjs` → `web/app.js`、`web/index.html`、`web/styles.css` | 首屏读取 GET /api/status，后续由 /api/events 推送 SSE 更新。界面筛选只影响显示，JSON 和 CSV 导出整份快照。 |
| 7 修改与落盘 | `save-edit-service.mjs` → `save-editor.mjs` → 服务层 | 服务层校验来源和文件，编辑器在内存生成新字节并回读，确认后由服务层保存或导出。 |

**先定位出错的第一层。** 对同一来源、同一槽位，对比解析值、快照和界面。解析值已错就检查字段与偏移；解析正确而快照错误就检查目录、别名和证据；快照正确再检查 `applyStatus`、`matchingEntries` 和渲染。网页正常但 EXE 异常时先确认两端配置根、源码版本和打包资源一致。

源码默认从仓库根读取 `config.json`，桌面端从 `%LOCALAPPDATA%\BloodstainedCollectionCompanion` 读取。参考 `config.example.json`。默认游戏存档位于 `%LOCALAPPDATA%\BloodstainedRotN\Saved\SaveGames`。使用 `npm run doctor` 诊断源码环境。手填 `gameDirectory` 时指向包含 BloodstainedRotN 子目录的安装根。仅有存档可查英文目录和编辑普通物品，中文名、碎片编辑及 Shardmaster 核对依赖本机游戏数据。

## 改动时保留的规则

### 角色和槽位

- 用来源与 slotId 定位文件，逐槽读 `Info.Level`。用两个同昵称、不同等级的槽位做回归，切换后核对路径、等级和编辑权限。
- `CharacterName` 是玩家昵称。角色取自 `Info.PlayerType`。适配器在字段缺失时默认 Miriam，显式未知枚举仍应保持未知。库存技能列表前的分隔字节可能为 1 或 9，写回时原样保存。
- 主线物品编辑限普通主线米利亚姆，经典模式 2 按独立格式开放消耗品。测试昵称为 Miriam 的斩月档仍被服务端拒绝，不能只禁用界面按钮。

### 收集率和碎片

- 区分当前数量 `quantity`、持有证据和 `GameRecord.m_TotalItem` 累计量 `historyTotal`。仅有累计记录时保留待确认。缺失判断限定在受支持角色和模式内。
- Shardmaster 按完整条目的 `countsTowardNativeCompletion` 和碎片类别筛选候选，分别检查未持有和持有但缺累计记录。不要硬编码总数或把所有派生技能加入分母。
- 存档证据、游戏内百分比、Steam 解锁是三个独立结果。曾出现游戏显示 100% 但 Steam 未解锁。当前软件只做存档核对。诊断时分别记录游戏日志和平台状态，不能把补齐历史当作解锁证明。维护测试不提交账号成就。
- 修改碎片时对照 `CATEGORY_SET` 与 `editShards`，库存索引和持有分组顺序不同。普通碎片同步数量、Grade 和 GradeValue，保留 Rank 与装备关系。技能检查 `CurrentSkillShardList`，被动检查 `m_UpStatus` 和 Rank 9 派生关系。完整映射见 `docs/MAINTENANCE.md`。

### 预览和保存

1. 从 GET `/api/edit/options` 获取权限、来源、槽位和原档 SHA-256。用 `getEditCapabilities` 统一决定可编辑项。数量请求 `{"id":"Potion","quantity":5}` 表示最终数量，解锁请求示例为 `{"id":"Doublejump","unlock":true}`。
2. POST `/api/edit/preview` 携带 source、slotId、baseHash 和 changes。`buildEditedSave` 从原始字节重建受影响区段，保留未知数据，更新长度、加扰和游戏 MD5，再解析校验。快照缺少完整二进制布局，不能直接写回。
3. 预览令牌有效期 10 分钟。提交前复核来源和哈希。409 表示文件或选择发生冲突，应重新读取；410 表示预览无效，应重新预览。
4. 直接保存走 `/api/edit/save`，检查游戏进程、目标路径和原档，写同目录临时文件并替换，回读核验。**默认不创建备份目录。** 另存走 `/api/edit/export` 和 `/api/edit/download`，保留原档。网页上传只能导出副本，桌面手选路径仅在本次会话内关联。

## 按改动选择验证步骤

| 任务 | 修改入口和验收 |
| --- | --- |
| 新增详情字段 | 先看 snapshot 是否已有字段。已有则修改 `makeDetails`，否则沿适配器 → buildSnapshot → UI 补齐。需要 CSV 时同步 `snapshotCsv`。 |
| 新增图鉴或位置 | 同步 `web/app.js` 的 guides 和 `desktop/export-policy.mjs` 的 isGuideUrl。验证武器页 208 在外部浏览器打开。自定义位置优先用 locationData，避免修改生成缓存。 |
| 修改目录提取 | 检查 `scripts/extract-game-catalog.mjs` 和 setup 中的 editRulesVersion。验证旧缓存失效、重新提取及无游戏回退。保留 `data/SOURCES.md` 和 `THIRD_PARTY_NOTICES.md` 中的来源与许可。 |
| 修改存档或权限 | 用 `tests/helpers/save-fixture.mjs` 构造样本，覆盖新增、重复、越界、非目标字段保留、预览后外部改档、另存不动原档。 |
| 新增静态资源 | 核对 server 的 STATIC、`electron-builder.config.cjs` 和 `scripts/build-exe.mjs` 的 applicationFiles。分别验证源码网页和打包窗口。 |

```powershell
node --test tests/gvas.test.mjs tests/save-adapter.test.mjs tests/collection.test.mjs tests/tracker.test.mjs
node --test tests/save-editor.test.mjs tests/save-edit-service.test.mjs tests/server.test.mjs
node --test tests/desktop-export.test.mjs tests/imported-saves.test.mjs tests/setup.test.mjs
```

桌面调试用 `npm run desktop`。准备发布 Windows 桌面版时依次运行 `npm test`、`npm run build:exe`、`npm run test:exe`，核对 `dist/BloodstainedCollectionCompanion-win-x64.exe`。源码变更需要重新打包才会进入 EXE。`build:cli` 和 `test:cli` 对应独立命令行程序。

交付时说明改动层级、验证结果和未覆盖的实机条件。需要请求格式查 `docs/ARCHITECTURE.md`，需要修改示例查 `docs/MAINTENANCE.md`，需要打包环境与许可查 `docs/BUILDING.md`。
