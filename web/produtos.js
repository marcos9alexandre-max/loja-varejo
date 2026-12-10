// ===== Produtos =====
let categoriesCache = [];
async function loadCategories() { categoriesCache = await GET('/api/categories'); return categoriesCache; }
const UNITS = ['UN', 'KG', 'M', 'L', 'CX', 'PC', 'PAR', 'KIT', 'G', 'CM'];

async function renderProdutos() {
  await loadCategories();
  $('#page').innerHTML = `<h1>Produtos</h1>
    <div class="toolbar">
      <label class="grow">Buscar<input id="pr-q" placeholder="Nome, código de barras ou referência"></label>
      <label>Categoria<select id="pr-cat"><option value="">Todas</option>${categoriesCache.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
      <label class="check" style="margin-bottom:8px"><input type="checkbox" id="pr-low"> Estoque baixo</label>
      <label class="check" style="margin-bottom:8px"><input type="checkbox" id="pr-ina"> Mostrar inativos</label>
    </div>
    <div class="toolbar">
      <a class="btn primary" href="#/produtos/novo">+ Novo produto</a>
      <button class="btn" id="pr-cats">Categorias</button>
      <button class="btn" id="pr-imp">Importar planilha (CSV)</button>
      <button class="btn" id="pr-lbl">Imprimir etiquetas</button>
      <span class="muted" id="pr-n"></span>
    </div>
    <div class="tbl-wrap"><table><thead><tr><th><input type="checkbox" id="pr-all" title="Selecionar todos"></th><th>Produto</th><th>Categoria</th><th>Código</th><th class="num">Preço</th><th class="num">Estoque</th></tr></thead>
    <tbody id="pr-list"></tbody></table></div>`;
  let list = [], t;
  const load = async () => {
    const qs = new URLSearchParams({ q: $('#pr-q').value, category: $('#pr-cat').value, low: $('#pr-low').checked ? '1' : '', inactive: $('#pr-ina').checked ? '1' : '' });
    list = await GET('/api/products?' + qs);
    $('#pr-n').textContent = `${list.length} produto(s)`;
    $('#pr-list').innerHTML = list.map(p => {
      const st = p.variants.reduce((s, v) => s + v.stock, 0);
      const low = p.variants.some(v => v.stock <= v.min_stock && v.min_stock > 0) || st <= 0;
      const prices = [...new Set(p.variants.map(v => v.eff_price))];
      return `<tr class="click" data-id="${p.id}"><td onclick="event.stopPropagation()"><input type="checkbox" data-sel="${p.id}"></td>
        <td>${esc(p.name)} ${p.variants.length > 1 ? `<span class="tag">${p.variants.length} variações</span>` : ''} ${p.active ? '' : '<span class="tag red">inativo</span>'}</td>
        <td>${esc(p.category_name)}</td><td class="muted">${esc(p.variants.length === 1 ? p.variants[0].barcode : '')}</td>
        <td class="num">${prices.length > 1 ? money(Math.min(...prices)) + ' a ' + money(Math.max(...prices)) : money(prices[0] || p.price)}</td>
        <td class="num">${low ? `<span class="tag ${st <= 0 ? 'red' : 'yellow'}">${qtyFmt(st)}</span>` : qtyFmt(st)} ${p.unit}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="muted center">Nenhum produto encontrado</td></tr>';
  };
  $('#pr-q').oninput = () => { clearTimeout(t); t = setTimeout(load, 200); };
  ['#pr-cat', '#pr-low', '#pr-ina'].forEach(s => $(s).onchange = load);
  $('#pr-list').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = '#/produtos/' + tr.dataset.id; };
  $('#pr-all').onchange = e => $$('[data-sel]').forEach(c => c.checked = e.target.checked);
  $('#pr-cats').onclick = () => categoriesDialog().then(renderProdutos);
  $('#pr-imp').onclick = importDialog;
  $('#pr-lbl').onclick = () => {
    const ids = $$('[data-sel]:checked').map(c => +c.dataset.sel);
    const sel = list.filter(p => ids.includes(p.id));
    if (!sel.length) return toast('Marque os produtos na lista para imprimir etiquetas', true);
    labelsDialog(sel.flatMap(p => p.variants.map(v => ({ description: p.name + (v.name ? ' - ' + v.name : ''), barcode: v.barcode, price: v.eff_price, copies: 1 }))));
  };
  $('#pr-q').focus();
  await load();
}

function labelsDialog(items) {
  modal({
    title: 'Imprimir etiquetas', cls: 'mid',
    body: `<label>Formato<select id="lb-f"><option value="a4">Folha A4 (4 colunas)</option><option value="rolo">Rolo de etiquetas 40 x 25 mm</option></select></label>
      <div class="tbl-wrap" style="max-height:50vh"><table><thead><tr><th>Produto</th><th>Código</th><th style="width:90px">Cópias</th></tr></thead><tbody>
      ${items.map((it, i) => `<tr><td>${esc(it.description)}<div class="muted">${money(it.price)}</div></td><td>${esc(it.barcode) || '<span class="tag red">sem código</span>'}</td><td><input type="number" min="0" value="${it.copies}" data-c="${i}"></td></tr>`).join('')}
      </tbody></table></div>`,
    footer: `<button class="btn" data-close>Fechar</button><button class="btn primary" id="lb-ok">Imprimir</button>`,
    onOpen: el => {
      $('#lb-ok', el).onclick = () => {
        $$('[data-c]', el).forEach(i => items[+i.dataset.c].copies = parseInt(i.value || '0', 10));
        printLabels(items, $('#lb-f', el).value);
      };
    }
  });
}

function categoriesDialog() {
  return new Promise(res => {
    modal({
      title: 'Categorias', onClose: res,
      body: `<form id="ct-f" class="toolbar"><input id="ct-n" class="grow" placeholder="Nova categoria" autofocus><button class="btn primary">Adicionar</button></form><div id="ct-l"></div>`,
      onOpen: async el => {
        const draw = async () => {
          const cs = await loadCategories();
          $('#ct-l', el).innerHTML = `<table>${cs.map(c => `<tr><td>${esc(c.name)}</td><td class="muted">${c.products} produto(s)</td>
            <td class="right nowrap"><button class="btn small" data-ren="${c.id}">Renomear</button> <button class="btn small danger" data-del="${c.id}">Excluir</button></td></tr>`).join('')}</table>`;
        };
        $('#ct-f', el).onsubmit = async e => { e.preventDefault(); try { await POST('/api/categories', { name: $('#ct-n', el).value }); $('#ct-n', el).value = ''; draw(); } catch (er) { fail(er); } };
        $('#ct-l', el).onclick = async e => {
          const r = e.target.dataset.ren, d = e.target.dataset.del;
          try {
            if (r) { const n = await promptBox('Renomear categoria', 'Novo nome', { value: categoriesCache.find(c => c.id == r).name }); if (n) { await PUT('/api/categories/' + r, { name: n }); draw(); } }
            if (d && await confirmBox('Excluir esta categoria?', 'Excluir', true)) { await DEL('/api/categories/' + d); draw(); }
          } catch (er) { fail(er); }
        };
        draw();
      }
    });
  });
}

function importDialog() {
  modal({
    title: 'Importar produtos de planilha', cls: 'mid',
    body: `<div>Salve a planilha do Excel como <b>CSV (separado por ponto e vírgula)</b> com a primeira linha de títulos. Colunas aceitas:</div>
      <div style="font-family:monospace;background:#f0f3f7;padding:8px;border-radius:6px">nome;codigo_barras;preco;custo;estoque;estoque_minimo;categoria;unidade;ncm</div>
      <div class="muted">Só a coluna <b>nome</b> é obrigatória. Produtos sem código de barras recebem um código interno. Códigos que já existem são ignorados.</div>
      <input type="file" id="im-f" accept=".csv,.txt"><button class="btn" id="im-model">Baixar planilha modelo</button><div id="im-r"></div>`,
    footer: `<button class="btn" data-close>Fechar</button><button class="btn primary" id="im-ok">Importar</button>`,
    onOpen: el => {
      $('#im-model', el).onclick = () => {
        const csv = 'nome;codigo_barras;preco;custo;estoque;estoque_minimo;categoria;unidade;ncm\nCaneta esferográfica azul;7891234567895;2,50;1,10;100;10;Papelaria;UN;96081000\nPano de prato;;8,90;4,00;30;5;Utilidades;UN;\n';
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = 'modelo-produtos.csv'; a.click();
      };
      $('#im-ok', el).onclick = async () => {
        const f = $('#im-f', el).files[0];
        if (!f) return toast('Escolha o arquivo', true);
        let text = await f.text();
        if (text.includes('�')) { const buf = await f.arrayBuffer(); text = new TextDecoder('windows-1252').decode(buf); }
        try {
          const r = await POST('/api/products/import', { csv: text });
          $('#im-r', el).innerHTML = `<div class="ok"><b>${r.created}</b> produto(s) importado(s).</div>` + (r.skipped.length ? `<div class="error">Ignorados:<br>${r.skipped.map(esc).join('<br>')}</div>` : '');
        } catch (e) { fail(e); }
      };
    }
  });
}

async function renderProdutoForm(id) {
  await loadCategories();
  const isNew = id === 'novo';
  const p = isNew ? { name: '', category_id: null, unit: 'UN', cost: 0, price: 0, active: true, ncm: '', cest: '', cfop: '5102', origem: '0', csosn: '102', notes: '', variants: [{ id: 0, name: '', barcode: '', sku: '', price: null, cost: null, stock: 0, min_stock: 0, active: true, init_stock: 0 }] }
    : await GET('/api/products/' + id);
  p.variants = p.variants.filter(v => v.active);
  $('#page').innerHTML = `<h1>${isNew ? 'Novo produto' : 'Editar produto'}</h1>
  <form id="pf" autocomplete="off">
    <div class="card"><div class="grid g4">
      <label style="grid-column:span 2">Nome do produto *<input name="name" value="${esc(p.name)}" required autofocus></label>
      <label>Categoria<select name="category_id"><option value="">Sem categoria</option>${categoriesCache.map(c => `<option value="${c.id}" ${c.id === p.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <label>Unidade<select name="unit">${UNITS.map(u => `<option ${u === p.unit ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
      <label>Preço de venda *<input name="price" value="${money0(p.price)}"></label>
      <label>Preço de custo<input name="cost" value="${money0(p.cost)}"></label>
      <label>Margem<input id="pf-margin" disabled></label>
      ${isNew ? '' : `<label class="check" style="margin-top:20px"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Produto ativo</label>`}
    </div></div>
    <div class="card"><div class="toolbar" style="justify-content:space-between;margin-bottom:8px"><h2 style="margin:0">Variações, códigos e estoque</h2>
      <div><button type="button" class="btn" id="pf-grade">Gerar grade (cor/tamanho)</button> <button type="button" class="btn" id="pf-addv">+ Variação</button></div></div>
      <div class="muted" style="margin-bottom:8px">Produto simples: deixe uma linha só, sem nome de variação. Deixe o preço da variação vazio para usar o preço do produto.</div>
      <div class="tbl-wrap"><table class="var-table"><thead><tr><th>Variação (ex.: Azul / M)</th><th>Código de barras</th><th>Referência</th><th>Preço próprio</th><th>${isNew ? 'Estoque inicial' : 'Estoque atual'}</th><th>Estoque mínimo</th><th></th></tr></thead><tbody id="pf-vars"></tbody></table></div>
    </div>
    <div class="card"><h2 style="margin-top:0">Dados fiscais (para NFC-e)</h2><div class="grid g4">
      <label>NCM (8 dígitos)<input name="ncm" value="${esc(p.ncm)}" maxlength="8"></label>
      <label>CEST<input name="cest" value="${esc(p.cest)}" maxlength="7"></label>
      <label>CFOP<input name="cfop" value="${esc(p.cfop)}" maxlength="4"></label>
      <label>Origem<select name="origem">${[['0', '0 - Nacional'], ['1', '1 - Importação direta'], ['2', '2 - Estrangeira (mercado interno)']].map(([v, l]) => `<option value="${v}" ${v === p.origem ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>CSOSN / CST<input name="csosn" value="${esc(p.csosn)}" maxlength="3"></label>
      <label style="grid-column:span 3">Observações<input name="notes" value="${esc(p.notes)}"></label>
    </div></div>
    <div class="toolbar"><button class="btn primary big">Salvar produto</button><a class="btn big" href="#/produtos">Voltar</a>
      ${isNew ? '' : '<button type="button" class="btn big" id="pf-lbl">Etiquetas</button><button type="button" class="btn big" id="pf-stock">Movimentar estoque</button>'}</div>
  </form>
  ${isNew ? '' : '<h2>Histórico de estoque</h2><div class="tbl-wrap" id="pf-moves"></div>'}`;
  const f = $('#pf');
  [f.price, f.cost].forEach(moneyInput);
  const margin = () => { const pr = moneyVal(f.price), c = moneyVal(f.cost); $('#pf-margin').value = pr && c ? ((pr - c) / pr * 100).toFixed(1).replace('.', ',') + '%' : ''; };
  f.price.addEventListener('input', margin); f.cost.addEventListener('input', margin); margin();

  const vars = p.variants.map(v => ({ ...v }));
  const drawVars = () => {
    $('#pf-vars').innerHTML = vars.map((v, i) => `<tr>
      <td><input data-k="name" data-i="${i}" value="${esc(v.name)}" placeholder="(produto simples)"></td>
      <td><div style="display:flex;gap:4px"><input data-k="barcode" data-i="${i}" value="${v.barcode === '*' ? '' : esc(v.barcode)}" placeholder="${v.barcode === '*' ? 'gerado ao salvar' : 'Leia ou gere'}"><button type="button" class="btn small" data-gen="${i}" title="Gerar código interno">Gerar</button></div></td>
      <td><input data-k="sku" data-i="${i}" value="${esc(v.sku)}" style="width:100px"></td>
      <td><input data-k="price" data-i="${i}" value="${v.price != null ? money0(v.price) : ''}" style="width:100px" placeholder="padrão"></td>
      <td>${v.id ? `<b>${qtyFmt(v.stock)}</b>` : `<input data-k="init_stock" data-i="${i}" value="${v.init_stock || ''}" style="width:90px">`}</td>
      <td><input data-k="min_stock" data-i="${i}" value="${v.min_stock || ''}" style="width:80px"></td>
      <td>${vars.length > 1 ? `<button type="button" class="btn small danger" data-rmv="${i}">✕</button>` : ''}</td></tr>`).join('');
    $$('#pf-vars [data-k=price]').forEach(moneyInput);
  };
  const readVars = () => $$('#pf-vars [data-k]').forEach(inp => {
    const v = vars[+inp.dataset.i], k = inp.dataset.k;
    if (k === 'price') v.price = inp.value.trim() === '' ? null : moneyVal(inp);
    else if (k === 'init_stock' || k === 'min_stock') v[k] = parseQty(inp.value) || 0;
    else if (k === 'barcode') v.barcode = inp.value.trim() || (v.barcode === '*' ? '*' : '');
    else v[k] = inp.value;
  });
  $('#pf-vars').onclick = async e => {
    const g = e.target.dataset.gen, r = e.target.dataset.rmv;
    if (g !== undefined) {
      readVars();
      // gera localmente sem repetir: pede o próximo ao servidor e incrementa se já usado nesta tela
      let { barcode } = await GET('/api/next-barcode');
      while (vars.some(v => v.barcode === barcode)) { const body = String(BigInt(barcode.slice(0, 12)) + 1n).padStart(12, '0'); barcode = body + eanCheck(body); }
      vars[+g].barcode = barcode; drawVars();
    }
    if (r !== undefined) { readVars(); vars.splice(+r, 1); drawVars(); }
  };
  $('#pf-addv').onclick = () => { readVars(); vars.push({ id: 0, name: '', barcode: '', sku: '', price: null, stock: 0, min_stock: 0, active: true, init_stock: 0 }); drawVars(); };
  $('#pf-grade').onclick = () => {
    readVars();
    modal({
      title: 'Gerar grade de variações',
      body: `<div class="muted">Separe por vírgula. Ex.: cores "Azul, Preto, Rosa" e tamanhos "P, M, G". Uma das listas pode ficar vazia.</div>
        <label>Cores / modelos<input id="gr-a" autofocus></label><label>Tamanhos / medidas<input id="gr-b"></label>
        <label class="check"><input type="checkbox" id="gr-gen" checked> Gerar código de barras interno para cada variação</label>`,
      footer: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="gr-ok">Gerar</button>`,
      onOpen: (el, m) => {
        $('#gr-ok', el).onclick = () => {
          const A = $('#gr-a', el).value.split(',').map(s => s.trim()).filter(Boolean), B = $('#gr-b', el).value.split(',').map(s => s.trim()).filter(Boolean);
          const names = A.length && B.length ? A.flatMap(a => B.map(b => a + ' / ' + b)) : [...A, ...B];
          if (!names.length) return toast('Informe pelo menos uma lista', true);
          // remove a linha vazia de produto simples, se ainda não foi salva
          for (let i = vars.length - 1; i >= 0; i--) if (!vars[i].id && !vars[i].name && !vars[i].barcode) vars.splice(i, 1);
          names.forEach(n => vars.push({ id: 0, name: n, barcode: $('#gr-gen', el).checked ? '*' : '', sku: '', price: null, stock: 0, min_stock: 0, active: true, init_stock: 0 }));
          drawVars(); m.close();
        };
      }
    });
  };
  drawVars();

  f.onsubmit = async e => {
    e.preventDefault(); readVars();
    const price = moneyVal(f.price);
    if (isNaN(price)) return toast('Preço inválido', true);
    const body = {
      name: f.name.value, category_id: f.category_id.value ? +f.category_id.value : null, unit: f.unit.value, price, cost: moneyVal(f.cost) || 0,
      active: isNew ? true : f.active.checked, ncm: f.ncm.value.replace(/\D/g, ''), cest: f.cest.value.replace(/\D/g, ''), cfop: f.cfop.value, origem: f.origem.value, csosn: f.csosn.value, notes: f.notes.value,
      variants: vars.map(v => ({ id: v.id || 0, name: v.name, barcode: v.barcode, sku: v.sku, price: v.price, cost: v.cost ?? null, min_stock: v.min_stock || 0, active: true, init_stock: v.id ? undefined : (v.init_stock || 0) })),
    };
    try {
      const saved = isNew ? await POST('/api/products', body) : await PUT('/api/products/' + id, body);
      toast('Produto salvo');
      if (isNew) {
        if (await confirmBox('Produto cadastrado. Deseja cadastrar outro?', 'Cadastrar outro')) renderProdutoForm('novo');
        else location.hash = '#/produtos/' + saved.id;
      } else renderProdutoForm(id);
    } catch (er) { fail(er); }
  };
  if (!isNew) {
    $('#pf-lbl').onclick = () => labelsDialog(p.variants.map(v => ({ description: p.name + (v.name ? ' - ' + v.name : ''), barcode: v.barcode, price: v.eff_price, copies: 1 })));
    $('#pf-stock').onclick = () => stockMoveDialog(p).then(ok => ok && renderProdutoForm(id));
    const moves = await GET('/api/stock/moves?product_id=' + id);
    $('#pf-moves').innerHTML = movesTable(moves);
  }
}

const moveLabel = { inicial: 'Estoque inicial', entrada: 'Entrada', venda: 'Venda', cancelamento: 'Cancelamento de venda', ajuste: 'Ajuste (inventário)', perda: 'Perda / avaria', saida: 'Saída' };
function movesTable(moves) {
  return `<table><thead><tr><th>Data</th><th>Produto</th><th>Tipo</th><th class="num">Qtd</th><th class="num">Saldo</th><th>Obs.</th><th>Usuário</th></tr></thead><tbody>
    ${moves.map(m => `<tr><td class="nowrap">${dt(m.created_at)}</td><td>${esc(m.description)}</td><td>${moveLabel[m.type] || m.type}</td>
    <td class="num ${m.qty < 0 ? 'error' : 'ok'}">${m.qty > 0 ? '+' : ''}${qtyFmt(m.qty)}</td><td class="num">${qtyFmt(m.stock_after)}</td><td>${esc(m.note)}</td><td>${esc(m.user)}</td></tr>`).join('')
    || '<tr><td colspan="7" class="muted center">Sem movimentações</td></tr>'}</tbody></table>`;
}
