# 赤痕：夜之仪式 · 收藏助手

查看主线存档中缺少的物品和碎片，查询获取位置，编辑米利亚姆的背包。

**[下载最新版 EXE](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest/download/BloodstainedCollectionCompanion-win-x64.exe)** · [版本说明](https://github.com/frost-jrs/bloodstained-collection-companion/releases/latest) · [提交 Issue](https://github.com/frost-jrs/bloodstained-collection-companion/issues/new)

支持 Windows 10 / 11 x64。下载 EXE 后双击运行即可，无需安装 Node.js 或下载源码。SHA-256 校验可选。

## 查看收藏

1. **选择存档。** 软件会自动读取本机游戏存档。也可以点击“打开存档文件”，选择主线 `.sav`。根据角色、等级和文件路径确认槽位。
2. **查找缺失物品。** 切换到“未收集”，按类别筛选，或搜索中英文名称、物品 ID。展开物品，点击 [GameGene 图鉴](https://gamegene.cn/wiki/202) 链接查看获取途径。
3. **核对碎片。** 在全部类别或碎片分类中展开 **Shardmaster**，查看未持有或已持有但缺少累计记录的碎片。该清单无法确认 Steam 成就是否解锁。

游戏内存档后，软件会自动刷新。点击 **JSON / CSV** 可导出完整收藏清单，包含当前筛选隐藏的条目。

## 修改并保存

编辑仅支持**米利亚姆的普通主线存档**。斩月等其他角色可查看已有物品记录。

1. 退出游戏，点击“物品数量编辑” → “开启编辑”。
2. 填写**最终持有数量**。例如从 3 改为 8，保存后共持有 8 个。支持解锁的碎片也可以直接点“解锁”。
3. 点击“预览并保存存档”，核对修改内容和目标文件路径，选择保存方式。

| 保存方式 | 保存结果 |
| --- | --- |
| 直接保存到选中存档 | 覆盖所选文件。若选中游戏实际使用的槽位，启动游戏即可读档 |
| 另存修改副本 | 自选目录和新文件名，保留原档。要在游戏中使用副本，需手动替换对应槽位文件 |

**v0.5.2 起不再自动备份原存档。** 桌面版手动打开的文件仅在本次运行期间关联。重启后如需继续编辑，请重新打开该文件。

## 自动定位失败或游戏更新

只有存档时，可用内置英文目录查看收藏、编辑普通物品。中文物品名、碎片编辑和 Shardmaster 核对需要本机游戏数据。游戏更新后重启助手即可重新检查。

若未找到游戏，在 `%LOCALAPPDATA%\BloodstainedCollectionCompanion\config.json` 中将 `gameDirectory` 设为包含 `BloodstainedRotN` 子目录的安装根目录，然后重启助手。JSON 路径可使用正斜杠 `/`。

## 问题反馈

使用中遇到问题或有功能建议，**直接[提交 Issue](https://github.com/frost-jrs/bloodstained-collection-companion/issues/new) 即可**。如果方便，请附上软件版本、操作步骤和报错截图，便于复现。

## 开发与致谢

[跨电脑维护指南（SKILL.md）](.agents/skills/maintain-bloodstained-companion/SKILL.md) · [项目框架与修改指南](docs/MAINTENANCE.md) · [接口说明](docs/ARCHITECTURE.md) · [构建方法](docs/BUILDING.md)

存档解析和编辑参考了 [BloodSaved](https://github.com/jeromydean/bloodsaved) 的库存与碎片序列化实现。物品目录和 DLC 分类参考了 [True Randomization](https://github.com/Lakifume/True-Randomization)。详见[数据来源](data/SOURCES.md)和[第三方许可](THIRD_PARTY_NOTICES.md)。本项目采用 [MIT 许可](LICENSE)。
