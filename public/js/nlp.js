// Text logic with no DOM access, so it can be unit tested in Node.
import { MARKERS, TO_HINDI, LEGAL, SURNAMES, NUMBER_WORDS, MONTHS, DAYS, PLACE_CUES, VEHICLE_STATES } from './lexicon.js';

export const THRESHOLD = 0.8;
const set = a => new Set(a);
const NUM = set(NUMBER_WORDS), MON = set(MONTHS), DAY = set(DAYS), PLACE = set(PLACE_CUES), SUR = set(SURNAMES), VEH = set(VEHICLE_STATES);
const MARK = Object.fromEntries(Object.entries(MARKERS).map(([k, v]) => [k, set(v)]));
const MONEY = set('रुपया रुपये रुपए रूपया रुपइया rupees rs'.split(' '));
const CLOCK = set('बजे बजकर बजल'.split(' '));
const DATE_UNIT = set('तारीख तारिख'.split(' '));
const AREA = set('कट्ठा बीघा धुर एकड़ बिस्वा'.split(' '));

export const bare = w => String(w).normalize('NFC').replace(/^[\s"'“”‘’(\[]+|[\s.,;:!?।॥"'“”‘’)\]]+$/gu, '').toLowerCase();
export const tokens = s => String(s).trim().split(/\s+/).filter(Boolean);
export const text = seg => (seg.words || []).map(w => w.t).join(' ');
export const needsReview = w => !w.ok && (w.c < THRESHOLD || Boolean(w.ent));
export const isUnclear = seg => ['unclear', 'overlap', 'manual'].includes(seg.kind) && !seg.resolved;
export const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// "{text|type|role|conf|alt/alt}" = entity, "[word~0.6~alt/alt]" = low confidence.
export function parseMarkup(src) {
  const out = [];
  const re = /\{([^}]+)\}|\[([^\]]+)\]|([^\s{[]+)/gu;
  for (const m of src.matchAll(re)) {
    if (m[1]) {
      const [t, ent, role, c, alts] = m[1].split('|');
      out.push({ t, c: c ? Number(c) : 0.95, ent: ent || null, role: role || null, alts: alts ? alts.split('/') : [], ok: false });
    } else if (m[2]) {
      const [t, c, alts] = m[2].split('~');
      out.push({ t, c: Number(c), ent: null, role: null, alts: alts.split('/'), ok: false });
    } else if (/^[,.।?!]+$/u.test(m[3]) && out.length) out[out.length - 1].t += m[3];
    else out.push({ t: m[3], c: 0.95, ent: null, role: null, alts: [], ok: false });
  }
  return out;
}

// Language per sentence. Ties go to the operator's chosen language, then Hindi.
export function detectLang(s, prior = 'auto') {
  const ws = tokens(s).map(bare).filter(Boolean);
  if (!ws.length) return { lang: prior === 'auto' ? 'hi' : prior, mixed: false, unsupported: false };
  const latin = ws.filter(w => /^[a-z0-9'-]+$/.test(w) && /[a-z]/.test(w)).length;
  const deva = ws.filter(w => /[ऀ-ॿ]/u.test(w)).length;
  const foreign = ws.filter(w => /[؀-ۿঀ-෿฀-῿]/u.test(w)).length;
  if (foreign > ws.length / 2) return { lang: 'other', mixed: false, unsupported: true };
  if (latin > deva) return { lang: 'en', mixed: deva > 0, unsupported: false };
  const score = {};
  for (const k of ['bho', 'mai', 'awa', 'hi']) score[k] = ws.filter(w => MARK[k].has(w)).length + (k === prior ? 0.5 : 0);
  let best = prior in score ? prior : 'hi';
  for (const k of Object.keys(score)) if (score[k] > score[best]) best = k;
  return { lang: best, mixed: latin > 0, unsupported: false };
}

function entityAt(ws, i, names, places) {
  // Returns [length, type] for an entity starting at i, or null.
  const b = ws.map(w => bare(w.t));
  const isNum = x => x !== undefined && (NUM.has(x) || /^[\d०-९][\d०-९,.:/-]*$/u.test(x));
  const isPhone = x => /^[\d०-९]{10}$/u.test(x);
  if (VEH.has(b[i])) {
    let n = 1;
    while (i + n < b.length && n < 10 && ((isNum(b[i + n]) && !isPhone(b[i + n])) || /^[a-z]{1,3}$/.test(b[i + n]) || /^(ए|बी|सी|डी|ई|एफ|जी|एच|जे|के|एल|एम|एन|पी)$/u.test(b[i + n]))) n++;
    if (n >= 3) return [n, 'vehicle'];
  }
  if (/^(up|br)\d{1,2}[a-z]{1,3}\d{3,4}$/.test(b[i])) return [1, 'vehicle'];
  if (isPhone(b[i])) return [1, 'phone'];
  if (isNum(b[i])) {
    let n = 1;
    while (isNum(b[i + n]) && !isPhone(b[i + n])) n++;
    const next = b[i + n];
    if (CLOCK.has(next)) return [n + 1, 'time'];
    if (DATE_UNIT.has(next) || MON.has(next)) return [n + 1, 'date'];
    if (MONEY.has(next) || AREA.has(next)) return [n + 1, 'amount'];
    if (n >= 8) return [n, 'phone'];
    return [n, 'number'];
  }
  if (DAY.has(b[i])) return [b[i + 1] === 'दिन' ? 2 : 1, 'date'];
  if (PLACE.has(b[i]) && ws[i + 1] && /^[ऀ-ॿ]+$/u.test(b[i + 1]) && !MARK.hi.has(b[i + 1]) && !MARK.bho.has(b[i + 1]) && !MARK.mai.has(b[i + 1])) return [2, 'address'];
  if (places.has(b[i])) return [1, 'address'];
  if (names.has(b[i])) return [1, 'name'];
  if (b[i + 1] && SUR.has(b[i + 1]) && !MARK.hi.has(b[i]) && !MARK.bho.has(b[i]) && b[i].length > 1) return [2, 'name'];
  if (b[i - 1] === 'नाम' && !MARK.hi.has(b[i]) && b[i].length > 1) return [1, 'name'];
  return null;
}

const CUES = {
  accused: /आरोपी|मुलजिम|मुल्ज़िम|शक|मरलस|मारा|मारिन|धमकी|चुराया|चोरी कइल/u,
  witness: /गवाह|देखा था|देखले|देखने/u,
};

// Marks names, dates, times, amounts, phones, vehicles and addresses. Never changes the spoken text.
export function extractEntities(words, glossary = []) {
  const names = set(glossary.filter(g => g.kind === 'name').map(g => bare(g.term)));
  const places = set(glossary.filter(g => g.kind === 'place').map(g => bare(g.term)));
  const full = words.map(w => w.t).join(' ');
  const out = [];
  for (let i = 0; i < words.length;) {
    if (words[i].ent) { out.push(words[i++]); continue; }
    const hit = entityAt(words, i, names, places);
    if (!hit) { out.push(words[i++]); continue; }
    const [n, ent] = hit;
    const part = words.slice(i, i + n);
    let role = null;
    if (ent === 'date' || ent === 'time') role = 'when';
    if (ent === 'amount') role = 'property';
    if (ent === 'vehicle') role = 'property';
    if (ent === 'name') role = CUES.witness.test(full) ? 'witness' : CUES.accused.test(full) ? 'accused' : null;
    out.push({ t: part.map(w => w.t).join(' '), c: Math.min(...part.map(w => w.c)), ent, role, alts: part.length === 1 ? part[0].alts : [], ok: false });
    i += n;
  }
  return out;
}

// Word alignment (longest common subsequence). Returns, per word of a, the matching or substituted words of b.
export function align(a, b) {
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = bare(a[i]) === bare(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const res = a.map(() => ({ same: false, alt: null }));
  let i = 0, j = 0, gi = 0, gj = 0;
  const flush = (ei, ej) => {
    const A = ei - gi, B = ej - gj;
    if (A > 0 && B > 0) for (let k = 0; k < A; k++) res[gi + k].alt = k < B ? (k === A - 1 ? b.slice(gj + k, ej).join(' ') : b[gj + k]) : null;
  };
  while (i < n && j < m) {
    if (bare(a[i]) === bare(b[j])) { flush(i, j); res[i].same = true; i++; j++; gi = i; gj = j; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  flush(n, m);
  return res;
}

// Builds words with a confidence estimate from alternative transcripts of the same audio.
// A word missing from any other alternative is capped below the review threshold.
export function wordsFromAlternatives(alts, utteranceConf = null) {
  const main = tokens(alts[0] || '');
  const others = alts.slice(1).filter(Boolean).map(a => align(main, tokens(a)));
  const base = utteranceConf && utteranceConf > 0 ? utteranceConf : 0.85;
  return main.map((t, k) => {
    const disagree = others.filter(o => !o[k].same);
    const c = disagree.length ? Math.min(base, 0.75 - 0.15 * (disagree.length - 1) / Math.max(1, others.length)) : base;
    return { t, c: Math.round(c * 100) / 100, ent: null, role: null, alts: disagree.length ? [...new Set([t, ...disagree.map(o => o[k].alt).filter(Boolean)])].slice(0, 3) : [], ok: false };
  });
}

// Prefers the recogniser's own alternative with the most dialect/glossary words.
// It only picks between things the recogniser heard; differing words stay flagged.
export function rerank(alts, lang, glossary = []) {
  const known = set(glossary.flatMap(g => tokens(g.term)).map(bare));
  const mark = MARK[lang] || new Set();
  const score = s => tokens(s).map(bare).reduce((n, w) => n + (known.has(w) ? 2 : mark.has(w) ? 1 : 0), 0);
  const best = alts.reduce((b, s, i) => (score(s) > score(alts[b]) ? i : b), 0);
  return best ? [alts[best], ...alts.filter((_, i) => i !== best)] : alts;
}

export function glossaryHit(word) {
  const b = bare(word);
  return LEGAL.find(g => g.keys.includes(b)) || null;
}

export function draftHindi(s, lang) {
  const map = TO_HINDI[lang] || {};
  return tokens(s).map(t => { const b = bare(t); return map[b] ? t.replace(new RegExp(b, 'iu'), map[b]) : t; }).join(' ');
}

const FIX = /^(?:नाहीं|नहीं|नहि|ना|nahi|nahin)[\s,।]+(?:साहब[\s,]+)?(?:हम त|हम|मैंने|हमने|maine|हमरा)\s+(.+?)\s+(?:कहा था|कहा है|कहे थे|कहनी ह|कहनी|कहले रहनी|कहने छलहुँ|कहलहुँ|कहे रहेन|kaha tha|kaha hai)[\s.।]*$/iu;
export const correctionPhrase = s => { const m = String(s).trim().match(FIX); return m ? m[1] : null; };

// Finds the one earlier phrase the speaker is correcting: same speaker, same kind of fact, most recent.
export function findCorrection(segs, idx, glossary = []) {
  const seg = segs[idx];
  const phrase = seg && seg.who === 'W' ? correctionPhrase(text(seg)) : null;
  if (!phrase) return null;
  const types = extractEntities(tokens(phrase).map(t => ({ t, c: 1, ent: null, alts: [] })), glossary).map(w => w.ent).filter(Boolean);
  const ent = (seg.words.find(w => w.ent) || {}).ent || types[0] || null;
  if (ent) for (let i = idx - 1; i >= 0; i--) {
    if (segs[i].who !== 'W') continue;
    for (let k = segs[i].words.length - 1; k >= 0; k--) if (segs[i].words[k].ent === ent) return { phrase, seg: i, word: k, old: segs[i].words[k].t };
  }
  return { phrase, seg: -1, word: -1, old: null };
}

// Fills the form only from words that were spoken. Nothing is inferred; empty means "Not mentioned".
export function deriveForm(segs) {
  const f = { when: [], place: [], accused: [], victims: [], witnesses: [], property: [], sequence: [] };
  const key = { when: 'when', place: 'place', accused: 'accused', victim: 'victims', witness: 'witnesses', property: 'property' };
  for (const s of segs) {
    if (s.who !== 'W' || isUnclear(s)) continue;
    for (const w of s.words) {
      const k = key[w.role];
      const v = w.t.replace(/[.,।?!]+$/u, '');
      if (k && !f[k].includes(v)) f[k].push(v);
    }
    const line = text(s);
    if (line) f.sequence.push(line);
  }
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === 'sequence' ? v.map((x, i) => `${i + 1}. ${x}`).join('\n') : v.join(', ')]));
}

// "haan"/"nahi" answer. Anything ambiguous returns null and is asked again; never assumed to be yes.
export function parseAnswer(s) {
  const ws = tokens(s).map(bare);
  const yes = ws.some(w => /^(हाँ|हां|हा|हँ|हूँ|जी|haan|han|yes|सही|ठीक|हौ)$/u.test(w));
  const no = ws.some(w => /^(नहीं|नही|नाहीं|नहि|ना|न|nahi|nahin|no|गलत|ग़लत|नइखे)$/u.test(w));
  const strongYes = ws.some(w => /^(हाँ|हां|हँ|haan|han|yes|हौ)$/u.test(w));
  if (no && strongYes) return null;
  if (no) return 'no';
  return yes ? 'yes' : null;
}

// Everything that still blocks read-back.
export function pending(st) {
  const list = [];
  st.segments.forEach((s, i) => {
    if (isUnclear(s)) list.push({ i, why: 'unclear' });
    if (s.fixAsk) list.push({ i, why: 'correction' });
    if (s.stale) list.push({ i, why: 'translation' });
    if (!isUnclear(s)) s.words.forEach((w, k) => { if (needsReview(w)) list.push({ i, k, why: w.c < THRESHOLD ? 'low' : 'entity' }); });
  });
  return list;
}
export const canSign = st => st.segments.length > 0 && pending(st).length === 0 && st.segments.every(s => s.readback === 'yes');

// Live signal watcher. Feed it RMS levels (0..1) with the time in seconds.
export class SignalMonitor {
  constructor() { this.reset(0); }
  reset(t) { this.loudFrom = null; this.quietFrom = t; this.lastSpeech = t; this.noisy = false; this.noiseStart = 0; this.asked = false; }
  speech(t) { this.lastSpeech = t; this.quietFrom = t; this.asked = false; this.loudFrom = null; }
  push(t, rms) {
    const events = [];
    // Speech has gaps between words; constant loud sound without any recognised word is noise.
    if (rms > 0.035) { if (this.loudFrom === null) { this.loudFrom = t; this.softRun = 0; } this.softRun = 0; this.quietFrom = t; }
    else if (this.loudFrom !== null && (this.softRun = (this.softRun || 0) + 1) > 2) this.loudFrom = null;
    const noisyNow = this.loudFrom !== null && t - this.loudFrom >= 3 && t - this.lastSpeech >= 3;
    if (noisyNow && !this.noisy) { this.noisy = true; this.noiseStart = this.loudFrom; events.push({ type: 'noise-start', at: this.loudFrom }); }
    if (!noisyNow && this.noisy) { this.noisy = false; events.push({ type: 'noise-end', from: this.noiseStart, to: t }); }
    if (!this.noisy && !this.asked && t - Math.max(this.quietFrom, this.lastSpeech) >= 8) { this.asked = true; events.push({ type: 'silence' }); }
    return events;
  }
}

// Why a word or stretch needs a human check. Codes only; the screen turns them into sentences.
const ROLE_FIELD = { when: 'when', place: 'place', accused: 'accused', victim: 'victims', witness: 'witnesses', property: 'property' };
export function flagReasons(seg, w = null) {
  if (!w) {
    if (seg.kind === 'overlap') return [{ code: 'overlap' }];
    if (seg.kind === 'manual') return [{ code: 'manual' }];
    return [{ code: seg.cause === 'no-text' ? 'no-text' : 'noise', options: seg.alts?.length || 0 }];
  }
  const out = [];
  if (seg.fixed && w.alts?.includes(seg.fixed) && w.t !== seg.fixed) out.push({ code: 'corrected', from: seg.fixed, to: w.t });
  else if (w.c < THRESHOLD && w.alts?.length > 1) out.push({ code: 'disagree', heard: w.alts.slice(0, 3), conf: w.c });
  else if (w.c < THRESHOLD) out.push({ code: 'low', conf: w.c });
  if (w.ent) out.push({ code: 'fact', ent: w.ent, field: ROLE_FIELD[w.role] || null });
  return out;
}

// Counts of every check the app ran on one statement, for the "How this was checked" panel.
export function checkSummary(st) {
  const segs = st.segments || [], words = segs.flatMap(s => (isUnclear(s) ? [] : s.words || []));
  const acts = (st.log || []).map(l => l.action);
  const count = re => acts.filter(a => re.test(a)).length;
  return {
    sentences: segs.length,
    words: words.length,
    disagreements: words.filter(w => w.c < THRESHOLD).length,
    facts: words.filter(w => w.ent).length,
    corrections: count(/^speaker-correction$/),
    noisy: segs.filter(s => s.kind === 'unclear' && s.cause !== 'no-text').length,
    noText: segs.filter(s => s.cause === 'no-text').length,
    overlaps: segs.filter(s => s.kind === 'overlap').length,
    humanFixes: count(/^(word-changed|word-confirmed|unclear-resolved|kept-unclear|hindi-changed|english-changed|translation-checked)$/),
    engineSwitches: count(/^engine-switched$/),
    readbackVoice: count(/^readback-(yes|no) \(voice\)$/),
    readbackButton: count(/^readback-(yes|no) \(button\)$/),
    rerecorded: count(/^sentence-(rerecorded|retyped)$/),
  };
}

// Officer's spoken command in review. Order matters: stop/skip/repeat/keep win over yes/no,
// and anything else is a correction that still needs a spoken or tapped "sahi hai" to save.
const CMD = {
  stop: /^(बंद( करो| कर दो)?|रुको|रुकिए|बस|stop|band karo)$/u,
  next: /^(अगला|अगले|आगे|आगे बढ़ो|छोड़ो|छोड़ दो|next|agla|skip)$/u,
  repeat: /^(फिर से|फिर से सुनाओ|दोबारा|दोबारा सुनाओ|सुनाओ|फिर सुनाओ|repeat|phir se)$/u,
  keep: /^(साफ़ नहीं|साफ नहीं|साफ़ नहीं है|साफ नहीं है|रहने दो|ऐसे ही रखो|saaf nahi|saaf nahin)$/u,
};
export function parseReviewCommand(s) {
  const t = String(s || '').trim().replace(/[.,!?।]+$/u, '').replace(/\s+/g, ' ').toLowerCase();
  if (!t) return null;
  for (const [cmd, re] of Object.entries(CMD)) if (re.test(t)) return { cmd };
  const a = tokens(t).length <= 3 ? parseAnswer(t) : null;
  if (a) return { cmd: a };
  return { cmd: 'text', value: String(s).trim().replace(/[.!?।]+$/u, '') };
}
