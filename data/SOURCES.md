# 收藏目录数据来源和可信范围

`catalog.json` 是带有稳定游戏内部 ID 的离线备用目录。名称和描述来自开源项目的英文属性，类别标签为本项目的中文界面标签。第一版本机还运行了 `scripts/extract-game-catalog.mjs`，从玩家现有游戏中只读提取并核验物品表与官方中文表，生成 **`local-game/catalog.json`**，应用优先使用这个本机目录。两个目录都不冒充已完整验证游戏百分比算法的官方规格。

## 已固定的来源

- **BloodSaved**，作者 jeromydean，MIT。固定 commit `126be28ec24c978ad2390ea166c5a5a18073edbf`，数据文件：[ItemId.cs](https://github.com/jeromydean/bloodsaved/blob/126be28ec24c978ad2390ea166c5a5a18073edbf/src/BloodSaved.Parsing/Enums/ItemId.cs)。完整原始快照保存在 `upstream/BloodSaved.ItemId.cs`；完整许可证在 `upstream/BloodSaved.LICENSE.txt`。
- **True Randomization**，作者 Lakifume，MIT。固定 commit `44bb90eb65405c6f27b61c8863a379539b7b04ff`，用于核实一组 DLC ID 的源码：[Item.py](https://github.com/Lakifume/True-Randomization/blob/44bb90eb65405c6f27b61c8863a379539b7b04ff/_randomizer/Item.py)。完整快照为 `upstream/TrueRandomization.Item.py`，完整许可证为 `upstream/TrueRandomization.LICENSE.txt`。导入器仅将 `del_*_dlc()` 明确引用的 ID 标记为 `dlc`；其他条目为 `unknown`，不凭名称推断 `base`。分组名来自上游函数，并非官方产品名称。上游还会新增或重分配物品，因此本项目不从随机掉落池推断原版获取地点。

`upstream/sources.json` 保存路径和 commit。生成目录还记录两份源码的 SHA-256。以后更换快照时，应同时更新 commit、许可证和本说明，然后从工程目录运行：

```powershell
node scripts/import-bloodsaved-catalog.mjs
```

脚本离线运行，不需要 npm 包。它保留 `ItemId("...")` 指定的真实存档 ID，避免把 C# 枚举别名（例如 `EightBitCoin`）误当成存档 ID（`8BitCoin`）。它也校验条目总数及重复 ID；上游结构改变时会报错，防止静默生成残缺清单。

## 收集状态与百分比限制

上游 [InventoryFlagBytes.cs](https://github.com/jeromydean/bloodsaved/blob/126be28ec24c978ad2390ea166c5a5a18073edbf/src/BloodSaved.Parsing/InventoryFlagBytes.cs) 将普通库存条目末尾 16 字节中的偏移 4 命名为 acquired，偏移 8 命名为 in-store，料理偏移 0 为首次食用奖励。这是开源编辑器的逆向解释，并非官方规格。**本机存档验证表明偏移 4 不能作为唯一判断：656 个库存条目仅 61 个在此为 1，大量实际持有的武器装备为 0。** 必须结合条目存在、当前数量、累计记录和相关旗标，且保留判断证据。当前数量为 0 也不表示从未收集；已卖出、消耗、合成用掉的物品需要保留历史证据。商品上架、看见魔物对应的碎片名称、以及料理首次食用，也都不能直接当作全部类别统一的收藏规则。

`GameRecord.TotalItem` 应保留为一种独立来源证据。它可能包含图鉴已揭示名称；上游编辑器的 `SetDiscoveredDemons()` 会仅因揭示魔物而添加相关碎片名。没有验证时，不应仅凭这个字段宣称曾经持有碎片。技能碎片还包含黄色碎片升到 Rank 9 后生成的派生技能，和游戏原生碎片收藏率的分母不应混为一谈。

精确复现原生收藏率需要核验玩家当前版本的 **`PB_DT_ItemMaster`**，尤其是 `NotCountAsCompleteness`、物品类别、角色及 DLC 有效性。现有源码来源：[True Randomization Item.py](https://github.com/Lakifume/True-Randomization/blob/44bb90eb65405c6f27b61c8863a379539b7b04ff/_randomizer/Item.py) 实际读写 `NotCountAsCompleteness`；[Manager.py](https://github.com/Lakifume/True-Randomization/blob/44bb90eb65405c6f27b61c8863a379539b7b04ff/Manager.py) 用 UAssetAPI 和 `EngineVersion.VER_UE4_22` 读取本地资源；[FileToPath.json](https://github.com/Lakifume/True-Randomization/blob/44bb90eb65405c6f27b61c8863a379539b7b04ff/Data/FileToPath.json) 定位资源路径。备用目录未包含这些数据，因此 `countsTowardNativeCompletion` 为 `null`。

## 本机 PAK 提取和验证

首次启动服务或扫描存档时，会在缺少本地目录的情况下自动查找 Steam 游戏并尝试导入。也可以从工程目录主动运行；游戏更新后使用同一命令重新生成：

```powershell
node src/cli.mjs setup
```

安装定位读取 Windows Steam 注册信息、Steam 库列表和本游戏的 `appmanifest_692850.acf`，不依赖固定盘符。未找到安装时运行 `node src/cli.mjs doctor` 查看诊断，或使用 `node src/cli.mjs setup --game-dir` 指定自己的游戏目录，具体步骤见 [README](../README.md#自动定位失败或游戏更新)。旧入口 `node scripts/extract-game-catalog.mjs` 也支持无参自动定位，以及将自己的游戏目录作为第一个参数。

脚本仅打开游戏 PAK 读取，所有生成内容写在本工程 `data/local-game/`。无网络及 npm 依赖；不启动游戏，不注入 DLL，不改游戏和存档。它读取每个 PAK 的尾部与索引并校验索引 SHA-1，然后仅解压指定的物品表、默认文本表以及英/简中/繁中文本表。支持本机使用的未加密 UE4 PAK v8、zlib 压缩和 UE4.22 带名称表的属性标签；遇到其他版本、加密索引、未知必需旗标或损坏资源时会报错，不按猜测继续。PAK 格式对照源：[repak footer.rs](https://github.com/trumank/repak/blob/master/repak/src/footer.rs)、[entry.rs](https://github.com/trumank/repak/blob/master/repak/src/entry.rs)。

开发时验证的结果：`PB_DT_ItemMaster` **946 条**，`L10N/zh/Core/StringTable/PBMasterStringTable` **2350 个文本键**。938 条有中文名，其余 8 条是缺少名称文本的隐藏占位/混沌药水条目。`NotCountAsCompleteness`、`NotListedInArchive` 和 `IsDLC` 都成功解析为原始 Boolean 标签，且每条记录均有这三个显式字段。按 `!NotCountAsCompleteness` 筛选得到 **706 条，其中 581 条普通物品和 125 条碎片**。其他版本的结果可能不同。这是游戏表定义的筛选范围，游戏实际显示百分比的分子和取整逻辑仍需对照存档及游戏验证。

生成目录记录资源 SHA-256、PAK 文件大小和修改时间，并保留原始 `nativeFlags`。DLC 分类采用本地 `IsDLC` 和开源已核实 DLC ID 的并集；例如 IGA 的 `SwordWhip`、`NeverSatisfied` 本地 `IsDLC` 为 false，但上游 DLC 专用函数明确引用，因此仍归 DLC，并附上证据。普通组只表示物品表未标记且无已知 DLC 证据，不作为全部角色适用或本体成就必需的承诺。8 个隐藏新条目和其他角色派生内容不会因为出现在目录里就自动被纳入原生筛选。

目录以本地表 ID 为准，另保留上游别名，例如 `ribbon`/`Ribbon`、`Bloodsteel`/`BloodSteel`、`Made-to-order`/`Madetoorder`、带重音的料理名称。已核验所有 938 个备用条目可通过真实 ID 或别名映射到本机目录。避免仅按显示名或删去重音后的字符串进行存档匹配。

`data/local-game/` 包含从玩家游戏抽取的专有数据，已被 Git 忽略。它留在本机供个人使用；工程公开发布时只分发提取器、开源备用清单及其许可证，由使用者从自己的游戏生成本机数据。自动导入失败时回退开源目录，并保留诊断，不将缺少原生标志的备用目录冒充游戏官方计数范围。

## 存档编辑参考与本机规则（v0.5.0）

存档写入研究参考上述固定版本 BloodSaved 的 `Sections/InventoryData.cs`、`Sections/ShardPossession.cs` 和 `InventoryFlagBytes.cs`，借鉴原生分组、条目结构、标记解释和序列化规则，完整 MIT 版权与许可保留。实现采用本工程 JavaScript 的原始片段保留、局部重建、完整加扰与尾部校验，未内嵌上游程序。上游界面允许的所有修改不自动成为本工程支持范围。

本机目录提取还读取 `PB_DT_ItemMaster` 的数量限制及 `PB_DT_ShardMaster` 的 Grade/Rank 范围、成长参数、EnchantAttribute、SkillName 和 IsSkilled，生成带 `editRulesVersion: 2` 的本机规则。旧缓存会在准备目录时重建。这些提取结果仍仅保存在本机，公开工程与 EXE 不包含从玩家安装中提取的参数表。没有有效规则时，碎片编辑显示不可用，不采用猜测参数。普通物品可使用已映射类别的保守限制。

BloodSaved 将 15 组库存之后的字节命名为 `_magicByte1`，仅原样读取和写回，没有将其解释为角色 ID。本项目旧版误将其作为角色校验条件，v0.5.0 已纠正并保留该字节。角色只来自 `Info.PlayerType`（字段省略时取 UE4 默认 Miriam）。使魔也使用 `m_Possession` 的 Grade 表示持有数量，不应将这个数量误认为使魔培养等级。原生能力解锁需要同步库存技能条目、`m_Skill` 和 StatusData 的启用列表；被动碎片的属性缓存及 Rank 9 派生技能未验证时继续保留原值并拒绝相关修改。上游的开放范围不自动证明这些联动已经完整处理。

新增物品与已有条目修改分别验证；库存正整数不等于已消费料理、完成图鉴、触发剧情或解锁成就。当前未验证游戏原生百分比算法，仍保持 `nativeCompletionVerified=false`。

## 中文名称与后续地图位置

本机中文名称与描述已从 `PB_DT_ItemMaster.NameStrKey` / `DescriptionStrKey` → `L10N/zh/Core/StringTable/PBMasterStringTable` 取得；保持内部 ID 不变即可切换显示语言。备用目录仍保留英文。当前不抓取来源和授权不清楚的攻略站整表，英文名可直接用于对照搜索。

`locations` 预留为数组。未来可按内部物品 ID 接入 `roomId`、世界坐标、敌人 ID、来源类型、获取条件和版本，游戏内小窗口及地图图层复用同一目录。上游 `PB_DT_DropRateMaster`、`PB_DT_CharacterParameterMaster`、`PB_DT_RoomMaster`、房间关卡资源及烛台蓝图可作为从玩家本地游戏提取的数据来源。随机模式可能改变掉落和地点，位置提供器必须声明适用的游戏版本及是否支持随机模式。

原游戏名称、描述与内容的权利属于其各自权利人。本工程保留开源来源声明；从本地游戏提取的资源应留在本机，发布前另行核对分发权限。
