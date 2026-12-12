// Speech and translation proxy, shared by server.js (Docker / node) and the Vercel functions in api/.
// Web-standard Request -> Response, so both hosts run the same code. The key never leaves the server.

const API = 'https://api.sarvam.ai';
const MAX_BODY = 4 * 1024 * 1024;
// Bhojpuri and Awadhi have no code in the API, so their closest supported language (Hindi) is used.
const LANG = { auto: 'unknown', bho: 'hi-IN', awa: 'hi-IN', hi: 'hi-IN', mai: 'mai-IN', en: 'en-IN' };

export function apiKey() {
  const raw = (process.env.SARVAM_API_KEY || '').trim();
  // The value from .env.example is a placeholder, so it counts as "key not set".
  return /^(your[_-]|placeholder|change[_-]?me)/i.test(raw) ? '' : raw;
}

export class HttpError extends Error {
  constructor(status, reason) { super(reason); this.status = status; this.reason = reason; }
}

const json = (code, body) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

// Stops a public deployment from burning the owner's API credit (per server instance).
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

async function readBody(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) throw new HttpError(413, 'too_large');
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.length > MAX_BODY) throw new HttpError(413, 'too_large');
  return buf;
}

async function upstream(route, init) {
  let r;
  try {
    r = await fetch(API + route, { ...init, method: 'POST', headers: { ...init.headers, 'api-subscription-key': apiKey() }, signal: AbortSignal.timeout(25_000) });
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

async function transcribe(request, url) {
  let terms;
  try {
    terms = JSON.parse(url.searchParams.get('terms') || '[]').filter(x => typeof x === 'string' && x.length <= 64).slice(0, 50);
  } catch {
    throw new HttpError(400, 'bad_terms');
  }
  const buf = await readBody(request);
  if (buf.length < 1000) throw new HttpError(400, 'too_short');
  const lang = LANG[url.searchParams.get('lang')] || 'unknown';
  // The API returns no word confidence. The client compares two passes and flags every word that differs.
  const [a, b] = await Promise.allSettled([
    sttPass(buf, lang, terms, true),
    sttPass(buf, lang === 'unknown' ? 'hi-IN' : 'unknown', [], false),
  ]);
  if (a.status === 'rejected') throw a.reason;
  return json(200, { text: a.value.transcript || '', second: b.status === 'fulfilled' ? b.value.transcript || '' : null, language: a.value.language_code || null });
}

async function translate(request) {
  let q;
  try { q = JSON.parse(new TextDecoder().decode(await readBody(request))); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'bad_json'); }
  if (typeof q?.text !== 'string' || !q.text.trim() || q.text.length > 2000) throw new HttpError(400, 'bad_text');
  const target = q.target === 'en' ? 'en-IN' : 'hi-IN';
  const source = q.lang === 'mai' ? 'mai-IN' : q.lang === 'en' ? 'en-IN' : 'hi-IN';
  if (source === target) {
    // No Bhojpuri or Awadhi translation model: the client keeps its own labelled draft.
    if (!['hi', 'en'].includes(q.lang)) throw new HttpError(422, 'no_dialect_model');
    return json(200, { text: q.text });
  }
  const r = await upstream('/translate', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input: q.text, source_language_code: source, target_language_code: target, model: 'sarvam-translate:v1', mode: 'formal' }),
  });
  return json(200, { text: r.translated_text || '' });
}

// Read-back voice for phones with no Hindi voice of their own. Returns WAV audio.
async function speakLine(request) {
  let q;
  try { q = JSON.parse(new TextDecoder().decode(await readBody(request))); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'bad_json'); }
  if (typeof q?.text !== 'string' || !q.text.trim() || q.text.length > 500) throw new HttpError(400, 'bad_text');
  const r = await upstream('/text-to-speech', {
    headers: { 'content-type': 'application/json' },
    // Provider defaults for model and voice (a pinned model name was deprecated without notice).
    body: JSON.stringify({ text: q.text, target_language_code: 'hi-IN' }),
  });
  const b64 = r.audios?.[0];
  if (!b64) throw new HttpError(502, 'provider_error');
  return new Response(Buffer.from(b64, 'base64'), { status: 200, headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store' } });
}

// route: 'config' | 'transcribe' | 'translate' | 'speak'. ip is used only for the rate limit.
export async function handle(route, request, ip = 'unknown') {
  try {
    if (route === 'config') return json(200, { serverStt: Boolean(apiKey()) });
    const handler = { transcribe, translate, speak: speakLine }[route];
    if (!handler) throw new HttpError(404, 'not_found');
    if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
    if (!apiKey()) throw new HttpError(503, 'key_not_set');
    if (limited(ip)) throw new HttpError(429, 'slow_down');
    return await handler(request, new URL(request.url));
  } catch (e) {
    const known = e instanceof HttpError;
    if (!known) console.error(e);
    return json(known ? e.status : 500, { error: known ? e.reason : 'server_error' });
  }
}

// Vercel: the first address in x-forwarded-for is the caller.
export const callerIp = request => (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
