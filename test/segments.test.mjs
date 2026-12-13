import test from 'node:test';
import assert from 'node:assert/strict';

// segments.js reaches browser storage through store.js; an in-memory stand-in is enough here.
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const { replaceSentence } = await import('../public/js/segments.js');
const n = await import('../public/js/nlp.js');

const statement = src => ({ log: [], segments: [{ who: 'W', kind: 'speech', lang: 'bho', words: n.parseMarkup(src), readback: 'no', hi: '', en: '' }] });

test('re-recording keeps the form role of a fact the speaker repeated', () => {
  const st = statement('हमार नाम {रामसूरत यादव|name|victim} ह।');
  assert.equal(n.deriveForm(st.segments).victims, 'रामसूरत यादव');
  replaceSentence(st, 0, 'हमार नाम रामसूरत यादव ह, घर बेलहरा में बा।', 'मेरा नाम रामसूरत यादव है।', 'My name is Ramsurat Yadav.', null);
  assert.equal(n.deriveForm(st.segments).victims, 'रामसूरत यादव');
  assert.equal(st.log.at(-1).action, 'sentence-retyped');
});

test('a fact the speaker changed loses its old role', () => {
  const st = statement('हमार नाम {रामसूरत यादव|name|victim} ह।');
  replaceSentence(st, 0, 'हमार नाम मोहन ह।', 'मेरा नाम मोहन है।', 'My name is Mohan.', null);
  assert.equal(n.deriveForm(st.segments).victims, '');
});
