import fs from 'node:fs';
import path from 'node:path';
const file = process.argv[2] || path.join(process.env.LOCALAPPDATA, 'BloodstainedRotN/Saved/SaveGames/Story_Slot0.sav');
const b = fs.readFileSync(file);
if (b.toString('ascii', 0, 4) !== 'GVAS') for (let i = 0; i < b.length; i++) b[i] ^= (i + 58) % 255;
const term = process.argv[3] || 'InventoryData';
let pos = -1;
while ((pos = b.indexOf(Buffer.from(term + '\0'), pos + 1)) >= 0) {
  console.log('OFFSET', pos, 'TERM', term);
  const start = Math.max(0, pos - 4), end = Math.min(b.length, pos + 320);
  for (let i = start; i < end; i += 16) {
    const line = b.subarray(i, i + 16);
    console.log(i.toString(16).padStart(6, '0'), line.toString('hex').match(/../g).join(' '), [...line].map(c => c >= 32 && c < 127 ? String.fromCharCode(c) : '.').join(''));
  }
  if (process.argv[4] !== 'all') break;
}
