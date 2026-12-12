# 赤痕：夜之仪式 · 收藏助手

一个只读、离线运行的存档收藏查看器。当前版本 **0.1.1** 使用 Node.js 22+ 和浏览器，不需要 npm 包、Python、管理员权限，也不需要将 DLL 或 PAK 放入游戏目录。支持从玩家自己的游戏生成中文目录和原生计数字段；开发时验证的版本含 **946 条物品数据、938 个游戏中文名称**。

第一版是与游戏并行运行的本地工具：解析存档中的物品、装备和碎片证据，列出缺失项，游戏保存后自动刷新。游戏内浮窗、内存读取和地图标记尚未实现。

## 快速启动

适用于 Windows；需要安装 **[Node.js 22+](https://nodejs.org/)**、游戏，以及至少一个主线存档。工程可以放在任意目录，无需 `npm install`、修改源码或填写开发者的安装路径。

```powershell
git clone https://github.com/frost-jrs/bloodstained-collection-companion.git
cd bloodstained-collection-companion
```

没有安装 Git 时，也可以在 GitHub 仓库页面选择 **Code → Download ZIP**，解压后启动。

1. 在克隆或解压后的目录双击 **`start.cmd`**。
2. 服务启动后会自动打开浏览器，地址为 **http://127.0.0.1:18766**。
3. 选择要查看的主线槽位。`Story_Slot0` 对应游戏中的第一个存档槽位，`Story_Slot1` 对应第二个。
4. 默认范围为“游戏计数候选”，查看“缺失”，按类别或中英文名称、内部 ID 搜索；可以切换为已获得、证据不足或全部。DLC 默认隐藏，可自行勾选；要查看隐藏、派生技能等完整数据，切换到“全部目录”。
5. 游戏中保存后，工具通常在数秒内读取新存档。游戏未落盘的拾取变化不会立即显示。
6. 使用页面导出按钮保存 JSON 或 CSV。导出完整目录（包含状态列），不受页面当前筛选影响。关闭浏览器不会停止服务；在启动窗口按 **Ctrl+C** 退出。重复启动会打开已有服务。

首次启动会自动查找 Windows 上 Steam 的安装位置、各个游戏库和本游戏的安装记录，然后从你自己的游戏生成中文名称及计数标志。游戏装在其他盘或自建 Steam 库也可以被发现。生成数据保存在工程的 `data/local-game/` 中；不会上传，也不随公开仓库分发。未找到游戏或导入失败时，工具仍可使用仓库自带的开源英文目录，诊断信息会说明原因；此时无法提供本地游戏的中文名和原生计数候选标志。

工程已在 Node.js 24 上验证。启动脚本从 PATH 查找 Node.js；安装后若仍提示找不到 `node`，重新打开终端或启动窗口。也可将自行下载的 Windows 便携版 Node 放在工程的 `runtime/node/node.exe`。当前自动定位针对 Windows 和 Steam；其他平台或商店可按下方说明手动选择目录，资源与存档格式仍须兼容。

### 命令行

在工程目录打开 PowerShell：

```powershell
node src/cli.mjs slots
node src/cli.mjs serve
node src/cli.mjs doctor
node src/cli.mjs setup
node src/cli.mjs serve --port 18767 --slot Story_Slot1
node src/cli.mjs scan --slot Story_Slot0 --format json
node src/cli.mjs scan --slot Story_Slot0 --format csv --out .\collection.csv
node --test
```

`npm start` 也可以启动本地服务。`doctor` 只检查并显示 Node、配置、Steam 游戏定位、存档和本地目录状态，不提取资源。`setup` 自动查找游戏并生成或重新生成目录；日常使用只需启动服务。首次 `serve` 或 `scan` 也会在缺少本地目录时尝试自动生成。

导出命令不覆盖已有文件；改用新的文件名即可。不允许导出到存档目录或以 `.sav` 为扩展名。

## 存档与配置

默认存档位置：

```text
%LOCALAPPDATA%\BloodstainedRotN\Saved\SaveGames
```

默认无需创建配置文件。`gameDirectory` 为 `null` 时自动检测 Steam 安装；默认存档位置由当前 Windows 用户的 `%LOCALAPPDATA%` 决定。首次导入目录时只读取选定的游戏资源；日常刷新只读取存档和已生成目录。Steam 与 Epic 版本可能共用上述存档目录，本工具不能仅凭槽位文件判断它来自哪个商店。切换商店或备份存档时请确认槽位内容。

要更改配置，将 `config.example.json` 复制为 `config.json` 后编辑，再重启服务。字段说明：

| 字段 | 用途 |
| --- | --- |
| `saveDirectory` | 存档目录，支持 `%LOCALAPPDATA%` 等环境变量；相对路径以工程目录为基准 |
| `slot` | 启动时选择的槽位，例如 `Story_Slot0`；不存在时选择最近修改的主线槽位 |
| `port` | 本地服务端口，默认 18766 |
| `pollIntervalMs` | 轮询时间，默认 1500 ms，最短 300 ms |
| `gameDirectory` | 游戏目录；默认 `null` 自动检测 Steam，也可指定自己的目录；相对路径以工程目录为基准 |
| `autoImport` | 默认 `true`：首次启动自动导入，检测到原版 PAK 大小/修改时间变化时重新生成；设为 `false` 可关闭自动导入，保留手动 `setup` |
| `catalogOverrides` | 可选中文名、说明、范围覆盖文件，相对于工程目录 |
| `locationData` | 可选获取位置提示文件，相对于工程目录 |

示例：

```json
{
  "slot": "Story_Slot1",
  "catalogOverrides": "data/catalog-overrides.example.json",
  "locationData": "data/locations.example.json"
}
```

示例文件中的覆盖名和位置提示只是演示；默认显示本地游戏中文资源的名称。正式补充数据时复制成自己的文件、核对游戏译名，保持内部 `id` 不变。默认不加载示例位置，不会生成虚构的地图坐标。

游戏路径的优先级为 **`--game-dir` 参数 → `BLOODSTAINED_GAME_DIR` 环境变量 → `config.json` → Steam 自动检测**。配置文件中的相对路径按工程目录解释，移动工程或从其他目录运行时无需修改源码。

### 自动定位失败或游戏更新

先查看诊断，再尝试自动生成目录；游戏更新后也可运行 `setup` 重新导入：

```powershell
node src/cli.mjs doctor
node src/cli.mjs setup
```

如果使用非 Steam 安装、移动过游戏、或自动定位失败，可以手动选择游戏目录。Steam 用户在库中右键游戏 → **管理 → 浏览本地文件**，复制打开的目录地址；其他商店用户从相应启动器找到安装根目录。在工程目录运行下面的 PowerShell 命令，按提示粘贴你的目录：

```powershell
$gameDir = Read-Host '粘贴游戏安装目录（从 Steam 的“管理 → 浏览本地文件”获取）'
node src/cli.mjs setup --game-dir "$gameDir"
```

应选择包含 `BloodstainedRotN` 子目录的游戏安装根目录。显式指定路径的 `setup` 成功后会将其保存到本机 `config.json`，以后启动无需重复输入；游戏迁移后重新运行即可。已有配置的其他字段会保留。高级用法仍兼容 `node scripts/extract-game-catalog.mjs`：不带参数时自动定位，也可以将自己的游戏目录作为第一个参数。

导入器只读扫描原版 PAK 索引、提取物品表和字符串表，不读取或改写存档。完成后重启收藏助手。当前支持已经验证的 UE4.22 / 未加密 PAK v8 / zlib 格式；格式不兼容时会报错，不会尝试修改游戏。它不合并第三方 mods 目录中重写的物品表。

本机生成数据位于 `data/local-game/`，已从版本控制排除。迁移到另一台电脑时，直接克隆并启动，由新电脑从自己的游戏生成目录；如果没有兼容的游戏安装，仍可使用 938 条开源英文目录读取兼容存档。不要把提取出的游戏资源当作开源素材分发。

## 如何理解收藏结果

**筛选后的目录比例仍不等于已经验证的游戏原生收藏率。** 本机目录直接来自当前游戏的 `PB_DT_ItemMaster`，使用 `NotCountAsCompleteness` 区分计数候选，使用 `NotListedInArchive` 保留图鉴显示标志；DLC 判断合并 `IsDLC` 与开源项目可核实的补充信息。

开发时验证的物品表共946行，其中706行标记计数候选（581条非碎片、125条碎片）。这些是该版本本地表的计数，不是所有玩家的统一分母；角色、DLC、游戏自身类别聚合与历史记录仍需对照。工具保留 `nativeCompletionVerified=false`，不据工具总百分比判断成就是否应触发。

- **已获得**：存档中存在支持曾获得的库存/碎片记录。当前数量为零时也可能已获得。
- **缺失**：当前受支持存档中没有对应获得证据，表示该目录候选尚未确认收集；不代表每条都是当前角色或当前 DLC 可获得的必需品。
- **证据不足**：存在图鉴揭示、特殊角色、或无法可靠判断的记录。不会将其静默计入已获得。
- **持有数量**与**曾获得**分别呈现。合成、出售、消耗后不能只用数量判断。
- 普通物品的历史记录、碎片记录、图鉴揭示不采用统一字符串搜索。具体证据会随条目一起导出，便于复核。
- 优先适用于 Miriam 的正常主线存档。其他角色、随机模式、经过编辑器修改的存档可能缺少正常收集语义，界面会保留警告。
- 本机目录优先显示游戏中文名和说明，并保留英文名称与内部 ID。缺少本地导入数据时使用开源英文目录。跨版本名称变化不影响内部 ID 的证据匹配；UE4 FName 大小写差异已处理。

完整来源和可信范围见 [data/SOURCES.md](data/SOURCES.md)，第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 运行与故障处理

- **没有存档**：在游戏中实际保存一次；本工具只列出 `Story_Slot*.sav`，不会把经典模式、系统配置当主线角色。
- **没有立即刷新**：先在游戏保存，再点击手动刷新。服务按落盘文件的修改时间/大小检测，并在读取中发生替换时重试。
- **解析报错**：保留最近成功的数据并显示错误/过期提示，不会修改或修复原存档。新版本格式变化时应先更新解析器。
- **端口占用**：检查是否已有启动窗口；打开现有地址，或在 PowerShell 中运行 `node src/cli.mjs serve --port 18767`。
- **脚本无法运行**：双击 `start.cmd`；它只为当前 PowerShell 进程设置执行方式，不改系统永久执行策略。
- **Node 不可用**：执行 `node --version`，需要 22 以上。工程无 npm 依赖；不需要运行 `npm install`。
- **没有中文名或找不到游戏**：运行 `node src/cli.mjs doctor` 查看定位结果，再运行 `node src/cli.mjs setup`；仍无法定位时，按上方提示手动选择自己的游戏目录。
- **游戏更新或名称/范围异常**：重新运行上面的本地目录导入命令，再重启服务。新增版本未被验证时保留旧目录，勿将旧目录百分比作为新版本游戏统计。
- **关闭工具**：在启动窗口按 Ctrl+C。删除工程即可移除工具，无游戏目录文件需要卸载。

服务只监听 `127.0.0.1`，拒绝其他网页来源的 API 请求；不上传存档、不访问外网。所有存档通过只读句柄打开，工具不提供修改存档 API。

## 开发与扩展

```text
src/gvas.mjs              UE4 GVAS与混淆格式解析，带边界校验
src/bloodstained-save.mjs 游戏专用库存、碎片、历史证据解析
src/catalog.mjs           本机中文目录优先、开源目录回退、覆盖与位置导入
src/collection.mjs        证据合并、状态判定、统计
src/file-provider.mjs     文件存档数据源与一致性检查
src/tracker.mjs           自动刷新与上次成功快照
src/server.mjs            本地HTTP、SSE事件、JSON/CSV导出
src/cli.mjs               命令行入口
web/                      浏览器界面
scripts/extract-game-catalog.mjs  零第三方依赖的本地PAK/UAsset目录导入
data/                     开源离线目录、固定源数据、扩展数据示例
data/local-game/           本机生成中文目录与原始标志（不提交/分发）
tests/                    解析、收藏语义与接口测试
docs/ARCHITECTURE.md       扩展接口和后续版本设计
```

后续开发推荐顺序：先对照游戏界面验证各类别原生统计和模式/DLC规则，再实现获取位置数据库，最后接入 UE4 游戏内桥接与浮窗。业务层不依赖文件来源，`FileSaveProvider` 可以替换为接收游戏内桥接数据的 provider；网页 API 与收藏逻辑可继续使用。

本项目代码 MIT。游戏及商标归原权利人所有，工程不分发游戏 PAK、贴图或存档。
