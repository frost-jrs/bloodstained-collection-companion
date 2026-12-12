# 构建 Windows 桌面程序

日常使用请下载 [Release](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest) 的桌面 EXE。本页供开发者复现构建。最终程序面向 **Windows 10 / 11 x64**，自带 Chromium 与 Node.js，双击直接打开软件窗口，不要求目标电脑安装 Node.js、浏览器或 WebView2，也不需要首次启动联网下载组件。

## 构建环境

- Windows x64。
- 建议 **Node.js 24.x LTS**；本机验证环境为 **24.24.0**。桌面开发依赖要求至少 Node.js 22.12。仅运行源码网页版仍支持 Node.js 22+。
- npm，用于安装锁定的开发依赖；主要工具为 **Electron 45.7.0**、**electron-builder 26.18.0**。确切依赖及完整性校验见 `package-lock.json`。

在工程根执行：

```powershell
npm ci
npm test
npm run desktop
```

`npm run desktop` 直接启动桌面开发模式，加载项目现有 `web/` 界面。关闭窗口即停止内部服务。开发模式也使用用户数据目录，可通过 `BLOODSTAINED_APP_HOME` 指定临时目录，避免影响日常使用的数据。

生成并验证发行包：

```powershell
npm run build:exe
npm run test:exe
```

安装依赖及首次打包会下载 Electron 与打包工具。这些下载仅属于构建环境；发行 EXE 已包含运行组件。离线构建需要事先准备相同版本的依赖、Electron 发行包和打包工具缓存。

## 桌面构建与运行结构

桌面主进程管理单实例锁、窗口与内部服务生命周期：

1. 启动现有收藏服务，监听本机回环地址，由程序分配内部端口。
2. 将同一份 `web/` 界面加载到 Electron 窗口，不调用系统浏览器。
3. 桌面存档选择使用系统打开对话框，主进程将可信原路径映射给 provider；网页上传只导入副本。预览支持自动备份后直接保存原档；JSON / CSV 报告与另存 `.sav` 副本仍使用系统保存对话框。
4. 再次启动时聚焦已有窗口；窗口关闭时关闭服务并退出。

窗口渲染进程不直接获得 Node.js 能力。主进程负责有限的桌面功能，收藏解析、目录加载和状态合并继续由 `src/` 实现；不会另写一套桌面收藏算法。

打包采用明确的资源范围：业务源码、桌面入口、共用网页、默认配置、内置英文目录、游戏目录提取脚本和完整许可。**不包含**个人存档、本机 `config.json`、私人收藏导出、`data/local-game/` 游戏提取数据、凭证或任意未追踪文件。

`ASSET_ROOT` 指向发行包中的程序资源，`ROOT` 默认指向 `%LOCALAPPDATA%\BloodstainedCollectionCompanion`。配置、导入存档副本、本机游戏目录和 `desktop/` 状态保存在数据根。`BLOODSTAINED_APP_HOME` 可指定其他数据根，也用于隔离验证。源码网页版的资源根和数据根均为工程根。

## 输出与许可

```text
dist/
├── BloodstainedCollectionCompanion-win-x64.exe
├── BloodstainedCollectionCompanion-win-x64.zip
└── SHA256SUMS.txt

build/desktop-output/win-unpacked/   开发检查用完整解包目录
```

EXE 为单文件便携发行包，启动时自动释放临时运行文件；用户无需单独安装 DLL。ZIP 包含相同 EXE、README、项目 MIT 许可、目录数据来源许可和以下完整 Electron 发行许可：

- `licenses/Electron-LICENSE.txt`
- `licenses/LICENSES.chromium.html`

Electron 的 Chromium、Node.js 及其他组件许可由该版本的发行许可共同覆盖。应保留完整原文，不要用简短摘要替换。见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。

`build/desktop-output/win-unpacked/` 用于开发检查，不作为用户使用单文件 EXE 的前置条件。如果单独分发该目录，必须保留整个目录及其资源、DLL 和许可，不能只复制其中的主 EXE。`build/`、`dist/` 和本机数据不提交到源码仓库。

## 可选 SEA 命令行程序

保留旧版单文件 CLI 构建，用于无窗口扫描、诊断、提取及浏览器服务。它不属于默认桌面 Release 的三个附件：

```powershell
npm run build:cli
npm run test:cli
```

此构建要求 **Node.js 24.8 或更高的 24.x LTS**（验证版本为 24.24.0），使用当前 Node 运行时和 **postject 1.0.0-alpha.6** 生成 SEA。不要用不同 Node 版本分别生成 blob 和注入。

输出位于 `dist/cli/`：

```text
BloodstainedCollectionCompanion-cli-win-x64.exe
BloodstainedCollectionCompanion-cli-win-x64.zip
SHA256SUMS.txt
```

SEA 构建检查 Node PE 的普通和延迟导入，确认只依赖支持的 Windows 系统 DLL；按白名单压缩资源并计算每文件 SHA-256，去除复制运行时的失效原签名，再注入 SEA blob。启动器校验资源路径、大小边界及 SHA-256，释放至数据根的 `app/版本-payloadHash/` 缓存后加载现有 ESM CLI。缓存复用也需要通过校验。

CLI 发行包必须包含所用 Node **对应版本的完整 LICENSE**，包括其捆绑组件许可。构建默认从 Node 官方仓库读取并缓存到 `build/Node-<版本>-LICENSE.txt`。离线时可指定已准备好的完整许可：

```powershell
$nodeLicense = Read-Host '粘贴当前 Node 版本完整 LICENSE 文件的路径'
$env:BLOODSTAINED_NODE_LICENSE = $nodeLicense
npm run build:cli
npm run test:cli
```

`BLOODSTAINED_NODE_LICENSE` 只影响 SEA CLI 构建。CLI EXE 内嵌 `licenses/Node-LICENSE.txt`，CLI ZIP 也单独附带。源码网页版、桌面版和 CLI 共用解析器与收藏判断。

## 发布验证

发布桌面版本前应通过 `npm test`、`npm run build:exe` 与 `npm run test:exe`。打包验证使用隔离数据根，运行实际桌面程序，检查内置目录、存档导入、编辑预览、原档备份、修改副本下载、对合成游戏目录的直接保存，以及窗口和服务的退出行为；合成测试存档不进入发行包。存档写入测试需覆盖新增条目、数量边界、未修改字段、加扰/MD5、碎片关联、源档冲突、游戏进程保护、备份损坏与可信选择路径。实际游戏读档、使用与再次保存仍需按目标版本验证，不能以解析器回读通过替代实机兼容性。

### 隔离测试预览与真实存档

`npm run test:exe` 的 smoke 验证使用隔离目录与合成存档，创建隐藏的真实桌面窗口，标题仍带“测试预览”以便核验，测试结束自动关闭。第二次启动测试实例也不会显示合成窗口。其中的角色、等级和物品数量仅是测试数据，不能用于判断用户真实存档的内容。不要把测试实例留作用户日常入口；正常双击发行 EXE 会显示真实界面。

界面中的数据源目录与来源标记用于核对当前读取位置：默认游戏目录、自定义配置目录和导入副本应可区分。若配置路径解析后与默认游戏存档路径相同，仍归为默认来源。排查存档数据不符时，先核对窗口是否带测试预览标记、当前来源与实际文件路径，再核对每个槽位从原文件解析出的角色和等级；不要以同名槽位或角色昵称认定它们是同一份存档。

还需确认：

- 实际 EXE 直接显示原有界面；重复启动显示已有窗口，关闭窗口后内部服务停止。
- 没有游戏时使用内置目录，能够导入兼容主线存档、切换槽位和导出；原件与工具副本分离。
- 无效、过大和非主线文件被拒绝；网页上传不能沿用桌面曾选择的原路径。原路径映射只在桌面本次会话有效。
- `SHA256SUMS.txt` 与待上传文件一致，发行包没有测试存档、提取游戏资源及个人配置。
- 第三方完整许可随便携 EXE 资源及 ZIP 保留。

将 `dist/` 中桌面 EXE、ZIP 和 SHA-256 清单附加到对应 GitHub Release。GitHub 自动生成的 Source code 压缩包是源码，不是桌面发行 ZIP。保持发行文件名稳定，README 的 `releases/latest/download/...` 链接才能指向最新包。

发行程序目前未做 Authenticode 签名。当前只发布 Windows x64 版本，不能描述为支持全部系统和架构。普通运行只使用本机资源及回环服务，不上传存档。
