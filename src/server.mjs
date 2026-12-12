import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ASSET_ROOT } from './config.mjs';
import { importSave, MAX_IMPORT_BYTES } from './imported-saves.mjs';
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const STATIC = new Map([['/', 'index.html'], ['/index.html', 'index.html'], ['/styles.css', 'styles.css'], ['/app.js', 'app.js'], ['/style.css', 'style.css']]);
function json(res, status, value) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); }
export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[\s]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}
export function snapshotCsv(snapshot) {
  const fields = ['id','name','nameEn','category','status','quantity','rank','grade','collectionScope'];
  return '\ufeff' + [fields.map(csvCell).join(','), ...snapshot.entries.map(e => fields.map(f => csvCell(e[f])).join(','))].join('\r\n');
}
async function body(req) {
  let data = '';
  for await (const part of req) { data += part; if (Buffer.byteLength(data) > 4096) throw new Error('Request body too large'); }
  return JSON.parse(data);
}
export function createServer(tracker, config) {
  const clients = new Set();
  const onUpdate = state => { for (const res of clients) res.write(`event: update\ndata: ${JSON.stringify(state)}\n\n`); };
  tracker.on('update', onUpdate);
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
    const localOrigin = `http://127.0.0.1:${config.port}`;
    if (req.headers.host !== `127.0.0.1:${config.port}` && req.headers.host !== `localhost:${config.port}`) return json(res, 403, { error: 'Local access only' });
    if (req.headers.origin && ![localOrigin, `http://localhost:${config.port}`].includes(req.headers.origin)) return json(res, 403, { error: 'Foreign origin rejected' });
    try {
      const url = new URL(req.url, localOrigin);
      if (url.pathname === '/api/import' && req.method === 'POST') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/octet-stream') return json(res, 415, { error: '需要二进制存档文件（application/octet-stream）。' });
        if (Number(req.headers['content-length']) > MAX_IMPORT_BYTES) return json(res, 413, { error: '存档文件不能超过 32 MB。' });
        const chunks = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_IMPORT_BYTES) return json(res, 413, { error: '存档文件不能超过 32 MB。' });
          chunks.push(chunk);
        }
        const imported = await importSave(Buffer.concat(chunks), url.searchParams.get('name') || 'save.sav', tracker.importDirectory);
        return json(res, 200, await tracker.setSource('imported', imported.slotId));
      }
      if (url.pathname === '/api/source' && req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, { error: 'JSON required' });
        return json(res, 200, await tracker.setSource((await body(req)).source));
      }
      if (url.pathname === '/api/status' && req.method === 'GET') {
        const state = await tracker.refresh(url.searchParams.get('refresh') === '1');
        const requested = url.searchParams.get('slot');
        if (requested && requested !== state.selectedSlot) return json(res, 200, { ...state, selectedSlot: requested, snapshot: await tracker.snapshotFor(requested), error: null });
        return json(res, 200, state);
      }
      if (url.pathname === '/api/select' && req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, { error: 'JSON required' });
        return json(res, 200, await tracker.select((await body(req)).slotId));
      }
      if (url.pathname === '/api/export' && req.method === 'GET') {
        const snapshot = await tracker.snapshotFor(url.searchParams.get('slot') || tracker.state.selectedSlot);
        const format = url.searchParams.get('format') || 'json';
        if (!['json','csv'].includes(format)) return json(res, 400, { error: 'format must be json or csv' });
        res.setHeader('Content-Disposition', `attachment; filename="${snapshot.slotId}-collection.${format}"`);
        res.setHeader('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8');
        return res.end(format === 'csv' ? snapshotCsv(snapshot) : JSON.stringify(snapshot, null, 2));
      }
      if (url.pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`event: update\ndata: ${JSON.stringify(tracker.state)}\n\n`); clients.add(res);
        const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 20000);
        req.on('close', () => { clients.delete(res); clearInterval(heartbeat); }); return;
      }
      if (req.method === 'GET' && STATIC.has(url.pathname)) {
        const file = STATIC.get(url.pathname), bytes = await fs.readFile(path.join(ASSET_ROOT, 'web', file));
        res.setHeader('Content-Type', MIME[path.extname(file)]); return res.end(bytes);
      }
      json(res, 404, { error: 'Not found' });
    } catch (error) { json(res, 400, { error: error.message }); }
  });
  server.on('close', () => { tracker.off('update', onUpdate); for (const res of clients) res.end(); });
  return server;
}
