import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as n from '../public/js/nlp.js';

const read = f => JSON.parse(readFileSync(new URL('../public/' + f, import.meta.url), 'utf8'));
const demos = read('demos/demos.json'), times = read('demos/timings.json'), manifest = read('audio/tts/manifest.json');
const W = s => n.tokens(s).map(t => ({ t, c: 0.95, ent: null, role: null, alts: [], ok: false }));
const seg = (src, who = 'W') => ({ who, kind: 'speech', words: n.parseMarkup(src), readback: null });

test('each demo meets the brief', () => {
  for (const d of demos) {
    const words = d.segments.flatMap(s => (s.src ? n.parseMarkup(s.src) : []));
    assert.ok(words.filter(w => w.c < n.THRESHOLD).length >= 3, d.id + ' low-confidence words');
    assert.ok(d.segments.some(s => s.src && /[A-Za-z]{2,}/.test(s.src.replace(/\{[^}]*\}/g, ''))), d.id + ' code-mixed');
    assert.ok(d.segments.some(s => s.kind === 'unclear' && s.alts.length === 3), d.id + ' noisy');
    assert.equal(times[d.id].segments.length, d.segments.length);
  }
});

test('demo read-back lines and questions have bundled audio', () => {
  for (const d of demos) for (const s of d.segments) {
    if (!s.src) continue;
    const words = n.parseMarkup(s.src);
    assert.ok(manifest[words.map(w => w.t).join(' ')], s.src);
    for (const w of words.filter(w => w.ent)) assert.ok(manifest[`आपने कहा ${w.t}, सही है?`], w.t);
  }
  assert.ok(manifest['बारह तारीख के साँझ सात बजे हम चौक बाजार में तरकारी कीने गइल रहनी।']);
});

test('language is detected per demo sentence', () => {
  for (const d of demos) for (const s of d.segments) if (s.src) assert.equal(n.detectLang(n.parseMarkup(s.src).map(w => w.t).join(' '), d.lang).lang, s.lang, s.src);
});
test('language edge cases', () => {
  assert.equal(n.detectLang('please file the case').lang, 'en');
  assert.equal(n.detectLang('हम FIR लिखवावे आइल बानी').mixed, true);
  assert.equal(n.detectLang('আমি কিছু বলতে চাই').unsupported, true);
  assert.equal(n.detectLang('हमका मनई मारिन').lang, 'awa');
});

test('entities are found without changing the words', () => {
  const s = 'बारह तारीख के सात बजे रमेश यादव पैंतालीस हजार रुपया लिहलस यूपी पचास ए बी चौंतीस बारह 9876543210';
  const out = n.extractEntities(W(s));
  assert.equal(out.map(w => w.t).join(' '), s);
  assert.deepEqual(out.filter(w => w.ent).map(w => w.ent), ['date', 'time', 'name', 'amount', 'vehicle', 'phone']);
});
test('station glossary terms become entities', () => {
  assert.equal(n.extractEntities(W('हम मुबारकपुर गइनी'), [{ term: 'मुबारकपुर', kind: 'place' }]).find(w => w.ent)?.t, 'मुबारकपुर');
});

test('disagreeing alternatives fall below the threshold', () => {
  const w = n.wordsFromAlternatives(['हम बिरजू के देखनी', 'हम बिरजा के देखनी'], 0.95);
  assert.deepEqual(w.map(x => x.c < n.THRESHOLD), [false, true, false, false]);
  assert.deepEqual(w[1].alts, ['बिरजू', 'बिरजा']);
  assert.ok(n.wordsFromAlternatives(['हम'], 0.6)[0].c < n.THRESHOLD);
});
test('rerank only chooses among what was heard', () => {
  const r = n.rerank(['हम आए हैं', 'हम आइल बानी'], 'bho');
  assert.equal(r[0], 'हम आइल बानी');
  assert.equal(r.length, 2);
});

test('spoken correction replaces only the matching phrase', () => {
  const segs = [seg('{दस तारीख|date|when} के {सात बजे|time|when} गइनी।'), seg('का भइल?', 'O'), seg('नाहीं, हम {बारह तारीख|date} कहनी ह।')];
  assert.deepEqual(n.findCorrection(segs, 2), { phrase: 'बारह तारीख', seg: 0, word: 0, old: 'दस तारीख' });
  assert.equal(n.findCorrection([seg('नहीं, मैंने लाल कहा था।')], 0).seg, -1);
  assert.equal(n.findCorrection([seg('नहीं, मैं नहीं गया।')], 0), null);
});

test('form never guesses', () => {
  const f = n.deriveForm([seg('हम घर गइनी।'), seg('{बिरजू|name|accused} रहल।', 'O')]);
  assert.equal(f.accused, '');
  assert.equal(f.when, '');
  assert.equal(f.sequence, '1. हम घर गइनी।');
});

test('haan / nahi is never assumed', () => {
  assert.equal(n.parseAnswer('हाँ जी'), 'yes');
  assert.equal(n.parseAnswer('haan'), 'yes');
  assert.equal(n.parseAnswer('नहीं'), 'no');
  assert.equal(n.parseAnswer('सही नहीं है'), 'no');
  assert.equal(n.parseAnswer('हाँ नहीं'), null);
  assert.equal(n.parseAnswer('पानी'), null);
});

test('signing is blocked until everything is confirmed', () => {
  const st = { segments: [seg('हम {राम|name|} [घर~0.5~घर/गर] गइनी।')] };
  assert.equal(n.pending(st).length, 2);
  st.segments[0].words.forEach(w => { w.ok = true; });
  assert.equal(n.canSign(st), false);
  st.segments[0].readback = 'yes';
  assert.equal(n.canSign(st), true);
  st.segments.push({ who: 'W', kind: 'unclear', words: [], readback: 'yes' });
  assert.equal(n.canSign(st), false);
  assert.equal(n.canSign({ segments: [] }), false);
});

test('signal monitor: noise, silence, normal speech', () => {
  const runMon = (secs, f, speech = () => false) => { const m = new n.SignalMonitor(), ev = []; for (let t = 0; t < secs; t += 0.1) { if (speech(t)) m.speech(t); ev.push(...m.push(t, f(t))); } return ev.map(e => e.type); };
  assert.deepEqual(runMon(6, () => 0.2), ['noise-start']);
  assert.deepEqual(runMon(9, t => (t < 5 ? 0.2 : 0.001)), ['noise-start', 'noise-end']);
  assert.deepEqual(runMon(12, () => 0.001), ['silence']);
  assert.deepEqual(runMon(10, () => 0.1, t => Math.round(t * 10) % 10 === 0), []);
});

test('flag reasons explain each kind of flag', () => {
  const words = n.wordsFromAlternatives(['हमार नाम रामसूरत यादव ह', 'हमार नाम राम सूरत यादव ह']);
  const r = n.flagReasons({ words }, words.find(w => w.c < n.THRESHOLD));
  assert.equal(r[0].code, 'disagree');
  assert.ok(r[0].heard.length >= 2);
  const fact = n.parseMarkup('{रामसूरत यादव|name|victim}')[0];
  assert.deepEqual(n.flagReasons({ words: [fact] }, fact), [{ code: 'fact', ent: 'name', field: 'victims' }]);
  const fixed = { t: 'बारह तारीख', c: 0.95, ent: 'date', role: 'when', alts: ['बारह तारीख', 'दस तारीख'], ok: false };
  assert.deepEqual(n.flagReasons({ words: [fixed], fixed: 'दस तारीख' }, fixed).map(x => x.code), ['corrected', 'fact']);
  assert.equal(n.flagReasons({ kind: 'unclear', cause: 'no-text' })[0].code, 'no-text');
  assert.equal(n.flagReasons({ kind: 'unclear', alts: ['a', 'b', 'c'] })[0].code, 'noise');
  assert.equal(n.flagReasons({ kind: 'overlap' })[0].code, 'overlap');
});

test('check summary counts the checks run on the Bhojpuri demo', () => {
  const d = demos.find(x => x.id === 'bho-fir');
  const segments = d.segments.map(s => ({ who: s.who, kind: s.kind || 'speech', words: s.src ? n.parseMarkup(s.src) : [], alts: s.alts || [] }));
  const s = n.checkSummary({ segments, log: [{ action: 'speaker-correction' }, { action: 'readback-yes (voice)' }, { action: 'readback-yes (button)' }, { action: 'engine-switched' }] });
  assert.equal(s.sentences, d.segments.length);
  assert.ok(s.disagreements >= 3 && s.facts >= 3 && s.noisy >= 1);
  assert.deepEqual([s.corrections, s.readbackVoice, s.readbackButton, s.engineSwitches], [1, 1, 1, 1]);
});

test('review voice commands', () => {
  const c = s => n.parseReviewCommand(s)?.cmd;
  assert.equal(c('सही है।'), 'yes'); assert.equal(c('हाँ'), 'yes'); assert.equal(c('जी'), 'yes');
  assert.equal(c('नहीं'), 'no'); assert.equal(c('सही नहीं है'), 'no');
  assert.equal(c('अगला'), 'next'); assert.equal(c('Next'), 'next');
  assert.equal(c('फिर से'), 'repeat'); assert.equal(c('साफ़ नहीं है'), 'keep'); assert.equal(c('बंद करो'), 'stop');
  assert.deepEqual(n.parseReviewCommand('तरकारी।'), { cmd: 'text', value: 'तरकारी' });
  assert.equal(c('हम चौक बाजार में तरकारी कीने गइल रहनी'), 'text'); // a long sentence is never taken as yes/no
  assert.equal(n.parseReviewCommand('  '), null);
});
