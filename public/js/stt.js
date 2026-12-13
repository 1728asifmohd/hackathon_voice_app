// Speech engines behind one shape: { onPartial, onFinal({alts, conf, start, end}), onError } + feed/pause/resume/stop.
import { wav, Mic } from './audio.js';

const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const browserSttAvailable = Boolean(SR);

export class BrowserStt {
  constructor({ track, now, onPartial, onFinal, onError }) {
    Object.assign(this, { track, now, onPartial, onFinal, onError });
    this.on = false; this.uttStart = null; this.fails = 0;
  }
  start() { this.on = true; this.#open(); }
  #open() {
    if (!this.on || this.rec) return;
    const r = this.rec = new SR();
    r.lang = 'hi-IN'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 3;
    r.onresult = e => {
      if (this.rec !== r) return;
      this.fails = 0;
      let partial = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (this.uttStart === null) this.uttStart = Math.max(0, this.now() - 0.8);
        if (res.isFinal) {
          const alts = [...res].map(a => a.transcript.trim()).filter(Boolean);
          if (alts.length) this.onFinal({ alts: [...new Set(alts)], conf: res[0].confidence || null, start: this.uttStart, end: this.now() });
          this.uttStart = null;
        } else partial += res[0].transcript;
      }
      this.onPartial(partial);
    };
    r.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      this.fails++;
      if (['not-allowed', 'service-not-allowed', 'language-not-supported'].includes(e.error) || this.fails >= 4) { this.on = false; this.onError(e.error); }
    };
    r.onend = () => { if (this.rec === r) this.rec = null; if (this.on) setTimeout(() => this.#open(), 250 + this.fails * 800); };
    try {
      try { if (this.track) r.start(this.track); else r.start(); } catch { r.start(); }
    } catch { this.rec = null; this.on = false; this.onError('start-failed'); }
  }
  feed() {}
  pause() { this.on = false; const r = this.rec; this.rec = null; this.uttStart = null; try { r?.abort(); } catch { /* not running */ } this.onPartial(''); }
  resume() { if (!this.on) { this.on = true; this.#open(); } }
  async stop() { // let the last words arrive before closing
    const r = this.rec;
    this.on = false;
    if (!r) return;
    await new Promise(res => { const end = r.onend; r.onend = () => { end?.(); res(); }; try { r.stop(); } catch { res(); } setTimeout(res, 2500); });
    this.rec = null;
  }
}

// Errors after which retrying the server is pointless for this statement.
const FATAL = new Set(['key_not_set', 'provider_quota', 'offline']);

// Cuts audio at pauses (max 20 s) and sends each piece to our server, which holds the key.
// onError(reason, fatal): fatal is true after 2 failures in a row, or at once for FATAL reasons,
// so the screen can switch to another engine instead of marking every later sentence unclear.
export class ServerStt {
  constructor({ lang, terms, now, onPartial, onFinal, onError }) {
    Object.assign(this, { lang, terms, now, onPartial, onFinal, onError });
    this.buf = []; this.voiced = 0; this.quiet = 0; this.start0 = 0; this.queue = Promise.resolve(); this.open = true; this.fails = 0;
  }
  start() { this.start0 = this.now(); }
  feed(pcm, rms) {
    if (!this.open) return;
    if (!this.buf.length) this.start0 = this.now() - 0.1;
    this.buf.push(pcm);
    if (rms > 0.012) { this.voiced++; this.quiet = 0; } else this.quiet++;
    if (!this.voiced && this.buf.length > 5) this.buf.shift(), this.start0 += 0.1;
    if (this.voiced && (this.quiet >= 8 || this.buf.length >= 200)) this.#cut();
  }
  #cut() {
    const { buf, voiced } = this, start = this.start0, end = this.now();
    this.buf = []; this.voiced = 0; this.quiet = 0;
    if (voiced < 3) return;
    this.onPartial('…');
    this.queue = this.queue.then(async () => {
      try {
        if (globalThis.navigator?.onLine === false) throw new Error('offline');
        const q = new URLSearchParams({ lang: this.lang, terms: JSON.stringify(this.terms) });
        let r;
        try { r = await fetch('/api/transcribe?' + q, { method: 'POST', body: wav(buf), headers: { 'content-type': 'audio/wav' }, signal: AbortSignal.timeout(30_000) }); } catch { throw new Error('offline'); }
        const d = await r.json().catch(() => ({ error: 'server_error' }));
        if (!r.ok) throw new Error(d.error || 'server_error');
        this.fails = 0;
        // One pass only (second failed) means no agreement check, so conf stays under the review threshold.
        if (d.text.trim()) this.onFinal({ alts: [d.text.trim(), ...(d.second ? [d.second.trim()] : [])], conf: d.second === null ? 0.7 : 0.9, start, end });
        else this.onFinal({ alts: [], failed: true, start, end });
      } catch (e) {
        this.fails++;
        this.onFinal({ alts: [], failed: true, start, end });
        this.onError(e.message, this.fails >= 2 || FATAL.has(e.message));
      }
      this.onPartial('');
    });
  }
  pause() { this.#cut(); this.open = false; }
  resume() { this.open = true; }
  async stop() { this.#cut(); this.open = false; await this.queue; }
}

// One short answer, for read-back "haan / nahi" and for re-recording in browser mode.
export function listenOnce(ms = 7000) {
  let r;
  const p = new Promise(res => {
    if (!SR) return res(null);
    r = new SR(); r.lang = 'hi-IN'; r.maxAlternatives = 3;
    const t = setTimeout(() => { try { r.stop(); } catch { /* ended */ } }, ms);
    let out = null;
    r.onresult = e => { const x = e.results[0]; out = { alts: [...new Set([...x].map(a => a.transcript.trim()).filter(Boolean))], conf: x[0].confidence || null }; };
    r.onerror = () => {};
    r.onend = () => { clearTimeout(t); res(out); };
    try { r.start(); } catch { res(null); }
  });
  return { result: p, cancel: () => { try { r?.abort(); } catch { /* ended */ } } };
}

// A short spoken answer ("haan" / "nahi"): server speech when it is on, otherwise the browser's.
// Ends at the first pause after speech, or after ms. Same shape as listenOnce.
export function listenAnswer({ server = false, ms = 7000 } = {}) {
  if (!server) return listenOnce(ms);
  let mic = null, stt = null, done = false, finish;
  const result = new Promise(res => { finish = v => { if (done) return; done = true; clearTimeout(timer); mic?.close(); res(v); }; });
  // At the time limit, send whatever was heard; the answer wins if it arrives, otherwise null.
  const timer = setTimeout(async () => { if (stt && mic?.stream) await stt.stop().catch(() => {}); finish(null); }, ms);
  (async () => {
    try {
      mic = new Mic((b, rms) => stt?.feed(b, rms));
      stt = new ServerStt({ lang: 'hi', terms: ['हाँ', 'नहीं', 'जी', 'सही'], now: () => mic.time,
        onPartial() {}, onError() {},
        onFinal: r => { if (r.alts?.length) finish({ alts: r.alts, conf: null }); } });
      await mic.open();
      if (done) return mic.close();
      stt.start();
    } catch { finish(null); }
  })();
  return { result, cancel: () => { stt && (stt.open = false); finish(null); } };
}

export async function translate(text, lang, target) {
  try {
    const r = await fetch('/api/translate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang, target }) });
    const d = await r.json();
    return r.ok ? { text: d.text } : { error: d.error };
  } catch { return { error: 'offline' }; }
}
