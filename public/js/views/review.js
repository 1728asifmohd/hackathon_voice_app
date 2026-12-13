import { h, T, L, row, paneHead, showLegal, sheet, closeSheet, toast, marker, LANGS, ENT, FIELDS, when, chip } from '../ui.js';
import { getStatement, putStatement, log } from '../store.js';
import { playClip, playBuffer, loadStatementAudio, stopPlayback, playbackEnded } from '../audio.js';
import { listenAnswer, browserSttAvailable } from '../stt.js';
import { pending, deriveForm, text, isUnclear, correctionPhrase, flagReasons, checkSummary, clock, parseReviewCommand } from '../nlp.js';
import { confirmWord, replaceWord, resolveUnclear, keepUnclear, setTranslation, newSeg, replaceSentence } from '../segments.js';
import { recover } from './record.js';

export const formValues = st => { const d = deriveForm(st.segments); return Object.fromEntries(Object.keys(FIELDS).map(k => [k, st.form[k] ?? d[k]])); };
export const logList = st => h`<ol class="log">${st.log.map(l => h`<li><small>${when(l.at)} · ${l.who}${l.seg === null ? '' : ` · #${l.seg + 1}`}</small><b>${l.action}</b>${l.old !== l.now && l.old ? h`<s lang="hi">${l.old}</s>` : ''}<span lang="hi">${l.new}</span></li>`)}</ol>`;

// "Why flagged?": the rule behind each flag, in plain words.
const pct = c => Math.round(c * 100);
export function reasonText(r, seg) {
  switch (r.code) {
    case 'disagree': return T(`दो अलग लिखाइयों में यहाँ फ़र्क़ आया: ${r.heard.join(' / ')}। इसलिए भरोसा ${pct(r.conf)}% है, 80% से कम।`, `Two independent transcriptions disagreed here: ${r.heard.join(' / ')}. Confidence is ${pct(r.conf)}%, below the 80% bar.`);
    case 'low': return T(`पहचानने वाले का भरोसा ${pct(r.conf)}% है, 80% से कम।`, `The recogniser's confidence is ${pct(r.conf)}%, below the 80% bar.`);
    case 'corrected': return T(`बोलने वाले ने खुद सुधारा: "${r.from}" की जगह "${r.to}"। पुराना शब्द रिकॉर्ड में रहेगा।`, `The speaker corrected this: "${r.from}" became "${r.to}". The old words stay in the edit log.`);
    case 'fact': return T(`यह ${L(ENT[r.ent])} है। नाम, तारीख और संख्याएँ हमेशा पक्की की जाती हैं, क्योंकि एक गलती केस बदल सकती है।`, `Type: ${L(ENT[r.ent])}. Names, dates and numbers are always confirmed, because one wrong fact can change a case.`) + (r.field ? ' ' + T(`यह "${L(FIELDS[r.field])}" में जाएगा।`, `It fills the "${L(FIELDS[r.field])}" field.`) : '');
    case 'noise': return T(`${clock(seg.start)} पर शोर बहुत था, इसलिए शब्द नहीं लिखे गए। आवाज़ सहेजी गई है।`, `Too much noise at ${clock(seg.start)}, so no words were written. The audio is saved.`) + (r.options ? ' ' + T(`${r.options} संभावित पढ़ाई नीचे हैं।`, `${r.options} possible readings are below.`) : '');
    case 'no-text': return T('बोलना सुना गया पर लिखाई नहीं लौटी (सेवा बंद या इंटरनेट नहीं)। आवाज़ सहेजी गई है।', 'Speech was heard but no text came back (service down or offline). The audio is saved.');
    case 'overlap': return T('दो लोग एक साथ बोले। किसने क्या कहा, यह मशीन तय नहीं करती।', 'Two people spoke at once. The app does not guess who said what.');
    case 'manual': return T('इस हिस्से की लिखाई नहीं हुई। सुनकर लिखें।', 'This part was not transcribed. Listen and type it.');
    default: return '';
  }
}
const whyBox = (seg, w) => { const rs = flagReasons(seg, w).map(r => reasonText(r, seg)).filter(Boolean); return rs.length ? h`<div class="why"><b>${T('क्यों चिह्नित?', 'Why flagged?')}</b><ul>${rs.map(x => h`<li>${x}</li>`)}</ul></div>` : ''; };

export function checksStrip(st) {
  const c = checkSummary(st);
  // [count, Hindi, English singular, English plural]; the first three always show, the rest only when they happened.
  const items = [
    [c.words, 'शब्द', 'word', 'words'], [c.disagreements, 'शक वाले शब्द', 'unsure word', 'unsure words'], [c.facts, 'नाम/तारीख/संख्या', 'fact to confirm', 'facts to confirm'],
    [c.corrections, 'बोलने वाले के सुधार', 'speaker correction', 'speaker corrections'], [c.noisy, 'शोर वाले हिस्से', 'noisy stretch', 'noisy stretches'], [c.overlaps, 'एक साथ बोलना', 'overlap', 'overlaps'],
    [c.noText, 'बिना लिखाई', 'piece with no text', 'pieces with no text'], [c.engineSwitches, 'मोड बदला', 'mode switch', 'mode switches'], [c.humanFixes, 'इंसान ने जाँचा', 'human check', 'human checks'],
    [c.readbackVoice, 'आवाज़ से हाँ/नहीं', 'voice answer', 'voice answers'], [c.readbackButton, 'बटन से हाँ/नहीं', 'button answer', 'button answers'], [c.rerecorded, 'दोबारा रिकॉर्ड', 're-recorded line', 're-recorded lines'],
  ].filter(([n], i) => i < 3 || n > 0).map(([n, hi, one, many]) => [n, T(hi, n === 1 ? one : many)]);
  return h`<section class="checks" aria-label="${T('जाँच का सार', 'Checks run')}"><b>${T('इस बयान की जाँच कैसे हुई', 'How this statement was checked')}</b><div>${items.map(([n, l]) => h`<span><i>${n}</i> ${l}</span>`)}</div><a href="#/how">${T('यह कैसे काम करता है', 'How it works')} →</a></section>`;
}

export async function review(root, ctx, id) {
  let st = await getStatement(id);
  if (!st) return ctx.go('home');
  if (st.status === 'signed') return ctx.go('export', id);
  if (st.status === 'draft') { if (!await recover(st)) { if (!st.segments.length) return ctx.go('record', id); st.status = 'review'; await putStatement(st); } }
  let en = false;

  function paint() {
    const y = scrollY, p = pending(st), f = formValues(st);
    root.innerHTML = String(h`<div class="review"><header class="top"><h1>${T('जाँच', 'Review')}: ${st.speaker}</h1><p class="hint">${T('पीला = पक्का नहीं। नीली रेखा = नाम, तारीख, नंबर पक्का करें। लाल = साफ़ नहीं सुना गया।', 'Yellow = unsure. Blue = confirm this name, date or number. Red = not heard clearly.')}</p></header>
      ${checksStrip(st)}
      ${paneHead(en)}<ol class="rows">${st.segments.map((s, i) => row(s, i, { review: true, en }))}</ol>
      <button class="btn" data-act="addline">${T('छूटा वाक्य जोड़ें', 'Add a missed sentence')}</button>
      <section class="form"><h2>${T('विवरण', 'Details')}</h2><p class="hint">${T('केवल बोली गई बातों से भरा गया है।', 'Filled only from what was spoken.')}</p>
        ${Object.entries(FIELDS).map(([k, v]) => h`<label class="f">${L(v)}<textarea data-field="${k}" rows="${k === 'sequence' ? 6 : 1}" lang="hi" placeholder="${T('नहीं बताया', 'Not mentioned')}">${f[k]}</textarea></label>`)}</section>
      <details><summary>${T('बदलाव का रिकॉर्ड', 'Edit log')} (${st.log.length})</summary>${logList(st)}</details>
      <footer class="dock solo"><span class="count">${p.length ? h`<b>${p.length}</b> ${T('जगह जाँच बाकी', 'left to check')}` : T('सब जाँच लिया', 'All checked')}</span>
        ${p.length && canVoice ? h`<button class="btn ${voice ? 'danger' : ''}" data-act="voice">${voice ? T('आवाज़ बंद', 'Stop voice') : T('🎤 आवाज़ से जाँचें', '🎤 Check by voice')}</button>` : ''}${p.length ? h`<button class="btn" data-act="next">${T('अगला', 'Next one')}</button>` : ''}<button class="btn primary" data-act="readback" ${p.length ? 'disabled' : ''}>${T('पढ़कर सुनाएँ', 'Read back')}</button></footer></div>`);
    scrollTo(0, y);
  }
  const save = async () => { await putStatement(st); closeSheet(); paint(); };
  const play = fn => fn().catch(() => toast(T('आवाज़ नहीं मिली', 'Audio could not be played')));

  function wordSheet(i, k) {
    const s = st.segments[i], w = s.words[k];
    const total = s.words.reduce((n, x) => n + x.t.length + 1, 0);
    const before = s.words.slice(0, k).reduce((n, x) => n + x.t.length + 1, 0) + w.t.length / 2;
    const alts = [...new Set([w.t, ...w.alts])].slice(0, 3);
    const d = sheet(h`<h2 lang="hi">${w.t}</h2>${whyBox(s, w)}
      <button class="btn wide" data-act="play">▶ ${T('5 सेकंड सुनें', 'Play 5 seconds')}</button>
      <div class="alts">${alts.map((a, n) => h`<button class="alt" lang="hi" data-act="alt" data-v="${a}">${a}${n === 0 ? h`<small>${T('यही सही है', 'This is right')}</small>` : ''}</button>`)}</div>
      <label class="f">${T('या सही शब्द लिखें', 'Or type what was said')}<input id="wv" lang="hi" value="${w.t}" maxlength="120"></label>
      <div class="pair"><button class="btn" data-act="close">${T('बंद करें', 'Close')}</button><button class="btn primary" data-act="type">${T('सहेजें', 'Save')}</button></div>`, (act, el) => {
      if (act === 'play') return play(() => playClip(st, s, before / total));
      replaceWord(st, i, k, act === 'alt' ? el.dataset.v : d.querySelector('#wv').value);
      save();
    });
    return play(() => playClip(st, s, before / total));
  }
  function unclearSheet(i) {
    const s = st.segments[i];
    const d = sheet(h`<h2>${marker(s)}</h2>${whyBox(s)}<button class="btn wide" data-act="play">▶ ${T('फिर सुनें', 'Play again')}</button>
      ${s.alts?.length ? h`<div class="alts">${s.alts.slice(0, 3).map((a, n) => h`<button class="alt" lang="hi" data-act="alt" data-n="${n}">${a}</button>`)}</div>` : ''}
      <label class="f">${T('जो सुना, वही लिखें', 'Type exactly what you hear')}<textarea id="uv" rows="3" lang="hi"></textarea></label>
      <div class="pair"><button class="btn" data-act="keep">${T('साफ़ नहीं है, ऐसे ही रखें', 'Cannot be heard, keep mark')}</button><button class="btn primary" data-act="type">${T('सहेजें', 'Save')}</button></div>`, (act, el) => {
      if (act === 'play') return hear();
      if (act === 'alt') resolveUnclear(st, i, s.alts[el.dataset.n], Number(el.dataset.n));
      if (act === 'keep') keepUnclear(st, i);
      if (act === 'type') { const v = d.querySelector('#uv').value; if (!v.trim()) return; resolveUnclear(st, i, v); }
      save();
    });
    const hear = () => play(async () => playBuffer(await loadStatementAudio(st), s.start, s.kind === 'manual' ? Math.max(5, s.end - s.start) : 5));
    return hear();
  }
  function transSheet(i) {
    const s = st.segments[i];
    const d = sheet(h`<h2>${T('अनुवाद जाँचें', 'Check translation')}</h2><blockquote lang="hi">${text(s)}</blockquote>
      <label class="f">${T('मानक हिंदी', 'Standard Hindi')}<textarea id="th" rows="3" lang="hi">${s.hi}</textarea></label><label class="f">English<textarea id="te" rows="3" lang="en">${s.en}</textarea></label>
      <div class="pair"><button class="btn" data-act="close">${T('बाद में', 'Later')}</button><button class="btn primary" data-act="ok">${T('अनुवाद सही है', 'Translation is right')}</button></div>`, () => { setTranslation(st, i, d.querySelector('#th').value.trim(), d.querySelector('#te').value.trim()); save(); });
  }
  function moreSheet(i) {
    const s = st.segments[i];
    const d = sheet(h`<h2>${T('वाक्य', 'Sentence')} ${i + 1}</h2>
      <label class="f">${T('भाषा', 'Language')}<select id="ml">${['bho', 'mai', 'awa', 'hi', 'en', 'other'].map(k => h`<option value="${k}" ${k === s.lang ? 'selected' : ''}>${L(LANGS[k])}</option>`)}</select></label>
      <label class="f">${T('किसने बोला', 'Who spoke')}<select id="mw"><option value="W" ${s.who === 'W' ? 'selected' : ''}>${T('बोलने वाला', 'Speaker')}</option><option value="O" ${s.who === 'O' ? 'selected' : ''}>${T('अधिकारी', 'Officer')}</option></select></label>
      <button class="btn wide" data-act="trans">${T('अनुवाद बदलें', 'Edit translation')}</button>
      <div class="pair"><button class="btn" data-act="close">${T('बंद करें', 'Close')}</button><button class="btn primary" data-act="ok">${T('सहेजें', 'Save')}</button></div>`, act => {
      if (act === 'trans') return transSheet(i);
      const l = d.querySelector('#ml').value, w = d.querySelector('#mw').value;
      if (l !== s.lang) { log(st, 'language-changed', chip(s.lang), chip(l), i); s.lang = l; }
      if (w !== s.who) { log(st, 'speaker-changed', s.who, w, i); s.who = w; s.readback = null; }
      save();
    });
  }
  function fixSheet(i) {
    const s = st.segments[i], phrase = correctionPhrase(text(s));
    const earlier = st.segments.map((x, n) => ({ x, n })).filter(({ x, n }) => n < i && x.who === 'W' && !isUnclear(x));
    const d = sheet(h`<h2>${T('बोलने वाले ने कुछ सुधारा', 'The speaker corrected something')}</h2><blockquote lang="hi">${text(s)}</blockquote>
      ${earlier.length ? h`<label class="f">${T('कौन सा वाक्य?', 'Which sentence?')}<select id="fs">${earlier.map(({ x, n }) => h`<option value="${n}">${n + 1}. ${text(x)}</option>`)}</select></label><label class="f">${T('सुधरा हुआ वाक्य (केवल वही हिस्सा बदलें)', 'Corrected sentence (change only that phrase)')}<textarea id="fv" rows="3" lang="hi">${text(earlier.at(-1).x)}</textarea></label>` : ''}
      <div class="pair"><button class="btn" data-act="none">${T('कुछ नहीं बदलना', 'Nothing to change')}</button>${earlier.length ? h`<button class="btn primary" data-act="ok">${T('सहेजें', 'Save')}</button>` : ''}</div><p class="hint">${phrase || ''}</p>`, act => {
      s.fixAsk = false;
      if (act === 'ok') {
        const n = Number(d.querySelector('#fs').value), t = st.segments[n], v = d.querySelector('#fv').value.trim();
        if (v && v !== text(t)) { replaceSentence(st, n, v, t.hi, t.en, null); t.stale = true; t.words.forEach(w => { if (w.ent) w.ok = false; }); }
      } else log(st, 'correction-dismissed', phrase || '', '', i);
      save();
    });
    const sel = d.querySelector('#fs');
    if (sel) { sel.value = earlier.at(-1).n; sel.onchange = () => { d.querySelector('#fv').value = text(st.segments[sel.value]); }; }
  }
  const open = (why, i, k) => { document.querySelector(`[data-row="${i}"]`)?.scrollIntoView({ block: 'center' }); return ({ unclear: unclearSheet, translation: transSheet, correction: fixSheet, low: wordSheet, entity: wordSheet })[why](i, k); };

  // ---- Check by voice: the officer works through the flags hands-free ----
  const canVoice = ctx.config.serverStt || browserSttAvailable;
  let voice = null; // { listen, skipped:Set }
  let note = '';
  const status = msg => {
    const d = document.getElementById('sheet');
    if (!d?.open) return;
    let el = d.querySelector('.vstat');
    if (!el) { el = document.createElement('p'); el.className = 'vstat'; el.setAttribute('role', 'status'); d.prepend(el); }
    el.textContent = msg;
  };
  const click = sel => { const b = document.querySelector('#sheet ' + sel); if (b) b.click(); return Boolean(b); };
  // A finishing button saves asynchronously and then closes the sheet; wait for that before opening the next.
  const finish = async sel => {
    if (!click(sel)) return false;
    for (let t = 0; t < 50 && document.getElementById('sheet')?.open; t++) await new Promise(r => setTimeout(r, 100));
    return true;
  };
  const field = sel => document.querySelector('#sheet ' + sel);
  function stopVoice(msg) {
    if (!voice) return;
    voice.listen?.cancel(); voice = null;
    if (msg) toast(msg);
    paint();
  }
  // Returns true when this flag is finished (saved, kept or skipped).
  async function command(n, c) {
    const key = `${n.why}:${n.i}:${n.k}`;
    if (c.cmd === 'stop') { closeSheet(); stopVoice(T('आवाज़ से जाँच बंद', 'Voice check stopped')); return true; }
    if (c.cmd === 'next') { voice.skipped.add(key); closeSheet(); return true; }
    if (c.cmd === 'repeat') { click('[data-act=play]'); await new Promise(r => setTimeout(r, 400)); await playbackEnded(); return false; }
    if (n.why === 'low' || n.why === 'entity') {
      const inp = field('#wv'), w = st.segments[n.i].words[n.k];
      if (c.cmd === 'yes') return inp && inp.value.trim() !== w.t ? finish('[data-act=type]') : finish('[data-act=alt]');
      if (c.cmd === 'text' && inp) { inp.value = c.value; note = T(`सुना: "${c.value}"। सहेजने के लिए "सही है" बोलें।`, `Heard "${c.value}". Say "sahi hai" to save it.`); return false; }
      note = (T('सही शब्द बोलें, या "अगला"।', 'Say the right word, or "agla" to skip.')); return false;
    }
    if (n.why === 'unclear') {
      const ta = field('#uv');
      if (c.cmd === 'keep') return finish('[data-act=keep]');
      if (c.cmd === 'yes') { if (ta?.value.trim()) return finish('[data-act=type]'); note = (T('पहले बोलें कि क्या कहा गया था।', 'First say what was said.')); return false; }
      if (c.cmd === 'text' && ta) { ta.value = c.value; note = T(`सुना: "${c.value}"। सहेजने के लिए "सही है" बोलें।`, `Heard "${c.value}". Say "sahi hai" to save it.`); return false; }
      note = (T('जो सुना वह बोलें, या "साफ़ नहीं"।', 'Say what you hear, or "saaf nahi" to keep the mark.')); return false;
    }
    if (n.why === 'translation') {
      if (c.cmd === 'yes') return finish('[data-act=ok]');
      note = (T('अनुवाद बदलना हो तो टाइप करें, या "अगला"।', 'To change the translation, type it, or say "agla".')); return false;
    }
    if (n.why === 'correction') {
      if (c.cmd === 'yes') return finish('[data-act=ok]');
      if (c.cmd === 'no') return finish('[data-act=none]');
    }
    note = (T('"सही है", "नहीं" या "अगला" बोलें।', 'Say "sahi hai", "nahi" or "agla".')); return false;
  }
  async function voiceLoop() {
    while (voice) {
      const n = pending(st).find(x => !voice.skipped.has(`${x.why}:${x.i}:${x.k}`));
      if (!n) { stopVoice(pending(st).length ? T('छोड़े गए निशान बाकी हैं।', 'Only skipped flags are left.') : T('सब जाँच लिया।', 'All checked.')); return; }
      await open(n.why, n.i, n.k);
      await playbackEnded();
      for (let tries = 0, done = false; voice && !done;) {
        if (!document.getElementById('sheet')?.open) return stopVoice();
        status(note || T('सुन रहे हैं: "सही है", "अगला", "फिर से", या सही शब्द बोलें', 'Listening: "sahi hai", "agla", "phir se", or say the right word'));
        note = '';
        voice.listen = listenAnswer({ server: ctx.config.serverStt, ms: 8000 });
        const out = await voice.listen.result;
        if (!voice) return;
        const c = out ? parseReviewCommand(out.alts[0]) : null;
        if (!c) { if (++tries >= 3) { status(T('आवाज़ नहीं सुनी। बटन इस्तेमाल करें।', 'Nothing heard. Use the buttons.')); return stopVoice(); } continue; }
        tries = 0;
        log(st, 'voice-command', '', c.cmd === 'text' ? c.value : c.cmd, n.i);
        done = await command(n, c);
      }
    }
  }

  root.onclick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act, i = Number(b.dataset.i);
    if (a === 'legal') showLegal(b.dataset.t);
    if (a === 'pane') { en = b.dataset.v === 'en'; paint(); }
    if (a === 'word') wordSheet(i, Number(b.dataset.k));
    if (a === 'unclear') unclearSheet(i);
    if (a === 'trans') transSheet(i);
    if (a === 'fix') fixSheet(i);
    if (a === 'more') moreSheet(i);
    if (a === 'next') { const n = pending(st)[0]; if (n) open(n.why, n.i, n.k); }
    if (a === 'voice') { if (voice) stopVoice(); else { voice = { skipped: new Set() }; paint(); voiceLoop(); } }
    if (a === 'play') { const s = st.segments[i]; play(async () => playBuffer(await loadStatementAudio(st, s.clipId), s.clipId ? 0 : s.start, s.clipId ? undefined : s.end - s.start)); }
    if (a === 'addline') { st.segments.push(newSeg({ kind: 'manual', start: st.duration, end: st.duration, alts: [] })); log(st, 'sentence-added', '', '', st.segments.length - 1); await putStatement(st); paint(); unclearSheet(st.segments.length - 1); }
    if (a === 'readback') ctx.go('readback', id);
  };
  root.onchange = async e => {
    const k = e.target.dataset?.field;
    if (!k) return;
    log(st, `field-${k}`, formValues(st)[k], e.target.value.trim());
    st.form[k] = e.target.value.trim();
    await putStatement(st);
  };
  paint();
  return () => { voice?.listen?.cancel(); voice = null; stopPlayback(); closeSheet(); root.onchange = null; };
}
