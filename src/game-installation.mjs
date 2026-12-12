import { discoverGameDirectory, isGameDirectory } from './game-discovery.mjs';
export async function resolveGameInstallation(config, { discover = discoverGameDirectory } = {}) {
  if (config.gameDirectory) {
    if (!await isGameDirectory(config.gameDirectory)) throw new Error(`指定目录不是有效的游戏安装目录：${config.gameDirectory}。应选择包含 BloodstainedRotN/Content/Paks 的游戏根目录。`);
    return { gameDirectory: config.gameDirectory, source: config.gameDirectorySource || 'explicit', candidates: [], warnings: [] };
  }
  const result = await discover();
  if (!result.gameDirectory) throw new Error('未自动找到游戏安装目录。请在 Steam 的游戏管理菜单选择“浏览本地文件”，然后运行 setup --game-dir 指定该文件夹；使用 doctor 查看检测结果。');
  return result;
}
