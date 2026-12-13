// Builds and edits sentences. Every change to the legal record goes through here so it is logged.
import { parseMarkup, extractEntities, wordsFromAlternatives, rerank, detectLang, draftHindi, findCorrection, text, tokens, bare } from './nlp.js';
import { glossary, log, uid } from './store.js';
import { marker } from './ui.js';

export const newSeg = o => ({ id: uid(), who: 'W', start: 0, end: 0, kind: 'speech', lang: 'hi', mixed: false, words: [], hi: '', en: '', hiDraft: false, readback: null, stale: false, ...o });

const joinedLatin = (words, lang) => lang !== 'en' && words.some(w => /[A-Za-z]{2,}/.test(w.t));

let cache;
export async function loadDemos() {
  return cache ||= Promise.all(['demos', 'timings'].map(f => fetch(`/demos/${f}.json`).then(r => r.json()))).then(([demos, times]) => demos.map(d => ({
    ...d, duration: times[d.id].duration,
    segments: d.segments.map((s, i) => {
      const [start, end] = times[d.id].segments[i];
      const words = s.src ? parseMarkup(s.src) : [];
      return { who: s.who, start, end, kind: s.kind || 'speech', lang: s.lang, mixed: joinedLatin(words, s.lang), words, hi: s.hi || '', en: s.en || '', alts: s.alts || [], altsHi: s.altsHi || [], altsEn: s.altsEn || [], onFix: s.fixed || null };
    }),
  })));
}

export function segFromSpeech(st, { alts, conf, start, end, failed }, who) {
  if (failed || !alts.length) return newSeg({ who, start, end, kind: 'unclear', cause: 'no-text', lang: st.lang === 'auto' ? 'hi' : st.lang, alts: [], altsHi: [] });
  const g = glossary();
  const ranked = rerank(alts, st.lang, g);
  const det = detectLang(ranked[0], st.lang);
  if (det.unsupported) return newSeg({ who, start, end, kind: 'manual', lang: 'other', alts: [], altsHi: [] });
  const words = extractEntities(wordsFromAlternatives(ranked, conf), g);
  return newSeg({ who, start, end, lang: det.lang, mixed: det.mixed, words, hi: draftHindi(ranked[0], det.lang), hiDraft: det.lang !== 'hi', stale: det.lang !== 'hi' });
}

// Adds a sentence, then applies a spoken self-correction if it is one.
export function addSeg(st, seg) {
  st.segments.push(seg);
  const idx = st.segments.length - 1;
  const fix = seg.kind === 'speech' ? findCorrection(st.segments, idx, glossary()) : null;
  if (!fix) return null;
  if (fix.seg < 0) { seg.fixAsk = true; return fix; }
  const target = st.segments[fix.seg], w = target.words[fix.word];
  if (bare(w.t) === bare(fix.phrase)) return null;
  w.t = fix.phrase; w.ok = false; w.alts = [fix.phrase, fix.old];
  target.fixed = fix.old; target.readback = null;
  if (target.onFix) Object.assign(target, target.onFix);
  else { target.hi = target.hi.replace(fix.old, fix.phrase); target.stale = true; }
  log(st, 'speaker-correction', fix.old, fix.phrase, fix.seg);
  return fix;
}

export function confirmWord(st, i, k) {
  const w = st.segments[i].words[k];
  w.ok = true;
  log(st, 'word-confirmed', w.t, w.t, i);
}

export function replaceWord(st, i, k, value) {
  const s = st.segments[i], w = s.words[k], now = value.trim();
  if (!now) return;
  if (now === w.t) return confirmWord(st, i, k);
  log(st, 'word-changed', w.t, now, i);
  s.hi = s.hi.replace(w.t, now);
  w.t = now; w.ok = true;
  s.stale = true; s.readback = null;
}

// Types in an unclear stretch. Entities found in it are flagged for confirmation again.
export function resolveUnclear(st, i, value, altIndex = -1) {
  const s = st.segments[i], v = value.trim();
  if (!v) return;
  log(st, 'unclear-resolved', marker(s), v, i);
  const d = detectLang(v, s.lang);
  s.words = extractEntities(tokens(v).map(t => ({ t, c: 1, ent: null, role: null, alts: [], ok: false })), glossary());
  s.lang = d.lang; s.mixed = d.mixed; s.resolved = true; s.readback = null;
  if (altIndex >= 0 && s.altsHi?.[altIndex]) { s.hi = s.altsHi[altIndex]; s.en = s.altsEn[altIndex]; } else { s.hi = draftHindi(v, d.lang); s.hiDraft = d.lang !== 'hi'; s.en = ''; s.stale = true; }
}
export function keepUnclear(st, i) {
  const s = st.segments[i], m = s.kind === 'overlap' ? '[overlapping speech]' : marker(s);
  log(st, 'kept-unclear', m, m, i);
  s.words = [{ t: m, c: 1, ent: null, role: null, alts: [], ok: true }];
  s.hi = m; s.en = m; s.resolved = true; s.readback = null;
}

export function setTranslation(st, i, hi, en) {
  const s = st.segments[i];
  if (hi !== s.hi) log(st, 'hindi-changed', s.hi, hi, i);
  if (en !== s.en) log(st, 'english-changed', s.en, en, i);
  if (hi === s.hi && en === s.en) log(st, 'translation-checked', hi, hi, i);
  Object.assign(s, { hi, en, stale: false, hiDraft: false });
}

// Read-back said "nahi": the sentence is replaced, the old one stays in the log.
export function replaceSentence(st, i, value, hi, en, clipId) {
  const s = st.segments[i], old = text(s);
  log(st, clipId ? 'sentence-rerecorded' : 'sentence-retyped', old, value, i);
  const d = detectLang(value, s.lang);
  // Facts the speaker repeated keep their form role (victim, accused, place…); changed facts lose it.
  const roles = new Map(s.words.filter(w => w.role).map(w => [bare(w.t), w.role]));
  s.words = extractEntities(tokens(value).map(t => ({ t, c: 1, ent: null, role: null, alts: [], ok: true })), glossary())
    .map(w => ({ ...w, role: w.role || roles.get(bare(w.t)) || null, ok: true }));
  if (clipId) s.clipId = clipId;
  Object.assign(s, { lang: d.lang, mixed: d.mixed, hi, en, hiDraft: false, stale: false, readback: null, fixed: old });
}
