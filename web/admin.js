// ===== Relatórios, Usuários, Configurações =====
async function renderRelatorios() {
  const t = today();
  const presets = { hoje: [t, t], ontem: [addDays(t, -1), addDays(t, -1)], '7 dias': [addDays(t, -6), t], 'este mês': [t.slice(0, 8) + '01', t], '30 dias': [addDays(t, -29), t] };
  $('#page').innerHTML = `<h1>Relatórios de vendas</h1><div class="toolbar">
    <label>De<input type="date" id="rp-from" value="${t}"></label><label>Até<input type="date" id="rp-to" value="${t}"></label>
    ${Object.keys(presets).map(k => `<button class="btn" data-p="${k}">${k}</button>`).join('')}<button class="btn" id="rp-print">Imprimir</button></div><div id="rp-body"></div>`;
  const load = async () => {
    const r = await GET(`/api/reports/summary?from=${$('#rp-from').value}&to=${$('#rp-to').value}`), T = r.totals;
    const maxDay = Math.max(1, ...r.by_day.map(d => d.total)), maxH = Math.max(1, ...r.by_hour.map(d => d.total));
    const tbl = (head, rows) => `<div class="tbl-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">Sem dados</td></tr>'}</tbody></table></div>`;
    $('#rp-body').innerHTML = `<div class="stats">
      <div class="stat"><div class="l">Faturamento</div><div class="v">${money(T.total)}</div></div>
      <div class="stat"><div class="l">Vendas</div><div class="v">${T.count}</div></div>
      <div class="stat"><div class="l">Ticket médio</div><div class="v">${money(T.avg_ticket)}</div></div>
      <div class="stat"><div class="l">Lucro bruto (venda - custo)</div><div class="v">${money(T.profit)}</div></div>
      <div class="stat"><div class="l">Descontos dados</div><div class="v">${money(T.discount)}</div></div>
      <div class="stat"><div class="l">Vendas canceladas</div><div class="v">${T.canceled}</div></div></div>
      <div class="grid g2">
        <div><h2>Por forma de pagamento</h2>${tbl('<th>Forma</th><th class="num">Vendas</th><th class="num">Total</th>', r.by_method.map(m => `<tr><td>${esc(m.label)}</td><td class="num">${m.count}</td><td class="num">${money(m.total)}</td></tr>`).join(''))}</div>
        <div><h2>Por operador</h2>${tbl('<th>Operador</th><th class="num">Vendas</th><th class="num">Total</th>', r.by_user.map(m => `<tr><td>${esc(m.user)}</td><td class="num">${m.count}</td><td class="num">${money(m.total)}</td></tr>`).join(''))}</div>
        <div><h2>Por dia</h2>${tbl('<th>Dia</th><th class="num">Vendas</th><th class="num">Total</th><th style="width:35%"></th>', r.by_day.map(d => `<tr><td>${dt(d.day)}</td><td class="num">${d.count}</td><td class="num">${money(d.total)}</td><td><div class="bar" style="width:${d.total / maxDay * 100}%"></div></td></tr>`).join(''))}</div>
        <div><h2>Por horário</h2>${tbl('<th>Hora</th><th class="num">Vendas</th><th class="num">Total</th><th style="width:35%"></th>', r.by_hour.map(d => `<tr><td>${d.hour}h</td><td class="num">${d.count}</td><td class="num">${money(d.total)}</td><td><div class="bar" style="width:${d.total / maxH * 100}%"></div></td></tr>`).join(''))}</div>
        <div><h2>Produtos mais vendidos</h2>${tbl('<th>Produto</th><th class="num">Qtd</th><th class="num">Total</th><th class="num">Lucro</th>', r.top_products.map(p => `<tr><td>${esc(p.description)}</td><td class="num">${qtyFmt(p.qty)}</td><td class="num">${money(p.total)}</td><td class="num">${money(p.profit)}</td></tr>`).join(''))}</div>
        <div><h2>Por categoria</h2>${tbl('<th>Categoria</th><th class="num">Qtd</th><th class="num">Total</th>', r.by_category.map(c => `<tr><td>${esc(c.category)}</td><td class="num">${qtyFmt(c.qty)}</td><td class="num">${money(c.total)}</td></tr>`).join(''))}</div>
      </div>`;
  };
  $$('[data-p]').forEach(b => b.onclick = () => { const [a, z] = presets[b.dataset.p]; $('#rp-from').value = a; $('#rp-to').value = z; load(); });
  $('#rp-from').onchange = load; $('#rp-to').onchange = load;
  $('#rp-print').onclick = () => printHTML(`<style>table{border-collapse:collapse;width:100%;font-size:11px}td,th{border:1px solid #999;padding:3px}.stats{display:flex;flex-wrap:wrap;gap:10px}.stat{border:1px solid #999;padding:6px}.bar{display:none}.tbl-wrap{margin-bottom:8px}</style>
    <h2>${esc(S.config.loja_nome)} - Vendas de ${dt($('#rp-from').value)} a ${dt($('#rp-to').value)}</h2>${$('#rp-body').innerHTML}`);
  await load();
}

async function renderUsuarios() {
  const list = await GET('/api/users');
  const roles = { caixa: 'Caixa (só vende)', gerente: 'Gerente (produtos, estoque, relatórios, autoriza)', admin: 'Administrador (tudo)' };
  $('#page').innerHTML = `<h1>Usuários</h1><div class="toolbar"><button class="btn primary" id="us-new">+ Novo usuário</button></div>
    <div class="tbl-wrap"><table><thead><tr><th>Nome</th><th>Login</th><th>Perfil</th><th>Situação</th></tr></thead><tbody>
    ${list.map(u => `<tr class="click" data-id="${u.id}"><td>${esc(u.name)}</td><td>${esc(u.login)}</td><td>${u.role}</td><td>${u.active ? '<span class="tag green">ativo</span>' : '<span class="tag red">inativo</span>'}</td></tr>`).join('')}</tbody></table></div>
    <div class="card" style="margin-top:14px"><b>Perfis:</b><br>${Object.values(roles).join('<br>')}</div>`;
  const edit = u => modal({
    title: u ? 'Editar usuário' : 'Novo usuário',
    body: `<label>Nome<input id="u-n" value="${esc(u?.name)}" autofocus></label><label>Login (usuário para entrar)<input id="u-l" value="${esc(u?.login)}"></label>
      <label>Perfil<select id="u-r">${Object.entries(roles).map(([k, l]) => `<option value="${k}" ${u?.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>${u ? 'Nova senha (deixe vazio para manter)' : 'Senha'}<input id="u-p" type="password"></label>
      ${u ? `<label class="check"><input type="checkbox" id="u-a" ${u.active ? 'checked' : ''}> Usuário ativo</label>` : ''}`,
    footer: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="u-ok">Salvar</button>`,
    onOpen: (el, m) => $('#u-ok', el).onclick = async () => {
      const b = { name: $('#u-n', el).value, login: $('#u-l', el).value, role: $('#u-r', el).value, password: $('#u-p', el).value, active: u ? $('#u-a', el).checked : true };
      try { u ? await PUT('/api/users/' + u.id, b) : await POST('/api/users', b); m.close(); toast('Usuário salvo'); renderUsuarios(); } catch (e) { fail(e); }
    }
  });
  $('#us-new').onclick = () => edit(null);
  $('tbody').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) edit(list.find(u => u.id == tr.dataset.id)); };
}

async function renderConfig() {
  const c = await GET('/api/config'), info = await GET('/api/info'), fc = await GET('/api/fiscal/check'), bk = await GET('/api/backups');
  const inp = (k, l, extra = '') => `<label>${l}<input name="${k}" value="${esc(c[k])}" ${extra}></label>`;
  $('#page').innerHTML = `<h1>Configurações</h1><form id="cf">
    <fieldset><legend>Dados da loja</legend><div class="grid g3">
      ${inp('loja_nome', 'Nome fantasia (aparece no cupom)')}${inp('loja_razao', 'Razão social')}${inp('loja_cnpj', 'CNPJ')}
      ${inp('loja_ie', 'Inscrição estadual')}${inp('loja_telefone', 'Telefone')}${inp('loja_endereco', 'Endereço (rua, número)')}
      ${inp('loja_bairro', 'Bairro')}${inp('loja_cidade', 'Cidade')}${inp('loja_uf', 'UF', 'maxlength=2')}
      ${inp('loja_cep', 'CEP')}${inp('loja_codigo_municipio', 'Código IBGE do município')}</div></fieldset>
    <fieldset><legend>Cupom e regras do caixa</legend><div class="grid g3">
      ${inp('cupom_rodape', 'Mensagem no rodapé do cupom')}
      <label>Largura da impressora<select name="cupom_largura_mm"><option value="80" ${c.cupom_largura_mm === '80' ? 'selected' : ''}>80 mm</option><option value="58" ${c.cupom_largura_mm === '58' ? 'selected' : ''}>58 mm</option></select></label>
      <label>Imprimir cupom ao finalizar<select name="cupom_imprimir_auto"><option value="1" ${c.cupom_imprimir_auto === '1' ? 'selected' : ''}>Sim</option><option value="0" ${c.cupom_imprimir_auto !== '1' ? 'selected' : ''}>Não, só quando pedir</option></select></label>
      ${inp('desconto_max_caixa', 'Desconto máximo do caixa sem gerente (%)')}
      <label>Vender sem estoque<select name="estoque_negativo"><option value="1" ${c.estoque_negativo === '1' ? 'selected' : ''}>Permitir (avisa)</option><option value="0" ${c.estoque_negativo !== '1' ? 'selected' : ''}>Bloquear</option></select></label>
      ${inp('prefixo_codigo_interno', 'Prefixo do código de barras interno', 'maxlength=3')}</div></fieldset>
    <fieldset><legend>Fiscal (NFC-e) - preparado para a próxima fase</legend>
      <div class="${fc.pending_config.length ? 'error' : 'ok'}" style="margin-bottom:10px">${fc.pending_config.length ? 'Ainda falta para emitir NFC-e: ' + fc.pending_config.map(esc).join(', ') : 'Configuração fiscal completa.'}
      ${fc.products_without_ncm ? `<br>${fc.products_without_ncm} produto(s) ativo(s) sem NCM.` : ''}</div>
      <div class="grid g3">
      <label>Regime tributário<select name="fiscal_regime"><option value="1" ${c.fiscal_regime === '1' ? 'selected' : ''}>Simples Nacional</option><option value="4" ${c.fiscal_regime === '4' ? 'selected' : ''}>MEI</option><option value="3" ${c.fiscal_regime === '3' ? 'selected' : ''}>Regime normal</option></select></label>
      <label>Ambiente<select name="fiscal_ambiente"><option value="2" ${c.fiscal_ambiente !== '1' ? 'selected' : ''}>Homologação (testes)</option><option value="1" ${c.fiscal_ambiente === '1' ? 'selected' : ''}>Produção</option></select></label>
      ${inp('fiscal_serie', 'Série da NFC-e')}${inp('fiscal_proximo_numero', 'Próximo número')}${inp('fiscal_csc_id', 'ID do CSC')}${inp('fiscal_csc_token', 'Token CSC', 'type=password')}
      ${inp('fiscal_certificado', 'Caminho do certificado A1 (.pfx)')}${inp('fiscal_cert_senha', 'Senha do certificado', 'type=password')}
      <label>Emitir NFC-e<select name="fiscal_ativo"><option value="0" ${c.fiscal_ativo !== '1' ? 'selected' : ''}>Desativado</option><option value="1" ${c.fiscal_ativo === '1' ? 'selected' : ''}>Ativado</option></select></label></div></fieldset>
    <div class="toolbar"><button class="btn primary big">Salvar configurações</button></div></form>
    <fieldset><legend>Cópias de segurança (backup)</legend>
      <div>O sistema faz uma cópia automática todo dia e guarda os últimos 30 dias em:<br><code>${esc(bk.dir)}</code></div>
      <div class="muted" style="margin:6px 0">Recomendado: baixe uma cópia toda semana para um pen drive ou para a nuvem (Google Drive, OneDrive).</div>
      <div class="toolbar"><a class="btn primary" href="/api/backup">Baixar cópia agora</a></div>
      <div class="card" style="margin:8px 0"><b>Cópia no pen drive</b><div class="muted">Coloque o pen drive no computador, escolha abaixo e clique em salvar. A cópia vai para a pasta LojaVarejo-backups do pen drive.</div>
        <div class="toolbar" style="margin-top:8px"><select id="bk-drv" style="width:auto;min-width:260px"></select><button class="btn" id="bk-ref">Atualizar lista</button><button class="btn primary" id="bk-go">Salvar no pen drive</button></div>
        <div class="toolbar"><label class="grow">Cópia automática diária também nesta pasta (pen drive que fica no computador, OneDrive, outro disco). Deixe vazio para não usar.
          <input id="bk-extra" value="${esc(c.backup_pasta)}" placeholder="Ex.: E:\\ ou C:\\Users\\Loja\\OneDrive"></label><button class="btn" id="bk-extra-ok">Salvar pasta</button></div></div>
      <div class="tbl-wrap" style="max-height:200px"><table>${bk.files.slice(0, 10).map(f => `<tr><td>${esc(f.name)}</td><td>${dt(f.modified)}</td><td class="num">${(f.size / 1024 / 1024).toFixed(1)} MB</td></tr>`).join('')}</table></div></fieldset>
    <fieldset><legend>Sistema</legend><div>Versão ${esc(info.version)} · Dados em <code>${esc(info.data_dir)}</code></div>
      <div class="toolbar" style="margin-top:10px"><label>Procurar atualizações pela internet<select id="up-auto" style="width:auto"><option value="1" ${c.atualizacao_auto !== '0' ? 'selected' : ''}>Sim (recomendado)</option><option value="0" ${c.atualizacao_auto === '0' ? 'selected' : ''}>Não</option></select></label>
        <button class="btn" id="up-check">Verificar atualização agora</button><span id="up-res" class="muted"></span></div>
      <div class="toolbar" style="margin-top:10px"><button class="btn danger" id="cf-off">Encerrar o sistema</button></div></fieldset>`;
  $('#cf').onsubmit = async e => {
    e.preventDefault();
    const body = {}; $$('#cf [name]').forEach(i => body[i.name] = i.value);
    try { await PUT('/api/config', body); S.config = await GET('/api/config'); $('#brand').textContent = S.config.loja_nome; toast('Configurações salvas'); renderConfig(); } catch (er) { fail(er); }
  };
  const loadDrives = async () => {
    const ds = await GET('/api/drives').catch(() => []);
    $('#bk-drv').innerHTML = ds.length ? ds.map(d => `<option value="${esc(d.path)}">${esc(d.label)} (${esc(d.kind)})</option>`).join('') : '<option value="">Nenhum pen drive encontrado</option>';
  };
  $('#bk-ref').onclick = loadDrives;
  $('#bk-go').onclick = async () => {
    const dir = $('#bk-drv').value;
    if (!dir) return toast('Coloque o pen drive e clique em Atualizar lista', true);
    try { const r = await POST('/api/backup/to', { dir }); toast('Cópia salva em ' + r.path); } catch (e) { fail(e); }
  };
  $('#bk-extra-ok').onclick = async () => { try { await PUT('/api/config', { backup_pasta: $('#bk-extra').value }); toast('Pasta salva'); } catch (e) { fail(e); } };
  loadDrives();
  $('#up-auto').onchange = async e => { try { await PUT('/api/config', { atualizacao_auto: e.target.value }); toast('Salvo'); } catch (er) { fail(er); } };
  $('#up-check').onclick = async () => {
    try {
      const u = await GET('/api/update?check=1');
      $('#up-res').textContent = u.available ? `Versão ${u.latest} disponível (veja o aviso no menu).` : `Você já está na versão mais recente (${u.current}).`;
      checkUpdate();
    } catch (e) { $('#up-res').textContent = e.message; }
  };
  $('#cf-off').onclick = async () => {
    if (!await confirmBox('Encerrar o sistema? Para abrir de novo, use o atalho "Loja Varejo" na área de trabalho.', 'Encerrar', true)) return;
    await POST('/api/shutdown').catch(() => { });
    document.body.innerHTML = '<div style="padding:40px;font-size:20px">Sistema encerrado. Pode fechar esta janela.</div>';
  };
}
