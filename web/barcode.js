// ===== Código de barras EAN-13 (SVG) e etiquetas =====
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_R = EAN_L.map(p => p.replace(/./g, c => c === '0' ? '1' : '0'));
const EAN_G = EAN_R.map(p => p.split('').reverse().join(''));
const EAN_PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function eanCheck(d12) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += (+d12[i]) * (i % 2 ? 3 : 1);
  return String((10 - s % 10) % 10);
}
const validEAN13 = c => /^\d{13}$/.test(c) && eanCheck(c.slice(0, 12)) === c[12];

function ean13SVG(code, height = 40) {
  if (!validEAN13(code)) return `<div style="font-family:monospace;font-size:12px">${esc(code)}</div>`;
  const par = EAN_PAR[+code[0]];
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (par[i - 1] === 'L' ? EAN_L : EAN_G)[+code[i]];
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += EAN_R[+code[i]];
  bits += '101';
  const guards = new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
  let rects = '';
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === '1') rects += `<rect x="${i + 9}" y="0" width="1" height="${guards.has(i) ? height + 5 : height}"/>`;
  }
  const t = (x, s) => `<text x="${x}" y="${height + 12}" font-size="11" font-family="monospace" text-anchor="middle">${s}</text>`;
  const txt = t(4, code[0]) + t(9 + 3 + 21, code.slice(1, 7)) + t(9 + 50 + 21, code.slice(7));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 113 ${height + 14}" width="100%" preserveAspectRatio="none" style="max-height:${height + 14}px">${rects}${txt}</svg>`;
}

// itens: [{description, barcode, price, copies}]
function printLabels(items, format) {
  const list = [];
  items.forEach(it => { for (let i = 0; i < (it.copies || 1); i++) list.push(it); });
  if (!list.length) return toast('Nenhuma etiqueta para imprimir', true);
  const store = esc(S.config.loja_nome || '');
  if (format === 'rolo') {
    const html = list.map(it => `<div style="width:38mm;height:23mm;overflow:hidden;page-break-after:always;padding:1mm;font-size:8px;text-align:center">
      <div style="font-weight:bold;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.description)}</div>
      <div style="font-size:13px;font-weight:bold">${money(it.price)}</div>${ean13SVG(it.barcode, 26)}</div>`).join('');
    printHTML(`<style>@page{size:40mm 25mm;margin:0}</style>${html}`, null);
  } else {
    const cells = list.map(it => `<div style="border:1px dashed #999;padding:2mm;height:30mm;overflow:hidden;text-align:center;font-size:10px;break-inside:avoid">
      <div style="font-size:8px;color:#444">${store}</div>
      <div style="font-weight:bold;height:24px;overflow:hidden">${esc(it.description)}</div>
      <div style="font-size:16px;font-weight:bold">${money(it.price)}</div>${ean13SVG(it.barcode, 22)}</div>`).join('');
    printHTML(`<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:1mm">${cells}</div>`, null);
  }
}
