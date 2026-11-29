// Bayaan server: static files + an optional speech/translation proxy. No npm dependencies.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT) || 3000;
const RAW_KEY = (process.env.SARVAM_API_KEY || '').trim();
// The value from .env.example is a placeholder, so it counts as "key not set".
const KEY = /^(your[_-]|placeholder|change[_-]?me)/i.test(RAW_KEY) ? '' : RAW_KEY;
const API = 'https://api.sarvam.ai';
const MAX_BODY = 4 * 1024 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
// Bhojpuri and Awadhi have no code in the API, so their closest supported language (Hindi) is used.
const LANG = { auto: 'unknown', bho: 'hi-IN', awa: 'hi-IN', hi: 'hi-IN', mai: 'mai-IN', en: 'en-IN' };
const CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'";

class HttpError extends Error {
  constructor(status, reason) { super(reason); this.status = status; this.reason = reason; }
}

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

// Stops a public deployment from burning the owner's API credit.
const hits = new Map();
function limited(ip) {
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > 60_000) {
    if (hits.size > 5000) hits.clear();
    hits.set(ip, { t: now, n: 1 });
    return false;
  }
  return ++h.n > 60;
}

async function readBody(req) {
  const parts = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw new HttpError(413, 'too_large');
    parts.push(c);
  }
  return Buffer.concat(parts);
}

async function upstream(route, init) {
  let r;
  try {
    r = await fetch(API + route, { ...init, method: 'POST', headers: { ...init.headers, 'api-subscription-key': KEY }, signal: AbortSignal.timeout(25_000) });
  } catch {
    throw new HttpError(504, 'provider_unreachable');
  }
  if (!r.ok) {
    console.error('speech provider returned', r.status);
    throw new HttpError(502, r.status === 429 ? 'provider_quota' : 'provider_error');
  }
  return r.json();
}

function sttPass(buf, lang, terms, withWords) {
  const f = new FormData();
  f.set('file', new Blob([buf], { type: 'audio/wav' }), 'clip.wav');
  f.set('model', 'saaras:v4');
  f.set('mode', 'verbatim');
  f.set('language_code', lang);
  if (withWords) f.set('timestamp_granularity', 'word');
  if (terms.length) f.set('keyterms', JSON.stringify(terms));
  return upstream('/speech-to-text', { body: f });
}

async function transcribe(req, res, url) {
  let terms;
  try {
    terms = JSON.parse(url.searchParams.get('terms') || '[]').filter(x => typeof x === 'string' && x.length <= 64).slice(0, 50);
  } catch {
    throw new HttpError(400, 'bad_terms');
  }
  const buf = await readBody(req);
  const lang = LANG[url.searchParams.get('lang')] || 'unknown';
  // The API returns no word confidence. The client compares two passes and flags every word that differs.
  const [a, b] = await Promise.allSettled([
    sttPass(buf, lang, terms, true),
    sttPass(buf, lang === 'unknown' ? 'hi-IN' : 'unknown', [], false),
  ]);
  if (a.status === 'rejected') throw a.reason;
  json(res, 200, { text: a.value.transcript || '', second: b.status === 'fulfilled' ? b.value.transcript || '' : null, language: a.value.language_code || null });
}

async function translate(req, res) {
  let q;
  try { q = JSON.parse((await readBody(req)).toString('utf8')); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'bad_json'); }
  if (typeof q?.text !== 'string' || !q.text.trim() || q.text.length > 2000) throw new HttpError(400, 'bad_text');
  const target = q.target === 'en' ? 'en-IN' : 'hi-IN';
  const source = q.lang === 'mai' ? 'mai-IN' : q.lang === 'en' ? 'en-IN' : 'hi-IN';
  if (source === target) {
    // No Bhojpuri or Awadhi translation model: the client keeps its own labelled draft.
    if (!['hi', 'en'].includes(q.lang)) throw new HttpError(422, 'no_dialect_model');
    return json(res, 200, { text: q.text });
  }
  const r = await upstream('/translate', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input: q.text, source_language_code: source, target_language_code: target, model: 'sarvam-translate:v1', mode: 'formal' }),
  });
  json(res, 200, { text: r.translated_text || '' });
}

async function api(req, res, url) {
  if (url.pathname === '/api/config') return json(res, 200, { serverStt: Boolean(KEY) });
  const handler = { '/api/transcribe': transcribe, '/api/translate': translate }[url.pathname];
  if (!handler) throw new HttpError(404, 'not_found');
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  if (!KEY) throw new HttpError(503, 'key_not_set');
  if (limited(req.socket.remoteAddress)) throw new HttpError(429, 'slow_down');
  return handler(req, res, url);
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

server.listen(PORT, '0.0.0.0', () => console.log(`Bayaan on http://localhost:${PORT} (server speech key ${KEY ? 'set' : 'not set'})`));
for (const s of ['SIGTERM', 'SIGINT']) {
  process.on(s, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); });
}
