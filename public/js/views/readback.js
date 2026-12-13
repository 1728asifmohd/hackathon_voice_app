import { h, T, L, ENT, toast } from '../ui.js';
import { getStatement, putStatement, putAudio, log, uid } from '../store.js';
import { speak, stopSpeaking, Mic, wav } from '../audio.js';
import { listenAnswer, listenOnce, browserSttAvailable, ServerStt } from '../stt.js';
import { pending, canSign, text, parseAnswer, draftHindi, detectLang } from '../nlp.js';
import { replaceSentence } from '../segments.js';

export async function readback(root, ctx, id) {
  const st = await getStatement(id);
  if (!st) return ctx.go('home');
  if (st.status === 'signed') return ctx.go('export', id);
  if (pending(st).length || !st.segments.length) return ctx.go('review', id);
  let i = st.segments.findIndex(s => s.readback !== 'yes'), step = 0, started = false, alive = true, server = st.engine === 'server' || (st.engine === 'demo' && ctx.config.serverStt), canListen = server || browserSttAvailable, voice = canListen && st.engine !== 'none', listening = null, fixing = null, note = '', turn = 0;

  // Step 0 is the sentence. Each later step asks about one name or number in it.
  const asks = s => s.words.filter(w => w.ent);
  const line = () => { const s = st.segments[i]; return step === 0 ? text(s) : `आपने कहा ${asks(s)[step - 1].t.replace(/[.,।?!]+$/u, '')}, सही है?`; };

  function paint() {
    const done = st.segments.filter(s => s.readback === 'yes').length, all = canSign(st), s = st.segments[i];
    root.innerHTML = String(h`<div class="rb"><header class="top"><h1>${T('पढ़कर सुनाना', 'Read-back')}</h1><div class="prog" role="progressbar" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${st.segments.length}"><i style="width:${(done / st.segments.length) * 100}%"></i></div><p class="hint">${done} / ${st.segments.length} ${T('वाक्य पक्के हुए', 'sentences confirmed')}</p></header>
      ${all ? h`<section class="card good"><h2>${T('हर वाक्य पक्का हो गया', 'Every sentence is confirmed')}</h2><button class="btn primary big" data-act="sign">${T('हस्ताक्षर करें', 'Go to sign')}</button></section>`
      : !started ? h`<section class="card"><blockquote lang="hi">${ctx.prompts.readback}</blockquote>${canListen ? h`<label class="sw"><input type="checkbox" id="vc" ${voice ? 'checked' : ''}> <span>${server ? T('हाँ / नहीं आवाज़ से सुनें (आवाज़ Sarvam AI को जाती है)', 'Listen for haan / nahi by voice (audio goes to Sarvam AI)') : T('हाँ / नहीं आवाज़ से सुनें (Chrome में आवाज़ Google को जाती है)', 'Listen for haan / nahi by voice (in Chrome, audio goes to Google)')}</span></label>` : ''}<button class="btn primary big" data-act="start">${T('सुनाना शुरू करें', 'Start read-back')}</button></section>`
      : fixing ? fixCard() : h`<section class="card ask"><small>${T('वाक्य', 'Sentence')} ${i + 1}${step ? ` · ${L(ENT[asks(s)[step - 1].ent])}` : ''}</small><p class="say" lang="hi">${line()}</p><p class="hint" id="note" role="status">${note}</p>
        <div class="yn"><button class="no" data-act="no">${T('नहीं', 'Nahi')}</button><button class="yes" data-act="yes">${T('हाँ', 'Haan')}</button></div><button class="link" data-act="repeat">${T('फिर सुनाएँ', 'Repeat')}</button></section>`}
      <ol class="rblist">${st.segments.map((x, n) => h`<li class="rb-${x.readback || 'none'} ${n === i && started && !all ? 'cur' : ''}"><button data-act="jump" data-i="${n}"><span aria-label="${x.readback === 'yes' ? T('पक्का', 'confirmed') : x.readback === 'no' ? T('गलत', 'rejected') : T('बाकी', 'waiting')}">${x.readback === 'yes' ? '✓' : x.readback === 'no' ? '✕' : n + 1}</span><span lang="hi">${text(x)}</span></button></li>`)}</ol></div>`);
  }
  const fixCard = () => h`<section class="card bad"><h2>${T('यह वाक्य दोबारा रिकॉर्ड करें', 'Re-record this sentence')}</h2><blockquote lang="hi"><s>${text(st.segments[i])}</s></blockquote>
    <button class="btn wide ${fixing.mic ? 'danger' : ''}" data-act="rerec">${fixing.mic ? T('रिकॉर्डिंग रोकें', 'Stop recording') : fixing.clip ? T('फिर से रिकॉर्ड करें', 'Record again') : T('रिकॉर्ड करें', 'Record')}</button>
    ${fixing.clip ? h`<p class="hint">${T('आवाज़ सहेजी जाएगी।', 'Audio will be saved with this sentence.')}</p>` : ''}
    <label class="f">${T('जो बोला गया, वही लिखें', 'Exactly what was said')}<textarea id="ov" rows="2" lang="hi">${fixing.o}</textarea></label>
    <label class="f">${T('मानक हिंदी', 'Standard Hindi')}<textarea id="hv" rows="2" lang="hi">${fixing.h}</textarea></label><label class="f">English<textarea id="ev" rows="2">${fixing.e}</textarea></label>
    <div class="pair"><button class="btn" data-act="later">${T('बाद में', 'Later')}</button><button class="btn primary" data-act="savefix" ${fixing.mic ? 'disabled' : ''}>${T('सहेजें और फिर सुनाएँ', 'Save and read again')}</button></div></section>`;

  async function ask() {
    const me = ++turn;
    listening?.cancel(); listening = null;
    note = ''; paint();
    root.querySelector('.card')?.scrollIntoView({ block: 'nearest' });
    const r = await speak(line());
    if (!alive || me !== turn || r === 'cancelled') return;
    if (r === 'no-voice') { note = T('इस डिवाइस में हिंदी आवाज़ नहीं है। अधिकारी यह वाक्य पढ़कर सुनाएँ।', 'No Hindi voice on this device. Officer: please read this aloud.'); paint(); }
    if (!voice) return;
    for (let tries = 0; tries < 2; tries++) {
      listening = listenAnswer({ server });
      const el = root.querySelector('#note');
      if (el && r !== 'no-voice') el.textContent = T('सुन रहे हैं: हाँ या नहीं', 'Listening for haan or nahi');
      const out = await listening.result;
      if (!alive || me !== turn) return;
      const ans = out ? parseAnswer(out.alts[0]) : null;
      if (ans) return answer(ans, 'voice');
      if (tries === 0) { await speak(ctx.prompts.again); if (!alive || me !== turn) return; }
    }
    const el = root.querySelector('#note');
    if (el) el.textContent = T('जवाब नहीं समझा। बटन दबाएँ।', 'Answer not understood. Use the buttons.');
  }
  async function answer(a, how) {
    turn++;
    listening?.cancel(); stopSpeaking();
    const s = st.segments[i];
    if (a === 'no') {
      s.readback = 'no';
      log(st, `readback-no (${how})`, line(), line(), i);
      fixing = { o: text(s), h: s.hi, e: s.en, mic: null, clip: null };
      await putStatement(st);
      return paint();
    }
    log(st, `readback-yes (${how})`, line(), line(), i);
    if (step < asks(s).length) { step++; await putStatement(st); return ask(); }
    s.readback = 'yes';
    await putStatement(st);
    next();
  }
  function next() {
    step = 0; fixing = null;
    const after = st.segments.findIndex((s, n) => n > i && s.readback === null);
    const any = st.segments.findIndex(s => s.readback === null);
    const red = st.segments.findIndex(s => s.readback === 'no');
    if (canSign(st)) { i = 0; return paint(); }
    i = after >= 0 ? after : any >= 0 ? any : red;
    if (st.segments[i].readback === 'no') return openFix();
    ask();
  }
  function openFix() { turn++; stopSpeaking(); const s = st.segments[i]; step = 0; fixing = { o: text(s), h: s.hi, e: s.en, mic: null, clip: null }; paint(); }

  async function rerec() {
    keep();
    if (fixing.mic) {
      const f = fixing;
      f.mic.close(); f.mic = null;
      f.clip = f.pcm.length ? wav(f.pcm) : null;
      paint();
      const out = f.server ? (await f.server.stop(), f.heard.join(' ')) : (await f.listen?.result)?.alts[0];
      if (!alive || fixing !== f) return;
      keep();
      if (out) { f.o = out; f.h = draftHindi(out, detectLang(out, st.segments[i].lang).lang); f.e = ''; } else toast(T('लिखाई नहीं हुई। जो बोला गया वह लिखें।', 'No text came back. Type what was said.'));
      return paint();
    }
    const f = fixing;
    f.pcm = []; f.heard = [];
    if (st.engine === 'server') f.server = new ServerStt({ lang: st.lang, terms: [], now: () => f.mic?.time || 0, onPartial() {}, onFinal: r => { if (r.alts[0]) f.heard.push(r.alts[0]); }, onError() {} });
    const mic = new Mic((b, rms) => { f.pcm.push(b); f.server?.feed(b, rms); });
    try { await mic.open(); } catch { return toast(T('माइक नहीं खुला। वाक्य लिख सकते हैं।', 'Microphone did not open. You can type the sentence.')); }
    if (!alive || fixing !== f) return mic.close();
    f.mic = mic;
    if (!f.server && st.engine === 'browser') f.listen = listenOnce(20000);
    paint();
  }
  const keep = () => { for (const [k, sel] of [['o', '#ov'], ['h', '#hv'], ['e', '#ev']]) { const el = root.querySelector(sel); if (el && fixing) fixing[k] = el.value; } };

  root.onclick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'start') { voice = root.querySelector('#vc')?.checked || false; started = true; const me = ++turn; b.disabled = true; await speak(ctx.prompts.readback); if (alive && me === turn) { if (st.segments[i].readback === 'no') openFix(); else ask(); } }
    if (a === 'yes' || a === 'no') answer(a, 'button');
    if (a === 'repeat') ask();
    if (a === 'jump') { if (fixing?.mic) return; started = true; i = Number(b.dataset.i); step = 0; fixing = null; if (st.segments[i].readback === 'yes') return toast(T('यह वाक्य पक्का हो चुका है', 'This sentence is already confirmed')); if (st.segments[i].readback === 'no') openFix(); else ask(); }
    if (a === 'rerec') rerec();
    if (a === 'later') { fixing?.mic?.close(); const rest = st.segments.some(s => s.readback === null); fixing = null; if (rest) next(); else { started = false; paint(); } }
    if (a === 'savefix') {
      keep();
      const v = fixing.o.trim();
      if (!v) return toast(T('वाक्य लिखें', 'Enter the sentence'));
      if (v === text(st.segments[i]) && !fixing.clip) return toast(T('वाक्य अभी भी वही है। बदलें या फिर रिकॉर्ड करें।', 'The sentence is unchanged. Edit it or record again.'));
      const clip = fixing.clip ? uid() : null;
      if (clip) await putAudio(clip, fixing.clip);
      replaceSentence(st, i, v, fixing.h.trim(), fixing.e.trim(), clip);
      fixing = null; step = 0;
      await putStatement(st);
      ask();
    }
    if (a === 'sign') ctx.go('sign', id);
  };
  paint();
  return () => { alive = false; listening?.cancel(); stopSpeaking(); fixing?.mic?.close(); };
}
