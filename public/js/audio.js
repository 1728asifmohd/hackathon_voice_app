// Microphone capture (raw WAV), clip playback, spoken prompts.
import { getAudio } from './store.js';

let ctx;
export function audioContext() {
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export function wav(chunks) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const h = new DataView(new ArrayBuffer(44));
  const str = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); h.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); h.setUint32(16, 16, true);
  h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, 16000, true); h.setUint32(28, 32000, true);
  h.setUint16(32, 2, true); h.setUint16(34, 16, true); str(36, 'data'); h.setUint32(40, n * 2, true);
  return new Blob([h.buffer, ...chunks], { type: 'audio/wav' });
}

export class Mic {
  constructor(onBlock) { this.onBlock = onBlock; this.paused = false; this.time = 0; }
  async open() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('insecure');
    // Voice processing is off: the saved audio must be what the room sounded like.
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const c = audioContext();
    try {
      await c.audioWorklet.addModule('/js/pcm-worklet.js');
    } catch (e) { this.close(); throw e; }
    this.src = c.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(c, 'pcm', { numberOfOutputs: 0 });
    this.node.port.onmessage = ({ data }) => {
      if (this.paused) return;
      this.time += data.pcm.length / 16000;
      this.onBlock(data.pcm, data.rms, this.time);
    };
    this.src.connect(this.node);
    this.track = this.stream.getAudioTracks()[0];
  }
  close() {
    this.paused = true;
    this.node?.port.close();
    this.src?.disconnect();
    this.stream?.getTracks().forEach(t => t.stop());
  }
}

// ---- playback ----
let playing = null, cached = { key: null, buf: null };
export function stopPlayback() { try { playing?.stop(); } catch { /* already stopped */ } playing = null; }

async function buffer(key, getBytes) {
  if (cached.key !== key) cached = { key, buf: await audioContext().decodeAudioData(await getBytes()) };
  return cached.buf;
}
export async function loadStatementAudio(st, clipId = null) {
  if (clipId || st.audioId) {
    const id = clipId || st.audioId;
    return buffer(id, async () => { const b = await getAudio(id); if (!b) throw new Error('no-audio'); return b.arrayBuffer(); });
  }
  if (st.demo) return buffer('demo:' + st.demo, async () => { const r = await fetch(`/audio/${st.demo}.mp3`); if (!r.ok) throw new Error('no-audio'); return r.arrayBuffer(); });
  throw new Error('no-audio');
}
export function playBuffer(buf, start = 0, dur = undefined, analyser = null) {
  stopPlayback();
  const c = audioContext(), s = c.createBufferSource();
  s.buffer = buf;
  s.connect(c.destination);
  if (analyser) s.connect(analyser);
  s.start(0, Math.max(0, Math.min(start, buf.duration)), dur);
  playing = s;
  ended = new Promise(res => { s.onended = res; });
  return s;
}
// Resolves when the current clip stops (or at once if nothing plays), so listening never hears it.
let ended = Promise.resolve();
export const playbackEnded = () => Promise.race([ended, new Promise(r => setTimeout(r, 30_000))]);
export async function playClip(st, seg, frac = 0.5) {
  if (seg.clipId) return playBuffer(await loadStatementAudio(st, seg.clipId));
  const mid = seg.start + (seg.end - seg.start) * frac;
  return playBuffer(await loadStatementAudio(st), Math.max(0, mid - 2.5), 5);
}

// ---- spoken prompts and read-back ----
let manifest = null, el = null, speaking = 0;
const ready = fetch('/audio/tts/manifest.json').then(r => r.json()).then(m => { manifest = m; }).catch(() => { manifest = {}; });
const hindiVoice = () => globalThis.speechSynthesis?.getVoices().find(v => /^hi([-_]|$)/i.test(v.lang)) || null;
globalThis.speechSynthesis?.getVoices(); // starts the async voice list load

export function stopSpeaking() {
  speaking++;
  if (el) { el.pause(); el = null; }
  globalThis.speechSynthesis?.cancel();
}
// The server can speak Hindi for phones that have no Hindi voice (set from /api/config).
let serverVoice = false;
export const useServerVoice = on => { serverVoice = on; };
const voiceCache = new Map(); // text -> blob URL, so "Repeat" costs nothing

async function playUrl(url) {
  return new Promise(res => {
    el = new Audio(url);
    const a = el;
    a.onended = () => res('done');
    a.onpause = () => { if (!a.ended) res('cancelled'); };
    a.onerror = () => res('fail');
    a.play().catch(() => res('fail'));
  });
}

async function serverSpeak(t, me) {
  if (!serverVoice || globalThis.navigator?.onLine === false) return 'fail';
  let url = voiceCache.get(t);
  if (!url) {
    try {
      const r = await fetch('/api/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }), signal: AbortSignal.timeout(15_000) });
      if (!r.ok) return 'fail';
      url = URL.createObjectURL(await r.blob());
      voiceCache.set(t, url);
    } catch { return 'fail'; }
  }
  if (me !== speaking) return 'cancelled';
  const out = await playUrl(url);
  return out === 'fail' ? 'fail' : me === speaking ? out : 'cancelled';
}

// Order: prepared audio file -> this device's Hindi voice -> server voice -> 'no-voice'.
// Resolves 'done', 'cancelled', or 'no-voice' (the officer must read it aloud).
export async function speak(t) {
  stopSpeaking();
  const me = speaking;
  await ready;
  if (me !== speaking) return 'cancelled';
  if (manifest[t]) {
    const ok = await playUrl(manifest[t]);
    if (ok !== 'fail') return me === speaking ? ok : 'cancelled';
  }
  const v = hindiVoice();
  const local = v ? await new Promise(res => {
    const u = new SpeechSynthesisUtterance(t);
    u.voice = v; u.lang = v.lang; u.rate = 0.85;
    const timer = setTimeout(() => res('fail'), 4000 + t.length * 180);
    u.onend = () => { clearTimeout(timer); res(me === speaking ? 'done' : 'cancelled'); };
    u.onerror = () => { clearTimeout(timer); res(me === speaking ? 'fail' : 'cancelled'); };
    speechSynthesis.speak(u);
  }) : 'fail';
  if (local !== 'fail') return local;
  globalThis.speechSynthesis?.cancel(); // a stuck device voice must not talk over the server voice
  if (me !== speaking) return 'cancelled';
  const remote = await serverSpeak(t, me);
  return remote === 'fail' ? 'no-voice' : remote;
}
