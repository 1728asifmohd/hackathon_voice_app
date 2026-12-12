// Bayaan server: static files + the speech/translation proxy in lib/api.js. No npm dependencies.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, apiKey, HttpError } from './lib/api.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT) || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'";

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

// Node request -> web Request, run the shared handler, then write the web Response back.
async function api(req, res, url) {
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const request = new Request(url, { method: req.method, headers: req.headers, body: hasBody ? Readable.toWeb(req) : undefined, duplex: 'half' });
  const r = await handle(url.pathname.slice('/api/'.length), request, req.socket.remoteAddress);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed');
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'bad_path'); }
  if (p.includes('\0')) throw new HttpError(400, 'bad_path');
  const file = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!file.startsWith(ROOT + path.sep)) throw new HttpError(404, 'not_found');
  const s = await stat(file).catch(() => null);
  if (!s?.isFile()) throw new HttpError(404, 'not_found');
  const ext = path.extname(file);
  const data = req.method === 'HEAD' ? undefined : await readFile(file);
  res.writeHead(200, { 'content-type': TYPES[ext] || 'application/octet-stream', 'content-length': s.size, 'cache-control': ext === '.woff2' ? 'public, max-age=86400' : 'no-cache' });
  res.end(data);
}

export const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('content-security-policy', CSP);
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') json(res, 200, { ok: true });
    else if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else await serveStatic(req, res, url);
  } catch (e) {
    const known = e instanceof HttpError;
    if (!known) console.error(e);
    if (res.headersSent) res.end();
    else json(res, known ? e.status : 500, { error: known ? e.reason : 'server_error' });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`Bayaan on http://localhost:${PORT} (server speech key ${apiKey() ? 'set' : 'not set'})`));
for (const s of ['SIGTERM', 'SIGINT']) {
  process.on(s, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); });
}
