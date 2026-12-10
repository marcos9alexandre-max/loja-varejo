// ===== Caixa e Vendas =====
function cashMoveDialog() {
  return new Promise(res => {
    modal({
      title: 'Sangria / Suprimento', onClose: res,
      body: `<label>Tipo<select id="cm-t"><option value="sangria">Sangria (retirar dinheiro da gaveta)</option><option value="suprimento">Suprimento (colocar troco na gaveta)</option></select></label>
        <label>Valor<input id="cm-v" class="money-big" autofocus></label><label>Motivo / observação<input id="cm-n"></label>`,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="cm-ok">Confirmar</button>`,
      onOpen: (el, m) => {
        moneyInput($('#cm-v', el));
        const go = async () => {
          const type = $('#cm-t', el).value, amount = moneyVal($('#cm-v', el)), note = $('#cm-n', el).value;
          try {
            await withAuth(auth => POST('/api/cash/move', { type, amount, note, auth }), 'Sangria precisa de autorização de um gerente.');
            toast(type === 'sangria' ? 'Sangria registrada' : 'Suprimento registrado');
            printHTML(`<div style="font-family:monospace;font-size:12px;width:70mm"><b>${esc(S.config.loja_nome)}</b><br>${type.toUpperCase()}<br>${dt(new Date().toISOString().replace('T', ' '))}<br>Valor: ${money(amount)}<br>Obs.: ${esc(note)}<br>Operador: ${esc(S.user.name)}<br><br><br>________________________<br>Assinatura</div>`, parseInt(S.config.cupom_largura_mm || '80', 10));
            m.close();
          } catch (e) { fail(e); }
        };
        $('#cm-ok', el).onclick = go;
        $('#cm-v', el).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      }
    });
  });
}

function cashReportHTML(s) {
  const ses = s.session, methods = ['dinheiro', 'debito', 'credito', 'pix', 'outro'];
  const exp = ses.status === 'fechado' ? ses.expected || {} : { ...s.by_method, dinheiro: s.expected_cash };
  const cnt = ses.counted || {};
  const rows = methods.filter(m => exp[m] || cnt[m]).map(m => `<tr><td>${methodLabel[m]}</td><td class="num">${money(exp[m] || 0)}</td>
    ${ses.status === 'fechado' ? `<td class="num">${money(cnt[m] || 0)}</td><td class="num">${money((cnt[m] || 0) - (exp[m] || 0))}</td>` : ''}</tr>`).join('');
  return `<table><thead><tr><th>Forma</th><th class="num">Esperado</th>${ses.status === 'fechado' ? '<th class="num">Contado</th><th class="num">Diferença</th>' : ''}</tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">Sem movimento</td></tr>'}</tbody></table>`;
}

async function renderCaixa() {
  const cur = await GET('/api/cash/current');
  let html = '<h1>Caixa</h1>';
  if (!cur.open) {
    html += `<div class="card"><b>O caixa está fechado.</b> <a href="#/pdv">Ir para o PDV para abrir</a></div>`;
  } else {
    const s = cur.summary, ses = s.session;
    html += `<div class="muted" style="margin-bottom:10px">Caixa nº ${ses.id} aberto por ${esc(ses.user)} em ${dt(ses.opened_at)}</div>
    <div class="stats">
      <div class="stat"><div class="l">Vendas</div><div class="v">${s.sales_count}</div></div>
      <div class="stat"><div class="l">Total vendido</div><div class="v">${money(s.sales_total)}</div></div>
      <div class="stat"><div class="l">Fundo de troco</div><div class="v">${money(ses.opening_amount)}</div></div>
      <div class="stat"><div class="l">Dinheiro na gaveta (esperado)</div><div class="v">${money(s.expected_cash)}</div></div></div>
    <div class="grid g2"><div class="card"><h2 style="margin-top:0">Por forma de pagamento</h2>${cashReportHTML(s)}
      <div class="muted" style="margin-top:8px">Suprimentos: ${money(s.suprimentos)} · Sangrias: ${money(s.sangrias)} · Vendas canceladas: ${s.canceled}</div>
      <div class="muted">Vendido no crediário (não entra no caixa): ${money(s.crediario)} · Recebido de crediário: ${money(s.receipts_total)} (já somado acima)</div></div>
      <div class="card"><h2 style="margin-top:0">Sangrias e suprimentos</h2><table>${s.moves.map(m => `<tr><td>${dt(m.created_at)}</td><td>${m.type}</td><td class="num">${money(m.amount)}</td><td>${esc(m.note)}</td></tr>`).join('') || '<tr><td class="muted">Nenhum</td></tr>'}</table></div></div>
    <div class="toolbar"><button class="btn" id="cx-move">Sangria / Suprimento</button><button class="btn" id="cx-print">Imprimir parcial (leitura X)</button><button class="btn danger big" id="cx-close">Fechar caixa</button></div>`;
  }
  if (isManager()) html += `<h2>Caixas anteriores</h2><div class="tbl-wrap" id="cx-hist"></div>`;
  $('#page').innerHTML = html;
  if (cur.open) {
    $('#cx-move').onclick = () => cashMoveDialog().then(renderCaixa);
    $('#cx-print').onclick = () => printCashReport(cur.summary, 'LEITURA PARCIAL');
    $('#cx-close').onclick = () => closeCashDialog(cur.summary);
  }
  if (isManager()) {
    const list = await GET('/api/cash/sessions');
    $('#cx-hist').innerHTML = `<table><thead><tr><th>Nº</th><th>Abertura</th><th>Fechamento</th><th>Operador</th><th class="num">Vendas</th><th class="num">Total</th><th class="num">Diferença</th></tr></thead><tbody>
      ${list.map(c => `<tr class="click" data-id="${c.id}"><td>${c.id}</td><td>${dt(c.opened_at)}</td><td>${c.status === 'aberto' ? '<span class="tag green">aberto</span>' : dt(c.closed_at)}</td><td>${esc(c.user)}</td>
      <td class="num">${c.sales_count}</td><td class="num">${money(c.sales_total)}</td><td class="num">${c.status === 'fechado' ? `<span class="${c.difference < 0 ? 'error' : c.difference > 0 ? 'ok' : ''}">${money(c.difference)}</span>` : ''}</td></tr>`).join('')}</tbody></table>`;
    $('#cx-hist').onclick = async e => {
      const tr = e.target.closest('tr[data-id]'); if (!tr) return;
      const s = await GET('/api/cash/sessions/' + tr.dataset.id);
      modal({ title: `Caixa nº ${tr.dataset.id}`, cls: 'mid', body: `<div class="muted">${esc(s.session.user)} · ${dt(s.session.opened_at)} até ${dt(s.session.closed_at) || 'aberto'}</div>
        <div>Vendas: <b>${s.sales_count}</b> · Total: <b>${money(s.sales_total)}</b> · Troco inicial ${money(s.session.opening_amount)} · Sangrias ${money(s.sangrias)} · Suprimentos ${money(s.suprimentos)}</div>
        ${cashReportHTML(s)}${s.session.notes ? `<div>Obs.: ${esc(s.session.notes)}</div>` : ''}`,
        footer: `<a class="btn" href="#/vendas?caixa=${tr.dataset.id}" data-close>Ver vendas</a><button class="btn" id="cs-pr">Imprimir</button><button class="btn primary" data-close>Fechar</button>`,
        onOpen: el => $('#cs-pr', el).onclick = () => printCashReport(s, 'FECHAMENTO DE CAIXA') });
    };
  }
}

function printCashReport(s, title) {
  const ses = s.session, methods = ['dinheiro', 'debito', 'credito', 'pix', 'outro'];
  const exp = ses.status === 'fechado' ? ses.expected || {} : { ...s.by_method, dinheiro: s.expected_cash };
  const cnt = ses.counted || {};
  const row = (a, b) => `<div style="display:flex;justify-content:space-between"><span>${a}</span><span>${b}</span></div>`;
  printHTML(`<div style="font-family:'Courier New',monospace;font-size:12px;width:70mm"><div style="text-align:center"><b>${esc(S.config.loja_nome)}</b><br>${title}<br>Caixa nº ${ses.id}</div><hr>
    ${row('Operador', esc(ses.user))}${row('Abertura', dt(ses.opened_at))}${ses.closed_at ? row('Fechamento', dt(ses.closed_at)) : row('Emitido', dt(new Date().toISOString().replace('T', ' ')))}<hr>
    ${row('Vendas', s.sales_count)}${row('Total vendido', money(s.sales_total))}${row('Canceladas', s.canceled)}<hr>
    ${row('Vendido crediário', money(s.crediario || 0))}${row('Recebido crediário', money(s.receipts_total || 0))}<hr>
    ${row('Fundo de troco', money(ses.opening_amount))}${row('Suprimentos', money(s.suprimentos))}${row('Sangrias', money(s.sangrias))}<hr>
    ${methods.filter(m => exp[m] || cnt[m]).map(m => row(methodLabel[m], money(exp[m] || 0)) + (ses.status === 'fechado' ? row('&nbsp; contado', money(cnt[m] || 0)) + row('&nbsp; diferença', money((cnt[m] || 0) - (exp[m] || 0))) : '')).join('')}
    <br><br>________________________<br>Assinatura</div>`, parseInt(S.config.cupom_largura_mm || '80', 10));
}

function closeCashDialog(s) {
  const methods = ['dinheiro', 'debito', 'credito', 'pix'];
  modal({
    title: 'Fechar caixa', cls: 'mid',
    body: `<div class="muted">Conte o dinheiro da gaveta e some os comprovantes de cartão e PIX. Informe os valores abaixo.</div>
      <div class="grid g2">${methods.map(m => `<label>${methodLabel[m]}<input data-m="${m}" class="money-big" ${m === 'dinheiro' ? 'autofocus' : ''}></label>`).join('')}</div>
      <label>Observações<input id="cc-n"></label>`,
    footer: `<button class="btn" data-close>Cancelar</button><button class="btn danger" id="cc-ok">Fechar caixa</button>`,
    onOpen: (el, m) => {
      $$('[data-m]', el).forEach(moneyInput);
      $('#cc-ok', el).onclick = async () => {
        const counted = {};
        $$('[data-m]', el).forEach(i => counted[i.dataset.m] = moneyVal(i) || 0);
        if (!await confirmBox('Confirma o fechamento do caixa? Depois de fechado não é possível vender até abrir um novo caixa.', 'Fechar caixa', true)) return;
        try {
          const r = await POST('/api/cash/close', { counted, notes: $('#cc-n', el).value });
          m.close();
          printCashReport(r, 'FECHAMENTO DE CAIXA');
          modal({ title: 'Caixa fechado', cls: 'mid', body: `<div>Resumo da conferência:</div>${cashReportHTML(r)}`, footer: '<button class="btn primary" data-close>OK</button>', onClose: renderCaixa });
        } catch (e) { fail(e); }
      };
    }
  });
}

// ===== Vendas =====
const fiscalLabel = { nao_emitida: '', pendente: '<span class="tag yellow">NFC-e pendente</span>', autorizada: '<span class="tag green">NFC-e</span>', rejeitada: '<span class="tag red">NFC-e rejeitada</span>' };

async function renderVendas() {
  const qcaixa = (location.hash.split('caixa=')[1] || '');
  $('#page').innerHTML = `<h1>Vendas</h1><div class="toolbar">
    ${isManager() ? `<label>De<input type="date" id="vd-from" value="${qcaixa ? '' : today()}"></label><label>Até<input type="date" id="vd-to" value="${qcaixa ? '' : today()}"></label>` : '<div class="muted">Vendas do caixa aberto</div>'}
    <label>Situação<select id="vd-st"><option value="">Todas</option><option value="concluida">Concluídas</option><option value="cancelada">Canceladas</option></select></label>
    <label>Nº da venda<input id="vd-id" style="width:110px"></label>${qcaixa ? `<span class="tag">Caixa nº ${esc(qcaixa)}</span>` : ''}</div>
    <div class="stats" id="vd-stats"></div><div class="tbl-wrap" id="vd-list"></div>`;
  const load = async () => {
    const qs = new URLSearchParams({ status: $('#vd-st').value, id: $('#vd-id').value });
    if (isManager()) { qs.set('from', $('#vd-from').value); qs.set('to', $('#vd-to').value); }
    if (qcaixa) qs.set('session_id', qcaixa);
    const list = await GET('/api/sales?' + qs);
    const ok = list.filter(s => s.status === 'concluida');
    $('#vd-stats').innerHTML = `<div class="stat"><div class="l">Vendas</div><div class="v">${ok.length}</div></div><div class="stat"><div class="l">Total</div><div class="v">${money(ok.reduce((a, s) => a + s.total, 0))}</div></div>`;
    $('#vd-list').innerHTML = `<table><thead><tr><th>Nº</th><th>Data</th><th>Operador</th><th class="num">Itens</th><th>Pagamento</th><th class="num">Total</th><th>Situação</th></tr></thead><tbody>
      ${list.map(s => `<tr class="click" data-id="${s.id}"><td>${s.id}</td><td>${dt(s.created_at)}</td><td>${esc(s.user)}</td><td class="num">${s.items}</td>
      <td>${(s.methods || '').split(',').map(m => methodLabel[m] || m).join(', ')}</td><td class="num">${money(s.total)}</td>
      <td>${s.status === 'cancelada' ? '<span class="tag red">cancelada</span>' : '<span class="tag green">concluída</span>'} ${fiscalLabel[s.fiscal_status] || ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted center">Nenhuma venda</td></tr>'}</tbody></table>`;
  };
  $$('#page .toolbar input, #page .toolbar select').forEach(i => i.onchange = load);
  $('#vd-list').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) saleDetail(+tr.dataset.id, load); };
  await load();
}

async function saleDetail(id, after) {
  const s = await GET('/api/sales/' + id);
  modal({
    title: `Venda nº ${s.id}`, cls: 'mid',
    body: `<div class="muted">${dt(s.created_at)} · Operador ${esc(s.user)} ${s.customer_cpf ? '· CPF/CNPJ ' + esc(s.customer_cpf) : ''}</div>
      ${s.status === 'cancelada' ? `<div class="error"><b>Cancelada</b> em ${dt(s.canceled_at)} por ${esc(s.canceled_by)}: ${esc(s.cancel_reason)}</div>` : ''}
      <table><thead><tr><th>Produto</th><th class="num">Qtd</th><th class="num">Unit.</th><th class="num">Total</th></tr></thead><tbody>
      ${s.items.map(i => `<tr><td>${esc(i.description)}</td><td class="num">${qtyFmt(i.qty)}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(Math.round(i.qty * i.unit_price))}</td></tr>`).join('')}
      <tr><td colspan="3" class="right">Subtotal</td><td class="num">${money(s.subtotal)}</td></tr>
      ${s.discount ? `<tr><td colspan="3" class="right">Desconto</td><td class="num">-${money(s.discount)}</td></tr>` : ''}
      <tr><td colspan="3" class="right"><b>Total</b></td><td class="num"><b>${money(s.total)}</b></td></tr></tbody></table>
      <div>${s.payments.map(p => `${esc(p.label)}: ${money(p.amount)}${p.change ? ` (troco ${money(p.change)})` : ''}`).join(' · ')}</div>`,
    footer: `${s.status === 'concluida' ? '<button class="btn danger" id="sd-cancel">Cancelar venda</button>' : ''}<button class="btn" id="sd-pr">Reimprimir cupom</button><button class="btn primary" data-close>Fechar</button>`,
    onOpen: (el, m) => {
      $('#sd-pr', el).onclick = () => printReceipt(s);
      const c = $('#sd-cancel', el);
      if (c) c.onclick = async () => {
        const reason = await promptBox('Cancelar venda', 'Motivo do cancelamento', { hint: 'Os produtos voltam para o estoque.' });
        if (!reason) return;
        try { await withAuth(auth => POST(`/api/sales/${id}/cancel`, { reason, auth }), 'Cancelamento de venda precisa de autorização de um gerente.'); toast('Venda cancelada'); m.close(); after && after(); }
        catch (e) { fail(e); }
      };
    }
  });
}
