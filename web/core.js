// ===== Núcleo: API, utilitários, modais, rotas =====
const S = { user: null, config: {}, page: null, cleanup: null };

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(method, url, body) {
  const opt = { method, headers: {} };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(url, opt); } catch (e) { throw new Error('Sem comunicação com o sistema. Ele está aberto?'); }
  let data = null;
  try { data = await res.json(); } catch (e) { }
  if (res.status === 401 && url !== '/api/login') { showLogin(); throw new Error((data && data.error) || 'Sessão expirada'); }
  if (!res.ok) { const err = new Error((data && data.error) || ('Erro ' + res.status)); err.status = res.status; throw err; }
  return data;
}
const GET = url => api('GET', url);
const POST = (url, b) => api('POST', url, b || {});
const PUT = (url, b) => api('PUT', url, b || {});
const DEL = url => api('DELETE', url);

// Dinheiro em centavos
const money = c => 'R$ ' + (Number(c || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money0 = c => (Number(c || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function parseMoney(s) {
  s = String(s ?? '').replace(/R\$/g, '').trim();
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? NaN : Math.round(n * 100);
}
const parseQty = s => { const n = parseFloat(String(s ?? '').replace(',', '.')); return isNaN(n) ? NaN : n; };
const qtyFmt = q => Number(q).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const dt = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) + (s.length > 10 ? ' ' + s.slice(11, 16) : '') : '';
const role = () => S.user ? S.user.role : '';
const isManager = () => role() === 'gerente' || role() === 'admin';
const isAdmin = () => role() === 'admin';

// Máscara de dinheiro: digita só números, preenche da direita (ex.: 1250 -> 12,50)
function moneyInput(el) {
  el.setAttribute('inputmode', 'numeric');
  el.addEventListener('input', () => {
    const d = el.value.replace(/\D/g, '').replace(/^0+/, '');
    el.value = d ? money0(parseInt(d, 10)) : '';
  });
  if (el.value) el.value = money0(parseMoney(el.value));
}
const moneyVal = el => el.value.trim() === '' ? 0 : parseMoney(el.value);

function toast(msg, err) {
  const d = document.createElement('div');
  d.textContent = msg; if (err) d.className = 'err';
  $('#toast').appendChild(d);
  setTimeout(() => d.remove(), err ? 5000 : 2600);
}
const fail = e => toast(e.message || String(e), true);

// ===== Modais =====
const modalStack = [];
function modal({ title, body, footer, cls = '', onOpen, onClose, closable = true }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${cls}"><div class="modal-h"><span>${title}</span>${closable ? '<span class="x" data-close>✕</span>' : ''}</div>
    <div class="modal-b">${body}</div>${footer ? `<div class="modal-f">${footer}</div>` : ''}</div>`;
  $('#modal-root').appendChild(bg);
  const m = { el: bg, closable, close(v) { bg.remove(); const i = modalStack.indexOf(m); if (i >= 0) modalStack.splice(i, 1); onClose && onClose(v); } };
  modalStack.push(m);
  $$('[data-close]', bg).forEach(b => b.onclick = () => m.close());
  onOpen && onOpen(bg, m);
  const f = $('[autofocus]', bg) || $('input,select,textarea', bg);
  if (f) setTimeout(() => { f.focus(); f.select && f.select(); }, 30);
  return m;
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && modalStack.length) {
    const m = modalStack[modalStack.length - 1];
    if (m.closable) { e.preventDefault(); e.stopPropagation(); m.close(); }
  }
}, true);
const topModalOpen = () => modalStack.length > 0;

function confirmBox(msg, okLabel = 'Confirmar', danger = false) {
  return new Promise(res => {
    modal({
      title: 'Confirmação', body: `<div>${msg}</div>`,
      footer: `<button class="btn" data-close>Voltar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cb-ok">${okLabel}</button>`,
      onOpen: (el, m) => { const b = $('#cb-ok', el); b.onclick = () => { res(true); m.close(true); }; setTimeout(() => b.focus(), 40); },
      onClose: v => { if (!v) res(false); }
    });
  });
}

// Pede um valor. type: text | money | qty | password
function promptBox(title, label, { value = '', type = 'text', hint = '' } = {}) {
  return new Promise(res => {
    let done = false;
    modal({
      title, body: `<form id="pb-f"><label>${label}<input id="pb-i" ${type === 'password' ? 'type="password"' : ''} class="${type === 'money' || type === 'qty' ? 'money-big' : ''}" value="${esc(value)}" autofocus></label>
        ${hint ? `<div class="muted">${hint}</div>` : ''}</form>`,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="pb-ok">OK</button>`,
      onOpen: (el, m) => {
        const i = $('#pb-i', el);
        if (type === 'money') moneyInput(i);
        const ok = () => {
          let v = i.value;
          if (type === 'money') v = moneyVal(i);
          if (type === 'qty') { v = parseQty(v); if (isNaN(v) || v <= 0) return toast('Quantidade inválida', true); }
          done = true; res(v); m.close(true);
        };
        $('#pb-f', el).onsubmit = e => { e.preventDefault(); ok(); };
        $('#pb-ok', el).onclick = ok;
      },
      onClose: () => { if (!done) res(null); }
    });
  });
}

// Executa fn(auth). Se o servidor pedir autorização de gerente, pede login/senha e tenta de novo.
async function withAuth(fn, reason = 'Esta ação precisa de autorização de um gerente.') {
  try { return await fn(null); }
  catch (e) {
    if (e.status !== 403 || e.message !== 'AUTORIZACAO') throw e;
    const auth = await new Promise(res => {
      let done = false;
      modal({
        title: 'Autorização do gerente', body: `<div class="muted">${reason}</div>
          <form id="au-f" class="grid"><label>Usuário do gerente<input id="au-l" autofocus></label><label>Senha<input id="au-p" type="password"></label><button class="hidden"></button></form>`,
        footer: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="au-ok">Autorizar</button>`,
        onOpen: (el, m) => {
          const ok = () => { done = true; res({ login: $('#au-l', el).value, password: $('#au-p', el).value }); m.close(true); };
          $('#au-f', el).onsubmit = e => { e.preventDefault(); ok(); };
          $('#au-ok', el).onclick = ok;
        },
        onClose: () => { if (!done) res(null); }
      });
    });
    if (!auth) throw new Error('Ação cancelada.');
    return await fn(auth);
  }
}

// ===== Impressão =====
function printHTML(html, widthMM) {
  const f = $('#print-frame');
  const page = widthMM ? `@page { size: ${widthMM}mm auto; margin: 2mm; }` : '@page { margin: 8mm; }';
  f.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${page} body{font-family:Arial,sans-serif;margin:0;color:#000}</style></head><body>${html}</body></html>`;
  f.onload = () => { setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); }, 100); };
}

function receiptHTML(sale) {
  const c = S.config, w = parseInt(c.cupom_largura_mm || '80', 10);
  const fs = w <= 58 ? 10 : 12;
  const line = '<div style="border-top:1px dashed #000;margin:4px 0"></div>';
  const items = sale.items.map((it, i) => `<div>${i + 1} ${esc(it.description)}</div>
    <div style="display:flex;justify-content:space-between"><span>&nbsp;&nbsp;${qtyFmt(it.qty)} x ${money0(it.unit_price)}</span><span>${money0(it.qty * it.unit_price)}</span></div>`).join('');
  const pays = sale.payments.map(p => `<div style="display:flex;justify-content:space-between"><span>${esc(p.label)}</span><span>${money0(p.amount)}</span></div>`).join('');
  const change = sale.payments.reduce((s, p) => s + p.change, 0);
  return `<div style="font-size:${fs}px;width:${w - 6}mm;font-family:'Courier New',monospace">
    <div style="text-align:center;font-weight:bold;font-size:${fs + 2}px">${esc(c.loja_nome)}</div>
    <div style="text-align:center">${esc(c.loja_razao)}${c.loja_cnpj ? '<br>CNPJ ' + esc(c.loja_cnpj) : ''}${c.loja_endereco ? '<br>' + esc(c.loja_endereco) : ''}${c.loja_cidade ? ' - ' + esc(c.loja_cidade) + '/' + esc(c.loja_uf) : ''}${c.loja_telefone ? '<br>Tel ' + esc(c.loja_telefone) : ''}</div>
    ${line}<div style="text-align:center;font-weight:bold">CUPOM NÃO FISCAL</div>
    <div>Venda nº ${sale.id} - ${dt(sale.created_at)}</div><div>Operador: ${esc(sale.user)}</div>
    ${sale.customer_cpf ? `<div>CPF/CNPJ: ${esc(sale.customer_cpf)}</div>` : ''}
    ${sale.status === 'cancelada' ? '<div style="font-weight:bold;text-align:center">*** VENDA CANCELADA ***</div>' : ''}
    ${line}${items}${line}
    <div style="display:flex;justify-content:space-between"><span>Subtotal</span><span>${money0(sale.subtotal)}</span></div>
    ${sale.discount ? `<div style="display:flex;justify-content:space-between"><span>Desconto</span><span>-${money0(sale.discount)}</span></div>` : ''}
    <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:${fs + 3}px"><span>TOTAL</span><span>R$ ${money0(sale.total)}</span></div>
    ${line}${pays}${change ? `<div style="display:flex;justify-content:space-between"><span>Troco</span><span>${money0(change)}</span></div>` : ''}
    ${(sale.installments || []).length ? `${line}<div><b>CREDIÁRIO</b> - ${esc(sale.customer_name)}</div>${sale.installments.map(i => `<div style="display:flex;justify-content:space-between"><span>Parcela ${i.number}/${i.count} venc. ${dt(i.due_date)}</span><span>${money0(i.amount)}</span></div>`).join('')}
      <div style="margin-top:6px;font-size:${fs - 1}px">Reconheço a dívida acima e me comprometo a pagá-la nos vencimentos.</div><br><br><div style="text-align:center">________________________<br>${esc(sale.customer_name)}</div>` : ''}
    ${line}<div style="text-align:center">${esc(c.cupom_rodape)}</div>
    <div style="text-align:center;font-size:${fs - 2}px;margin-top:4px">Não é documento fiscal</div></div>`;
}
const printReceipt = sale => printHTML(receiptHTML(sale), parseInt(S.config.cupom_largura_mm || '80', 10));

// ===== Rotas e menu =====
const ROUTES = {
  pdv: { label: 'Vender (PDV)', key: 'F1', min: 'caixa', render: () => renderPDV() },
  caixa: { label: 'Caixa', min: 'caixa', render: () => renderCaixa() },
  vendas: { label: 'Vendas', min: 'caixa', render: () => renderVendas() },
  clientes: { label: 'Clientes / Crediário', min: 'caixa', render: p => renderClientes(p) },
  produtos: { label: 'Produtos', min: 'gerente', render: p => p ? renderProdutoForm(p) : renderProdutos() },
  estoque: { label: 'Estoque', min: 'gerente', render: p => renderEstoque(p) },
  relatorios: { label: 'Relatórios', min: 'gerente', render: () => renderRelatorios() },
  usuarios: { label: 'Usuários', min: 'admin', render: () => renderUsuarios() },
  config: { label: 'Configurações', min: 'admin', render: () => renderConfig() },
};
const LEVEL = { caixa: 1, gerente: 2, admin: 3 };
const can = min => LEVEL[role()] >= LEVEL[min];

function buildMenu() {
  $('#menu').innerHTML = Object.entries(ROUTES).filter(([, r]) => can(r.min))
    .map(([k, r]) => `<a href="#/${k}" data-r="${k}">${r.label}${r.key ? `<span class="key">${r.key}</span>` : ''}</a>`).join('');
}

async function route() {
  if (!S.user) return;
  const [name, param] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  const r = ROUTES[name];
  if (!r || !can(r.min)) { location.hash = '#/pdv'; return; }
  if (S.cleanup) { try { S.cleanup(); } catch (e) { } S.cleanup = null; }
  while (modalStack.length) modalStack[0].close();
  S.page = name;
  $$('#menu a').forEach(a => a.classList.toggle('active', a.dataset.r === name));
  $('#page').innerHTML = '<div class="muted">Carregando...</div>';
  try { await r.render(param); } catch (e) { $('#page').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', route);
document.addEventListener('keydown', e => {
  if (e.key === 'F1') { e.preventDefault(); if (!topModalOpen() && S.user) location.hash = '#/pdv'; }
});

// ===== Login =====
function showLogin() {
  S.user = null;
  $('#app').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  while (modalStack.length) modalStack[0].close();
  setTimeout(() => $('#login-form [name=login]').focus(), 50);
}

async function enterApp(user) {
  S.user = user;
  S.config = await GET('/api/config');
  document.title = S.config.loja_nome || 'Loja Varejo';
  $('#brand').textContent = S.config.loja_nome || 'Loja Varejo';
  $('#user-name').textContent = `${user.name} (${user.role})`;
  $('#login-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  buildMenu();
  if (!location.hash || location.hash === '#/') location.hash = '#/pdv';
  await route();
  if (user.must_change) changePassword(true);
  checkUpdate(); clearInterval(S.updTimer); S.updTimer = setInterval(checkUpdate, 30 * 60 * 1000);
}

function changePassword(forced) {
  modal({
    title: forced ? 'Crie uma nova senha' : 'Trocar senha', closable: !forced,
    body: `${forced ? '<div class="muted">Por segurança, troque a senha inicial antes de continuar.</div>' : ''}
      <form id="cp-f" class="grid"><label>Senha atual<input type="password" id="cp-c" autofocus></label>
      <label>Nova senha<input type="password" id="cp-n"></label><label>Repita a nova senha<input type="password" id="cp-r"></label><button class="hidden"></button></form>`,
    footer: `${forced ? '' : '<button class="btn" data-close>Cancelar</button>'}<button class="btn primary" id="cp-ok">Salvar</button>`,
    onOpen: (el, m) => {
      const ok = async () => {
        if ($('#cp-n', el).value !== $('#cp-r', el).value) return toast('As senhas não conferem', true);
        try { await POST('/api/me/password', { current: $('#cp-c', el).value, new: $('#cp-n', el).value }); S.user.must_change = false; m.close(); toast('Senha alterada'); }
        catch (e) { fail(e); }
      };
      $('#cp-f', el).onsubmit = e => { e.preventDefault(); ok(); };
      $('#cp-ok', el).onclick = ok;
    }
  });
}

// ===== Atualização =====
async function checkUpdate() {
  const box = $('#upd-box');
  try {
    const u = await GET('/api/update');
    if (!u.available) { box.classList.add('hidden'); return u; }
    box.classList.remove('hidden');
    box.innerHTML = `<b>Nova versão ${esc(u.latest)} disponível</b>${u.status ? `<div>${esc(u.message)}</div>` : ''}
      ${isManager() && u.status !== 'baixando' && u.status !== 'instalando' ? '<button class="btn primary small" id="upd-go">Atualizar agora</button>' : (!isManager() ? '<div>Peça ao gerente para atualizar.</div>' : '')}`;
    const b = $('#upd-go'); if (b) b.onclick = () => installUpdate(u);
    return u;
  } catch (e) { box.classList.add('hidden'); }
}

async function installUpdate(u) {
  if (!await confirmBox(`Atualizar para a versão <b>${esc(u.latest)}</b>?${u.notes ? `<div class="muted" style="margin-top:8px;white-space:pre-line">${esc(u.notes)}</div>` : ''}
    <div style="margin-top:8px">O sistema faz um backup, baixa a nova versão e reinicia sozinho em cerca de 1 minuto. O Windows vai pedir permissão: clique em <b>Sim</b>.<br>Termine a venda em andamento antes.</div>`, 'Atualizar agora')) return;
  try { await POST('/api/update/install'); } catch (e) { return fail(e); }
  const m = modal({ title: 'Atualizando o sistema', closable: false, body: '<div id="upd-msg">Fazendo backup e baixando...</div><div class="muted">Não desligue o computador.</div>' });
  const poll = setInterval(async () => {
    try {
      const s = await GET('/api/update');
      $('#upd-msg').textContent = s.message || '';
      if (s.status === 'erro') { clearInterval(poll); m.close(); toast('Atualização não concluída: ' + s.message, true); checkUpdate(); }
    } catch (e) {
      // o sistema fechou para atualizar: espera voltar e recarrega
      $('#upd-msg').textContent = 'Instalando... a tela volta sozinha.';
      try { await fetch('/api/info'); } catch (er) { return; }
    }
  }, 2000);
  // quando o servidor novo responder com outra versão, recarrega
  const waitNew = setInterval(async () => {
    try { const r = await fetch('/api/info'); if (r.ok) { const i = await r.json(); if (i.version === u.latest) { clearInterval(waitNew); clearInterval(poll); location.reload(); } } } catch (e) { }
  }, 3000);
}

async function start() {
  $('#login-form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    $('#login-error').textContent = '';
    try { const u = await POST('/api/login', { login: f.login.value, password: f.password.value }); f.password.value = ''; await enterApp(u); }
    catch (err) { $('#login-error').textContent = err.message; }
  };
  $('#btn-logout').onclick = async e => { e.preventDefault(); await POST('/api/logout').catch(() => { }); location.hash = ''; showLogin(); };
  $('#btn-password').onclick = e => { e.preventDefault(); changePassword(false); };
  try { const u = await GET('/api/me'); await enterApp(u); } catch (e) { showLogin(); }
}

// Busca de produto (usada no PDV, estoque, etiquetas). Resolve com o item escolhido ou null.
function pickProduct(initial = '') {
  return new Promise(res => {
    let done = false, results = [], sel = 0;
    modal({
      title: 'Buscar produto', cls: 'mid',
      body: `<input id="pp-q" placeholder="Digite parte do nome, código ou referência" value="${esc(initial)}" autofocus>
        <div class="tbl-wrap" style="max-height:55vh"><table><thead><tr><th>Produto</th><th>Código</th><th class="num">Preço</th><th class="num">Estoque</th></tr></thead><tbody id="pp-r"></tbody></table></div>
        <div class="muted">↑ ↓ para escolher, Enter para confirmar, Esc para sair</div>`,
      onOpen: (el, m) => {
        const q = $('#pp-q', el), tb = $('#pp-r', el);
        const draw = () => {
          tb.innerHTML = results.map((r, i) => `<tr class="click ${i === sel ? 'sel' : ''}" data-i="${i}" style="${i === sel ? 'background:#e8f0ff' : ''}">
            <td>${esc(r.description)}</td><td class="muted">${esc(r.barcode)}</td><td class="num">${money(r.price)}</td><td class="num">${qtyFmt(r.stock)}</td></tr>`).join('')
            || '<tr><td colspan="4" class="muted">Nenhum produto encontrado</td></tr>';
          const row = tb.children[sel]; row && row.scrollIntoView({ block: 'nearest' });
        };
        const choose = i => { if (!results[i]) return; done = true; res(results[i]); m.close(true); };
        let t;
        const search = async () => { try { results = await GET('/api/search?q=' + encodeURIComponent(q.value)); sel = 0; draw(); } catch (e) { fail(e); } };
        q.oninput = () => { clearTimeout(t); t = setTimeout(search, 180); };
        q.onkeydown = e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, results.length - 1); draw(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
          else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
        };
        tb.onclick = e => { const tr = e.target.closest('tr[data-i]'); if (tr) choose(+tr.dataset.i); };
        search();
      },
      onClose: () => { if (!done) res(null); }
    });
  });
}

const methodLabel = { dinheiro: 'Dinheiro', debito: 'Débito', credito: 'Crédito', pix: 'PIX', outro: 'Outro', crediario: 'Crediário' };
