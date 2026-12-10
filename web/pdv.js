// ===== PDV (frente de caixa) =====
const PDV = {
  sale: null, sel: -1, nextQty: 1, lastSaleId: null, busy: false,
  load() { try { this.sale = JSON.parse(localStorage.getItem('pdv_sale')); } catch (e) { } if (!this.sale) this.reset(); },
  save() { localStorage.setItem('pdv_sale', JSON.stringify(this.sale)); },
  reset() { this.sale = { items: [], discount: 0, cpf: '' }; this.sel = -1; this.nextQty = 1; this.save(); },
  subtotal() { return this.sale.items.reduce((s, it) => s + Math.round(it.price * it.qty), 0); },
  total() { return Math.max(0, this.subtotal() - (this.sale.discount || 0)); },
};

async function renderPDV() {
  PDV.load();
  const cash = await GET('/api/cash/current');
  if (!cash.open) {
    $('#page').innerHTML = `<div class="closed-box card"><h1>Caixa fechado</h1><p class="muted">Abra o caixa informando o valor em dinheiro que está na gaveta (fundo de troco).</p>
      <form id="open-f" class="grid"><label>Valor inicial (troco)<input id="open-v" class="money-big" placeholder="0,00" autofocus></label>
      <button class="btn primary big">Abrir caixa</button></form></div>`;
    const i = $('#open-v'); moneyInput(i); i.focus();
    $('#open-f').onsubmit = async e => {
      e.preventDefault();
      try { await POST('/api/cash/open', { amount: moneyVal(i) }); toast('Caixa aberto'); renderPDV(); } catch (err) { fail(err); }
    };
    return;
  }
  $('#page').innerHTML = `<div class="pdv">
    <div class="pdv-left">
      <input id="pdv-in" class="pdv-input" placeholder="Passe o código de barras ou digite o nome do produto" autocomplete="off">
      <div class="pdv-qty" id="pdv-qty"></div>
      <div class="pdv-items"><table><thead><tr><th style="width:40px">#</th><th>Produto</th><th class="num">Qtd</th><th class="num">Unitário</th><th class="num">Total</th><th style="width:40px"></th></tr></thead>
      <tbody id="pdv-items"></tbody></table></div>
    </div>
    <div class="pdv-right">
      <div class="last-item" id="pdv-last"></div>
      <div class="total-box"><div class="l">TOTAL A PAGAR</div><div class="v" id="pdv-total">R$ 0,00</div>
        <div class="sub"><span>Itens: <b id="pdv-count">0</b></span><span>Subtotal: <b id="pdv-sub"></b></span></div>
        <div class="sub"><span>Desconto</span><b id="pdv-disc"></b></div>
        <div class="sub"><span>Cliente / CPF</span><b id="pdv-cpf"></b></div></div>
      <button class="btn success big" id="k-fin"><b style="color:#fff">F4</b> Finalizar venda</button>
      <div class="keys">
        <button class="btn" id="k-search"><b>F2</b>Buscar produto</button>
        <button class="btn" id="k-qty"><b>F3</b>Quantidade</button>
        <button class="btn" id="k-disc"><b>F6</b>Desconto</button>
        <button class="btn" id="k-cpf"><b>F7</b>Cliente / CPF</button>
        <button class="btn" id="k-del"><b>Del</b>Remover item</button>
        <button class="btn" id="k-cancel"><b>F8</b>Cancelar venda</button>
        <button class="btn" id="k-reprint"><b>F9</b>Reimprimir</button>
        <button class="btn" id="k-cash"><b>F10</b>Sangria / Suprim.</button>
      </div>
      <div class="muted" style="font-size:12px">Dica: digite <b>3*</b> antes do código para vender 3 unidades.</div>
    </div></div>`;
  const input = $('#pdv-in');
  input.focus();
  input.addEventListener('keydown', async e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = input.value.trim(); input.value = '';
    if (v) await pdvEntry(v);
  });
  $('#pdv-items').onclick = e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { pdvRemove(+rm.dataset.rm); return; }
    const tr = e.target.closest('tr[data-i]');
    if (tr) { PDV.sel = +tr.dataset.i; pdvDraw(); }
  };
  $('#k-fin').onclick = pdvFinish; $('#k-search').onclick = () => pdvSearch('');
  $('#k-qty').onclick = pdvQty; $('#k-disc').onclick = pdvDiscount; $('#k-cpf').onclick = pdvCPF;
  $('#k-del').onclick = () => pdvRemove(PDV.sel); $('#k-cancel').onclick = pdvCancel;
  $('#k-reprint').onclick = pdvReprint; $('#k-cash').onclick = () => cashMoveDialog().then(refocus);
  const keys = e => {
    if (topModalOpen()) return;
    const map = { F2: () => pdvSearch(''), F3: pdvQty, F4: pdvFinish, F6: pdvDiscount, F7: pdvCPF, F8: pdvCancel, F9: pdvReprint, F10: () => cashMoveDialog().then(refocus) };
    if (map[e.key]) { e.preventDefault(); map[e.key](); return; }
    if (e.key === 'Delete') { e.preventDefault(); pdvRemove(PDV.sel); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const n = PDV.sale.items.length; if (!n) return;
      PDV.sel = Math.max(0, Math.min(n - 1, (PDV.sel < 0 ? n - 1 : PDV.sel) + (e.key === 'ArrowUp' ? -1 : 1))); pdvDraw();
    }
  };
  const refocusClick = e => { if (!topModalOpen() && !e.target.closest('button,input,a,select,textarea,tr')) refocus(); };
  document.addEventListener('keydown', keys);
  document.addEventListener('click', refocusClick);
  S.cleanup = () => { document.removeEventListener('keydown', keys); document.removeEventListener('click', refocusClick); };
  pdvDraw();
}

function refocus() { const i = $('#pdv-in'); if (i && !topModalOpen()) i.focus(); }

function pdvDraw() {
  const items = PDV.sale.items;
  if (PDV.sel >= items.length) PDV.sel = items.length - 1;
  $('#pdv-items').innerHTML = items.map((it, i) => `<tr data-i="${i}" class="click ${i === PDV.sel ? 'sel' : ''} ${i === items.length - 1 ? 'last' : ''}">
    <td>${i + 1}</td><td>${esc(it.description)}<div class="muted" style="font-size:12px">${esc(it.barcode)}</div></td>
    <td class="num">${qtyFmt(it.qty)} ${it.unit !== 'UN' ? esc(it.unit) : ''}</td><td class="num">${money(it.price)}</td>
    <td class="num">${money(Math.round(it.price * it.qty))}</td><td><button class="btn small danger" data-rm="${i}" title="Remover">✕</button></td></tr>`).join('')
    || '<tr><td colspan="6" class="muted center" style="padding:40px">Venda livre. Passe o primeiro produto.</td></tr>';
  const row = $('#pdv-items tr.sel'); row && row.scrollIntoView({ block: 'nearest' });
  const last = items[PDV.sel >= 0 ? PDV.sel : items.length - 1];
  $('#pdv-last').innerHTML = last ? `<div class="muted">${PDV.sel >= 0 ? 'Item selecionado' : 'Último item'}</div><div class="d">${esc(last.description)}</div>
    <div>${qtyFmt(last.qty)} x ${money(last.price)} = <b>${money(Math.round(last.qty * last.price))}</b></div>` : '<div class="muted">Nenhum item</div>';
  $('#pdv-total').textContent = money(PDV.total());
  $('#pdv-sub').textContent = money(PDV.subtotal());
  $('#pdv-disc').textContent = PDV.sale.discount ? '- ' + money(PDV.sale.discount) : '-';
  $('#pdv-cpf').textContent = (PDV.sale.customer ? PDV.sale.customer.name + ' ' : '') + (PDV.sale.cpf || (PDV.sale.customer ? '' : '-'));
  $('#pdv-count').textContent = items.length;
  $('#pdv-qty').innerHTML = PDV.nextQty !== 1 ? `Quantidade do próximo item: <b>${qtyFmt(PDV.nextQty)}</b>` : '';
}

async function pdvEntry(v) {
  let qty = PDV.nextQty;
  const m = v.match(/^(\d+(?:[.,]\d+)?)\s*[*xX]\s*(.+)$/);
  if (m) { qty = parseQty(m[1]); v = m[2].trim(); }
  if (/^\d+$/.test(v)) {
    try { const item = await GET('/api/lookup?code=' + encodeURIComponent(v)); await pdvAdd(item, qty); }
    catch (e) { beep(); fail(e); }
  } else {
    await pdvSearch(v, qty);
  }
}

async function pdvSearch(q, qty) {
  const item = await pickProduct(q);
  if (item) await pdvAdd(item, qty || PDV.nextQty);
  refocus();
}

async function pdvAdd(item, qty) {
  let price = item.price;
  if (!price) {
    price = await promptBox('Preço do item', `Informe o preço de: ${esc(item.description)}`, { type: 'money' });
    if (!price) { refocus(); return; }
  }
  if (item.unit === 'UN' && qty !== Math.trunc(qty)) { toast('Este produto é vendido por unidade inteira', true); return; }
  const items = PDV.sale.items;
  const idx = items.findIndex(it => it.variant_id === item.variant_id && it.price === price);
  if (idx >= 0) { items[idx].qty = Math.round((items[idx].qty + qty) * 1000) / 1000; PDV.sel = idx; }
  else { items.push({ variant_id: item.variant_id, description: item.description, barcode: item.barcode, price, catalog_price: item.price, unit: item.unit, qty }); PDV.sel = -1; }
  if (item.stock - qty < 0) toast(`Atenção: estoque de "${item.description}" ficará negativo`, true);
  PDV.nextQty = 1; PDV.save(); pdvDraw(); refocus();
}

async function pdvQty() {
  const v = await promptBox('Quantidade', PDV.sel >= 0 ? 'Nova quantidade do item selecionado' : 'Quantidade do próximo item', { type: 'qty', value: '1' });
  if (v) {
    if (PDV.sel >= 0 && PDV.sale.items[PDV.sel]) {
      const it = PDV.sale.items[PDV.sel];
      if (it.unit === 'UN' && v !== Math.trunc(v)) toast('Este produto é vendido por unidade inteira', true);
      else { it.qty = v; PDV.sel = -1; PDV.save(); }
    } else PDV.nextQty = v;
  }
  pdvDraw(); refocus();
}

async function pdvRemove(i) {
  const items = PDV.sale.items;
  if (i < 0) i = items.length - 1;
  if (!items[i]) return;
  if (await confirmBox(`Remover <b>${esc(items[i].description)}</b> da venda?`, 'Remover', true)) {
    items.splice(i, 1); PDV.sel = -1; PDV.save(); pdvDraw();
  }
  refocus();
}

async function pdvDiscount() {
  if (!PDV.sale.items.length) return;
  const v = await promptBox('Desconto na venda', 'Valor (ex.: 5,00) ou porcentagem (ex.: 10%)', { value: PDV.sale.discount ? money0(PDV.sale.discount) : '', hint: `Subtotal: ${money(PDV.subtotal())}. Caixa pode dar até ${S.config.desconto_max_caixa || 0}% sem autorização.` });
  if (v === null) { refocus(); return; }
  let d;
  if (String(v).includes('%')) d = Math.round(PDV.subtotal() * parseQty(String(v).replace('%', '')) / 100);
  else d = parseMoney(v);
  if (isNaN(d) || d < 0 || d >= PDV.subtotal()) { toast('Desconto inválido', true); refocus(); return; }
  PDV.sale.discount = d; PDV.save(); pdvDraw(); refocus();
}

async function pdvCPF() {
  const choice = await new Promise(res => {
    let v = null;
    modal({ title: 'Cliente da venda', body: '<div>Escolha um cliente cadastrado (obrigatório no crediário) ou informe só o CPF para a nota.</div>',
      footer: `${PDV.sale.customer || PDV.sale.cpf ? '<button class="btn danger" id="cc-clear">Tirar cliente</button>' : ''}<button class="btn" id="cc-cpf">Só CPF</button><button class="btn primary" id="cc-cli">Escolher cliente</button>`,
      onOpen: (el, m) => {
        $('#cc-cli', el).onclick = () => { v = 'cli'; m.close(); }; $('#cc-cpf', el).onclick = () => { v = 'cpf'; m.close(); };
        const cl = $('#cc-clear', el); if (cl) cl.onclick = () => { v = 'clear'; m.close(); };
        setTimeout(() => $('#cc-cli', el).focus(), 40);
      }, onClose: () => res(v) });
  });
  if (choice === 'cli') { const c = await pickCustomer(); if (c) { PDV.sale.customer = { id: c.id, name: c.name, open: c.open, overdue: c.overdue, credit_limit: c.credit_limit }; if (c.cpf) PDV.sale.cpf = c.cpf; } }
  if (choice === 'cpf') { const v = await promptBox('CPF/CNPJ na nota', 'Documento do cliente (só números)', { value: PDV.sale.cpf }); if (v !== null) PDV.sale.cpf = v.replace(/\D/g, ''); }
  if (choice === 'clear') { PDV.sale.customer = null; PDV.sale.cpf = ''; }
  PDV.save(); pdvDraw(); refocus();
}

async function pdvCancel() {
  if (!PDV.sale.items.length) return;
  if (await confirmBox('Cancelar a venda em andamento? Todos os itens serão retirados.', 'Cancelar venda', true)) { PDV.reset(); pdvDraw(); }
  refocus();
}

async function pdvReprint() {
  if (!PDV.lastSaleId) { const l = await GET('/api/sales').catch(() => []); if (l[0]) PDV.lastSaleId = l[0].id; }
  if (!PDV.lastSaleId) return toast('Nenhuma venda para reimprimir', true);
  printReceipt(await GET('/api/sales/' + PDV.lastSaleId));
}

function beep() {
  try { const c = new AudioContext(), o = c.createOscillator(); o.frequency.value = 880; o.connect(c.destination); o.start(); setTimeout(() => { o.stop(); c.close(); }, 180); } catch (e) { }
}

function pdvFinish() {
  if (!PDV.sale.items.length) return toast('Nenhum item na venda', true);
  if (PDV.busy) return;
  const total = PDV.total();
  const pays = [];
  let method = 'dinheiro';
  modal({
    title: 'Finalizar venda', cls: 'mid',
    body: `<div class="grid g2"><div><div class="muted">Total</div><div class="pay-total">${money(total)}</div></div>
        <div class="right"><div class="muted" id="fin-lbl">Falta pagar</div><div class="pay-total" id="fin-rest"></div></div></div>
      <div class="pay-methods" style="grid-template-columns:repeat(5,1fr)">${['dinheiro', 'debito', 'credito', 'pix', 'crediario'].map((m, i) => `<button class="btn" data-m="${m}"><b>F${i + 5}</b> ${methodLabel[m]}</button>`).join('')}</div>
      <div id="fin-cred" class="card hidden" style="margin:0"><div class="toolbar" style="margin:0"><div class="grow">Cliente: <b id="fin-cname">-</b> <span class="muted" id="fin-cinfo"></span></div><button class="btn small" id="fin-cpick">Trocar cliente</button></div>
        <div class="grid g3" style="margin-top:8px"><label>Parcelas<select id="fin-n">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}x</option>`).join('')}</select></label>
        <label>1º vencimento<input type="date" id="fin-due"></label><div id="fin-prev" class="muted" style="align-self:end"></div></div></div>
      <form id="fin-f"><label><span id="fin-ml">Valor recebido</span><input id="fin-v" class="money-big" autofocus></label><button class="hidden"></button></form>
      <div id="fin-pays"></div>
      <div class="muted">F5 a F9 escolhem a forma de pagamento. Enter confirma o valor. Com o total pago, Enter conclui a venda.</div>`,
    footer: `<button class="btn" data-close>Voltar (Esc)</button><button class="btn success big" id="fin-ok" disabled>Concluir venda</button>`,
    onOpen: (el, m) => {
      const inp = $('#fin-v', el); moneyInput(inp);
      const paid = () => pays.reduce((s, p) => s + p.amount, 0);
      const draw = () => {
        const rest = total - paid();
        $$('[data-m]', el).forEach(b => b.classList.toggle('on', b.dataset.m === method));
        $('#fin-lbl', el).textContent = rest > 0 ? 'Falta pagar' : 'Troco';
        $('#fin-rest', el).innerHTML = rest > 0 ? money(rest) : `<span class="change">${money(-rest)}</span>`;
        $('#fin-ml', el).textContent = `Valor em ${methodLabel[method]}`;
        $('#fin-pays', el).innerHTML = pays.length ? `<table><tbody>${pays.map((p, i) => `<tr><td>${methodLabel[p.method]}</td><td class="num">${money(p.amount)}</td><td style="width:40px"><button class="btn small danger" data-rp="${i}">✕</button></td></tr>`).join('')}</tbody></table>` : '';
        $('#fin-ok', el).disabled = rest > 0;
        const credTot = pays.filter(p => p.method === 'crediario').reduce((a, p) => a + p.amount, 0);
        const cust = PDV.sale.customer;
        $('#fin-cred', el).classList.toggle('hidden', !(method === 'crediario' || credTot));
        $('#fin-cname', el).textContent = cust ? cust.name : 'nenhum';
        $('#fin-cinfo', el).innerHTML = cust ? `em aberto ${money(cust.open)}${cust.overdue ? ` · <span class="error">vencido ${money(cust.overdue)}</span>` : ''}${cust.credit_limit ? ' · limite ' + money(cust.credit_limit) : ''}` : '';
        const n = +$('#fin-n', el).value;
        $('#fin-prev', el).textContent = credTot ? `${n}x de ${money(Math.floor(credTot / n))}` : '';
        if (rest > 0) { inp.value = money0(rest); inp.disabled = false; inp.focus(); inp.select(); } else { inp.value = ''; inp.disabled = true; $('#fin-ok', el).focus(); }
      };
      const chooseCustomer = async () => {
        const c = await pickCustomer();
        if (c) { PDV.sale.customer = { id: c.id, name: c.name, open: c.open, overdue: c.overdue, credit_limit: c.credit_limit }; PDV.save(); }
        draw(); return !!c;
      };
      const selectMethod = async m => {
        method = m;
        if (m === 'crediario' && !PDV.sale.customer) await chooseCustomer();
        draw();
      };
      const addPay = () => {
        const rest = total - paid();
        if (rest <= 0) return conclude();
        const v = moneyVal(inp);
        if (!v || v <= 0) return toast('Informe o valor', true);
        if (method !== 'dinheiro' && v > rest) return toast('Só pagamento em dinheiro pode ter troco', true);
        if (method === 'crediario' && !PDV.sale.customer) { chooseCustomer(); return toast('Escolha o cliente do crediário', true); }
        pays.push({ method, amount: v }); draw();
      };
      const conclude = async () => {
        if (total - paid() > 0 || PDV.busy) return;
        PDV.busy = true; $('#fin-ok', el).disabled = true;
        try {
          const sale = await withAuth(auth => POST('/api/sales', {
            items: PDV.sale.items.map(it => ({ variant_id: it.variant_id, qty: it.qty, unit_price: it.price })),
            discount: PDV.sale.discount || 0, payments: pays, customer_cpf: PDV.sale.cpf, auth,
            customer_id: PDV.sale.customer ? PDV.sale.customer.id : null,
            installments: +$('#fin-n', el).value, first_due: $('#fin-due', el).value
          }), 'Esta venda passa do limite do caixa (desconto, preço ou limite de crédito do cliente).');
          PDV.lastSaleId = sale.id;
          PDV.reset(); m.close(); pdvDraw();
          const change = sale.payments.reduce((s, p) => s + p.change, 0);
          if (S.config.cupom_imprimir_auto === '1') printReceipt(sale);
          saleDoneDialog(sale, change);
        } catch (e) { fail(e); $('#fin-ok', el).disabled = false; }
        PDV.busy = false;
      };
      $$('[data-m]', el).forEach(b => b.onclick = () => selectMethod(b.dataset.m));
      $('#fin-cpick', el).onclick = () => chooseCustomer();
      $('#fin-n', el).onchange = draw; $('#fin-due', el).onchange = draw;
      const d0 = new Date(); d0.setMonth(d0.getMonth() + 1); d0.setMinutes(d0.getMinutes() - d0.getTimezoneOffset());
      $('#fin-due', el).value = d0.toISOString().slice(0, 10);
      $('#fin-f', el).onsubmit = e => { e.preventDefault(); addPay(); };
      $('#fin-ok', el).onclick = conclude;
      $('#fin-pays', el).onclick = e => { const b = e.target.closest('[data-rp]'); if (b) { pays.splice(+b.dataset.rp, 1); draw(); } };
      el.addEventListener('keydown', e => {
        const k = { F5: 'dinheiro', F6: 'debito', F7: 'credito', F8: 'pix', F9: 'crediario' }[e.key];
        if (k) { e.preventDefault(); e.stopPropagation(); selectMethod(k); }
      });
      $('#fin-ok', el).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); conclude(); } });
      draw();
    },
    onClose: () => setTimeout(refocus, 30)
  });
}

function saleDoneDialog(sale, change) {
  modal({
    title: `Venda nº ${sale.id} concluída`,
    body: `${change ? `<div class="center"><div class="muted">TROCO</div><div class="change" style="font-size:52px">${money(change)}</div></div>` : '<div class="center ok" style="font-size:22px">Venda registrada!</div>'}`,
    footer: `<button class="btn" id="sd-print">Imprimir cupom</button><button class="btn primary" data-close id="sd-ok">Nova venda (Enter)</button>`,
    onOpen: (el) => { $('#sd-print', el).onclick = () => printReceipt(sale); setTimeout(() => $('#sd-ok', el).focus(), 50); },
    onClose: () => setTimeout(refocus, 30)
  });
}
