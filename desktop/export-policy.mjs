export function isGuideUrl(url) {
  return /^https:\/\/gamegene\.cn\/wiki\/(196|198|20[2-9]|21[0-9]|220|221|240)$/.test(url);
}

import fs from 'node:fs/promises';
import path from 'node:path';

export function exportRequest(rawUrl, origin) {
  try {
    const url = new URL(rawUrl);
    if (url.origin === origin && url.pathname === '/api/edit/download' && [...url.searchParams.keys()].length === 1 && /^[a-f0-9]{48}$/.test(url.searchParams.get('token') || '')) return { url: url.href, format: 'sav' };
    const format = url.searchParams.get('format') || 'json';
    if (url.origin !== origin || url.pathname !== '/api/export' || !['json', 'csv'].includes(format)) return null;
    if ([...url.searchParams.keys()].some(key => !['format', 'slot'].includes(key))) return null;
    return { url: url.href, format };
  } catch { return null; }
}

const contains = (directory, target) => {
  const relative = path.relative(directory, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
};

async function canonical(file) {
  const absolute = path.resolve(file);
  try { return await fs.realpath(absolute); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(absolute);
    if (parent === absolute) return absolute;
    return path.join(await canonical(parent), path.basename(absolute));
  }
}

/** Exports are new reports only. Never replace a save, imported copy, or existing file. */
export async function validateExportPath(file, format, protectedDirectories) {
  const target = path.resolve(file);
  if (!['json', 'csv'].includes(format) || path.extname(target).toLowerCase() !== `.${format}` || /\.sav(?:[. :]|$)/i.test(path.basename(target))) {
    throw new Error('只能导出 .json 或 .csv 报告，不能写入存档文件。');
  }
  const actualTarget = await canonical(target);
  for (const directory of protectedDirectories) {
    if (!directory) continue;
    if (contains(path.resolve(directory), target) || contains(await canonical(directory), actualTarget)) {
      throw new Error('报告不能保存到游戏存档目录或已导入存档目录。');
    }
  }
  try { await fs.lstat(target); throw new Error('该文件已经存在，请选择新的报告文件名。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return target;
}

/** An edited save is a new copy outside all active provider and backup directories. */
export async function validateEditedSavePath(file, protectedDirectories) {
  const target = path.resolve(file);
  if (path.extname(target).toLowerCase() !== '.sav') throw new Error('修改副本必须使用 .sav 扩展名。');
  const actualTarget = await canonical(target);
  for (const directory of protectedDirectories) {
    if (!directory) continue;
    if (contains(path.resolve(directory), target) || contains(await canonical(directory), actualTarget)) throw new Error('请将修改副本另存到其他目录，不能直接写入游戏、导入或原档备份目录。');
  }
  try { await fs.lstat(target); throw new Error('该文件已经存在，请为修改副本选择新文件名。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return target;
}
