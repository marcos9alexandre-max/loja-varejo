// ===== Estoque =====
function stockMoveDialog(p, variantId) {
  return new Promise(res => {
    let ok = false;
    const vs = p.variants.filter(v => v.active);
    modal({
      title: 'Movimentar estoque',
      body: `<div><b>${esc(p.name)}</b></div>
        ${vs.length > 1 ? `<label>Variação<select id="sm-v">${vs.map(v => `<option value="${v.id}" ${v.id === variantId ? 'selected' : ''}>${esc(v.name || 'Padrão')} (estoque: ${qtyFmt(v.stock)})</option>`).join('')}</select></label>` : `<div class="muted">Estoque atual: ${qtyFmt(vs[0].stock)}</div>`}
        <label>Tipo<select id="sm-t"><option value="entrada">Entrada (chegou mercadoria)</option><option value="perda">Perda / avaria / uso interno (retira)</option><option value="ajuste">Ajuste de inventário (informar quantidade contada)</option></select></label>
        <label id="sm-ql">Quantidade<input id="sm-q" class="money-big" autofocus></label>
        <label>Observação<input id="sm-n" placeholder="Ex.: NF 1234 fornecedor X"></label>`,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="sm-ok">Confirmar</button>`,
      onOpen: (el, m) => {
        $('#sm-t', el).onchange = e => $('#sm-ql', el).firstChild.textContent = e.target.value === 'ajuste' ? 'Quantidade contada na prateleira' : 'Quantidade';
        const go = async () => {
          const qty = parseQty($('#sm-q', el).value);
          if (isNaN(qty)) return toast('Quantidade inválida', true);
          try {
            await POST('/api/stock/move', { variant_id: vs.length > 1 ? +$('#sm-v', el).value : vs[0].id, type: $('#sm-t', el).value, qty, note: $('#sm-n', el).value });
            ok = true; toast('Estoque atualizado'); m.close();
          } catch (e) { fail(e); }
        };
        $('#sm-ok', el).onclick = go;
        $('#sm-q', el).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      },
      onClose: () => res(ok)
    });
  });
}

async function renderEstoque(tab = 'entrada') {
  const tabs = { entrada: 'Entrada de mercadoria', posicao: 'Posição e estoque baixo', movimentos: 'Movimentações' };
  $('#page').innerHTML = `<h1>Estoque</h1><div class="toolbar">${Object.entries(tabs).map(([k, l]) => `<a class="btn ${k === tab ? 'primary' : ''}" href="#/estoque/${k}">${l}</a>`).join('')}</div><div id="es-body"></div>`;
  if (tab === 'entrada') return estoqueEntrada();
  if (tab === 'posicao') return estoquePosicao();
  return estoqueMovimentos();
}

function estoqueEntrada() {
  const items = [];
  $('#es-body').innerHTML = `<div class="card"><div class="muted" style="margin-bottom:10px">Registre a mercadoria que chegou: passe o código de barras ou busque pelo nome, informe a quantidade e o custo. Ao confirmar, o estoque é somado.</div>
    <div class="toolbar"><input id="en-in" class="grow pdv-input" style="font-size:18px;padding:10px" placeholder="Código de barras ou nome do produto"></div>
    <div class="tbl-wrap"><table><thead><tr><th>Produto</th><th style="width:110px">Quantidade</th><th style="width:130px">Custo unitário</th><th>Atualizar custo</th><th class="num">Subtotal</th><th></th></tr></thead><tbody id="en-items"></tbody></table></div>
    <div class="toolbar" style="margin-top:12px"><label class="grow">Observação (nota fiscal, fornecedor)<input id="en-note"></label>
    <div><div class="muted">Total da entrada</div><div class="pay-total" id="en-total">R$ 0,00</div></div>
    <button class="btn primary big" id="en-ok">Confirmar entrada</button></div></div>`;
  const draw = () => {
    $('#en-items').innerHTML = items.map((it, i) => `<tr><td>${esc(it.description)}<div class="muted">${esc(it.barcode)} · estoque atual ${qtyFmt(it.stock)}</div></td>
      <td><input data-q="${i}" value="${qtyFmt(it.qty)}"></td><td><input data-c="${i}" value="${money0(it.cost)}"></td>
      <td><input type="checkbox" data-u="${i}" ${it.update ? 'checked' : ''}></td><td class="num" data-st="${i}">${money(Math.round(it.qty * it.cost))}</td>
      <td><button class="btn small danger" data-r="${i}">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted center">Nenhum item</td></tr>';
    $$('#en-items [data-c]').forEach(moneyInput);
    $('#en-total').textContent = money(items.reduce((s, it) => s + Math.round(it.qty * it.cost), 0));
  };
  const add = async item => {
    if (!item) return;
    const p = await GET('/api/products/' + item.product_id);
    const v = p.variants.find(x => x.id === item.variant_id);
    const ex = items.find(x => x.variant_id === item.variant_id);
    if (ex) ex.qty += 1; else items.push({ variant_id: item.variant_id, description: item.description, barcode: item.barcode, stock: item.stock, qty: 1, cost: v ? v.eff_cost : 0, update: true });
    draw();
    const inputs = $$('#en-items [data-q]'); const target = inputs[items.indexOf(ex || items[items.length - 1])];
    if (target) { target.focus(); target.select(); }
  };
  $('#en-in').onkeydown = async e => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); const v = e.target.value.trim(); e.target.value = '';
    if (!v) return;
    if (/^\d+$/.test(v)) { try { await add(await GET('/api/lookup?code=' + v)); } catch (er) { fail(er); } }
    else await add(await pickProduct(v));
  };
  $('#en-items').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.q) items[+t.dataset.q].qty = parseQty(t.value) || 0;
    if (t.dataset.c) items[+t.dataset.c].cost = moneyVal(t) || 0;
    if (t.dataset.u) items[+t.dataset.u].update = t.checked;
    // atualiza só os totais (redesenhar a tabela durante o evento quebrava o Enter)
    items.forEach((it, i) => { const c = $(`#en-items [data-st="${i}"]`); if (c) c.textContent = money(Math.round(it.qty * it.cost)); });
    $('#en-total').textContent = money(items.reduce((s, it) => s + Math.round(it.qty * it.cost), 0));
  });
  $('#en-items').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.matches('input')) return;
    e.preventDefault();
    // Enter na quantidade vai para o custo; Enter no custo volta para o campo de código
    if (e.target.dataset.q !== undefined) { const c = $(`#en-items [data-c="${e.target.dataset.q}"]`); if (c) { c.focus(); c.select(); return; } }
    $('#en-in').focus();
  });
  $('#en-items').onclick = e => { const r = e.target.dataset.r; if (r !== undefined) { items.splice(+r, 1); draw(); } };
  $('#en-ok').onclick = async () => {
    if (!items.length) return toast('Adicione itens', true);
    if (items.some(it => !(it.qty > 0))) return toast('Há item com quantidade inválida', true);
    try {
      await POST('/api/stock/entry', { note: $('#en-note').value, items: items.map(it => ({ variant_id: it.variant_id, qty: it.qty, unit_cost: it.cost, update_cost: it.update })) });
      toast('Entrada registrada'); items.length = 0; $('#en-note').value = ''; draw();
    } catch (e) { fail(e); }
  };
  draw(); $('#en-in').focus();
}

async function estoquePosicao() {
  const r = await GET('/api/reports/stock');
  $('#es-body').innerHTML = `<div class="stats">
    <div class="stat"><div class="l">Itens cadastrados</div><div class="v">${r.items}</div></div>
    <div class="stat"><div class="l">Unidades em estoque</div><div class="v">${qtyFmt(r.units)}</div></div>
    <div class="stat"><div class="l">Valor de custo</div><div class="v">${money(r.cost_value)}</div></div>
    <div class="stat"><div class="l">Valor de venda</div><div class="v">${money(r.price_value)}</div></div></div>
    <h2>Estoque baixo ou zerado (${r.low.length})</h2>
    <div class="toolbar"><button class="btn" id="es-print">Imprimir lista de compras</button></div>
    <div class="tbl-wrap"><table><thead><tr><th>Produto</th><th>Código</th><th class="num">Estoque</th><th class="num">Mínimo</th><th></th></tr></thead><tbody>
    ${r.low.map(l => `<tr><td>${esc(l.description)}</td><td class="muted">${esc(l.barcode)}</td><td class="num"><span class="tag ${l.stock <= 0 ? 'red' : 'yellow'}">${qtyFmt(l.stock)}</span></td><td class="num">${qtyFmt(l.min_stock)}</td>
      <td class="right"><a class="btn small" href="#/produtos/${l.product_id}">Abrir</a></td></tr>`).join('') || '<tr><td colspan="5" class="muted center">Nenhum produto abaixo do mínimo</td></tr>'}
    </tbody></table></div>`;
  $('#es-print').onclick = () => printHTML(`<h2>${esc(S.config.loja_nome)} - Lista de compras (${dt(today())})</h2><table border="1" cellspacing="0" cellpadding="4" style="width:100%;border-collapse:collapse;font-size:12px">
    <tr><th>Produto</th><th>Código</th><th>Estoque</th><th>Mínimo</th><th>Comprar</th></tr>${r.low.map(l => `<tr><td>${esc(l.description)}</td><td>${esc(l.barcode)}</td><td>${qtyFmt(l.stock)}</td><td>${qtyFmt(l.min_stock)}</td><td></td></tr>`).join('')}</table>`);
}

async function estoqueMovimentos() {
  $('#es-body').innerHTML = `<div class="toolbar"><label>De<input type="date" id="mv-from" value="${addDays(today(), -7)}"></label><label>Até<input type="date" id="mv-to" value="${today()}"></label>
    <label>Tipo<select id="mv-type"><option value="">Todos</option>${Object.entries(moveLabel).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label></div><div class="tbl-wrap" id="mv-list"></div>`;
  const load = async () => $('#mv-list').innerHTML = movesTable(await GET(`/api/stock/moves?from=${$('#mv-from').value}&to=${$('#mv-to').value}&type=${$('#mv-type').value}`));
  ['#mv-from', '#mv-to', '#mv-type'].forEach(s => $(s).onchange = load);
  await load();
}
