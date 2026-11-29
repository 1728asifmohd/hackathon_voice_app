// Shared UI helpers: escaping templates, language toggle, dialogs, transcript rows.
import { settings } from './store.js';
import { needsReview, isUnclear, glossaryHit, clock, THRESHOLD } from './nlp.js';

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const put = v => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(put).join('') : v === false || v == null ? '' : esc(v));
export const h = (parts, ...vals) => new Raw(parts.reduce((a, p, i) => a + p + (i < vals.length ? put(vals[i]) : ''), ''));

let ui = settings.get('ui', 'en');
export const uiLang = () => ui;
export function setUiLang(v) { ui = v; settings.set('ui', v); document.documentElement.lang = v; }
export const T = (hi, en) => (ui === 'hi' ? hi : en);

export const LANGS = { auto: ['अपने आप पहचानें', 'Auto-detect'], bho: ['भोजपुरी', 'Bhojpuri'], mai: ['मैथिली', 'Maithili'], awa: ['अवधी', 'Awadhi'], hi: ['हिंदी', 'Hindi'], en: ['अंग्रेज़ी', 'English'], other: ['दूसरी भाषा', 'Other language'] };
export const TYPES = { fir: ['FIR', 'FIR'], witness: ['गवाह का बयान (पुलिस)', 'Witness statement (police)'], client: ['मुवक्किल का बयान', 'Client briefing'] };
export const STATUS = { draft: ['ड्राफ़्ट', 'Draft'], review: ['जाँच बाकी', 'Needs review'], signed: ['हस्ताक्षरित', 'Signed'] };
export const ENT = { name: ['नाम', 'Name'], date: ['तारीख', 'Date'], time: ['समय', 'Time'], amount: ['रकम / नाप', 'Amount'], phone: ['फ़ोन नंबर', 'Phone number'], vehicle: ['गाड़ी नंबर', 'Vehicle number'], address: ['पता', 'Address'], number: ['संख्या', 'Number'] };
export const FIELDS = { when: ['घटना की तारीख / समय', 'Incident date / time'], place: ['स्थान', 'Place'], accused: ['आरोपी', 'Accused'], victims: ['पीड़ित', 'Victims'], witnesses: ['गवाह', 'Witnesses'], property: ['संपत्ति / रकम', 'Property / amount'], sequence: ['घटनाक्रम (बोले गए शब्दों में)', 'Sequence of events (as spoken)'] };
export const L = p => (p ? T(p[0], p[1]) : '');
export const chip = l => ({ bho: 'BHO', mai: 'MAI', awa: 'AWA', hi: 'HI', en: 'EN', other: '??' })[l] || l;
export const when = iso => new Date(iso).toLocaleString(ui === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 3500);
}

// Bottom sheet. onClick(act, element, sheet) handles data-act buttons; "close" is built in.
export function sheet(html, onClick = () => {}) {
  const d = document.getElementById('sheet');
  d.innerHTML = String(html);
  d.onclick = e => {
    if (e.target === d) return d.close();
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') d.close(); else onClick(b.dataset.act, b, d);
  };
  if (!d.open) d.showModal();
  return d;
}
export const closeSheet = () => { const d = document.getElementById('sheet'); if (d.open) d.close(); };

export function marker(seg) {
  if (seg.kind === 'overlap') return '[overlapping speech]';
  if (seg.kind === 'manual') return `[${T('हाथ से लिखें', 'Manual transcription needed')} ${clock(seg.start)}]`;
  return `[unclear ${clock(seg.start)}]`;
}

// Words of one sentence. Every flag is a real button so it works with a keyboard.
export function wordsHtml(seg, i, review) {
  if (isUnclear(seg)) return review ? h`<button class="unclear" data-act="unclear" data-i="${i}">${marker(seg)}</button>` : h`<span class="unclear">${marker(seg)}</span>`;
  return seg.words.map((w, k) => {
    const g = glossaryHit(w.t);
    const flag = needsReview(w) ? (w.c < THRESHOLD ? 'low' : 'ent') : w.ok && (w.ent || w.alts.length) ? 'okd' : '';
    if (review && (flag || !g)) return h`<button class="w ${flag} ${g ? 'legal' : ''}" data-act="word" data-i="${i}" data-k="${k}">${w.t}</button> `;
    if (g) return h`<button class="w legal ${flag}" data-act="legal" data-t="${w.t}">${w.t}</button> `;
    return h`<span class="w ${flag}">${w.t}</span> `;
  });
}

export function row(seg, i, { review = false, en = false } = {}) {
  const tr = en ? seg.en : seg.hi;
  return h`<li class="row ${seg.who === 'O' ? 'q' : 'a'} rb-${seg.readback || 'none'}" data-row="${i}">
    <div class="rowmeta"><span class="who">${seg.who === 'O' ? T('अधिकारी', 'Officer') : T('बोलने वाला', 'Speaker')}</span>
      <span class="chip c-${seg.lang}">${chip(seg.lang)}</span>${seg.mixed ? h`<span class="chip c-mix">+EN</span>` : ''}
      <time>${clock(seg.start)}</time>
      ${review ? h`<button class="mini" data-act="play" data-i="${i}" aria-label="${T('सुनें', 'Play this sentence')}">▶</button><button class="mini" data-act="more" data-i="${i}" aria-label="${T('और विकल्प', 'More options')}">⋯</button>` : ''}</div>
    <div class="cols"><p class="orig" lang="hi">${wordsHtml(seg, i, review)}</p>
    <div class="trans"><p lang="${en ? 'en' : 'hi'}">${isUnclear(seg) ? '—' : tr || (en ? T('अंग्रेज़ी अनुवाद: key सेट नहीं है', 'English: key not set') : '—')}</p>
      ${seg.hiDraft && !en && !isUnclear(seg) ? h`<small>${T('शब्द-दर-शब्द ड्राफ़्ट', 'Word-by-word draft')}</small>` : ''}
      ${review && seg.stale ? h`<button class="stale" data-act="trans" data-i="${i}">${T('अनुवाद जाँचें', 'Check translation')}</button>` : ''}
      ${seg.fixAsk && review ? h`<button class="stale" data-act="fix" data-i="${i}">${T('सुधार देखें', 'Speaker corrected something')}</button>` : ''}
      ${seg.fixed ? h`<small class="fixed">${T('बोलने वाले ने सुधारा', 'Corrected by speaker')}: <s>${seg.fixed}</s></small>` : ''}</div></div></li>`;
}

export function showLegal(word) {
  const g = glossaryHit(word);
  if (g) sheet(h`<h2 lang="hi">${word}</h2><p class="mean" lang="hi">${g.hi}</p><p class="mean">${g.en}</p><button class="btn wide" data-act="close">${T('ठीक है', 'Close')}</button>`);
}
export const paneHead = en => h`<div class="panehead"><span>${T('जैसा बोला गया', 'Exactly as spoken')}</span><span class="seg2"><button data-act="pane" data-v="hi" aria-pressed="${!en}">हिंदी</button><button data-act="pane" data-v="en" aria-pressed="${en}">English</button></span></div>`;
