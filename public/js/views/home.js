import { h, T, L, LANGS, TYPES, STATUS, when, toast, sheet, closeSheet } from '../ui.js';
import { listStatements, deleteStatement, getStatement, newStatement, putStatement, officer, settings, glossary, log } from '../store.js';
import { loadDemos } from '../segments.js';
import { speak, stopSpeaking, audioContext } from '../audio.js';
import { browserSttAvailable, listenAnswer } from '../stt.js';
import { parseAnswer } from '../nlp.js';

export async function home(root, { go }) {
  const list = (await listStatements()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const demos = await loadDemos();
  const target = s => (s.status === 'signed' ? 'export' : 'review');
  root.innerHTML = String(h`
    <section class="hero"><h1>${T('बोला हुआ बयान, शब्द-दर-शब्द।', 'Every word, as it was spoken.')}</h1>
      <p>${T('बोलिए। जाँचिए। सुनकर पक्का कीजिए। फिर हस्ताक्षर।', 'Speak. Check. Hear it read back. Then sign.')}</p>
      <button class="btn primary big" data-act="new">${T('नया बयान', 'New Statement')}</button></section>
    <section><h2>${T('डेमो रिकॉर्डिंग', 'Demo recordings')}</h2><p class="hint">${T('माइक के बिना पूरा तरीका देखें। आवाज़ें कंप्यूटर से बनी हैं, लोग काल्पनिक हैं।', 'Try the full flow without a microphone. Voices are computer-made and the people are fictional.')}</p>
      <div class="demos">${demos.map(d => h`<button class="demo" data-act="demo" data-id="${d.id}"><span class="play" aria-hidden="true">▶</span><span><b>${T(d.titleHi, d.titleEn)}</b><small>${L(LANGS[d.lang])}, ${Math.round(d.duration)} ${T('सेकंड', 'seconds')}</small></span></button>`)}</div></section>
    <section><h2>${T('सहेजे गए बयान', 'Saved statements')}</h2>
      ${list.length ? h`<ul class="list">${list.map(s => h`<li><a href="#/${target(s)}/${s.id}"><span class="lt"><b>${s.speaker}</b><span class="st s-${s.status}">${L(STATUS[s.status])}</span></span><small>${L(TYPES[s.type])}${s.caseNo ? ` · ${s.caseNo}` : ''} · ${when(s.createdAt)}</small></a>${s.status !== 'signed' ? h`<button class="mini" data-act="del" data-id="${s.id}" aria-label="${T('हटाएँ', 'Delete')}">✕</button>` : ''}</li>`)}</ul>` : h`<p class="empty">${T('अभी कोई बयान नहीं है। डेमो चलाएँ या नया बयान शुरू करें।', 'No statements yet. Play a demo or start a new statement.')}</p>`}</section>
    <section class="foot"><a class="btn" href="#/how">${T('यह कैसे काम करता है', 'How it works')}</a><button class="btn" data-act="gloss">${T('थाने की शब्द सूची', 'Station glossary')} (${glossary().length})</button><button class="btn" data-act="officer">${T('अधिकारी', 'Officer')}: ${officer()}</button></section>`);

  root.onclick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'new') go('setup');
    if (a === 'demo') go('setup', b.dataset.id);
    if (a === 'del') {
      sheet(h`<h2>${T('यह बयान हटाएँ?', 'Delete this statement?')}</h2><p>${T('लिखित बयान और इसकी आवाज़ दोनों हट जाएँगे। वापस नहीं आएँगे।', 'The text and its saved audio are both removed. This cannot be undone.')}</p><div class="pair"><button class="btn" data-act="close">${T('रहने दें', 'Keep')}</button><button class="btn danger" data-act="yes">${T('हटाएँ', 'Delete')}</button></div>`, async () => {
        closeSheet();
        const st = await getStatement(b.dataset.id);
        if (st) await deleteStatement(st);
        home(root, { go });
      });
    }
    if (a === 'officer') {
      sheet(h`<h2>${T('अधिकारी का नाम', 'Officer name')}</h2><p class="hint">${T('हर बदलाव इसी नाम से दर्ज होता है। यह केवल डेमो लॉगिन है।', 'Every edit is logged under this name. Demo login only.')}</p><input id="on" value="${officer()}" maxlength="60" aria-label="${T('अधिकारी का नाम', 'Officer name')}"><button class="btn primary wide" data-act="save">${T('सहेजें', 'Save')}</button>`, (act, el, d) => {
        const v = d.querySelector('#on').value.trim();
        if (v) { settings.set('officer', v); closeSheet(); home(root, { go }); }
      });
    }
    if (a === 'gloss') glossSheet(() => home(root, { go }));
  };
}

function glossSheet(done) {
  const kinds = { name: T('नाम / उपनाम', 'Name / surname'), place: T('जगह', 'Place'), term: T('शब्द', 'Term') };
  sheet(h`<h2>${T('थाने की शब्द सूची', 'Station glossary')}</h2><p class="hint">${T('स्थानीय जगह, उपनाम और शब्द जोड़ें। अगली रिकॉर्डिंग में इन्हें प्राथमिकता मिलेगी।', 'Add local places, surnames and terms. Later recordings give them preference.')}</p>
    <div class="pair"><input id="gt" maxlength="60" lang="hi" placeholder="${T('जैसे मुबारकपुर', 'e.g. मुबारकपुर')}" aria-label="${T('शब्द', 'Term')}"><select id="gk" aria-label="${T('प्रकार', 'Kind')}">${Object.entries(kinds).map(([k, v]) => h`<option value="${k}">${v}</option>`)}</select></div>
    <button class="btn primary wide" data-act="add">${T('जोड़ें', 'Add')}</button>
    <ul class="gl">${glossary().map((g, i) => h`<li><span lang="hi">${g.term}</span><small>${kinds[g.kind]}</small><button class="mini" data-act="rm" data-i="${i}" aria-label="${T('हटाएँ', 'Remove')}">✕</button></li>`)}</ul>
    <button class="btn wide" data-act="done">${T('हो गया', 'Done')}</button>`, (act, el, d) => {
    if (act === 'done') { closeSheet(); return done(); }
    let g = glossary();
    if (act === 'add') { const term = d.querySelector('#gt').value.trim(); if (!term || g.some(x => x.term === term)) return; g = [...g, { term, kind: d.querySelector('#gk').value }]; }
    if (act === 'rm') g = g.filter((_, i) => i !== Number(el.dataset.i));
    settings.set('glossary', g);
    glossSheet(done);
  });
}

export async function setup(root, { go, config, prompts }, demoId) {
  const demo = demoId ? (await loadDemos()).find(d => d.id === demoId) : null;
  if (demoId && !demo) return go('home');
  const android = /android/i.test(navigator.userAgent);
  const engines = [
    ['server', T('सर्वर स्पीच API', 'Server speech API'), config.serverStt, config.serverStt ? T('आवाज़ Sarvam AI को जाती है। Bhojpuri और Awadhi हिंदी मॉडल से पढ़ी जाती हैं।', 'Audio goes to Sarvam AI. Bhojpuri and Awadhi use its Hindi model.') : T('Key सेट नहीं है', 'Key not set')],
    ['browser', T('ब्राउज़र स्पीच (हिंदी)', 'Browser speech (Hindi)'), browserSttAvailable, browserSttAvailable ? T('Key नहीं चाहिए। Chrome में आवाज़ Google को जाती है।', 'No key needed. In Chrome, audio goes to Google.') + (android ? ' ' + T('Android पर लिखाई रुक सकती है; आवाज़ फिर भी सहेजी जाएगी।', 'On Android the text may stall; audio is still saved.') : '') : T('इस ब्राउज़र में नहीं है', 'Not available in this browser')],
    ['none', T('केवल रिकॉर्ड करें', 'Record only'), true, T('आवाज़ इसी डिवाइस पर रहती है। बाद में हाथ से लिखें।', 'Audio stays on this device. Type it afterwards.')],
  ];
  const def = config.serverStt ? 'server' : browserSttAvailable ? 'browser' : 'none';
  root.innerHTML = String(h`<form class="setup"><h1>${demo ? T(demo.titleHi, demo.titleEn) : T('नया बयान', 'New Statement')}</h1>
    <fieldset><legend>${T('प्रकार', 'Type')}</legend><div class="opts">${Object.entries(TYPES).map(([k, v]) => h`<label><input type="radio" name="type" value="${k}" ${k === (demo?.type || 'fir') ? 'checked' : ''}><span>${L(v)}</span></label>`)}</div></fieldset>
    <label class="f">${T('बोलने वाले का नाम', 'Speaker name')}<input name="speaker" required maxlength="80" value="${demo?.speaker || ''}"></label>
    <label class="f">${T('FIR / केस नंबर (ज़रूरी नहीं)', 'FIR / case number (optional)')}<input name="caseNo" maxlength="40" value="${demo?.caseNo || ''}"></label>
    <fieldset><legend>${T('भाषा', 'Language')}</legend><div class="opts">${['auto', 'bho', 'mai', 'awa', 'hi', 'other'].map(k => h`<label><input type="radio" name="lang" value="${k}" ${k === (demo?.lang || 'auto') ? 'checked' : ''}><span>${L(LANGS[k])}</span></label>`)}</div></fieldset>
    ${demo ? h`<p class="hint">${T('डेमो की आवाज़ और लिखाई पहले से तैयार है।', 'This demo uses a prepared recording and transcript.')}</p>` : h`<fieldset><legend>${T('लिखाई कैसे हो', 'How to transcribe')}</legend><div class="engines">${engines.map(([k, n, ok, d]) => h`<label class="${ok ? '' : 'off'}"><input type="radio" name="engine" value="${k}" ${k === def ? 'checked' : ''} ${ok ? '' : 'disabled'}><span><b>${n}</b><small>${d}</small></span></label>`)}</div></fieldset>`}
    <button class="btn primary big" type="submit">${T('शुरू करें', 'Start')}</button></form>`);

  root.querySelector('form').onsubmit = e => {
    e.preventDefault();
    audioContext(); // unlock audio inside the tap
    const f = Object.fromEntries(new FormData(e.target));
    if (!f.speaker.trim()) return toast(T('नाम लिखें', 'Enter the speaker name'));
    const engine = demo ? 'demo' : f.lang === 'other' ? 'none' : f.engine;
    const say = async () => { if ((await speak(prompts.start)) === 'no-voice') toast(T('आवाज़ नहीं चली। यह वाक्य पढ़कर सुनाएँ।', 'No voice available. Please read this aloud.')); };
    // Spoken consent: after the message, the speaker can answer haan / nahi out loud.
    const server = config.serverStt && engine !== 'none', canHear = engine !== 'none' && (server || browserSttAvailable);
    let heard = null;
    const hear = async () => {
      if (!canHear || !d.open) return;
      const el = d.querySelector('#cl');
      el.textContent = T('सुन रहे हैं: बोलने वाला "हाँ" या "नहीं" कहे', 'Listening: the speaker can say "haan" or "nahi"');
      heard?.cancel(); heard = listenAnswer({ server });
      const out = await heard.result;
      if (!d.open) return;
      const a = out ? parseAnswer(out.alts[0]) : null;
      if (a === 'yes') return agree('voice');
      el.textContent = a === 'no' ? T('बोलने वाले ने "नहीं" कहा। रिकॉर्डिंग शुरू न करें।', 'The speaker said no. Do not start recording.') : T('जवाब नहीं समझा। फिर सुनाएँ या बटन दबाएँ।', 'Answer not understood. Play again or use the buttons.');
    };
    const agree = async how => {
      heard?.cancel();
      const st = newStatement({ type: f.type, speaker: f.speaker.trim(), caseNo: f.caseNo.trim(), lang: f.lang, engine, demo: demo?.id || null });
      log(st, 'consent', '', `${st.speaker}: agreed to recording (${how})`);
      await putStatement(st);
      closeSheet();
      go('record', st.id);
    };
    const d = sheet(h`<h2>${T('बोलने वाले को सुनाएँ', 'Play this to the speaker')}</h2><blockquote lang="hi">${prompts.start}</blockquote><p class="hint" id="cl" role="status"></p>
      <button class="btn wide" data-act="again">${T('फिर सुनाएँ', 'Play again')}</button>
      <div class="pair"><button class="btn" data-act="close">${T('राज़ी नहीं', 'Not agreed')}</button><button class="btn primary" data-act="ok">${T('बोलने वाला राज़ी है', 'Speaker agreed')}</button></div>`, async act => {
      if (act === 'again') { heard?.cancel(); return say().then(hear); }
      if (act === 'ok') agree('button');
    });
    d.onclose = () => { heard?.cancel(); stopSpeaking(); };
    say().then(hear);
  };
  root.onclick = null;
}
