# 扩展接口

## 数据流

`FileSaveProvider → readBloodstainedSave → buildSnapshot(save,catalog) → CollectionTracker → localhost HTTP/SSE → 共用 UI`

解析器只处理字节和结构，游戏适配器解释字段，收藏层合并证据，provider负责来源与读一致性。后续游戏内插件不应直接改网页或复制收藏判定。

`characters.mjs` 根据内部 `PlayerType` 提供角色身份，不能以昵称 `CharacterName` 判断角色。tracker 在列槽位时预读各槽位角色、模式与 `Info.Level` 等级，并按来源、大小和修改时间缓存元数据；单个无法解析的槽位保留独立错误，不阻止其他槽位显示。槽位与快照包含 `roleId`、`roleLabel`、`playerType`、`collectionSupported`、`level`。目前仅 Miriam 有完整收藏语义；其他角色仅输出库存/碎片中实际存在的条目，不从 Miriam 目录生成缺失项，也不把仅有累计记录的条目视为可用库存。

v0.4.1 的状态包含 `saveDirectorySource`（default/configured/imported）和固定的 `gameSaveDirectorySource`，界面常驻显示实际来源路径。桌面隔离验证使用 `runtimeMode=test`，标题和页面同时显示测试预览标识；正常发行启动为 `normal`。测试进程和测试样本不应留作日常使用入口。

## 离线存档编辑（v0.5.0）

编辑使用独立数据流：`FileSaveProvider.readSlotBytes → SaveEditService → buildEditedSave → 修改预览 → 原始字节备份 → 直接保存或新 .sav 下载`。当前收藏快照是合并展示模型，不作为完整存档的写回来源。写入器保留原始头部、未知属性、未修改片段及尾部结构，重建受影响的数组/属性长度；新增条目后对完整内容重新加扰，并核验/更新真实存档的尾部 MD5。角色只使用 `Info.PlayerType`（省略时为默认 Miriam），库存组之后的未明字节原样保留，不能用于推断角色。

- `GET /api/edit/options?slot=Story_Slot0`：当前来源/槽位、原始 SHA-256、逐条可编辑性与数量上限，以及 `directSave={supported,filePath,reason}`。
- `POST /api/edit/preview`：JSON `{source,slotId,baseHash,changes:[{id,quantity}]}`，原生能力使用 `{id,unlock:true}`。数量为目标绝对值，1 至 500 项；验证并生成内存中的预览，不写源档或备份。
- `POST /api/edit/export`：JSON `{token}`。重新核对来源、槽位与原档哈希，创建原始字节备份，返回 `downloadUrl`、`backupFile` 和输出 SHA-256。
- `POST /api/edit/save`：JSON `{token}`。只允许本机游戏来源或本次桌面原生选择的文件；不接受路径。检查游戏已退出、文件身份及 SHA-256、备份校验、同目录临时文件写入与 fsync、回读校验，再次检查源档和游戏进程，最终 rename 替换源文件。返回 `saved,filePath,backupFile,outputHash,state`。失败不回退为删除原文件或原位截断；同一令牌成功提交后重试返回原结果，不重复应用。系统或云同步进程仍可能在最终检查后写入，不能将哈希检查称为跨进程锁。
- `GET /api/edit/download?token=...`：只下载已确认预览的 `.sav` 副本，不接受文件系统路径。令牌为随机值，10 分钟失效；预览数量与内存用量有上限。

普通物品使用正确的原生库存分组、稳定 ID 和规则上限；已有状态标记保留，新增条目使用核验规则。五类普通碎片编辑需要本机 `PB_DT_ShardMaster` 参数，同时同步库存与持有 Grade，并计算对应 GradeValue；已有 Rank、RankValue 和装备状态保留。被动条目额外检查 EnchantAttribute、SkillName 和已生效缓存／派生技能，不能确认联动时按条目阻止。五项原生能力只提供 unlock：联合增加技能库存、`m_Skill` 持有记录和 `StatusData.CurrentSkillShardList`，缺少必要结构时明确拒绝。钥匙/书籍、未映射 ID、非 Miriam 或未知模式/版本仍拒绝编辑。`GameRecord`、首次食用、商店和剧情等记录不作为库存数量一并重写，不承诺成就或原生收藏率变化。

SSE 刷新不把草稿自动套用到新来源：界面冻结发生变化的编辑，保存端再次验证真实文件哈希。桌面下载仅允许自己的报告路由和含有效令牌的存档下载路由；修改副本通过原生保存对话框写入新文件，禁止覆盖现有文件，禁止写入游戏、导入与备份目录及其目录别名。原始备份保存在数据根 `data/local/edit-backups/`，按槽位与原始 SHA-256 命名并验证已存在副本。

格式研究与字段解释参考 BloodSaved（MIT）：[InventoryData.cs](https://github.com/jeromydean/bloodsaved/blob/126be28ec24c978ad2390ea166c5a5a18073edbf/src/BloodSaved.Parsing/Sections/InventoryData.cs)、[ShardPossession.cs](https://github.com/jeromydean/bloodsaved/blob/126be28ec24c978ad2390ea166c5a5a18073edbf/src/BloodSaved.Parsing/Sections/ShardPossession.cs)。完整许可随程序分发，出处见 `THIRD_PARTY_NOTICES.md`。

## 当前协议

- `GET /api/status`：槽位、当前快照、错误、最后检查时间。
- `GET /api/status?refresh=1`：强制重新解析当前槽位。
- `GET /api/status?slot=Story_Slot1`：读取指定槽位，不改变服务选择。
- `POST /api/select`，JSON `{"slotId":"Story_Slot1"}`：切换槽位。
- `POST /api/import?name=<文件名.sav>`，`application/octet-stream`：最多32MB，验证主线结构和内容中的槽位，保存本机副本，切换来源并返回status。外部文件名不作为落盘路径。
- `POST /api/source`，JSON `{"source":"game"}` 或 `{"source":"imported"}`：切换本机游戏目录与导入副本；status包含 `source` 和当前 `saveDirectory`。
- `GET /api/events`：SSE `event: update`，内容与status结构一致，文件变化和解析错误均推送。
- `GET /api/export?slot=Story_Slot0&format=json` 或 `csv`：导出派生收藏结果，不导出原始存档。

只绑定127.0.0.1，不开放任意文件路径读取接口。文件名严格限定为主线槽位。跨来源请求拒绝，无CORS放行。未来IPC需要独立鉴权和严格schema，不能开放任意脚本执行。

存档导入先完整解析，再将字节通过临时文件写入工具自己的副本目录；读取与预览不修改原文件。`GET /api/features` 返回 `nativeSavePicker`；桌面 `POST /api/import/select` 只接受空 JSON 对象，由主进程系统文件选择框返回可信路径，再通过 provider 的会话映射读取所选原文件。列表提供实际 `filePath`，支持文件名不同的备份。源码网页上传 `/api/import` 没有原路径授权，只操作导入副本，并清除该槽位的旧会话映射。映射不持久化，重启后导入副本需重新打开原文件才可直接保存。直接保存成功时尽力更新重启可见的本机副本；缓存失败须报告原文件已保存，避免误报失败并引导重复提交。切换来源清空快照、指纹和槽位元信息，避免同名槽位混用。没有本机主线存档时，启动会恢复已有导入副本。

## 桌面窗口、源码与独立 CLI

v0.3.0 的默认 Windows EXE 使用 Electron，复用 `web/` 页面和现有服务。主进程启动仅监听回环地址的内部服务，由程序分配端口，使用 `BrowserWindow` 加载本机页面。无需启动系统浏览器，网页中的收藏判断、文件导入与 SSE 更新保持共用。Electron 自带 Chromium 与 Node.js，不依赖目标电脑另装 Node.js 或 WebView2。

桌面主进程持有单实例锁，重复启动恢复并聚焦窗口。窗口关闭后停止 tracker、SSE 和 HTTP 服务再退出，不能留下后台服务。JSON / CSV 下载进入系统保存对话框；桌面存档选择通过受控的原生文件选择回调，网页保留文件上传。渲染进程关闭 Node 集成，开启上下文隔离和 sandbox；不得暴露通用文件读写或任意脚本执行接口。窗口仅允许自己的服务页面，外部导航和新窗口需拒绝或由明确受控的行为处理。

`ASSET_ROOT` 指向程序资源，`ROOT` 指向可写数据根。源码网页版二者均为工程目录；桌面版与 SEA CLI 默认数据根为 `%LOCALAPPDATA%/BloodstainedCollectionCompanion`（可用 `BLOODSTAINED_APP_HOME` 覆盖）。默认配置、网页和英文目录从资源根读取；用户配置、导入副本、本地游戏目录、名称覆盖和位置扩展从数据根读取。Electron 的用户状态和缓存位于数据根的 `desktop/`。桌面开发模式同样使用此数据根。升级EXE不覆盖用户配置和副本。

可选 SEA CLI 保留浏览器服务、诊断和批量扫描功能。它的资源释放到数据根 `app/版本-payloadHash/` 缓存；打包入口验证内嵌路径、大小和 SHA-256，已有缓存也需验证后才加载现有 ESM CLI。桌面和 CLI 使用不同发行文件名，不能将桌面窗口入口当作 CLI 调用。构建命令、输出与发布边界见 [BUILDING.md](BUILDING.md)。

`snapshot.entries` 每项保留稳定的 `id`、显示名、类别、当前数量、收藏状态、证据、范围与`locations`。`nativeCompletionVerified=false`时，不应把`summary.percent`展示为原生收藏率。第三方客户端应忽略未知字段，并显示`warnings`。

## 添加中文目录或获取位置

覆盖文件`entries`使用游戏内部ID。不要用译名作为主键。`locations`可包含：

```json
{
  "kind": "enemy-drop|chest|quest|craft|shop|unknown",
  "enemyId": "稳定的内部敌人ID",
  "area": "区域显示名",
  "roomId": "游戏内部房间ID",
  "position": {"x": 0, "y": 0, "z": 0},
  "notes": "获取条件与来源"
}
```

必须注明坐标系和数据版本。游戏世界坐标、房间局部坐标、地图像素不是同一坐标系；校准前不要将提示坐标直接用于地图绘制。随机模式的位置可能被修改，应提供模式匹配的数据或显示未知。

## 后续游戏内界面

建议将游戏内桥接作为独立、可选模块：

1. 先验证Steam游戏版本/UE4版本及所选注入框架的兼容性；本项目未安装或依赖UE4SS。
2. 游戏内桥接提供物品获得、存档加载和房间切换事件；尽量通过对象API获取数据，不写死进程内存地址。
3. 在游戏线程收集快照，通过经过校验的IPC传递给新的provider。桥接断开时显示数据过期，不能回退成全未收集。
4. 浮窗只消费收藏层输出。内嵌UI与桌面伴随界面共享数据，不共享危险的文件/内存写入能力。
5. 地图模块消费稳定物品ID→获取条件→房间坐标映射。要区分敌人掉落、一次性宝箱、合成、商店和任务奖励。

这些是接口设计，第一版没有注入器、热键浮窗或游戏内地图Hook，不能声称已经实现。

## 本地物品表与原生统计验证

安装定位和资源提取通过独立流程完成，避免在配置或文档中绑定开发者盘符。Windows 默认从 Steam 注册信息找到客户端，再检查 `libraryfolders.vdf` 中的库和 `appmanifest_692850.acf`。配置 `gameDirectory` 为 `null` 时使用自动定位；显式路径优先，配置相对路径以数据根为基准。存档默认从当前用户的 `%LOCALAPPDATA%` 解析。

`node src/cli.mjs setup` 负责定位及生成目录；`setup --game-dir` 允许用户选择自己的安装，并在成功后将路径保存到本机配置。首次 `serve` / `scan` 缺少本地目录时会尝试同一导入流程，失败后保留诊断并继续使用开源目录。`node src/cli.mjs doctor` 只读输出运行环境、配置、安装定位、存档和目录状态；不应在诊断期间提取或写入资源。提取入口仍兼容直接运行 `scripts/extract-game-catalog.mjs`，无参使用自动定位，有参使用玩家指定路径。

`scripts/extract-game-catalog.mjs`已支持只读提取本机游戏PAK v8/zlib的`PB_DT_ItemMaster`及中英字符串表，生成`data/local-game/catalog.json`。读取`NotCountAsCompleteness`、`NotListedInArchive`、`IsDLC`原始布尔字段，保留源PAK路径、大小、修改时间和资源校验值；记录`nativeFlagsVerified=true`。服务优先加载该目录，缺少文件时回退开源目录。

物品表标志通过解析验证，与游戏显示百分比的公式验证分开。当前`nativeCompletionVerified=false`。下一步需按角色/模式、DLC、原生类别聚合与历史获得语义分别对照游戏装备/碎片等分母，再允许正式原生统计模式。不能仅因字段解析成功就将总目录比例称为游戏原生收藏率。

## 解析器约束

当前支持UE4 GVAS v2、Bloodstained XOR序列`byte[i] XOR ((i+0x3a)%0xff)`以及本机UE4 4.22.3存档。所有长度、计数、层数与读取范围均设边界；异常时停止当前解析。未知目录ID保留为诊断条目，不删除历史证据。升级解析器时使用合成fixture测试关键语义，并可运行本机存档只读集成测试；私人存档不提交进工程。
