# 收藏助手 · 项目框架与修改指南

适用版本 v0.8.0。建议先通过源码网页调试展示逻辑，再用桌面开发模式验证原生文件框和外部链接。以下路径均相对仓库根目录。

经典模式 2 使用独立的 `Classic2_Slot<number>` 槽位和 `PBC2SaveGameData` 类。`src/classic2-save.mjs` 负责读取、快照、编辑权限及定长写入，入口由通用适配器、收藏快照和编辑器按存档类分派。开放 Info.ConsumableCounts 的 7 个整数（0–99）以及 Coins、Remnants（0–999999），不依赖主线目录。消耗品名称已确认六项，第 4 项待确认。Remnants 的中文对应和游戏携带上限待实机核验。资源属性缺失时按零读取，写入非零值会在 Info 结束标记前补入 IntProperty 并更新 Info 长度。TotalCoins、TotalRemnants 始终保留。v0.7.0 增加四个 BoolProperty 数组的单向解锁，HasLogaethPage 长度 16，OwnedAttackShards 长度 9，OwnedPassiveShards 长度 3，OwnedAbilityShards 长度 7。使用 {id, unlock:true} 请求，按原属性偏移写入，不改变装备或剧情字段。缺失分类不合成字段，结构不符则拒绝解析。批量入口只加入草稿，仍须预览和确认保存。v0.8.0 增加 Classic2Destination 的 {id, destination} 请求，目标取自 MapHistoryTotal 与当前 StageName 的普通区域场景，排除过场和任意路径。StageName 为 NameProperty 或 StrProperty 的 FString，写入变长字段时同步更新属性长度及 Info 长度，按偏移倒序替换，允许与资源属性新增混合。仅改变读档场景，出生点和门锁未验证。专用回归测试位于 `tests/classic2.test.mjs`，合成样本在 `tests/helpers/classic2-fixture.mjs`。

## 从功能定位源码

| 想改的功能 | 文件及搜索关键词 | 如何确认改对了 |
| --- | --- | --- |
| 颜色、字体、布局 | [styles.css](../web/styles.css) 的 `:root`、[index.html](../web/index.html) 的元素 ID | 检查普通和编辑两种表格宽度 |
| 分类、筛选、详情 | [app.js](../web/app.js) 的 `renderSummaries`、`matchingEntries`、`makeDetails` | 切换分类、状态与搜索词，检查空列表 |
| 图鉴和成就核对 | 同文件的 `guides`、`guideLink`、`renderGuides`，桌面端 [isGuideUrl](../desktop/export-policy.mjs) | 切换武器应打开 208。筛选不改变全档核对数 |
| 存档目录、槽位、轮询 | [config.mjs](../src/config.mjs)、[file-provider.mjs](../src/file-provider.mjs)、[tracker.mjs](../src/tracker.mjs) | 同名不同等级的槽位应分别刷新 |
| 存档字段、角色 | [gvas.mjs](../src/gvas.mjs)、[bloodstained-save.mjs](../src/bloodstained-save.mjs)、[characters.mjs](../src/characters.mjs) | 同一昵称对应不同 PlayerType 时权限仍正确 |
| 中文名、物品参数 | [catalog.mjs](../src/catalog.mjs)、[extract-game-catalog.mjs](../scripts/extract-game-catalog.mjs)、[setup.mjs](../src/setup.mjs) | 检查本机目录和内置英文目录两条路径 |
| 收集判断、报告 | [collection.mjs](../src/collection.mjs) 的 `buildSnapshot`、[server.mjs](../src/server.mjs) 的 `snapshotCsv` | 对比 JSON、CSV 和筛选前数据 |
| 编辑资格、数量、解锁 | [save-editor.mjs](../src/save-editor.mjs) 的 `getEditCapabilities`、`buildEditedSave` | 新增、重复操作、越界和拒绝情形 |
| 备份、保存、冲突 | [save-edit-service.mjs](../src/save-edit-service.mjs)、[game-process.mjs](../src/game-process.mjs) | 预览后更换文件应拒绝提交 |
| 独立窗口、打开与另存 | [main.mjs](../desktop/main.mjs)、[imported-saves.mjs](../src/imported-saves.mjs) | 取消对话框、重启、切换来源 |

## 运行框架

```mermaid
flowchart TD
  A[Electron 主进程或 CLI serve] --> B[加载配置与准备目录]
  B --> C[CollectionTracker]
  D[游戏目录或导入文件] --> E[FileSaveProvider]
  E --> F[GVAS 解析与游戏字段适配]
  F --> G[buildSnapshot]
  B --> H[loadCatalog]
  H --> G
  G --> C
  C --> I[本机 HTTP 与 SSE]
  I --> J[共用 web 界面]
  J -->|编辑请求| K[SaveEditService]
  E -->|原始字节| K
  K --> L[buildEditedSave 内存写入和回读]
  L --> M[预览确认]
  M --> N[直接替换或下载副本]
```

桌面入口在 `desktop/main.mjs` 的 `start`，使用动态回环端口。网页入口在 [cli.mjs](../src/cli.mjs)，默认端口 18766。两者共用原生 JavaScript 和 CSS，无前端编译步骤。CLI 的 scan 直接生成快照。完整请求格式见[接口文档](ARCHITECTURE.md)。

### 读取与显示

1. `loadConfig` 按默认配置、本机 config.json、游戏路径环境变量、命令行覆盖的顺序合并。源码网页数据根为工程目录，Electron 开发和发行版默认使用 `%LOCALAPPDATA%\BloodstainedCollectionCompanion`。
2. `prepareCatalog` 调用 game-installation 和 game-discovery 定位 Steam 游戏。PAK 信息与规则版本匹配时复用缓存。提取失败可回退内置目录。解析和许可来源见 [SOURCES](../data/SOURCES.md)。
3. Tracker 默认每 1500 毫秒检查文件。大小和修改时间决定缓存是否更新。切换来源或槽位会更新 revision，丢弃旧请求的过期结果。界面通过 `requestStatus → applyStatus → render` 初始化，随后 `connectEvents` 接收更新。
4. `save` 保存解析后的游戏数据，`catalog` 描述全部候选物品，`snapshot.entries` 合并两者供显示。内部 ID 和别名用于匹配，中文名可能重复。背包数量大于零、可靠的持有记录或库存与累计记录互证时可判已收集。仅有累计记录时显示待确认。普通主线米利亚姆缺少证据时可列为缺失，其他角色只列实际记录。

### 编辑与保存

以药水改为 5 为例。开启编辑时服务返回原档 SHA-256 和每项权限。`makeEditCell` 将目标值写入草稿，`previewEdits` 发送 `{"id":"Potion","quantity":5}`。能力请求使用 `{"id":"Doublejump","unlock":true}`。服务重新读取原文件并校验来源、槽位和哈希。

写入器根据原始属性偏移重建受影响区段，保留未知数据，更新长度、加扰和原生 MD5，再回读。界面快照没有完整二进制布局，不能直接序列化为存档。预览令牌有效期 10 分钟。`exportEdits` 根据选项提交到 save 或 export。直接保存先校验并以同目录临时文件替换。网页上传仅有副本，桌面选择原路径的映射只在本次会话有效。

## 常见修改示例

### 给一件物品添加个人备注和位置

在对应数据根的 config.json 中合并以下字段，保留已有配置。

```json
{
  "catalogOverrides": "data/local/names.json",
  "locationData": "data/local/locations.json"
}
```

在同一数据根创建 data/local 目录。将以下内容保存为 names.json。

```json
{"entries":[{"id":"Ceruleansplash","notes":"优先核对船上的掉落"}]}
```

将以下内容保存为 locations.json，重启后搜索 ID 并展开详情。

```json
{"items":{"Ceruleansplash":[{"kind":"enemy-drop","description":"示例位置提示，待实机核对"}]}}
```

覆盖文件按原始 ID 精确匹配。位置文件优先于同一条目的 locations。可覆盖字段见 `ALLOWED_KEYS`。修改生成目录可能被下次提取覆盖。地图扩展可沿用 locations 的 roomId 和 position，先核对坐标系再绘制。当前地图页提供外部攻略。

### 增加详情字段和图鉴链接

在 `makeDetails` 创建 dl 后加入 `addDetail(dl, "累计记录", item.historyTotal)` 就能显示已有字段。若字段来自新的游戏属性，先在适配器读取，再由 buildSnapshot 输出。CSV 需要另改字段列表。图鉴按 category 查找固定页码。新增页码时同步维护桌面允许列表与 desktop-export 测试，验证系统浏览器打开页面且软件窗口保持原状。

### 修改碎片规则

先查 `CATEGORY_SET` 的库存索引，再查 `editShards` 的持有分组。两套顺序不同。

| 分类 | 库存索引 | 持有分组 |
| --- | --- | --- |
| 触发 | 10 | 0 |
| 效果 | 11 | 3 |
| 定向 | 12 | 1 |
| 附魔 | 13 | 4 |
| 使魔 | 14 | 2 |
| 原生技能 | 15，独立技能列表 | 4 中的 m_Skill |

普通碎片同步数量、Grade 与 GradeValue，保留 Rank 和装备状态。技能还要更新 StatusData.CurrentSkillShardList。被动碎片需核对 m_UpStatus 及 Rank 9 派生关联。改变提取字段时同步更新提取脚本与 setup 的 editRulesVersion。

成就核对只使用普通米利亚姆存档和本机计数候选。quantity 表示当前持有量，historyTotal 来自 GameRecord.m_TotalItem。两者分别统计，均无法直接读出 Steam 成就。验证触发条件时记录游戏内取得前后两个存档、游戏图鉴百分比及 Steam 状态。避免用推测的累计数覆盖历史。

## 调试与打包

在仓库根运行以下 PowerShell 命令。示例使用合成存档，网页的直接保存目标限定在示例目录。测试时保持游戏目录来源选中。

```powershell
node --input-type=module -e "import fs from 'node:fs'; import {saveFixture} from './tests/helpers/save-fixture.mjs'; fs.mkdirSync('build/demo',{recursive:true}); fs.writeFileSync('build/demo/Story_Slot0.sav',saveFixture({level:42}),{flag:'wx'})"
node src/cli.mjs serve --save-dir build/demo --open true
```

首次创建后只需重复第二行。确认显示 Lv.42。修改样式后刷新网页，后端修改后按 Ctrl+C 并重启。改动源码不会自动更新已打包的 EXE。

| 范围 | 验证命令 |
| --- | --- |
| 读取与展示 | `node --test tests/collection.test.mjs tests/tracker.test.mjs tests/save-adapter.test.mjs` |
| 编辑与保存 | `node --test tests/save-editor.test.mjs tests/save-edit-service.test.mjs` |
| 桌面开发 | 首次运行 `npm ci`，随后 `npm run desktop` |
| 发布前 | 依次运行 `npm test`、`npm run build:exe`、`npm run test:exe` |

新增静态资源时检查 server 的 STATIC、electron-builder.config.cjs 和 scripts/build-exe.mjs 的 applicationFiles。桌面构建会核对 app.asar 白名单与源码哈希。发行文件位于 dist，具体环境与可选 SEA 命令行版见[构建文档](BUILDING.md)。
