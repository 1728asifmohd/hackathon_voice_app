import { T, h, uiLang, setUiLang, closeSheet } from './ui.js';
import { home, setup } from './views/home.js';
import { record } from './views/record.js';
import { review } from './views/review.js';
import { readback } from './views/readback.js';
import { sign, exportView } from './views/sign.js';
import { useServerVoice } from './audio.js';
import { how } from './views/how.js';

const views = { home, setup, record, review, readback, sign, export: exportView, how };
const root = document.getElementById('view');
let leave = null, seq = 0;
const ctx = {
  config: { serverStt: false }, prompts: {},
  go(view, id = '') { const target = `#/${view}${id ? '/' + id : ''}`; if (location.hash === target) route(); else location.hash = target; },
};

async function route() {
  const me = ++seq;
  const [, name = 'home', id] = location.hash.split('/');
  closeSheet();
  leave?.(); leave = null;
  root.onclick = null; root.onchange = null;
  // A fresh element per visit, so a slow earlier screen cannot draw over this one.
  const el = document.createElement('div');
  root.replaceChildren(el);
  scrollTo(0, 0);
  const isHome = !views[name] || name === 'home';
  document.getElementById('back').hidden = isHome;
  document.getElementById('lang').textContent = uiLang() === 'hi' ? 'English' : 'हिंदी';
  document.title = T('बयान', 'Bayaan');
  try {
    const off = await (views[name] || home)(el, ctx, id);
    if (me === seq) leave = typeof off === 'function' ? off : null; else if (typeof off === 'function') off();
  } catch (e) {
    console.error(e);
    if (me === seq) el.innerHTML = String(h`<section class="card bad"><h2>${T('यह स्क्रीन नहीं खुली', 'This screen could not open')}</h2><p>${T('ब्राउज़र का डेटा संग्रह चालू रखें और पेज फिर खोलें।', 'Allow site storage in the browser and reload the page.')}</p><a class="btn" href="#/home">${T('होम', 'Home')}</a></section>`);
  }
}

document.getElementById('lang').onclick = () => {
  if (location.hash.startsWith('#/record') && document.querySelector('.mic.on, .mic.paused')) return; // do not interrupt a recording
  setUiLang(uiLang() === 'hi' ? 'en' : 'hi');
  route();
};
addEventListener('hashchange', route);
setUiLang(uiLang());
const json = u => fetch(u).then(r => (r.ok ? r.json() : Promise.reject(new Error(u))));
Promise.allSettled([json('/api/config'), json('/demos/prompts.json')]).then(([c, p]) => {
  if (c.status === 'fulfilled') { ctx.config = c.value; useServerVoice(Boolean(c.value.serverStt)); }
  if (p.status === 'fulfilled') ctx.prompts = p.value;
  route();
});
