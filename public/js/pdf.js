// Draws the document on canvas pages (so the browser shapes Devanagari correctly) and wraps them in a PDF.
// Pages are images; the print button gives a PDF with searchable text.
const W = 1240, H = 1754, M = 96;
const DEV = 'Mukta, "Noto Sans Devanagari", sans-serif', TIRO = '"Tiro Devanagari Hindi", Mukta, serif';

const img = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });

export async function buildPdf(blocks, ref) {
  await Promise.all([document.fonts.load(`24px ${DEV}`, 'बयान A'), document.fonts.load(`700 24px ${DEV}`, 'बयान A'), document.fonts.load(`24px ${TIRO}`, 'बयान A')]);
  const pages = [];
  let c, y;
  const page = () => {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#b3261e'; c.fillRect(M - 28, 0, 2, H);
    pages.push(cv); y = M;
  };
  const room = n => { if (y + n > H - M) page(); };
  const write = (s, { font, size, color = '#14171f', x = M, width = W - M - x, gap = 1.5 }) => {
    c.font = font.replace('SIZE', size);
    for (const para of String(s).split('\n')) {
      let line = '';
      const lines = [];
      for (let word of para.split(/\s+/)) {
        while (c.measureText(word).width > width) { // long hashes
          let n = word.length;
          while (n > 1 && c.measureText(word.slice(0, n)).width > width) n--;
          if (line) { lines.push(line); line = ''; }
          lines.push(word.slice(0, n)); word = word.slice(n);
        }
        const t = line ? line + ' ' + word : word;
        if (c.measureText(t).width > width) { lines.push(line); line = word; } else line = t;
      }
      lines.push(line);
      for (const l of lines) {
        room(size * gap);
        c.font = font.replace('SIZE', size); c.fillStyle = color; c.textBaseline = 'top';
        c.fillText(l, x, y); y += size * gap;
      }
    }
  };
  const BODY = `SIZEpx ${TIRO}`, SANS = `SIZEpx ${DEV}`, BOLD = `700 SIZEpx ${DEV}`;
  page();
  for (const b of blocks) {
    if (b.kind === 'title') { write(b.value, { font: BOLD, size: 46 }); y += 12; }
    if (b.kind === 'head') { room(130); y += 34; write(b.value, { font: BOLD, size: 30, color: '#1b2a5c' }); y += 6; }
    if (b.kind === 'note') { y += 12; write(b.value, { font: BOLD, size: 24, color: '#b3261e' }); }
    if (b.kind === 'meta') for (const [k, v] of b.value) { room(40); const y0 = y, p = pages.length; write(k, { font: SANS, size: 22, color: '#5a6072', width: 300 }); const y1 = y; if (p === pages.length) y = y0; write(v, { font: SANS, size: 22, x: M + 320 }); y = Math.max(y, y1 > y && p === pages.length ? y1 : y); }
    if (b.kind === 'line') { room(90); write(b.tag, { font: SANS, size: 18, color: '#5a6072' }); write(b.value, { font: BODY, size: 27 }); y += 10; }
    if (b.kind === 'small') write(b.value, { font: SANS, size: 17, color: '#3c4252', gap: 1.45 });
    if (b.kind === 'sign') {
      room(290);
      const top = y;
      for (const [n, [name, src]] of b.value.entries()) {
        const x = M + n * 530;
        c.drawImage(await img(src), x, top, 460, 172);
        c.fillStyle = '#14171f'; c.fillRect(x, top + 178, 460, 1.5);
        c.font = `22px ${DEV}`; c.fillText(name, x, top + 188, 460);
      }
      y = top + 230;
      write(b.note, { font: SANS, size: 18, color: '#5a6072' });
    }
  }
  pages.forEach((cv, n) => { const k = cv.getContext('2d'); k.font = `18px ${DEV}`; k.fillStyle = '#5a6072'; k.textBaseline = 'top'; k.fillText(`${ref}    ${n + 1} / ${pages.length}`, M, H - 60); });
  return assemble(await Promise.all(pages.map(cv => new Promise(ok => cv.toBlob(async b => ok(new Uint8Array(await b.arrayBuffer())), 'image/jpeg', 0.88)))));
}

export function assemble(jpegs) {
  const enc = new TextEncoder(), parts = [], offsets = [];
  let pos = 0;
  const push = d => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); pos += u.length; };
  const obj = (n, body) => { offsets[n] = pos; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  push('%PDF-1.4\n');
  const n = jpegs.length, kids = jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
  jpegs.forEach((j, i) => {
    const p = 3 + i * 3, draw = 'q 595 0 0 842 0 0 cm /I Do Q';
    obj(p, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`));
    obj(p + 1, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    obj(p + 2, () => { push(`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.length} >>\nstream\n`); push(j); push('\nendstream'); });
  });
  const xref = pos, total = 3 + n * 3;
  push(`xref\n0 ${total}\n0000000000 65535 f \n` + offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
