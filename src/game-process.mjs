import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const run = promisify(execFile);
const GAME_IMAGES = new Set(['bloodstainedrotn.exe', 'bloodstainedrotn-win64-shipping.exe']);

/** A failed process query must not silently allow a write to a running game. */
export async function runningGameProcesses() {
  if (process.platform !== 'win32') return [];
  const tasklist = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe');
  const { stdout } = await run(tasklist, ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
  return stdout.split(/\r?\n/).flatMap(line => {
    const name = /^"([^"]+)"/.exec(line)?.[1];
    return name && GAME_IMAGES.has(name.toLowerCase()) ? [name] : [];
  });
}
