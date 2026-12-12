# 赤痕：夜之仪式 · 收藏助手

一个只读、离线运行的存档收藏查看器。**v0.3.0 双击 EXE 即打开独立软件窗口**，保留原有中文界面、筛选、存档导入和导出功能。程序自带 Electron 运行环境，无需另装 Node.js、npm、系统浏览器或 WebView2。有兼容的主线存档即可查看缺少的物品、装备和碎片，无需安装游戏或向游戏目录放入 DLL / PAK。

支持 **Windows 10 / 11 x64**。界面为中文；没有游戏时使用内置的 **938 条开源英文目录**。兼容的本机 Steam 游戏可提供中文物品名和原生计数字段；开发时验证的物品表含 946 条物品数据、938 个中文名称。游戏内浮窗、内存读取和地图标记尚未实现。

## 下载与启动：推荐 EXE

从 **[最新 Release](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest)** 下载：

- **[BloodstainedCollectionCompanion-win-x64.exe](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest/download/BloodstainedCollectionCompanion-win-x64.exe)**：单文件便携桌面程序，直接运行。
- **[BloodstainedCollectionCompanion-win-x64.zip](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest/download/BloodstainedCollectionCompanion-win-x64.zip)**：包含相同 EXE、说明和完整第三方许可，先解压再运行。
- **[SHA256SUMS.txt](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest/download/SHA256SUMS.txt)**：校验清单。运行 `Get-FileHash .\BloodstainedCollectionCompanion-win-x64.exe -Algorithm SHA256`，与清单中对应值比较。

仓库的 **Code → Download ZIP** 和 Release 中的 **Source code** 是源码包；普通使用请选择 EXE 或发行 ZIP。

升级前请退出旧版。若仍在使用 v0.2.x 的浏览器版，在其启动窗口按 **Ctrl+C** 停止服务。

1. 双击 **`BloodstainedCollectionCompanion-win-x64.exe`**，直接进入独立软件窗口，无需打开浏览器或输入本地网址。首次启动需要短暂准备内嵌运行文件。
2. 点击 **“打开存档文件”**，选择主线 `.sav`。文件可以保留任意备份名称；程序通过内容验证真实的 `Story_Slot` 主线结构，单文件上限 **32 MB**。经典模式、系统配置及不兼容或损坏的文件会被拒绝。
3. 查看“未收集”，按类别、中英文名称或物品 ID 搜索，也可切换已收集、待确认或全部。DLC 默认隐藏。
4. 用 **JSON / CSV** 导出完整目录和状态列，在系统保存对话框中选择位置；导出不受页面当前筛选影响。
5. 关闭软件窗口即停止内部服务并退出。程序运行期间再次双击 EXE，会显示已有窗口。

程序仅读取所选原文件，将验证后的副本保存在本机数据目录，**不改写游戏存档、不上传到外网**。重复打开同一槽位会更新工具自己的副本；游戏保存后，请再次打开文件更新该副本。

本机有游戏存档时，可将“存档来源”切换为 **“自动读取游戏存档”**；此来源在游戏落盘后自动刷新。`Story_Slot0` 对应游戏第一个主线槽位，`Story_Slot1` 对应第二个。没有本机主线存档时，启动会恢复已有导入副本。尚未保存到磁盘的拾取变化不会立即显示。

程序目前未做代码签名，Windows 可能显示发布者或信誉提示。请从本仓库 Release 获取并核对校验值。Windows ARM、32 位 Windows、macOS 和 Linux 不属于当前 EXE 支持范围。

## 中文目录与本机游戏

没有游戏时仍可解析兼容存档，界面保持中文，物品名使用内置英文目录。原生计数候选字段需要本机游戏物品表。

启动默认自动检测 Steam 安装位置、各盘游戏库和本游戏安装记录，再从你自己的游戏生成中文目录。游戏装在其他盘或自建 Steam 库也可被发现；失败时保留诊断并继续使用英文目录。生成的游戏数据仅保存在本机，不随公开仓库或 EXE 分发。

自动定位失败或使用非 Steam 安装时，在 Steam 库中右键游戏 → **管理 → 浏览本地文件**，复制安装根目录；其他商店从启动器查找。将该路径填入下文数据目录内 `config.json` 的 `gameDirectory` 字段，然后重新启动软件。应选择包含 `BloodstainedRotN` 子目录的目录，JSON 中的反斜杠需写成 `\\`，也可使用 `/`。

游戏更新后重新启动软件，会检查本机 PAK 文件是否变化并重新准备目录。需要强制重建时，可使用下文独立 CLI 的 `setup`；它与桌面版共用用户数据根。源码 `setup` 作用于源码工程目录。命令行 `doctor` 可输出只读诊断。

导入器只读原版 PAK 索引、物品表和字符串表，不修改游戏；当前支持已验证的 UE4.22 / 未加密 PAK v8 / zlib 格式，不合并第三方 mods 重写的物品表。格式不兼容时停止提取并回退英文目录。Steam 与 Epic 可能共用默认存档目录，本工具不能仅凭槽位判断它来自哪个商店，请核对角色内容。

## 数据目录与配置

EXE 的用户数据位于：

```text
%LOCALAPPDATA%\BloodstainedCollectionCompanion\
├── config.json           可选用户配置
├── data\local\imports\   导入存档副本，同槽位更新
├── data\local-game\      本机生成的中文目录和原始计数标志
└── desktop\             桌面运行环境的本机状态与缓存
```

移动或升级 EXE 不会覆盖用户配置和导入副本。便携 EXE 自动管理临时运行文件，用户无需拆分或搬运运行库；首次启动不需要下载组件。可用 **`BLOODSTAINED_APP_HOME`** 环境变量为桌面程序指定另一数据根。源码网页版的数据根仍为工程目录；旧版 SEA CLI 创建的 `app/` 资源缓存可继续存在。

默认游戏存档目录为 `%LOCALAPPDATA%\BloodstainedRotN\Saved\SaveGames`。无需创建配置文件即可使用；要修改设置，在数据根创建 `config.json`，只填写要覆盖的字段，然后重启：

```json
{
  "slot": "Story_Slot1",
  "gameDirectory": null,
  "autoImport": true
}
```

| 字段 | 用途 |
| --- | --- |
| `saveDirectory` | 自动来源的存档目录；支持 `%LOCALAPPDATA%` 等环境变量 |
| `slot` | 初始槽位；不存在时选择最近修改的主线槽位 |
| `port` | 源码网页 / CLI 服务端口，默认 18766；桌面窗口由程序管理内部服务 |
| `pollIntervalMs` | 自动来源轮询时间，默认 1500 ms，最短 300 ms |
| `gameDirectory` | 游戏根目录；默认 `null` 自动检测 Steam |
| `autoImport` | 默认 `true` 自动准备中文目录；设为 `false` 后仍可手动 `setup` |
| `catalogOverrides` | 可选名称、说明、范围覆盖文件 |
| `locationData` | 可选获取位置提示文件 |

**EXE 相对配置路径以数据根为基准；源码模式以工程根为基准。** 名称覆盖和位置扩展示例在源码 `data/` 中，使用前复制为自己的文件并核对；默认不加载示例位置，不生成虚构地图坐标。

游戏定位优先级为 **`--game-dir` → `BLOODSTAINED_GAME_DIR` → `config.json` → Steam 自动检测**。本机提取的游戏资源和私人存档不得作为开源素材分发。

### 可选命令行版本

日常使用直接运行桌面 EXE。开发者还可构建独立的 SEA 命令行程序 **`BloodstainedCollectionCompanion-cli-win-x64.exe`**，用于批量扫描、诊断和提取。它与桌面 EXE 是两个入口，构建方式见 [docs/BUILDING.md](docs/BUILDING.md)。在 CLI 文件所在目录打开 PowerShell：

```powershell
.\BloodstainedCollectionCompanion-cli-win-x64.exe help
.\BloodstainedCollectionCompanion-cli-win-x64.exe doctor
.\BloodstainedCollectionCompanion-cli-win-x64.exe serve --port 18767 --slot Story_Slot1
.\BloodstainedCollectionCompanion-cli-win-x64.exe slots
.\BloodstainedCollectionCompanion-cli-win-x64.exe scan --slot Story_Slot0 --format json
.\BloodstainedCollectionCompanion-cli-win-x64.exe scan --slot Story_Slot0 --format csv --out .\collection.csv
.\BloodstainedCollectionCompanion-cli-win-x64.exe setup
```

CLI 无参数运行相当于 `serve`，提供浏览器界面；启动窗口按 **Ctrl+C** 退出。`doctor` 只读检查环境、配置、游戏定位和存档，不提取资源。`slots` 和 `scan` 默认读取游戏存档目录；检查导入副本时可显式指定：

```powershell
$importDir = Join-Path $env:LOCALAPPDATA 'BloodstainedCollectionCompanion\data\local\imports'
.\BloodstainedCollectionCompanion-cli-win-x64.exe scan --save-dir "$importDir" --slot Story_Slot0 --format csv --out .\imported-collection.csv
```

若使用自定义数据根，请调整 `$importDir`。命令行导出不会覆盖已有文件，不允许写入当前存档目录或使用 `.sav` 扩展名。

## 如何理解收藏结果

**工具目录比例不等于已验证的游戏原生收藏率。** 本机目录使用 `NotCountAsCompleteness` 筛选计数候选，保留 `NotListedInArchive` 图鉴标志，合并 `IsDLC` 与开源项目可核实的 DLC 信息。有本机字段时默认显示“游戏计数候选”；只有内置目录时显示“全部目录”。

开发时验证的游戏表共 946 行，其中 706 行标记为计数候选（581 条非碎片、125 条碎片）。这不是所有版本、角色和 DLC 的统一分母；类别聚合与历史记录仍需对照。工程保持 `nativeCompletionVerified=false`，不能据工具总比例判断成就是否应触发。

- **已收集**：有库存、历史获得或碎片记录支持；当前数量为零也可能曾获得。
- **未收集**：存档缺少对应获得证据；不表示每一项都是当前角色或 DLC 必需品。
- **待确认**：图鉴揭示、特殊角色或其他证据不足的记录，不静默算作已收集。
- **持有数量**和**曾获得**分别呈现；合成、出售或消耗后不能只凭数量判断。
- 历史记录、碎片持有与图鉴揭示采用各自的结构解析和证据规则，详情与导出保留证据。
- 优先适用于 Miriam 正常主线存档；其他角色、随机模式或编辑过的存档可能缺少正常收集语义，会保留警告。
- 本机目录优先显示游戏中文名，保留英文名与内部 ID。跨版本名称变化不影响内部 ID 匹配，UE4 FName 大小写差异已处理。

来源与可信范围见 [data/SOURCES.md](data/SOURCES.md)，第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 常见问题

- **没有游戏或自动存档**：点击“打开存档文件”选择主线 `.sav`；无需配置游戏路径。
- **导入后没有刷新**：正在查看本机副本，游戏保存后要重新打开文件；只有自动来源监听游戏目录变化。
- **解析报错**：工具保留最近成功快照并显示错误，不修复或修改原件；新存档格式需要更新解析器。
- **没有中文物品名**：界面中文与物品名称不同；检查本机游戏定位和 `gameDirectory` 配置，需要详细诊断时使用源码或 CLI 的 `doctor` / `setup`。
- **双击后未出现新窗口**：先检查已有助手窗口；重复启动会聚焦已有窗口。
- **旧版浏览器界面仍在运行**：在旧版启动窗口按 **Ctrl+C**，再运行新版桌面 EXE。
- **游戏更新后目录异常**：运行 `setup` 后重启；勿将旧目录比例当作新版本游戏统计。
- **卸载**：停止程序并删除 EXE；要清除配置、副本和缓存时，再删除上述专属数据目录。游戏目录没有本工具的安装文件。

桌面窗口中的内部服务只监听 `127.0.0.1`，拒绝外部网页来源的 API 请求。普通运行不连接外网、不上传存档。原存档以只读方式打开；写入发生在工具自己的副本、配置、生成目录、缓存，以及用户选择的导出文件中。

## 从源码运行

开发者可使用 **[Node.js 22+](https://nodejs.org/)**：

```powershell
git clone https://github.com/frost-jrs/bloodstained-collection-companion.git
cd bloodstained-collection-companion
node src/cli.mjs serve --open true
```

也可双击源码包的 **`start.cmd`**，或运行 `npm start`。上述命令启动源码网页版，业务代码无需安装 npm 依赖。启动脚本从 PATH 查找 Node，也支持便携版 `runtime/node/node.exe`。源码网页版中的配置、`data/local/imports/` 与 `data/local-game/` 均位于工程根。

开发桌面窗口或构建发行包时，使用 **Node.js 24.x LTS**（至少满足 Electron 开发依赖要求的 Node.js 22.12），然后安装锁定依赖：

```powershell
npm ci
npm run desktop
```

首次安装开发依赖会下载 Electron；最终用户运行发行 EXE 无需这些开发工具。桌面开发模式同样使用用户数据目录，可用 `BLOODSTAINED_APP_HOME` 隔离。

```powershell
node src/cli.mjs help
node src/cli.mjs doctor
node src/cli.mjs setup
node src/cli.mjs scan --slot Story_Slot0 --format json
npm test
```

手动指定游戏目录时同样用 `Read-Host` 获取路径，然后运行 `node src/cli.mjs setup --game-dir "$gameDir"`。构建独立 EXE、离线构建与发布校验见 **[docs/BUILDING.md](docs/BUILDING.md)**。

## 开发与扩展

```text
src/gvas.mjs              GVAS 与混淆格式解析、边界校验
src/bloodstained-save.mjs 库存、碎片与历史获得解析
src/catalog.mjs           本机中文目录、内置目录与扩展数据
src/collection.mjs        证据合并、收藏状态与统计
src/file-provider.mjs     文件数据源与读取一致性检查
src/imported-saves.mjs    验证存档、保存本机副本
src/tracker.mjs           来源切换、自动刷新与快照
src/server.mjs            本地 HTTP、SSE、导入与导出
web/                      桌面与浏览器共用的中文界面
desktop/                  Electron 窗口、生命周期与系统保存
scripts/build-desktop.mjs Windows 桌面构建与发行包
scripts/build-exe.mjs     可选 Windows SEA CLI 构建
scripts/sea-bootstrap.cjs 可选 CLI 的资源校验与 ESM 启动
tests/                    解析、收藏语义、接口与打包测试
```

收藏层与数据来源分离，后续游戏内桥接 provider 可继续复用收藏判断与网页 API。建议先验证原生类别分母和模式 / DLC 规则，再补充位置数据库，最后接入游戏内桥接、浮窗与地图标记。接口与约束见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；这些后续功能当前尚未实现。

本项目代码采用 MIT 许可。游戏及商标归原权利人所有，发行包不包含游戏 PAK、贴图或私人存档。
