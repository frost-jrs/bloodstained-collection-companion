# 构建独立 Windows EXE

日常使用请下载 [Release](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest) 的 EXE；本页供开发者复现构建。最终程序只需 Windows 10 / 11 x64 和系统浏览器，不要求目标电脑安装 Node.js、npm 或 Visual C++ 运行库，也不需要首次启动联网下载组件。

## 构建环境

- Windows x64。
- **Node.js 24.8 或更高的 24.x LTS 版本**；已验证版本为 **24.24.0**。源码运行仍支持 Node.js 22+，SEA 构建要求更严格的版本。
- npm，用于安装固定开发依赖 **`postject@1.0.0-alpha.6`**。项目没有生产 npm 依赖，最终 EXE 不加载 npm 包。

在工程根执行：

```powershell
npm ci
npm test
npm run build:exe
npm run test:exe
```

构建脚本使用当前 `process.execPath` 对应的 Node 运行时生成 SEA blob，再复制该运行时为发行 EXE。先确认 `node --version` 为预期的 24.x 版本；不要混用不同版本生成 blob 和注入。

`npm run test:exe` 在独立数据根运行实际打包 EXE，验证内置目录、存档导入与本地服务；源码测试与 EXE 验证分别覆盖不同路径。

## 构建过程与包含范围

`scripts/build-exe.mjs` 执行：

1. 校验系统、架构及 Node 版本，读取项目版本。
2. 检查 Node Windows PE 的普通导入表及延迟导入表，确认仅依赖支持列表中的 Windows 系统 DLL。出现额外 DLL 即中止，避免生成要求用户另装 VC 运行库的包。
3. 按明确白名单收集全部 `src/*.mjs`、网页、默认配置、内置英文目录、游戏目录提取脚本和许可，生成每个文件 SHA-256 并压缩为内嵌 payload。
4. 用 Node SEA 生成 blob，去除复制运行时上已经失效的原签名信息，使用 `postject` 注入；发行程序目前未做 Authenticode 签名。
5. 执行实际 EXE 的 `help`，验证参数、内嵌入口及 ESM 加载；输出 EXE、ZIP 和 SHA-256 清单。

白名单**不包含**个人存档、本机 `config.json`、私人收藏导出、`data/local-game/` 游戏提取数据、凭证或任意未追踪文件。`node_modules` 不作为运行时目录分发；`postject` 只参与构建。

`scripts/sea-bootstrap.cjs` 启动时验证内嵌路径、大小边界与 SHA-256，释放资源至版本缓存，再通过文件加载器调用现有 ESM 入口。业务逻辑与源码版共用；已有缓存也会验证，升级不会覆盖用户配置和导入副本。

`ASSET_ROOT` 指向程序版本缓存，`ROOT` 默认指向 `%LOCALAPPDATA%\BloodstainedCollectionCompanion`。源码模式两者均为工程目录。`BLOODSTAINED_APP_HOME` 可为 EXE 指定其他数据根，也用于隔离验证数据。

## Node 许可与离线构建

发行包必须带所用 Node **对应版本的完整 LICENSE**，包括其捆绑组件许可。脚本默认从 Node 官方仓库读取该版本 LICENSE，并缓存到 `build/Node-<版本>-LICENSE.txt`；有缓存后可复用。

离线构建前准备相同 Node 版本的完整 LICENSE，并安装好锁定的开发依赖；然后运行：

```powershell
$nodeLicense = Read-Host '粘贴当前 Node 版本完整 LICENSE 文件的路径'
$env:BLOODSTAINED_NODE_LICENSE = $nodeLicense
npm test
npm run build:exe
npm run test:exe
```

`BLOODSTAINED_NODE_LICENSE` 仅影响构建。脚本检查许可完整性，不能用只有项目许可证的短文本代替 Node 完整 LICENSE。

最终包内嵌该许可，ZIP 另附 `licenses/Node-LICENSE.txt`。内置目录上游项目许可、项目 MIT 许可和 `THIRD_PARTY_NOTICES.md` 同样保留。

## 输出与发布

```text
dist/
├── BloodstainedCollectionCompanion-win-x64.exe
├── BloodstainedCollectionCompanion-win-x64.zip
└── SHA256SUMS.txt
```

ZIP 包含 EXE、README 和完整第三方许可。`build/` 保存临时文件、blob、许可缓存及隔离的冒烟验证数据，不应提交。

发布时将上述三个 `dist/` 文件附加到对应 GitHub Release。GitHub 自动生成的 Source code 压缩包不是发行 ZIP。保持发行文件名稳定，README 的 `releases/latest/download/...` 链接才能指向最新包。

发布前确认：

- `npm test`、构建脚本的 EXE `help` 和 `npm run test:exe` 均通过。
- 实际 EXE 可启动界面；没有游戏时使用内置目录，能够导入真实主线存档、切换槽位和导出。
- 原始存档与导入副本分离，同槽位重新导入更新副本；无效、过大和非主线文件被拒绝。
- `SHA256SUMS.txt` 与上传文件一致，发行包没有测试存档、本机提取资源及个人配置。

未签名 EXE 可能触发系统信誉检查。建议用户从正式 Release 获取并核对校验值，不建议指导用户关闭或绕过安全设置。当前发布仅面向 Windows x64，不应描述为支持全部系统和架构。

普通运行只访问本机资源及 `127.0.0.1` 界面，不连接外网。下载运行时许可和安装开发依赖仅发生在构建环境，不是最终用户的要求。
