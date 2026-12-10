// ===== Clientes e crediário =====
const instStatus = i => i.status === 'paga' ? '<span class="tag green">paga</span>' : i.status === 'cancelada' ? '<span class="tag">cancelada</span>'
  : i.overdue ? '<span class="tag red">vencida</span>' : (i.paid ? '<span class="tag yellow">parcial</span>' : '<span class="tag">em aberto</span>');

function customerForm(c) {
  return new Promise(res => {
    let saved = null;
    const mgr = isManager();
    modal({
      title: c ? 'Editar cliente' : 'Novo cliente', cls: 'mid',
      body: `<div class="grid g2">
        <label style="grid-column:span 2">Nome completo *<input id="cu-n" value="${esc(c?.name)}" autofocus></label>
        <label>CPF<input id="cu-cpf" value="${esc(c?.cpf)}"></label><label>Telefone / WhatsApp<input id="cu-ph" value="${esc(c?.phone)}"></label>
        <label style="grid-column:span 2">Endereço<input id="cu-ad" value="${esc(c?.address)}"></label>
        <label>Limite de crédito (0 = sem limite)<input id="cu-lim" value="${money0(c?.credit_limit || 0)}" ${mgr ? '' : 'disabled title="Só o gerente define o limite"'}></label>
        <label>Observações<input id="cu-no" value="${esc(c?.notes)}"></label>
        ${c ? `<label class="check"><input type="checkbox" id="cu-ac" ${c.active ? 'checked' : ''}> Cliente ativo</label>` : ''}</div>`,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="cu-ok">Salvar</button>`,
      onOpen: (el, m) => {
        moneyInput($('#cu-lim', el));
        $('#cu-ok', el).onclick = async () => {
          const b = { name: $('#cu-n', el).value, cpf: $('#cu-cpf', el).value, phone: $('#cu-ph', el).value, address: $('#cu-ad', el).value,
            credit_limit: moneyVal($('#cu-lim', el)) || 0, notes: $('#cu-no', el).value, active: c ? $('#cu-ac', el).checked : true };
          try { const r = c ? await PUT('/api/customers/' + c.id, b) : await POST('/api/customers', b); saved = r.customer; toast('Cliente salvo'); m.close(); }
          catch (e) { fail(e); }
        };
      },
      onClose: () => res(saved)
    });
  });
}

// Escolher cliente (com cadastro rápido). Resolve com o cliente ou null.
function pickCustomer() {
  return new Promise(res => {
    let done = false, list = [], sel = 0;
    modal({
      title: 'Escolher cliente', cls: 'mid',
      body: `<div class="toolbar"><input id="pc-q" class="grow" placeholder="Nome, CPF ou telefone" autofocus><button class="btn" id="pc-new">+ Novo cliente</button></div>
        <div class="tbl-wrap" style="max-height:50vh"><table><thead><tr><th>Cliente</th><th>CPF</th><th class="num">Em aberto</th><th class="num">Limite</th></tr></thead><tbody id="pc-r"></tbody></table></div>`,
      onOpen: (el, m) => {
        const q = $('#pc-q', el), tb = $('#pc-r', el);
        const choose = c => { if (!c) return; done = true; res(c); m.close(); };
        const draw = () => {
          tb.innerHTML = list.map((c, i) => `<tr class="click" data-i="${i}" style="${i === sel ? 'background:#e8f0ff' : ''}"><td>${esc(c.name)}${c.overdue ? ' <span class="tag red">em atraso</span>' : ''}</td>
            <td class="muted">${esc(c.cpf)}</td><td class="num">${money(c.open)}</td><td class="num">${c.credit_limit ? money(c.credit_limit) : '-'}</td></tr>`).join('')
            || '<tr><td colspan="4" class="muted center">Nenhum cliente. Use "+ Novo cliente".</td></tr>';
        };
        let t;
        const search = async () => { list = await GET('/api/customers?q=' + encodeURIComponent(q.value)); sel = 0; draw(); };
        q.oninput = () => { clearTimeout(t); t = setTimeout(search, 180); };
        q.onkeydown = e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, list.length - 1); draw(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
          else if (e.key === 'Enter') { e.preventDefault(); choose(list[sel]); }
        };
        tb.onclick = e => { const tr = e.target.closest('tr[data-i]'); if (tr) choose(list[+tr.dataset.i]); };
        $('#pc-new', el).onclick = async () => { const c = await customerForm(null); if (c) choose(c); };
        search();
      },
      onClose: () => { if (!done) res(null); }
    });
  });
}

async function renderClientes(id) {
  if (id) return renderCliente(id);
  $('#page').innerHTML = `<h1>Clientes e crediário</h1>
    ${isManager() ? '<div class="stats" id="cl-stats"></div>' : ''}
    <div class="toolbar"><label class="grow">Buscar<input id="cl-q" placeholder="Nome, CPF ou telefone"></label>
      <label class="check" style="margin-bottom:8px"><input type="checkbox" id="cl-debt"> Com débito</label>
      <label class="check" style="margin-bottom:8px"><input type="checkbox" id="cl-over"> Em atraso</label>
      <button class="btn primary" id="cl-new">+ Novo cliente</button>${isManager() ? '<button class="btn" id="cl-rec">Parcelas a receber</button>' : ''}</div>
    <div class="tbl-wrap"><table><thead><tr><th>Cliente</th><th>Telefone</th><th class="num">Em aberto</th><th class="num">Vencido</th><th>Próximo vencimento</th></tr></thead><tbody id="cl-list"></tbody></table></div>`;
  const load = async () => {
    const qs = new URLSearchParams({ q: $('#cl-q').value, debt: $('#cl-debt').checked ? '1' : '', overdue: $('#cl-over').checked ? '1' : '' });
    const list = await GET('/api/customers?' + qs);
    $('#cl-list').innerHTML = list.map(c => `<tr class="click" data-id="${c.id}"><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td class="num">${c.open ? money(c.open) : '-'}</td>
      <td class="num">${c.overdue ? `<span class="tag red">${money(c.overdue)}</span>` : '-'}</td><td>${dt(c.next_due)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted center">Nenhum cliente</td></tr>';
  };
  if (isManager()) {
    const r = await GET('/api/receivables');
    $('#cl-stats').innerHTML = `<div class="stat"><div class="l">Total a receber</div><div class="v">${money(r.total)}</div></div>
      <div class="stat"><div class="l">Vencido</div><div class="v" style="color:var(--danger)">${money(r.overdue)}</div></div>
      <div class="stat"><div class="l">Parcelas em aberto</div><div class="v">${r.items.length}</div></div>`;
    $('#cl-rec').onclick = () => receivablesDialog();
  }
  let t;
  $('#cl-q').oninput = () => { clearTimeout(t); t = setTimeout(load, 200); };
  $('#cl-debt').onchange = load; $('#cl-over').onchange = load;
  $('#cl-new').onclick = async () => { const c = await customerForm(null); if (c) location.hash = '#/clientes/' + c.id; };
  $('#cl-list').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = '#/clientes/' + tr.dataset.id; };
  $('#cl-q').focus();
  await load();
}

async function receivablesDialog() {
  let r = await GET('/api/receivables');
  const draw = el => {
    $('#rv-l', el).innerHTML = `<table><thead><tr><th>Vencimento</th><th>Cliente</th><th>Telefone</th><th>Parcela</th><th class="num">Valor</th></tr></thead><tbody>
      ${r.items.map(i => `<tr><td>${dt(i.due_date)} ${i.overdue ? '<span class="tag red">vencida</span>' : ''}</td><td><a href="#/clientes/${i.customer_id}" data-close>${esc(i.customer)}</a></td><td>${esc(i.phone)}</td>
      <td>${i.number}/${i.count} (venda ${i.sale_id})</td><td class="num">${money(i.due)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted center">Nada a receber</td></tr>'}</tbody></table>`;
    $$('[data-close]', $('#rv-l', el)).forEach(a => a.onclick = () => modalStack[modalStack.length - 1].close());
  };
  modal({
    title: 'Parcelas a receber', cls: 'wide',
    body: `<div class="toolbar"><label class="check"><input type="checkbox" id="rv-o"> Só vencidas</label><button class="btn" id="rv-p">Imprimir</button></div><div class="tbl-wrap" style="max-height:60vh" id="rv-l"></div>`,
    onOpen: el => {
      draw(el);
      $('#rv-o', el).onchange = async e => { r = await GET('/api/receivables' + (e.target.checked ? '?overdue=1' : '')); draw(el); };
      $('#rv-p', el).onclick = () => printHTML(`<h2>${esc(S.config.loja_nome)} - Parcelas a receber (${dt(today())})</h2>
        <table border="1" cellspacing="0" cellpadding="4" style="width:100%;border-collapse:collapse;font-size:12px"><tr><th>Vencimento</th><th>Cliente</th><th>Telefone</th><th>Parcela</th><th>Valor</th></tr>
        ${r.items.map(i => `<tr><td>${dt(i.due_date)}${i.overdue ? ' (vencida)' : ''}</td><td>${esc(i.customer)}</td><td>${esc(i.phone)}</td><td>${i.number}/${i.count}</td><td>${money(i.due)}</td></tr>`).join('')}
        <tr><td colspan="4"><b>Total</b></td><td><b>${money(r.items.reduce((s, i) => s + i.due, 0))}</b></td></tr></table>`);
    }
  });
}

async function renderCliente(id) {
  const d = await GET('/api/customers/' + id), c = d.customer;
  const open = d.installments.filter(i => i.status === 'aberta');
  $('#page').innerHTML = `<div class="toolbar" style="justify-content:space-between"><h1 style="margin:0">${esc(c.name)} ${c.active ? '' : '<span class="tag red">inativo</span>'}</h1>
      <div><a class="btn" href="#/clientes">Voltar</a> ${isManager() ? '<button class="btn" id="cd-edit">Editar cadastro</button>' : ''} <button class="btn" id="cd-print">Imprimir extrato</button></div></div>
    <div class="muted" style="margin-bottom:12px">${c.cpf ? 'CPF ' + esc(c.cpf) + ' · ' : ''}${esc(c.phone)}${c.address ? ' · ' + esc(c.address) : ''}${c.notes ? ' · ' + esc(c.notes) : ''}</div>
    <div class="stats"><div class="stat"><div class="l">Saldo devedor</div><div class="v">${money(c.open)}</div></div>
      <div class="stat"><div class="l">Vencido</div><div class="v" style="color:${c.overdue ? 'var(--danger)' : 'inherit'}">${money(c.overdue)}</div></div>
      <div class="stat"><div class="l">Limite de crédito</div><div class="v">${c.credit_limit ? money(c.credit_limit) : 'Sem limite'}</div></div>
      <div class="stat"><div class="l">Crédito disponível</div><div class="v">${c.credit_limit ? money(Math.max(0, c.credit_limit - c.open)) : '-'}</div></div></div>
    <div class="toolbar"><button class="btn success big" id="cd-rec" ${open.length ? '' : 'disabled'}>Receber pagamento</button><span class="muted">Marque parcelas para receber só elas; sem marcar, o valor quita as mais antigas primeiro.</span></div>
    <h2>Parcelas</h2><div class="tbl-wrap"><table><thead><tr><th></th><th>Vencimento</th><th>Venda</th><th>Parcela</th><th class="num">Valor</th><th class="num">Pago</th><th class="num">Falta</th><th>Situação</th></tr></thead><tbody id="cd-inst">
    ${d.installments.map(i => `<tr><td>${i.status === 'aberta' ? `<input type="checkbox" data-iid="${i.id}" data-due="${i.amount - i.paid}">` : ''}</td><td>${dt(i.due_date)}</td>
      <td><a href="#" data-sale="${i.sale_id}">nº ${i.sale_id}</a></td><td>${i.number}/${i.count}</td><td class="num">${money(i.amount)}</td><td class="num">${i.paid ? money(i.paid) : '-'}</td>
      <td class="num">${i.status === 'aberta' ? money(i.amount - i.paid) : '-'}</td><td>${instStatus(i)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted center">Nenhuma compra no crediário</td></tr>'}</tbody></table></div>
    <h2>Pagamentos recebidos</h2><div class="tbl-wrap"><table><thead><tr><th>Recibo</th><th>Data</th><th>Forma</th><th class="num">Valor</th><th>Recebido por</th></tr></thead><tbody>
    ${d.payments.map(p => `<tr><td>${p.receipt_no}</td><td>${dt(p.created_at)}</td><td>${methodLabel[p.method] || p.method}</td><td class="num">${money(p.amount)}</td><td>${esc(p.user)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted center">Nenhum pagamento</td></tr>'}</tbody></table></div>`;
  if (isManager()) $('#cd-edit').onclick = async () => { if (await customerForm(c)) renderCliente(id); };
  $('#cd-inst').onclick = e => { const a = e.target.closest('[data-sale]'); if (a) { e.preventDefault(); saleDetail(+a.dataset.sale); } };
  $('#cd-print').onclick = () => printHTML(`<h2>${esc(S.config.loja_nome)} - Extrato do cliente</h2><div><b>${esc(c.name)}</b> ${c.cpf ? '- CPF ' + esc(c.cpf) : ''}<br>Emitido em ${dt(today())}</div><br>
    <table border="1" cellspacing="0" cellpadding="4" style="width:100%;border-collapse:collapse;font-size:12px"><tr><th>Vencimento</th><th>Venda</th><th>Parcela</th><th>Valor</th><th>Pago</th><th>Falta</th></tr>
    ${open.map(i => `<tr><td>${dt(i.due_date)}</td><td>${i.sale_id}</td><td>${i.number}/${i.count}</td><td>${money(i.amount)}</td><td>${money(i.paid)}</td><td>${money(i.amount - i.paid)}</td></tr>`).join('')}</table>
    <p><b>Saldo devedor: ${money(c.open)}</b>${c.overdue ? ` (vencido: ${money(c.overdue)})` : ''}</p>`);
  $('#cd-rec').onclick = () => {
    const sel = $$('#cd-inst [data-iid]:checked');
    const ids = sel.map(x => +x.dataset.iid);
    const suggested = sel.length ? sel.reduce((s, x) => s + +x.dataset.due, 0) : (c.overdue || (open[0] ? open[0].amount - open[0].paid : 0));
    const max = sel.length ? suggested : c.open;
    let method = 'dinheiro';
    modal({
      title: 'Receber pagamento',
      body: `<div>${esc(c.name)} · saldo ${money(c.open)}${sel.length ? ` · ${sel.length} parcela(s) marcada(s)` : ''}</div>
        <div class="pay-methods">${['dinheiro', 'debito', 'credito', 'pix'].map(m => `<button class="btn ${m === method ? 'on' : ''}" data-m="${m}">${methodLabel[m]}</button>`).join('')}</div>
        <label>Valor recebido<input id="rc-v" class="money-big" value="${money0(suggested)}" autofocus></label>
        <label id="rc-cash-l">Valor entregue pelo cliente (para calcular troco)<input id="rc-cash" class="money-big"></label><div id="rc-troco" class="change"></div>`,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn success" id="rc-ok">Confirmar recebimento</button>`,
      onOpen: (el, m) => {
        const v = $('#rc-v', el), cash = $('#rc-cash', el);
        moneyInput(v); moneyInput(cash);
        const troco = () => { const t = moneyVal(cash) - moneyVal(v); $('#rc-troco', el).textContent = method === 'dinheiro' && moneyVal(cash) && t >= 0 ? 'Troco: ' + money(t) : ''; };
        v.addEventListener('input', troco); cash.addEventListener('input', troco);
        $$('[data-m]', el).forEach(b => b.onclick = () => { method = b.dataset.m; $$('[data-m]', el).forEach(x => x.classList.toggle('on', x === b)); $('#rc-cash-l', el).classList.toggle('hidden', method !== 'dinheiro'); troco(); });
        const go = async () => {
          const amount = moneyVal(v);
          if (!amount || amount <= 0) return toast('Informe o valor', true);
          if (amount > max) return toast('Valor maior que o devido: ' + money(max), true);
          try {
            const r = await POST(`/api/customers/${id}/receive`, { amount, method, installment_ids: ids });
            m.close(); toast('Pagamento registrado');
            printPaymentReceipt(c, r.receipt);
            renderCliente(id);
          } catch (e) { fail(e); }
        };
        $('#rc-ok', el).onclick = go;
        v.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      }
    });
  };
}

function printPaymentReceipt(c, rc) {
  const row = (a, b) => `<div style="display:flex;justify-content:space-between"><span>${a}</span><span>${b}</span></div>`;
  printHTML(`<div style="font-family:'Courier New',monospace;font-size:12px;width:${parseInt(S.config.cupom_largura_mm || '80', 10) - 8}mm">
    <div style="text-align:center"><b>${esc(S.config.loja_nome)}</b><br>RECIBO DE PAGAMENTO - CREDIÁRIO<br>Recibo nº ${rc.receipt_no}</div><hr>
    ${row('Data', dt(rc.created_at))}${row('Cliente', esc(c.name))}${c.cpf ? row('CPF', esc(c.cpf)) : ''}<hr>
    ${row('Valor pago', money(rc.amount))}${row('Forma', methodLabel[rc.method])}${row('Saldo restante', money(rc.balance))}<hr>
    Recebido por: ${esc(rc.user)}<br><br><br>________________________<br>Assinatura</div>`, parseInt(S.config.cupom_largura_mm || '80', 10));
}
