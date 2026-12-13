import { h, T, row, paneHead, showLegal, toast } from '../ui.js';
import { getStatement, putStatement, putAudio, putChunk, getChunks, dropChunks, log, sha256, uid, glossary } from '../store.js';
import { Mic, wav, speak, stopSpeaking, stopPlayback, playBuffer, loadStatementAudio, audioContext } from '../audio.js';
import { BrowserStt, ServerStt, translate, browserSttAvailable } from '../stt.js';
import { SignalMonitor, clock, isUnclear } from '../nlp.js';
import { addSeg, newSeg, segFromSpeech, loadDemos } from '../segments.js';
import { LEGAL, MARKERS } from '../lexicon.js';

// Rebuilds audio after a crash or closed tab, from the pieces saved while recording.
export async function recover(st) {
  const chunks = await getChunks(st.id);
  if (!chunks.length) return false;
  await saveAudio(st, chunks);
  if (!st.segments.length) st.segments.push(newSeg({ kind: 'manual', end: st.duration, lang: 'hi', alts: [] }));
  st.status = 'review';
  log(st, 'audio-recovered', '', `${Math.round(st.duration)} s`);
  await putStatement(st);
  await dropChunks(st.id);
  return true;
}
async function saveAudio(st, chunks) {
  const blob = wav(chunks);
  st.audioId = uid();
  st.duration = chunks.reduce((n, c) => n + c.length, 0) / 16000;
  await putAudio(st.audioId, blob);
  st.audioSha = await sha256(blob);
}

export async function record(root, ctx, id) {
  const st = await getStatement(id);
  if (!st) return ctx.go('home');
  if (st.status !== 'draft' || st.segments.length || await recover(st)) return ctx.go('review', id);
  const demo = st.demo ? (await loadDemos()).find(d => d.id === st.demo) : null;
  let en = false, who = 'W', state = 'idle', alive = true, dead = false, banner = null, partial = '';
  let mic, stt, pcm = [], saved = 0, sinceSave = [], voicedGap = 0, lastEnd = 0, prompting = false, deadAt = null;
  const jobs = []; // translations still on their way
  const monitor = new SignalMonitor();
  let dt = 0, di = 0, tick, src, buf, lastTick = 0, shown = new Set();
  const now = () => (demo ? dt : mic?.time || 0);
  const $ = s => root.querySelector(s);

  root.innerHTML = String(h`<div class="rec"><header class="rechead"><div><b>${st.speaker}</b><small>${st.caseNo || st.ref}</small></div><div class="live"><span id="eng" class="eng"></span><span class="dot" hidden></span><span id="lbl"></span><time id="timer">00:00</time></div></header>
    <div id="banner" class="banner" role="status" hidden></div>
    <div id="ph">${paneHead(false)}</div><ol class="rows" id="rows"></ol><p id="partial" lang="hi"></p>
    <footer class="dock"><div class="meter" aria-hidden="true"><i id="lv"></i></div>
      <div class="seg2 whos" role="group" aria-label="${T('कौन बोल रहा है', 'Who is speaking')}"><button data-act="who" data-v="O" aria-pressed="false">${T('अधिकारी', 'Officer')}</button><button data-act="who" data-v="W" aria-pressed="true">${T('बोलने वाला', 'Witness')}</button></div>
      <div class="ctl"><button class="btn" data-act="overlap">${T('दो लोग बोले', 'Overlap')}</button><button id="mic" class="mic" data-act="mic" aria-label="${T('रिकॉर्डिंग शुरू करें', 'Start recording')}"></button><button class="btn" data-act="stop">${T('रोकें', 'Stop')}</button></div>
      ${demo ? h`<button class="link" data-act="skip">${T('सीधे जाँच पर जाएँ', 'Skip to review')}</button>` : ''}</footer></div>`);

  function paint() {
    $('.dot').hidden = state !== 'on';
    $('#lbl').textContent = state === 'on' ? T('रिकॉर्डिंग', 'Recording') : state === 'paused' ? T('रुका हुआ', 'Paused') : state === 'saving' ? T('सहेज रहे हैं', 'Saving') : T('तैयार', 'Ready');
    const eng = { server: T('सर्वर से लिखाई', 'Server speech'), browser: T('ब्राउज़र से लिखाई', 'Browser speech'), none: T('सिर्फ़ आवाज़', 'Audio only'), demo: T('डेमो', 'Demo') }[st.engine] || '';
    $('#eng').textContent = eng; $('#eng').className = 'eng e-' + st.engine;
    const m = $('#mic');
    m.className = 'mic ' + state;
    m.textContent = state === 'on' ? T('रुकें', 'Pause') : state === 'paused' ? T('जारी', 'Resume') : T('बोलें', 'Start');
    m.setAttribute('aria-label', m.textContent);
    root.querySelectorAll('[data-act=who]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === who));
    const bn = $('#banner');
    bn.hidden = !banner;
    if (banner) { bn.className = 'banner ' + banner.kind; bn.textContent = banner.text; }
    $('[data-act=stop]').disabled = state === 'idle' || state === 'saving';
    $('[data-act=overlap]').disabled = Boolean(demo) || state !== 'on';
  }
  function rows() {
    $('#rows').innerHTML = String(h`${st.segments.map((s, i) => row(s, i, { en }))}`);
    $('#rows').lastElementChild?.scrollIntoView({ block: 'nearest' });
  }
  const show = b => { banner = b; paint(); };

  // Speaks to the witness without transcribing our own voice.
  async function prompt(key, b) {
    if (prompting || !alive) return;
    prompting = true;
    if (b) show(b);
    if (demo) { stopPlayback(); src = null; } else stt?.pause();
    await speak(ctx.prompts[key]);
    prompting = false;
    if (!alive) return;
    if (demo && state === 'on') startDemoAudio();
    if (!demo && state === 'on' && !dead) stt?.resume();
    monitor.reset(now());
    if (b) setTimeout(() => { if (banner === b) show(null); }, 2500);
  }
  const NOISE = () => ({ kind: 'orange', text: T('बहुत शोर है। आवाज़ फिर भी सहेजी जा रही है।', 'Too noisy. The audio is still being saved.') });
  const OVER = () => ({ kind: 'orange', text: T('दो लोग एक साथ बोल रहे हैं। एक को बोलने दें।', 'Two people talking at once. Let one person speak.') });

  async function add(seg) {
    const fix = addSeg(st, seg);
    if (fix?.seg >= 0) toast(T(`सुधार: "${fix.old}" की जगह "${fix.phrase}"`, `Correction: "${fix.old}" replaced by "${fix.phrase}"`));
    lastEnd = seg.end; voicedGap = 0;
    if (alive) rows();
    await putStatement(st);
    if (st.engine === 'server' && seg.kind === 'speech') {
      const src0 = seg.words.map(w => w.t).join(' ');
      const [a, b] = await Promise.all([translate(src0, seg.lang, 'hi'), translate(src0, seg.lang, 'en')]);
      if (seg.words.map(w => w.t).join(' ') !== src0) return; // changed by a correction meanwhile
      if (a.text) { seg.hi = a.text; seg.hiDraft = false; }
      if (b.text) seg.en = b.text;
      if (alive) rows();
    }
  }

  // ---- demo playback ----
  function startDemoAudio() {
    const an = audioContext().createAnalyser();
    an.fftSize = 1024;
    if (buf) src = playBuffer(buf, dt, undefined, an);
    const d = new Float32Array(1024);
    lastTick = performance.now();
    clearInterval(tick);
    tick = setInterval(() => {
      const n = performance.now();
      if (prompting) { lastTick = n; return; }
      dt += (n - lastTick) / 1000; lastTick = n;
      an.getFloatTimeDomainData(d);
      $('#lv').style.width = Math.min(100, Math.sqrt(d.reduce((a, v) => a + v * v, 0) / 1024) * 400) + '%';
      $('#timer').textContent = clock(dt);
      const cur = demo.segments[di];
      if (!cur) { if (dt >= demo.duration) finish(); return; }
      if (cur.start <= dt && who !== cur.who) { who = cur.who; paint(); }
      if (cur.kind === 'unclear' && dt > cur.start + 3 && !shown.has(di)) { shown.add(di); prompt('noise', NOISE()); return; }
      if (cur.kind === 'overlap' && dt > cur.end - 0.2 && !shown.has(di)) { shown.add(di); prompt('overlap', OVER()); return; }
      if (dt >= cur.end) { add(newSeg(structuredClone(cur))); di++; }
    }, 80);
  }

  // ---- live microphone ----
  async function startLive() {
    mic = new Mic((block, rms, t) => {
      pcm.push(block); sinceSave.push(block);
      if (sinceSave.length >= 50) flush();
      $('#lv').style.width = Math.min(100, rms * 500) + '%';
      $('#timer').textContent = clock(t);
      if (prompting) return;
      if (rms > 0.02) voicedGap++;
      stt?.feed(block, rms);
      for (const e of monitor.push(t, rms)) {
        if (e.type === 'noise-start') prompt('noise', NOISE());
        if (e.type === 'noise-end') add(newSeg({ who, kind: 'unclear', cause: 'noise', start: e.from, end: e.to, lang: st.lang === 'auto' ? 'hi' : st.lang, alts: [] }));
        if (e.type === 'silence') prompt('silence');
      }
    });
    try { await mic.open(); } catch (e) {
      mic = null;
      show({ kind: 'red', text: e.message === 'insecure' ? T('माइक के लिए https या localhost पर खोलें।', 'Open the app on https or localhost to use the microphone.') : T('माइक नहीं खुला। ब्राउज़र में माइक की अनुमति दें।', 'Microphone did not open. Allow microphone access in the browser.') });
      return false;
    }
    if (!alive) { mic.close(); return false; }
    const o = { track: mic.track, now, lang: st.lang, terms: terms(),
      onPartial: p => { partial = p; if (alive) $('#partial').textContent = p; if (p) monitor.speech(now()); },
      onFinal: r => { monitor.speech(now()); jobs.push(add(segFromSpeech(st, r, who))); },
      onError: (reason, fatal) => {
        if (st.engine === 'server') {
          if (fatal) fallBack(reason, o);
          return; // a single failed piece is already marked unclear; the audio is kept
        }
        if (st.engine === 'browser') { dead = true; deadAt = lastEnd; }
        show({ kind: 'orange', text: T('लिखाई रुक गई। आवाज़ सहेजी जा रही है, बाद में लिख सकते हैं।', 'Transcription stopped. Audio is still being saved, so you can type it later.') });
      } };
    stt = st.engine === 'server' ? new ServerStt(o) : st.engine === 'browser' ? new BrowserStt(o) : null;
    stt?.start();
    paint();
    return true;
  }

  // Fallback chain: server speech -> browser speech (Hindi) -> record only. Audio is saved in every case.
  function fallBack(reason, o) {
    if (st.engine !== 'server') return;
    stt.open = false; // pieces already sent still arrive
    const old = stt;
    old.stop().catch(() => {});
    const next = browserSttAvailable ? 'browser' : 'none';
    log(st, 'engine-switched', 'server', `${next} (${reason})`);
    st.engine = next;
    stt = next === 'browser' ? new BrowserStt(o) : null;
    if (stt && state === 'on' && !prompting) stt.start(); else if (stt) { stt.on = false; }
    putStatement(st);
    show({ kind: 'orange', text: next === 'browser'
      ? T('सर्वर से लिखाई नहीं हो रही। अब ब्राउज़र (हिंदी) से लिख रहे हैं। आवाज़ सहेजी जा रही है।', 'Server speech failed. Switched to browser speech (Hindi). Audio is still being saved.')
      : T('लिखाई नहीं हो रही। सिर्फ़ आवाज़ सहेजी जा रही है, बाद में लिख सकते हैं।', 'Speech service failed. Recording audio only, so you can type it later.') });
  }
  const terms = () => [...new Set([...glossary().map(g => g.term), st.speaker, ...(MARKERS[st.lang] || []).slice(0, 12), ...LEGAL.map(g => g.keys.find(k => /[ऀ-ॿ]/u.test(k))).filter(Boolean)])].slice(0, 50);
  let writes = Promise.resolve();
  function flush() {
    if (!sinceSave.length) return;
    const all = new Int16Array(sinceSave.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of sinceSave) { all.set(c, o); o += c.length; }
    sinceSave = [];
    const n = saved++;
    writes = writes.then(() => putChunk(st.id, n, all)).catch(() => show({ kind: 'red', text: T('डिवाइस में जगह नहीं है। रिकॉर्डिंग रोकें।', 'Device storage is full. Stop the recording.') }));
  }

  async function finish(all = false) {
    if (state === 'saving') return;
    const was = state;
    state = 'saving';
    clearInterval(tick);
    stopSpeaking(); stopPlayback();
    paint();
    if (demo) {
      for (; all && di < demo.segments.length; di++) addSeg(st, newSeg(structuredClone(demo.segments[di])));
      st.duration = demo.duration;
      const r = await fetch(`/audio/${demo.id}.mp3`).catch(() => null);
      if (r?.ok) st.audioSha = await sha256(await r.blob());
    } else if (was !== 'idle') {
      const end = now();
      if (monitor.noisy) await add(newSeg({ who, kind: 'unclear', cause: 'noise', start: monitor.noiseStart, end, lang: 'hi', alts: [] }));
      await stt?.stop();
      await Promise.race([Promise.allSettled(jobs), new Promise(r => setTimeout(r, 8000))]);
      mic.close();
      flush();
      await writes;
      await saveAudio(st, pcm);
      // Speech was heard but never written: leave a visible gap instead of losing it.
      if (!st.segments.length || deadAt !== null || voicedGap > 20) st.segments.push(newSeg({ who, kind: 'manual', start: st.segments.length ? lastEnd : 0, end, lang: st.lang === 'other' ? 'other' : 'hi', alts: [] }));
    }
    st.status = 'review';
    log(st, 'recorded', '', `${Math.round(st.duration)} s`);
    await putStatement(st);
    if (!demo) await dropChunks(st.id);
    if (alive) ctx.go('review', st.id);
  }

  root.onclick = async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'legal') showLegal(b.dataset.t);
    if (a === 'pane') { en = b.dataset.v === 'en'; $('#ph').innerHTML = String(paneHead(en)); rows(); }
    if (a === 'who') { who = b.dataset.v; paint(); }
    if (a === 'overlap' && state === 'on') { const t = now(); add(newSeg({ who, kind: 'overlap', start: Math.max(0, t - 3), end: t, lang: 'hi', alts: [] })); prompt('overlap', OVER()); }
    if (a === 'stop') finish();
    if (a === 'skip') finish(true);
    if (a === 'mic') {
      if (state === 'idle') {
        state = 'starting';
        if (demo) { buf = await loadStatementAudio(st).catch(() => null); if (!alive) return; state = 'on'; startDemoAudio(); }
        else if (await startLive()) { state = 'on'; banner = null; }
        else state = 'idle';
      } else if (state === 'on') {
        state = 'paused';
        stopSpeaking();
        if (demo) { clearInterval(tick); stopPlayback(); } else { flush(); mic.paused = true; stt?.pause(); }
      } else if (state === 'paused') {
        state = 'on';
        if (demo) startDemoAudio(); else { mic.paused = false; monitor.reset(now()); if (!dead) stt?.resume(); }
      }
      paint();
    }
  };
  paint();
  return () => { // leaving the screen: keep whatever audio exists
    alive = false;
    clearInterval(tick);
    stopSpeaking(); stopPlayback();
    if (!demo && state !== 'saving') { if (mic) flush(); stt?.pause(); mic?.close(); }
  };
}
export const unresolved = st => st.segments.filter(isUnclear).length;
