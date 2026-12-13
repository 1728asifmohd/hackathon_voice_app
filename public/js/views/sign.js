import { h, T, L, TYPES, LANGS, FIELDS, chip, when, toast } from '../ui.js';
import { getStatement, putStatement, log, officer, sha256 } from '../store.js';
import { canSign, text, clock } from '../nlp.js';
import { formValues } from './review.js';
import { buildPdf } from '../pdf.js';

function pad(canvas, getMode, onMark) {
  const c = canvas.getContext('2d');
  let last = null;
  const at = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
  c.strokeStyle = c.fillStyle = '#1b2a5c'; c.lineWidth = 3.5; c.lineCap = 'round';
  canvas.onpointerdown = e => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    last = at(e);
    if (getMode() === 'thumb') { // a touch mark, not a biometric fingerprint
      c.globalAlpha = 0.75; c.beginPath();
      c.ellipse(last[0], last[1], Math.max(34, (e.width || 1) * 0.9), Math.max(46, (e.height || 1) * 1.2), 0.15, 0, 7);
      c.fill(); c.globalAlpha = 1; last = null;
    }
    onMark();
  };
  canvas.onpointermove = e => { if (!last) return; const p = at(e); c.beginPath(); c.moveTo(...last); c.lineTo(...p); c.stroke(); last = p; };
  canvas.onpointerup = canvas.onpointercancel = () => { last = null; };
  return () => c.clearRect(0, 0, canvas.width, canvas.height);
}

export async function sign(root, ctx, id) {
  const st = await getStatement(id);
  if (!st) return ctx.go('home');
  if (st.status === 'signed') return ctx.go('export', id);
  if (!canSign(st)) return ctx.go('readback', id);
  let mode = 'sign';
  // BNSS s.181(1): a witness statement to police is not signed by the person making it.
  const noSpeaker = st.type === 'witness';
  const marked = { s: noSpeaker, o: false };
  root.innerHTML = String(h`<div class="signv"><header class="top"><h1>${T('हस्ताक्षर', 'Sign')}</h1><p class="hint">${T('हस्ताक्षर के बाद बयान बदला नहीं जा सकता।', 'After signing, the statement cannot be changed.')}</p></header>
    ${noSpeaker ? h`<section class="card"><h2>${st.speaker}</h2><p>${T('हर वाक्य सुनकर पक्का किया। पुलिस को दिए गवाह के बयान पर बोलने वाले के हस्ताक्षर नहीं होते (BNSS धारा 181)।', 'Confirmed every sentence in read-back. The speaker does not sign a witness statement made to police (BNSS section 181).')}</p></section>` : h`<section class="card"><h2>${st.speaker}</h2><div class="seg2"><button data-act="mode" data-v="sign" aria-pressed="true">${T('हस्ताक्षर', 'Signature')}</button><button data-act="mode" data-v="thumb" aria-pressed="false">${T('अंगूठा', 'Thumb')}</button></div><div class="pad"><canvas id="ps" width="800" height="300" aria-label="${T('बोलने वाले का हस्ताक्षर', 'Speaker signature')}"></canvas><span class="padhint" data-for="ps">${T('यहाँ उँगली से हस्ताक्षर करें', 'Sign here with a finger or mouse')}</span></div><p class="hint" id="mh"></p><button class="link" data-act="cs">${T('मिटाएँ', 'Clear')}</button></section>`}
    <section class="card"><h2>${officer()}</h2><div class="pad"><canvas id="po" width="800" height="300" aria-label="${T('अधिकारी का हस्ताक्षर', 'Officer signature')}"></canvas><span class="padhint" data-for="po">${T('यहाँ हस्ताक्षर करें', 'Sign here')}</span></div><button class="link" data-act="co">${T('मिटाएँ', 'Clear')}</button></section>
    <p class="hint" id="why">${noSpeaker ? T('अधिकारी के हस्ताक्षर के बाद बटन चालू होगा।', 'The button turns on after the officer signs.') : T('दोनों हस्ताक्षर के बाद बटन चालू होगा।', 'The button turns on after both signatures.')}</p><button class="btn primary big" data-act="done" disabled>${T('बयान पक्का करें', 'Sign statement')}</button></div>`);
  const $ = s => root.querySelector(s);
  const upd = () => {
    $('[data-act=done]').disabled = !(marked.s && marked.o);
    $('#why').hidden = marked.s && marked.o;
    root.querySelectorAll('.padhint').forEach(x => { x.hidden = x.dataset.for === 'ps' ? marked.s : marked.o; });
  };
  const cs = noSpeaker ? null : pad($('#ps'), () => mode, () => { marked.s = true; upd(); });
  const co = pad($('#po'), () => 'sign', () => { marked.o = true; upd(); });
  root.onclick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'mode') { mode = b.dataset.v; cs(); marked.s = false; root.querySelectorAll('[data-act=mode]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#mh').textContent = mode === 'thumb' ? T('अंगूठा स्क्रीन पर रखें। यह निशान है, बायोमेट्रिक नहीं।', 'Press a thumb on the screen. This is a mark, not a biometric.') : ''; upd(); }
    if (a === 'cs') { cs(); marked.s = false; upd(); }
    if (a === 'co') { co(); marked.o = false; upd(); }
    if (a === 'done') {
      b.disabled = true;
      st.sign = { speaker: noSpeaker ? null : $('#ps').toDataURL('image/png'), speakerMode: noSpeaker ? null : mode, officer: $('#po').toDataURL('image/png'), officerName: officer(), at: new Date().toISOString() };
      st.status = 'signed';
      st.form = formValues(st);
      log(st, 'signed', '', noSpeaker ? `${officer()} (no speaker signature, BNSS s.181)` : `${st.speaker} (${mode}) + ${officer()}`);
      st.recordSha = await sha256(new Blob([JSON.stringify([st.ref, st.segments, st.form, st.log, st.audioSha])]));
      await putStatement(st);
      ctx.go('export', id);
    }
  };
}

// One document model for the screen, the print view and the PDF.
function documentBlocks(st, en) {
  const b = [];
  const add = (kind, value, extra = {}) => b.push({ kind, value, ...extra });
  add('title', T('बयान', 'Statement') + ': ' + L(TYPES[st.type]));
  add('meta', [[T('संदर्भ', 'Reference'), st.ref], [T('आवाज़ का संदर्भ', 'Saved audio reference'), st.audioRef], [T('केस / FIR नंबर', 'Case / FIR number'), st.caseNo || T('नहीं दिया', 'Not given')], [T('बोलने वाला', 'Speaker'), st.speaker], [T('भाषा', 'Language'), L(LANGS[st.lang])], [T('अधिकारी', 'Officer'), st.officer], [T('रिकॉर्ड किया', 'Recorded'), when(st.createdAt)], [T('अवधि', 'Duration'), clock(st.duration)], [T('आवाज़ SHA-256', 'Audio SHA-256'), st.audioSha || T('उपलब्ध नहीं', 'Not available')], [T('रिकॉर्ड SHA-256', 'Record SHA-256'), st.recordSha || T('उपलब्ध नहीं', 'Not available')]]);
  if (st.demo) add('note', T('डेमो: कंप्यूटर से बनी आवाज़, काल्पनिक लोग। कानूनी रिकॉर्ड नहीं।', 'DEMO: synthetic voice and fictional people. Not a legal record.'));
  add('head', T('जैसा बोला गया', 'Exactly as spoken'));
  st.segments.forEach((s, i) => add('line', text(s), { tag: `${i + 1}. ${clock(s.start)} ${s.who === 'O' ? T('अधिकारी', 'Officer') : T('बोलने वाला', 'Speaker')} [${chip(s.lang)}]` }));
  add('head', en ? 'English' : T('मानक हिंदी', 'Standard Hindi'));
  st.segments.forEach((s, i) => add('line', (en ? s.en : s.hi) || T('उपलब्ध नहीं', 'Not available'), { tag: `${i + 1}. ${clock(s.start)}` }));
  add('head', T('विवरण', 'Details'));
  for (const [k, v] of Object.entries(FIELDS)) add('line', st.form[k] || T('नहीं बताया', 'Not mentioned'), { tag: L(v) });
  add('head', T('हस्ताक्षर', 'Signatures'));
  add('sign', [[st.speaker, st.sign.speaker], [st.sign.officerName, st.sign.officer]].filter(x => x[1]), { note: when(st.sign.at) + (st.sign.speakerMode === 'thumb' ? T(' · अंगूठे का निशान', ' · thumb mark') : '') + (st.sign.speaker ? '' : T(' · बोलने वाले ने सुनकर पक्का किया; हस्ताक्षर नहीं (BNSS धारा 181)', ' · Speaker confirmed by read-back; no speaker signature (BNSS section 181)')) });
  add('head', T('बदलाव का रिकॉर्ड', 'Edit log'));
  st.log.forEach(l => add('small', `${when(l.at)} | ${l.who} | ${l.action}${l.seg === null ? '' : ` #${l.seg + 1}`}${l.old && l.old !== l.new ? ` | ${l.old} → ${l.new}` : l.new ? ` | ${l.new}` : ''}`));
  return b;
}

export async function exportView(root, ctx, id) {
  const st = await getStatement(id);
  if (!st) return ctx.go('home');
  if (st.status !== 'signed') return ctx.go('review', id);
  let en = false;
  const paint = () => {
    const blocks = documentBlocks(st, en);
    root.innerHTML = String(h`<div class="exp"><header class="top noprint"><h1>${T('बयान तैयार है', 'Statement signed')}</h1><div class="seg2"><button data-act="pane" data-v="hi" aria-pressed="${!en}">हिंदी</button><button data-act="pane" data-v="en" aria-pressed="${en}">English</button></div>
      <div class="pair"><button class="btn primary" data-act="pdf">${T('PDF डाउनलोड', 'Download PDF')}</button><button class="btn" data-act="print">${T('प्रिंट / खोजने लायक PDF', 'Print / searchable PDF')}</button></div></header>
      <article class="paper">${blocks.map(b => ({
        title: () => h`<h1>${b.value}</h1>`, head: () => h`<h2>${b.value}</h2>`, note: () => h`<p class="dm">${b.value}</p>`,
        meta: () => h`<dl>${b.value.map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`,
        line: () => h`<div class="ln"><small>${b.tag}</small><p>${b.value}</p></div>`, small: () => h`<p class="sm">${b.value}</p>`,
        sign: () => h`<div class="sg">${b.value.map(([n, src]) => h`<figure><img src="${src}" alt=""><figcaption>${n}</figcaption></figure>`)}</div><p class="sm">${b.note}</p>` })[b.kind]())}</article></div>`);
  };
  root.onclick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'pane') { en = b.dataset.v === 'en'; paint(); }
    if (b.dataset.act === 'print') print();
    if (b.dataset.act === 'pdf') {
      b.disabled = true;
      try {
        const blob = await buildPdf(documentBlocks(st, en), st.ref), a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = st.ref + '.pdf'; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } catch (err) { console.error(err); toast(T('PDF नहीं बना। प्रिंट बटन आज़माएँ।', 'PDF failed. Try the print button.')); }
      b.disabled = false;
    }
  };
  paint();
}
