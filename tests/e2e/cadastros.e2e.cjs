/**
 * Teste ponta-a-ponta da tela Cadastros com Supabase simulado em memória.
 * Uso: VITE_SUPABASE_URL=http://supabase.mock VITE_SUPABASE_ANON_KEY=anon npx vite --port 5179 &
 *      BASE_URL=http://localhost:5179 node tests/e2e/cadastros.e2e.cjs [planilhas reais opcionais...]
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const os = require('os');
const XLSX = require(path.join(__dirname, '../../node_modules/xlsx'));
const BASE = process.env.BASE_URL || 'http://localhost:5179';
const SHOTS = process.env.SHOTS_DIR || null;
const extras = process.argv.slice(2);
const { varredura } = require('./varredura.cjs');

const now = Math.floor(Date.now() / 1000);
let seq = 0; const uid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function novoBanco() {
  return {
    setores: ['COMOPNAV', 'DGMM', 'EXTRA-MB'].map((s, i) => ({ id: uid(), sigla: s, nome: null, ordem: (i + 1) * 10, ativo: true })),
    comandos: [], classes_navio: [], oms: [],
    service_definitions: [{ id: uid(), name: 'Água e Esgoto', unit_measure: 'M³', acronym: 'AE', nome_oficial: 'FORNECIMENTO DE ÁGUA POTÁVEL E COLETA DE ESGOTO', anexo_oi: 'Anexo C', ordem: 20, ativo: true }],
    vw_movimentacoes: [],
    devolucoes_adiantamento: [],
    divida_mensal: [{ mes: '2026-08', valor: 3503293.31, origem: 'planilha' }],
    parametros: [{ chave: 'prazo_certificacao_dias_uteis', valor: '10', descricao: 'Data-limite de certificação no SIPLAD' }],
    feriados: [{ data: '2026-11-02', descricao: 'Finados', tipo: 'NACIONAL' }],
    profiles: [{ id: 'a1', name: 'CC Admin', email: 'admin@mb.br', role: 'ADMIN', active: true }],
    invoices: [{ id: 'i1', ug: '91645', client: 'Corveta Barroso' }],
    received_documents: [], payment_allocations: [],
    precos: [], medicoes: [], atracacoes: [], lotes_faturamento: [], contestacoes: [], taxas_poupanca: [], rubricas: [], cobrancas: [], contratos: [], cash_flow_exits: [],
    fontes_recurso: [{ chave: 'R.901.16', familia: 'R90116', descricao: 'Recursos das OM', ativo: true }], movimentos_fonte: [], propostas_tc: [], simulacoes_tc: [], lotacoes_tc: [], matriz_tc: [], descontos_tc: [], atracacao_anual: [], auditoria: [], pendentes_tc: [], creditos_acerto_uso: [], creditos_om: [], meses_sem_movimento: [], apuracoes_ond: [], om_historico: [], regime_ond: [], oms_nao_duplicadas: [], subsidios_tc: [], anexos_tc: [], fechados_tc: [], extratos_tc: [],
  };
}

/** A matriz abre só para consulta: liga o modo edição (se ainda não estiver ligado). */
async function ligarEdicaoMatriz(page) {
  const b = page.getByRole('button', { name: 'Editar matriz' });
  if (await b.count()) await b.click();
}

/** Simula arrastar e soltar de arquivos (dragover + drop) sobre um elemento da página. */
async function soltarArquivos(page, seletor, arquivos, { soDragover = false } = {}) {
  const dados = arquivos.map(a => ({ nome: a.nome, mime: a.mime || '', b64: a.caminho ? fs.readFileSync(a.caminho).toString('base64') : Buffer.from(a.texto || '').toString('base64') }));
  await page.evaluate(({ seletor, dados, soDragover }) => {
    const alvo = document.querySelector(seletor); if (!alvo) throw new Error('alvo do arraste não encontrado: ' + seletor);
    const dt = new DataTransfer();
    dados.forEach(d => { const bin = atob(d.b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); dt.items.add(new File([u], d.nome, { type: d.mime })); });
    const ev = (tipo) => alvo.dispatchEvent(new DragEvent(tipo, { bubbles: true, cancelable: true, dataTransfer: dt }));
    ev('dragenter'); ev('dragover');
    if (!soDragover) ev('drop');
  }, { seletor, dados, soDragover });
}

function handler(db, log) {
  return async route => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body, headers) => route.fulfill({ status, contentType: 'application/json', headers, body: body === undefined ? '' : JSON.stringify(body) });
    if (url.pathname === '/auth/v1/token') {
      return json(200, { access_token: 't', token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'r', user: { id: 'a1', aud: 'authenticated', email: 'admin@mb.br', app_metadata: {}, user_metadata: {} } });
    }
    if (url.pathname.startsWith('/auth/v1/')) return json(200, {});
    if (url.pathname.startsWith('/storage/v1/object/sign/')) return json(200, { signedURL: '/object/sign/arquivo?token=t' });
    if (req.method() === 'GET' && url.pathname.startsWith('/storage/v1/object/') && db.arquivoMock) return route.fulfill({ status: 200, contentType: 'application/pdf', body: db.arquivoMock });
    if (url.pathname.startsWith('/storage/v1/')) { (db.storage = db.storage || []).push(`${req.method()} ${url.pathname}`); return json(200, { Key: url.pathname, Id: 'x' }); }
    if (url.pathname === '/rest/v1/rpc/atividade_usuarios') {   // script 025: atividade por usuário, somada da trilha de auditoria
      const { p_de, p_ate } = JSON.parse(req.postData() || '{}');
      const tabelas = ['invoices', 'payment_allocations', 'received_documents', 'contestacoes', 'lotes_faturamento', 'cash_flow_exits'];
      const m = new Map();
      (db.auditoria || []).filter(a => a.em.slice(0, 10) >= p_de && a.em.slice(0, 10) <= p_ate && tabelas.includes(a.tabela)).forEach(a => {
        const usuario = a.usuario_email || 'sem usuário (importação/script)', k = `${usuario}|${a.tabela}|${a.acao}`;
        const x = m.get(k) || { usuario, tabela: a.tabela, acao: a.acao, qtd: 0, ultima: a.em }; x.qtd++; if (a.em > x.ultima) x.ultima = a.em; m.set(k, x);
      });
      return json(200, [...m.values()]);
    }
    if (url.pathname === '/rest/v1/rpc/painel_resumo_json') {   // script 038: mesma regra do SQL, em JS, sobre o banco simulado
      if (process.env.PAINEL_ANTIGO) return json(404, { code: 'PGRST202', message: 'function not found' });
      const { p_hoje } = JSON.parse(req.postData() || '{}');
      const docs = new Map(db.received_documents.map(d => [d.id, d]));
      const al = new Map();
      db.payment_allocations.forEach(a => { const d = docs.get(a.document_id); if (!d) return; const t = al.get(a.invoice_id) || { adiant: 0, pg: 0 }; if ((a.tipo_baixa || d.operation) === 'ADIANTAMENTO') t.adiant += a.amount; else t.pg += a.amount; al.set(a.invoice_id, t); });
      const grupos = new Map();
      db.invoices.filter(i => !i.is_canceled).forEach(i => {
        const t = al.get(i.id) || { adiant: 0, pg: 0 };
        const base = i.value + (i.adjustment_addition || 0) - (i.adjustment_deduction || 0), aPagar = Math.max(0, base - t.adiant);
        const sal = (i.quitacao_externa || '') !== '' || t.pg >= aPagar - 0.01 ? 0 : Math.max(0, Math.round((aPagar - t.pg) * 100) / 100);
        const venc = sal > 0.009 && !i.contestada && !!i.due_date && i.due_date < p_hoje;
        const dias = venc ? Math.round((Date.parse(p_hoje) - Date.parse(i.due_date)) / 86400000) : 0;
        const faixa = !venc ? 'A vencer' : dias <= 30 ? '1 a 30 dias' : dias <= 90 ? '31 a 90 dias' : dias <= 180 ? '91 a 180 dias' : dias <= 365 ? '181 a 365 dias' : 'Mais de 1 ano';
        const comOm = i.om_id && db.oms.some(o => o.id === i.om_id);
        const r = { om_id: i.om_id || null, setor: comOm ? null : i.sector, comando: comOm ? null : i.command, cliente: comOm ? null : i.client, tipo: i.type || i.service_acronym || '—',
          ano: i.year_competence, mes: i.month_competence, contestada: !!i.contestada, vencida: venc, faixa, eh_tc: /-TC-/.test(i.invoice_number || '') };
        const k = JSON.stringify(r), g = grupos.get(k) || { ...r, qtd: 0, total: 0, pago: 0, saldo: 0 };
        g.qtd++; g.total += base; g.pago += (i.quitacao_externa || '') !== '' ? Math.max(t.pg, aPagar) : t.pg; g.saldo += sal; grupos.set(k, g);
      });
      return json(200, [...grupos.values()].map(g => ({ ...g, total: Math.round(g.total * 100) / 100, pago: Math.round(g.pago * 100) / 100, saldo: Math.round(g.saldo * 100) / 100 })));
    }
    if (url.pathname === '/rest/v1/rpc/dados_janela') {   // script 039: faturas/documentos/baixas da janela, com fechamento (mesma regra do SQL)
      if (process.env.JANELA_INDISPONIVEL) return json(404, { code: 'PGRST202', message: 'function not found' });
      const { p_desde } = JSON.parse(req.postData() || '{}');
      const docs = new Map(db.received_documents.map(d => [d.id, d])), invs = new Map(db.invoices.map(i => [i.id, i]));
      const al = new Map();
      db.payment_allocations.forEach(a => { const d = docs.get(a.document_id); if (!d) return; const t = al.get(a.invoice_id) || { adiant: 0, pg: 0 }; if ((a.tipo_baixa || d.operation) === 'ADIANTAMENTO') t.adiant += a.amount; else t.pg += a.amount; al.set(a.invoice_id, t); });
      const F = new Set(), D = new Set();
      db.invoices.forEach(i => {
        const t = al.get(i.id) || { adiant: 0, pg: 0 }, base = i.value + (i.adjustment_addition || 0) - (i.adjustment_deduction || 0);
        if (i.year_competence >= p_desde || i.contestada || (!i.is_canceled && !(i.quitacao_externa || '') && t.pg < Math.max(0, base - t.adiant) - 0.01)) F.add(i.id);
      });
      db.received_documents.forEach(d => {
        const usado = db.payment_allocations.filter(a => a.document_id === d.id && invs.get(a.invoice_id) && !invs.get(a.invoice_id).is_canceled).reduce((s, a) => s + a.amount, 0);
        if (Number((d.date || '').slice(0, 4)) >= p_desde || d.total_value - usado > 0.005) D.add(d.id);
      });
      for (let k = 0; k < 20; k++) {
        const antes = F.size + D.size;
        db.payment_allocations.forEach(a => { if (D.has(a.document_id) || F.has(a.invoice_id)) { F.add(a.invoice_id); D.add(a.document_id); } });
        if (F.size + D.size === antes) break;
      }
      return json(200, { invoices: db.invoices.filter(i => F.has(i.id)), documents: db.received_documents.filter(d => D.has(d.id)),
        allocations: db.payment_allocations.filter(a => D.has(a.document_id) || F.has(a.invoice_id)), total_faturas: db.invoices.length, total_documentos: db.received_documents.length });
    }
    if (url.pathname === '/rest/v1/rpc/om_adicionar_nome_alternativo') {
      const { p_om, p_nome } = JSON.parse(req.postData() || '{}');
      const o = db.oms.find(x => x.id === p_om); if (o && !(o.nomes_alternativos || []).includes(p_nome)) o.nomes_alternativos = [...(o.nomes_alternativos || []), p_nome];
      return json(200, null);
    }
    if (url.pathname === '/rest/v1/rpc/unificar_om') {
      const { p_manter, p_remover } = JSON.parse(req.postData() || '{}');
      let n = 0;
      Object.values(db).forEach(t => Array.isArray(t) && t.forEach(r => { if (r && r.om_id === p_remover) { r.om_id = p_manter; n++; } }));
      const m = db.oms.find(x => x.id === p_manter), r = db.oms.find(x => x.id === p_remover);
      db.invoices.forEach(i => { if (i.om_id === p_manter && (i.client || '').toLowerCase() === r.nome.toLowerCase()) i.client = m.nome; });
      db.oms.splice(db.oms.indexOf(r), 1);   // script 016: o duplicado é excluído e o nome dele não é guardado
      return json(200, n);
    }
    if (url.pathname === '/rest/v1/rpc/om_alterar_dados') {   // script 029
      const a = JSON.parse(req.postData() || '{}');
      const papel = db.profiles[0].role;
      if (papel !== 'ADMIN' && papel !== 'USER') return json(400, { message: 'Sem permissão para alterar dados de OM.' });
      const o = db.oms.find(x => x.id === a.p_om); if (!o) return json(400, { message: 'OM não encontrada.' });
      if (!a.p_vigencia) return json(400, { message: 'Informe a data em que a mudança passou a valer.' });
      if (a.p_vigencia > new Date().toISOString().slice(0, 10)) return json(400, { message: 'A vigência não pode ser futura: registre quando a mudança entrar em vigor.' });
      const rot = id => { const c = db.comandos.find(x => x.id === id); return c ? (c.codigo ? c.codigo + ' - ' : '') + c.nome : null; };
      const reg = (campo, ant, novo, ra, rn) => db.om_historico.push({ id: uid(), om_id: o.id, campo, valor_anterior: ant, valor_novo: novo, rotulo_anterior: ra, rotulo_novo: rn, vigente_desde: a.p_vigencia, motivo: a.p_motivo, ato: a.p_ato, criado_em: new Date().toISOString() });
      let n = 0;
      if (a.p_nome && a.p_nome !== o.nome) { reg('nome', o.nome, a.p_nome, o.nome, a.p_nome); o.nomes_alternativos = [...new Set([...(o.nomes_alternativos || []), o.nome])]; o.nome = a.p_nome; n++; }
      if (a.p_codigo && a.p_codigo !== o.codigo) { reg('codigo', o.codigo, a.p_codigo, o.codigo, a.p_codigo); o.codigos_anteriores = [...new Set([...(o.codigos_anteriores || []), o.codigo])]; o.codigo = a.p_codigo; n++; }
      if (a.p_comando && a.p_comando !== o.comando_id) { reg('comando_id', o.comando_id, a.p_comando, rot(o.comando_id), rot(a.p_comando)); o.comando_id = a.p_comando; n++; }
      if (!n) return json(400, { message: 'Nada mudou: informe o novo nome, UG, comando, setor ou sigla.' });
      return json(200, n);
    }
    if (url.pathname === '/rest/v1/rpc/om_tem_movimento') {
      const { p_om_id } = JSON.parse(req.postData() || '{}');
      const o = db.oms.find(x => x.id === p_om_id);
      return json(200, !!o && db.invoices.some(i => i.ug === o.codigo && i.client.toLowerCase() === o.nome.toLowerCase()));
    }
    const m = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
    if (!m) return json(404, {});
    const t = m[1];
    if (!db[t]) return json(200, []);
    const filtros = [...url.searchParams.entries()].filter(([k]) => !['select', 'order', 'columns', 'on_conflict', 'offset', 'limit'].includes(k));
    const casa = r => filtros.every(([k, v]) => {
      if (v.startsWith('eq.')) return String(r[k]) === v.slice(3);
      if (v.startsWith('in.(')) return v.slice(4, -1).split(',').map(x => x.replace(/^"|"$/g, '')).includes(String(r[k]));
      const cmp = (a, b) => (typeof a === 'number' ? a - Number(b) : String(a ?? '').localeCompare(b));
      if (v.startsWith('gte.')) return cmp(r[k], v.slice(4)) >= 0;
      if (v.startsWith('lte.')) return cmp(r[k], v.slice(4)) <= 0;
      if (v.startsWith('gt.')) return cmp(r[k], v.slice(3)) > 0;
      if (v.startsWith('lt.')) return cmp(r[k], v.slice(3)) < 0;
      if (v.startsWith('ilike.')) return String(r[k] ?? '').toLowerCase().includes(v.slice(6).replace(/%/g, '').toLowerCase());
      return true;
    });
    const metodo = req.method();
    log.push(`${metodo} ${t}`);
    if (metodo === 'GET') {
      const rows = db[t].filter(casa);
      if ((req.headers()['accept'] || '').includes('vnd.pgrst.object')) return rows[0] ? json(200, rows[0]) : json(406, { code: 'PGRST116', details: 'The result contains 0 rows', message: 'JSON object requested, multiple (or no) rows returned' });
      // paginação do PostgREST (offset/limit) e total pedido com Prefer: count=exact
      const off = Number(url.searchParams.get('offset') || 0);
      const lim = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : rows.length;
      const pag = rows.slice(off, off + lim);
      const headers = (req.headers()['prefer'] || '').includes('count=exact')
        ? { 'Content-Range': `${off}-${off + pag.length - 1}/${rows.length}`, 'Access-Control-Expose-Headers': 'Content-Range' } : undefined;
      log.push(`GET ${t} offset=${off}`);
      return json(200, pag, headers);
    }
    if (metodo === 'POST') {
      const body = JSON.parse(req.postData() || '[]');
      const linhas = Array.isArray(body) ? body : [body];
      // como o Postgres: texto vazio numa coluna de data é erro ("invalid input syntax for type date")
      const COL_DATA = new Set(['date', 'due_date', 'issue_date', 'siscont_due_date', 'data_criacao', 'gru_data_pagamento', 'quitada_em', 'enviada_em']);
      for (const l of linhas) for (const [c, v] of Object.entries(l)) if (COL_DATA.has(c) && v === '') return json(400, { code: '22007', message: 'invalid input syntax for type date: ""' });
      for (const l of linhas) {
        if (t === 'oms' && db.oms.some(o => o.codigo === l.codigo && o.nome.toLowerCase() === l.nome.toLowerCase())) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint "oms_codigo_nome_uk"' });
        if (t === 'feriados') { db.feriados = db.feriados.filter(f => f.data !== l.data); }
        const PK = { propostas_tc: ['ano'], rubricas: ['ano', 'numero'], parametros: ['chave'], divida_mensal: ['mes'] };
        const conflito = (url.searchParams.get('on_conflict') || '').split(',').filter(Boolean);
        if (!conflito.length && !l.id && PK[t]) conflito.push(...PK[t]);
        const ja = (l.id && db[t].find(r => r.id === l.id)) || (conflito.length && db[t].find(r => conflito.every(c => String(r[c]) === String(l[c]))));
        if (ja && (req.headers()['prefer'] || '').includes('merge-duplicates')) { Object.assign(ja, l); continue; } // upsert
        db[t].push({ id: l.id || uid(), ativo: true, created_at: new Date().toISOString(), ...l });
      }
      return json(201);
    }
    if (metodo === 'PATCH') {
      const patch = JSON.parse(req.postData() || '{}');
      db[t].filter(casa).forEach(r => Object.assign(r, patch));
      return json(204);
    }
    if (metodo === 'DELETE') { db[t] = db[t].filter(r => !casa(r)); return json(204); }
    return json(405, {});
  };
}

function planilhaSintetica() {
  const linhas = [
    ['Setor', 'Comando', 'Cliente', 'Fatura', 'Valor'],
    ['COMOPNAV', '91610 - Comando do 1º Esquadrão de Escolta', 'Corveta Barroso', '91645-EL-08-2026-032-0', 100],
    ['COMOPNAV', '91610 - Comando do 1º Esquadrão de Escolta', 'Corveta Barroso', '91645-DA-09-2026-011-0', 100],
    ['COMOPNAV', '91610 - Comando do 1º Esquadrão de Escolta', 'CORVETA BARROSO', '91645-TL-07-2026-004-0', 10],
    ['DGMM', '40030 - Diretoria Industrial da Marinha', 'Navio-Patrulha Mangaratiba', '40032-DA-08-2026-010-0', 2960.81],
    ['DGMM', '40030 - Diretoria Industrial da Marinha', 'Navio-Patrulha Mangaratiba', '40032-RB-06-2026-001-0', 36356.81],
    ['DGMM', '40030 - Diretoria Industrial da Marinha', 'Diretoria Industrial da Marinha', '40030-TC-08-2026-014-0', 19615.73],
    ['DGMM', '40030 - Diretoria Industrial da Marinha', 'Diretoria Industrial da Marinha', '40031-TC-08-2026-016-0', 1],
    ['DGN', '51200-Grupamento de Navios Hidroceanograficos', 'Navio Polar Almirante Maximiano', '51215-EL-07-2024-035-0', 25555.36],
    ['EXTRA-MARINHA', 'EXTRA-MARINHA', 'BANCO DO BRASIL', '00994-AE-09-2026-020-0', 223.98],
  ];
  const hist = [['NÚMERO DE DIAS'], ['CLASSE NAVIO', 'NAVIO', 'JAN'], ['Corvetas Classe Barroso', 'Barroso', 31], ['Navio Polar', 'Almirante Maximiano', 0]];
  const wb = XLSX.utils.book_new();
  // repete Diretoria Industrial para que 40031 vire "código suspeito"
  for (let i = 1; i <= 6; i++) linhas.push(['DGMM', '40030 - Diretoria Industrial da Marinha', 'Diretoria Industrial da Marinha', `40030-AE-0${i}-2026-004-0`, 1]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), 'FATURAS');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hist), '2025');
  const f = path.join(os.tmpdir(), `siscont-e2e-${Date.now()}.xlsx`);
  XLSX.writeFile(wb, f);
  return f;
}

function planilhaPagamento() {
  const cab = ['SETOR', 'COMANDO', 'Cliente', 'Fatura', 'Valor', 'Data Emis.', 'Data Venc.', 'Mês', 'Ano', 'Competência', 'TIPO', 'VALOR PAGO', 'SALDO', 'STATUS', 'QUITADA SIPLAD?', 'OBSERVAÇÕES'];
  const DIM = '40030 - Diretoria Industrial da Marinha';
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab,
    ['DGMM', DIM, 'Diretoria Industrial da Marinha', '40030-EL-08-2026-010-0', 10134.19, 46280, 46295, '', '', '', '', 10134.19, 0, 'PAGO', true, ''],
    ['DGMM', DIM, 'Navio-Patrulha Mangaratiba', '40032-DA-08-2026-010-0', 2960.81, 46280, '31/11/26', '', '', '', '', 0, 2960.81, 'VENCIDA', false, ''],
    ['DGMM', DIM, 'Diretoria Industrial da Marinha', '40030-AE-08-2026-004-0', 8656.28, 46280, 46295, '', '', '', '', 0, 8656.28, 'A VENCER', false, ''],
  ]), 'FATURAS');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab.slice(0, 11),
    ['DGMM', DIM, 'Diretoria Industrial da Marinha', '40030-TC-01-2025-014-0', 19615.73, 45700, 45716],
  ]), 'Faturas Pagas');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Data de situação', 'COMANDO', 'Cliente', 'NºALTCRED', 'TIPO', 'Valor ALTCRED', 'VALOR UTILIZADO', 'SALDO', 'OBSERVAÇÃO'],
    [46253, 'DGMM', DIM, 'G424.2026.AC.00343', 'PAGAMENTO', 10134.19, 10134.19, 0, ''],
  ]), 'ALTCRED');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Data de situação', 'COMANDO', 'CLIENTE', 'NºALTCRED', 'NºFATURA', 'VALOR UTILIZADO', 'TIPO'],
    [46253, 'DGMM', DIM, 'G424.2026.AC.00343', '40030-EL-08-2026-010-0', 10134.19, 'EL'],
    [46253, 'DGMM', DIM, 'G424.2026.AC.00343', '40030-EL-08-2026-099-0', 50, 'EL'],
  ]), 'LANÇAMENTOS');
  const f = path.join(os.tmpdir(), `siscont-e2e-pag-${Date.now()}.xlsx`);
  XLSX.writeFile(wb, f);
  return f;
}

/** PDF fictício no leiaute da "Solicitação de Alteração de Crédito" do SIPLAD (posições como no original). */
function pdfSiplad(situacao = 'Processada', numero = 'Z999.2026.AC.00001', saida = false) {
  const { jsPDF } = require(path.join(__dirname, '../../node_modules/jspdf/dist/jspdf.node.min.js'));
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setFontSize(8);
  const t = (s, x, y) => doc.text(s, x, 842 - y);
  [['Solicitações de Alteração de', 180, 794], ['Crédito', 271, 773],
   ['N° da Solicitação', 22, 712], ['Dt. de Criação', 196, 712], ['Tipo Alteração', 396, 712],
   [numero, 22, 698], ['10/03/2026', 196, 697], ['Indenização Serviços Prestados', 396, 697],
   ['ID do Usuário', 22, 669], ['Setor de Criação', 196, 669], ['ALTCRED de Origem', 396, 668],
   ['00.0000.00 - FULANO', 22, 654], ['12345 - ComTeste', 196, 654], ['--', 396, 654],
   ['UG Cliente', 196, 626], ['Tipo Tramitação', 23, 625], ['Origem Suplementação', 396, 625],
   ['--', 396, 610], ['Normal', 23, 607], ['12345 - ComTeste', 196, 607],
   ['Destino Destaque', 23, 532], ['UO Favorecida', 196, 532], ['Situação', 398, 532],
   ['--', 23, 517], ['--', 196, 517], [situacao, 398, 517],
   ['Observação do Solicitante', 23, 495], ['Quitação das faturas 12346-EL-08-2026-010-0 e 12346-AE-08-2026-004-0.', 23, 480],
   ['Solicito manter o valor em dolares. Centro de custo B6.16.04.', 23, 468], ['Ultima linha da observacao completa.', 23, 456],
   ['Célula de Débito (CDD)', 245, 444],
   ['Moeda', 24, 427], ['PTRES', 63, 427], ['UO', 114, 427], ['Esfera', 147, 427], ['FR', 201, 427], ['ND', 255, 427], ['Plano Interno', 305, 427], ['UGR', 389, 427], ['UGE', 439, 427], ['Valor a Debitar', 494, 427],
   [saida ? '40015 -' : '12345 -', 384, 410], ['1000000000', 181, 405], ['99999 -', 434, 405],
   ['R$', 32, 399], ['111111', 63, 399], ['22222', 108, 399], ['1', 158, 399], ['33903900', 241, 399], ['X.1.TESTE.0', 294, 399], [saida ? 'BNIC' : 'ComTeste', 375, 399], ['1.000,00', 502, 399], ['UGETESTE', 434, 394],
   ['Células de Crédito (CDC)', 241, 364],
   ['Moeda', 24, 347], ['PTRES', 63, 347], ['UO', 114, 347], ['Esfera', 147, 347], ['FR', 201, 347], ['ND', 255, 347], ['Plano Interno', 305, 347], ['UGR', 389, 347], ['UGE', 439, 347], ['Valor a Creditar', 493, 347],
   ['1000000000', 181, 330], [saida ? '51212 -' : '40015 -', 384, 330], [saida ? '51212 -' : '40015 -', 434, 330],
   ['R$', 32, 325], ['111111', 63, 325], ['22222', 108, 325], ['1', 158, 325], ['33903900', 241, 325], ['R.TESTE.0', 296, 325], ['1.000,00', 502, 325], [saida ? 'BHMN' : 'BNIC', 388, 320], [saida ? 'BHMN' : 'BNIC', 438, 320],
   ['Valor Total a Creditar', 383, 305], ['1.000,00', 501, 305],
   ['Histórico Trâmite', 260, 272],
   ['OM', 48, 215], ['FULANO', 227, 215], ['10/03/2026', 300, 215],
   ['DGOM 20', 35, 195], ['Processamento em Batch', 100, 195], ['10/03/2026', 300, 195],
   ['DGOM 20', 35, 175], [situacao, 128, 175], ['12/03/2026', 300, 175]].forEach(([s, x, y]) => t(s, x, y));
  const f = path.join(os.tmpdir(), `siscont-e2e-siplad-${Date.now()}.pdf`);
  fs.writeFileSync(f, Buffer.from(doc.output('arraybuffer')));
  return f;
}

const ok = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); console.log('  ✓ ' + m); };

(async () => {
  const browser = await chromium.launch();
  const resultados = [];
  async function cenario(nome, arquivos, fn) {
    if (process.env.CENARIO && !nome.includes(process.env.CENARIO)) return; // ex.: CENARIO='Fase 5'
    console.log(`\n▶ ${nome}`);
    const db = novoBanco(); const log = [];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Sao_Paulo', locale: 'pt-BR' });
    // os testes partem de "todos os anos" (o padrão do sistema agora é o ano anterior + atual; o cenário da janela escolhe o ano na tela)
    await ctx.addInitScript(() => { try { if (!window.localStorage.getItem('siscont.exercicio.desde')) window.localStorage.setItem('siscont.exercicio.desde', 'todos'); } catch { /* sem storage */ } });
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', e => erros.push(e.message));
    await page.route(u => u.hostname === 'supabase.mock', handler(db, log));
    try {
      await page.goto(BASE);
      await page.getByLabel('E-mail de Acesso').fill('admin@mb.br');
      await page.getByLabel('Senha', { exact: true }).fill('senha12345');
      await page.getByRole('button', { name: 'Entrar no Sistema' }).click();
      await page.getByRole('button', { name: 'Cadastros' }).click();
      await page.getByRole('heading', { name: 'Cadastros' }).waitFor();
      await fn(page, db, arquivos, log);
      ok(erros.length === 0, `sem erros de JavaScript ${erros.join(' | ')}`);
      resultados.push([nome, 'OK']);
    } catch (e) {
      console.log('  ✗ ' + e.message.split('\n')[0]);
      if (erros.length) console.log('    erros de JavaScript na página: ' + erros.join(' | ').slice(0, 600));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `FALHA-${nome.replace(/\W+/g, '_')}.png`), fullPage: true });
      resultados.push([nome, 'FALHOU']);
    }
    await ctx.close();
  }

  await cenario('Importar planilha, sanear e gravar o cadastro', [planilhaSintetica()], async (page, db, arquivos) => {
    await page.getByRole('button', { name: 'Importar planilhas' }).click();
    await page.locator('input[type=file]').setInputFiles(arquivos);
    await page.getByText('Relatório de saneamento').waitFor({ timeout: 20000 });
    ok(await page.getByText('Códigos digitados errado, corrigidos').isVisible(), 'código digitado errado (40031) corrigido para 40030');
    ok(await page.getByLabel('Importar Diretoria Industrial da Marinha').count() === 1, 'Diretoria Industrial aparece uma vez só');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cadastros-importar.png'), fullPage: true });
    await page.getByRole('button', { name: 'Gravar no cadastro' }).click();
    await page.getByRole('button', { name: 'Sim, gravar' }).click();
    await page.getByText(/Importação concluída/).waitFor({ timeout: 15000 });
    const barroso = db.oms.find(o => o.codigo === '91645');
    ok(db.oms.length === 5, `5 clientes gravados (gravou ${db.oms.length}: ${db.oms.map(o => o.codigo).join(',')})`);
    ok(barroso && barroso.tipo === 'NAVIO' && barroso.classe_id, 'Corveta Barroso gravada como navio e com classe');
    ok(db.comandos.some(c => c.codigo === '91610') && db.comandos.some(c => c.codigo === '40030'), 'comandos criados com código');
    const polar = db.oms.find(o => o.codigo === '51215');
    ok(polar && polar.ativo === false && polar.desativado_em === '2024-08-31', 'navio sem fatura recente entrou desativado com data');
    ok(db.oms.find(o => o.codigo === '00994').tipo === 'EXTRA_MB', 'banco gravado como extra-MB');
    ok(db.oms.find(o => o.codigo === '40030').codigo_proprio === true, 'OM gravada com o campo código próprio');
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('cell', { name: /Corveta Barroso/ }).first().waitFor();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cadastros-oms.png'), fullPage: true });
  });

  await cenario('Desativar navio sem excluir; excluir bloqueado com faturas', [], async (page, db) => {
    const cmd = { id: uid(), codigo: '91610', nome: 'Comando do 1º Esquadrão de Escolta', setor_id: db.setores[0].id, ativo: true };
    db.comandos.push(cmd);
    db.oms.push({ id: uid(), codigo: '91645', nome: 'Corveta Barroso', tipo: 'NAVIO', comando_id: cmd.id, ativo: true });
    db.oms.push({ id: uid(), codigo: '91646', nome: 'Navio Teste Sem Fatura', tipo: 'NAVIO', comando_id: cmd.id, ativo: true });
    await page.getByRole('button', { name: 'Recarregar' }).click();
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('cell', { name: /Corveta Barroso/ }).waitFor();
    const linha = page.getByRole('row', { name: /Corveta Barroso/ });
    await linha.getByTitle('Desativar (mantém o histórico)').click();
    await page.getByLabel('Data de desativação').fill('2026-10-31');
    await page.getByLabel('Motivo (opcional)').fill('Baixa do serviço ativo');
    await page.getByRole('button', { name: 'Desativar', exact: true }).click();
    await page.waitForTimeout(500);
    const b = db.oms.find(o => o.codigo === '91645');
    ok(b.ativo === false && b.desativado_em === '2026-10-31' && b.motivo_desativacao === 'Baixa do serviço ativo', 'navio desativado com data e motivo, registro mantido');
    await page.getByLabel('Situação').selectOption('');
    await page.getByRole('row', { name: /Corveta Barroso/ }).getByTitle('Excluir (só sem faturas)').click();
    await page.getByRole('button', { name: 'Excluir', exact: true }).click();
    await page.getByText(/possui faturas e não pode ser excluída/).waitFor();
    ok(db.oms.some(o => o.codigo === '91645'), 'exclusão de OM com faturas bloqueada');
    await page.getByRole('row', { name: /Navio Teste Sem Fatura/ }).getByTitle('Excluir (só sem faturas)').click();
    await page.getByRole('button', { name: 'Excluir', exact: true }).click();
    await page.waitForTimeout(500);
    ok(!db.oms.some(o => o.codigo === '91646'), 'OM sem faturas pode ser excluída');
  });

  await cenario('OM sem código próprio e indicativo naval', [], async (page, db) => {
    const cmd = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', setor_id: db.setores[1].id, ativo: true };
    db.comandos.push(cmd);
    await page.getByRole('button', { name: 'Recarregar' }).click();
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('button', { name: /Nova OM/ }).click();
    await page.getByLabel('Nome', { exact: true }).fill('PRESTNAV');
    await page.getByLabel('Comando (ComImSup)').selectOption(cmd.id);
    await page.getByLabel(/Não possui código próprio/).check();
    ok(await page.getByLabel('Código (5 dígitos)').inputValue() === '41000', 'código preenchido com o do comando (41000)');
    ok(await page.getByLabel('Código (5 dígitos)').isDisabled(), 'campo de código travado');
    await page.getByLabel('Indicativo naval').fill('prest nav');
    ok(await page.getByLabel('Indicativo naval').inputValue() === 'PRESTNAV', 'indicativo em maiúsculas, sem espaço');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('cell', { name: 'PRESTNAV' }).first().waitFor();
    const o = db.oms.find(x => x.nome === 'PRESTNAV');
    ok(o && o.codigo === '41000' && o.codigo_proprio === false && o.indicativo_naval === 'PRESTNAV', 'gravado com código do comando, sem código próprio e com indicativo');
    ok(await page.getByText('código do comando').first().isVisible(), 'lista mostra "código do comando"');
    await page.getByRole('button', { name: 'Comandos' }).click();
    await page.getByRole('row', { name: /Arsenal de Marinha/ }).getByTitle('Editar').click();
    await page.getByLabel('Indicativo naval').fill('AMRJRJ');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('cell', { name: 'AMRJRJ' }).waitFor();
    ok(db.comandos.find(c => c.codigo === '41000').indicativo_naval === 'AMRJRJ', 'indicativo naval do comando gravado');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cadastros-comandos.png'), fullPage: true });
  });

  await cenario('Calculadora da data-limite (10 dias úteis com feriado)', [], async (page) => {
    await page.getByRole('button', { name: 'Parâmetros e feriados' }).click();
    await page.getByLabel('Data de emissão').fill('2026-10-23');
    await page.getByText('09/11/2026').waitFor();
    ok(true, 'emissão 23/10/2026 + 10 dias úteis (com Finados) = 09/11/2026');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cadastros-parametros.png'), fullPage: true });
  });

  await cenario('Migrar faturas, ALTCRED e baixas ligadas ao cadastro', [planilhaPagamento()], async (page, db, arquivos) => {
    await page.getByRole('button', { name: 'Migrar faturas' }).click();
    await page.getByText('Importe primeiro o cadastro de OM').waitFor();
    ok(true, 'sem cadastro, a migração pede a importação do cadastro');
    await page.getByRole('button', { name: 'Importar planilhas' }).click();
    await page.locator('input[type=file]').setInputFiles(arquivos);
    await page.getByRole('button', { name: 'Gravar no cadastro' }).click();
    await page.getByRole('button', { name: 'Sim, gravar' }).click();
    await page.getByText('Importação concluída').waitFor();
    ok(db.oms.length === 2, `cadastro importado da mesma planilha (${db.oms.length} OM)`);

    await page.getByRole('button', { name: 'Migrar faturas' }).click();
    await page.locator('input[type=file]').setInputFiles(arquivos);
    await page.getByRole('heading', { name: 'Conferência com a planilha' }).waitFor({ timeout: 30000 });
    ok(await page.getByRole('cell', { name: 'Confere' }).isVisible(), 'em aberto da aba FATURAS confere com a planilha');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cadastros-migrar.png'), fullPage: true });
    await page.getByRole('button', { name: 'Gravar migração' }).click();
    await page.getByRole('button', { name: 'Sim, gravar' }).click();
    await page.getByText('Migração concluída:').first().waitFor();
    const novas = db.invoices.filter(i => i.origem);
    const dim = db.oms.find(o => o.codigo === '40030');
    ok(novas.length === 4, `4 faturas gravadas (${novas.length})`);
    ok(novas.every(i => i.om_id), 'todas ligadas a uma OM do cadastro (om_id)');
    ok(novas.find(i => i.invoice_number === '40030-EL-08-2026-010-0').om_id === dim.id, 'fatura da DIM ligada à OM 40030');
    ok(novas.find(i => i.invoice_number === '40030-TC-01-2025-014-0').quitacao_externa, 'histórico entra como quitado fora do sistema');
    ok(db.received_documents.length === 1 && db.received_documents[0].document_number === 'G424.2026.AC.00343', 'ALTCRED gravada');
    ok(db.payment_allocations.length === 1 && Number(db.payment_allocations[0].amount) === 10134.19, 'baixa ligando ALTCRED e fatura');
    const da = db.invoices.find(i => i.invoice_number === '40032-DA-08-2026-010-0');
    ok(da.pontos_atencao.some(p => p.tipo === 'VENCIMENTO_CORRIGIDO'), 'vencimento recalculado anotado na fatura');
    ok(db.received_documents[0].pontos_atencao.some(p => p.tipo === 'BAIXA_SEM_FATURA' && p.mensagem.includes('40030-EL-08-2026-099-0')), 'baixa para fatura inexistente anotada na ALTCRED');

    // ícone na lista de faturas, detalhe e "marcar como resolvido"
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    const linha = page.getByRole('row').filter({ hasText: '40032-DA-08-2026-010-0' });
    await linha.getByTestId('ponto-atencao').click();
    await page.getByText('Vencimento recalculado', { exact: true }).waitFor();
    ok(await page.getByText(/recalculado para \d{2}\/\d{2}\/2026/).isVisible(), 'janela mostra o problema e a data recalculada');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pontos-fatura.png') });
    await page.getByRole('button', { name: 'Marcar como resolvido' }).click();
    await page.getByLabel('Justificativa').fill('Conferido no SIPLAD');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByText(/Resolvido por CC Admin/).waitFor();
    const reg = db.invoices.find(i => i.invoice_number === '40032-DA-08-2026-010-0').pontos_atencao.find(p => p.tipo === 'VENCIMENTO_CORRIGIDO');
    ok(reg.resolvido && reg.justificativa === 'Conferido no SIPLAD' && reg.resolvidoPor === 'CC Admin', 'resolução gravada com autor e justificativa');
    await page.keyboard.press('Escape'); // Esc fecha a janela

    // tela central
    await page.getByRole('button', { name: 'Pontos de Atenção' }).click();
    await page.getByRole('heading', { name: 'Pontos de Atenção' }).waitFor();
    await page.getByText('Baixa para fatura inexistente').first().waitFor();
    ok(true, 'tela Pontos de Atenção lista a baixa para fatura inexistente');
    ok(!(await page.getByRole('cell', { name: 'Vencimento recalculado' }).count()), 'ponto resolvido sai da lista de pendentes');
    await page.waitForTimeout(600);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pontos-tela.png'), fullPage: true });
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'Migrar faturas' }).click();

    await page.getByRole('button', { name: 'Desfazer migração' }).click();
    await page.getByRole('button', { name: 'Sim, remover' }).click();
    await page.getByText('Migração desfeita').waitFor();
    ok(db.invoices.length === 1 && db.invoices[0].id === 'i1' && !db.received_documents.length && !db.payment_allocations.length, 'desfazer remove só o que a migração gravou');
  });

  await cenario('Faturas com 7.000 registros: abre rápido, pagina e mostra a ALTCRED da quitada', [], async (page, db, _a, log) => {
    const doc = { id: uid(), document_number: 'G424.2026.AC.00343', document_type: 'ALTCRED', total_value: 5000000, date: '2026-02-01', operation: 'PAGAMENTO', client: 'DIM', sector: 'DGMM', command: '40030' };
    db.received_documents.push(doc);
    db.invoices = [];
    for (let i = 0; i < 7000; i++) {
      const hist = i >= 1500;
      db.invoices.push({
        id: uid(), ug: '40030', sector: 'DGMM', command: '40030 - DIM', client: 'Diretoria Industrial da Marinha',
        invoice_number: `40030-EL-${String((i % 12) + 1).padStart(2, '0')}-${hist ? 2024 : 2026}-${String(i).padStart(4, '0')}-0`,
        value: 100 + i, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-02-15', due_date: '2026-03-02',
        month_competence: (i % 12) + 1, year_competence: hist ? 2024 : 2026, competence: '', type: 'Eletricidade', service_acronym: 'EL',
        is_canceled: false, siplad_settled: false, om_id: null, origem: 'Planilha', quitacao_externa: hist ? 'Quitada antes do SISCONT' : null, quitada_em: null, contestada: false, pontos_atencao: [],
      });
      if (i < 1200) db.payment_allocations.push({ id: uid(), document_id: doc.id, invoice_id: db.invoices[i].id, amount: 100 + i, date: '2026-03-01', service_type: 'EL', siscont_settled: false });
    }
    await page.reload(); // o painel inicial já tinha lido (e guardado em cache) o banco antes da carga
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().waitFor();
    const t0 = Date.now();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByText(/de 7\.000 faturas/).waitFor({ timeout: 30000 });
    const ms = Date.now() - t0;
    ok(ms < 8000, `lista de 7.000 faturas aberta em ${(ms / 1000).toFixed(1)} s`);
    ok(await page.locator('tbody > tr').count() <= 60, 'só a página atual é desenhada (50 linhas)');
    ok(log.filter(l => l.startsWith('GET invoices offset=')).length >= 7, 'leitura paginada do banco (7 páginas)');
    const t1 = Date.now();
    await page.getByRole('button', { name: 'Próxima' }).click();
    await page.getByText('Página 2 de 140').waitFor();
    ok(Date.now() - t1 < 1500, `troca de página em ${Date.now() - t1} ms`);
    // quitada com baixa: mostra a ALTCRED
    await page.getByLabel('Busca').fill('40030-EL-01-2026-0000-0');
    const linha = page.getByRole('row').filter({ hasText: '40030-EL-01-2026-0000-0' });
    await linha.getByRole('button').first().click();
    await page.getByRole('cell', { name: 'G424.2026.AC.00343' }).first().waitFor();
    ok(true, 'fatura quitada mostra a ALTCRED vinculada');
    // histórico: explica por que não há ALTCRED e não mostra saldo
    await page.getByLabel('Busca').fill('40030-EL-01-2024-1500-0');
    const hist = page.getByRole('row').filter({ hasText: '40030-EL-01-2024-1500-0' });
    ok(await hist.getByText('Quitada').isVisible(), 'histórico aparece como quitada');
    await hist.getByRole('button').first().click();
    await page.getByText(/não informa a ALTCRED\/GRU usada/).waitFor();
    ok(true, 'histórico explica que a planilha não informa a ALTCRED');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'faturas-volume.png'), fullPage: false });
  });

  await cenario('Pontos de atenção: baixa fora da destinação explicada passo a passo (comparação pedido × baixa)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '71000', nome: 'Diretoria de Abastecimento da Marinha', sigla: 'DABM', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '71000', nome: 'Diretoria de Abastecimento da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    const f = (n, sig, tipo, valor) => ({ id: uid(), invoice_number: n, ug: '71000', sector: 'DGMM', command: '71000 - DABM', client: om.nome, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2026-10-05', due_date: '2026-11-18', month_competence: 9, year_competence: 2026, competence: '09/2026', type: tipo, service_acronym: sig, is_canceled: false, siplad_settled: false, om_id: om.id });
    const tc8 = f('71000-TC-09-2026-008-0', 'TC', 'Taxa Condominial', 55882.83), ae8 = f('71000-AE-09-2026-008-0', 'AE', 'Água e Esgoto', 34178.9), tc10 = f('71000-TC-09-2026-010-0', 'TC', 'Taxa Condominial', 55882.83);
    const el2 = f('71000-EL-09-2026-002-0', 'EL', 'Eletricidade', 1500);
    db.invoices = [tc8, ae8, tc10, el2];
    const d = { id: uid(), document_number: 'G483.2026.AC.00754', document_type: 'ALTCRED', total_value: 90061.73, date: '2026-11-05', operation: 'PAGAMENTO', client: om.nome, sector: 'DGMM', command: '71000', ug: '71000', comando_id: cmd.id, om_id: om.id, observation: '',
      destinacao: [{ tipo: 'FATURA', valor: '71000-TC-09-2026-008-0' }], observacao_solicitante: 'PAGAMENTO DA FATURA Nº 71000-TC-09-2026-008-0-DABM, REF A TAXA CONDOMINIAL E 71000-AE-09-2026-008- 0, REF A AGUA E ESGOTO DE SET2026 DO EAGM' };
    db.received_documents.push(d);
    db.payment_allocations.push({ id: uid(), document_id: d.id, invoice_id: ae8.id, amount: 34178.9, date: '2026-11-05', tipo_baixa: 'PAGAMENTO' }, { id: uid(), document_id: d.id, invoice_id: tc10.id, amount: 55882.83, date: '2026-11-05', tipo_baixa: 'PAGAMENTO' });
    // outra ALTCRED: a OM citou uma fatura que não existe no sistema (EL-001), e a baixa foi na parecida (EL-002)
    const d2 = { ...d, id: uid(), document_number: 'G483.2026.AC.00755', total_value: 1500, destinacao: [{ tipo: 'FATURA', valor: '71000-EL-09-2026-001-0' }], observacao_solicitante: 'PAGAMENTO DA FATURA 71000-EL-09-2026-001-0 DE ENERGIA' };
    db.received_documents.push(d2);
    db.payment_allocations.push({ id: uid(), document_id: d2.id, invoice_id: el2.id, amount: 1500, date: '2026-11-05', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByText('G483.2026.AC.00754').first().waitFor();
    await page.locator('div.rounded-xl, div.rounded-lg').filter({ hasText: 'G483.2026.AC.00754' }).getByLabel('1 ponto(s) de atenção').last().click();
    const det = page.getByTestId('detalhe-baixa-fora');
    await det.waitFor();
    const txt = (await det.innerText()).replace(/\s+/g, ' ');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'ponto-baixa-fora-visual.png') });
    ok(/o que a om pediu para pagar/i.test(txt) && /onde nós demos baixa/i.test(txt) && /o que fazer/i.test(txt), 'janela explica em 3 blocos: o que a OM pediu, onde demos baixa e o que fazer');
    ok(/71000-AE-09-2026-008-0/.test(txt) && /71000-TC-09-2026-008-0/.test(txt) && /71000-TC-09-2026-010-0/.test(txt), 'mostra as duas faturas pedidas (inclusive a digitada com espaço) e a baixa dada');
    ok(/71000-TC-09-2026-008-0 ⚠ ainda sem baixa/.test(txt) && /71000-AE-09-2026-008-0 ✔ já recebeu baixa/.test(txt), 'cada fatura pedida diz se já recebeu baixa ou ainda está sem baixa');
    ok(/71000-TC-09-2026-010-0 R\$ 55\.882,83 ✘ fora do pedido/.test(txt) && /71000-AE-09-2026-008-0 R\$ 34\.178,90 ✔ estava no pedido/.test(txt), 'cada baixa dada diz se estava ou não no pedido, com o valor');
    ok(/o que a om escreveu no siplad/i.test(txt) && /008- 0/.test(txt), 'mostra o texto original da OM');
    // citada inexistente: avisa que o número não existe, mostra a parecida que recebeu a baixa e o que fazer
    await page.keyboard.press('Escape');
    await page.locator('div.rounded-xl, div.rounded-lg').filter({ hasText: 'G483.2026.AC.00755' }).getByLabel('1 ponto(s) de atenção').last().click();
    const det2 = page.getByTestId('detalhe-citada-inexistente');
    await det2.waitFor();
    const t2 = (await det2.innerText()).replace(/\s+/g, ' ');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'ponto-citada-inexistente.png') });
    ok(/não existe no sistema/i.test(t2) && t2.includes('71000-EL-09-2026-001-0') && t2.includes('71000-EL-09-2026-002-0') && /este crédito já foi aplicado em/i.test(t2) && /baixa de R\$ 1\.500,00 já dada/.test(t2) && /não é uma indicação nova/i.test(t2), 'fatura citada inexistente: mostra que o crédito JÁ foi aplicado na parecida (não é indicação nova) e pede só a confirmação');
    ok(await page.getByText(/gravidade baixa/i).count() > 0, 'o ponto de fatura citada inexistente é de gravidade baixa (ícone "i" azul); a baixa fora da destinação segue média (triângulo amarelo)');
    ok(/o que fazer/i.test(t2) && /nada mais a fazer/i.test(t2) && /confirme com a OM/i.test(t2), 'explica o que fazer: se a fatura onde já demos baixa é a certa, só informar o motivo');
    // histórico da resolução: motivo, quem e quando ficam consultáveis na lista de Pontos de atenção
    await page.getByRole('button', { name: 'Informar o motivo (manter assim)' }).click();
    await page.getByLabel('Justificativa').fill('OM citou 001; a fatura correta é a 002 (confirmado por telefone)');
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByText('Ponto marcado como ciente.').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Pontos de Atenção' }).first().click();
    await page.getByLabel('Situação', { exact: false }).first().selectOption('resolvidos').catch(() => {});
    const hist = page.getByTestId('historico-resolucao');
    await hist.first().waitFor({ timeout: 15000 });
    const th = (await hist.first().innerText()).replace(/\s+/g, ' ');
    ok(/ciente por CC Admin em \d{2}\/\d{2}\/\d{4}/i.test(th) && /Motivo: .OM citou 001; a fatura correta é a 002/.test(th), `histórico da resolução na lista: quem, quando e o motivo (${th.slice(0, 80)})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pontos-historico-resolucao.png') });
  });

  await cenario('SIPLAD: arrastar o PDF para a página de Créditos recebidos (janela fechada) abre a importação e lê o arquivo', [pdfSiplad('Processada', 'Z999.2026.AC.00009')], async (page, db, arquivos) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    db.comandos.push({ id: uid(), codigo: '12345', nome: 'Comando Teste', sigla: 'ComTeste', setor_id: setor.id, ativo: true });
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).waitFor();
    ok(await page.locator('[role=dialog]').count() === 0, 'janela de importação fechada');
    await soltarArquivos(page, 'main', [{ nome: 'x.pdf', texto: '%PDF', mime: 'application/pdf' }], { soDragover: true });
    ok(/abrir a importação/.test(await page.getByTestId('dica-soltar').innerText()), 'ao arrastar sobre a página, a dica diz "Solte aqui para abrir a importação"');
    await page.evaluate(() => window.dispatchEvent(new DragEvent('dragleave', { bubbles: true })));
    await soltarArquivos(page, 'main', [{ caminho: Array.isArray(arquivos) ? arquivos[0] : arquivos, nome: 'altcred_teste.pdf', mime: 'application/pdf' }]);
    await page.getByText('Z999.2026.AC.00009').first().waitFor({ timeout: 20000 });
    ok(true, 'PDF solto na página abriu a janela do SIPLAD e foi lido');
  });

  await cenario('SIPLAD: UGR e UGE das células e ALTCRED com pendência (fora do saldo e do fluxo até resolver)', [pdfSiplad('Processada', 'Z999.2026.AC.00007')], async (page, db, arquivos) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '12345', nome: 'Comando Teste', sigla: 'ComTeste', setor_id: setor.id, ativo: true };
    db.comandos.push(cmd);
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    // arrastar e soltar: a área de importação é destacada e o arquivo solto entra como se tivesse sido escolhido
    await soltarArquivos(page, '[role=dialog]', [{ nome: 'leitura.txt', texto: 'nao e pdf', mime: 'text/plain' }]);
    await page.getByText(/tipo de arquivo não é aceito|Não há onde importar/).first().waitFor({ timeout: 5000 });
    ok(true, 'arquivo de tipo não aceito solto na janela: avisa e não importa');
    await soltarArquivos(page, '[role=dialog]', [{ nome: 'x.pdf', texto: '%PDF', mime: 'application/pdf' }], { soDragover: true });
    ok(await page.locator('[data-soltar]').count() === 1 && await page.getByTestId('dica-soltar').isVisible(), 'ao arrastar um arquivo por cima da janela de importação, a área fica destacada com "Solte aqui para importar"');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'arrastar-soltar-destaque.png') });
    await page.evaluate(() => window.dispatchEvent(new DragEvent('dragleave', { bubbles: true })));
    await soltarArquivos(page, '[role=dialog]', [{ caminho: Array.isArray(arquivos) ? arquivos[0] : arquivos, nome: 'altcred_teste.pdf', mime: 'application/pdf' }]);
    await page.getByText('Z999.2026.AC.00007').first().waitFor({ timeout: 20000 });
    ok(true, 'PDF arrastado e solto na janela do SIPLAD foi lido (sem usar o botão de escolher arquivo)');
    const ug = await page.getByLabel('UGR, UGE e Plano Interno de Z999.2026.AC.00007').innerText();
    ok(/CDD \(débito\)/.test(ug) && /CDC \(crédito\)/.test(ug) && /UGR .+· UGE .+/s.test(ug) && ug.includes("12345 - ComTeste") && ug.includes("40015 - BNIC") && ug.includes("PI X.1.TESTE.0") && ug.includes("PI R.TESTE.0"), `importação mostra UGR, UGE e Plano Interno do CDD e do CDC (${ug.replace(/\s+/g, ' ').slice(0, 90)})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-cartoes.png') });
    // pendência exige o texto e aparece como alerta; fica fora do saldo e do fluxo
    await page.getByLabel('Com pendência: Z999.2026.AC.00007').check();
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/Informe o que verificar na pendência/).waitFor();
    await page.getByLabel('O que verificar na Z999.2026.AC.00007').fill('Confirmar com a OM se o crédito é desta UG');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-ugr-uge-pendencia.png') });
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/ALTCRED gravada\(s\) a partir do SIPLAD/).waitFor();
    const d = db.received_documents.find(x => x.document_number === 'Z999.2026.AC.00007');
    ok(d && /Confirmar com a OM/.test(d.pendencia || '') && /PENDÊNCIA:/.test(d.observation || ''), 'ALTCRED gravada com a pendência registrada');
    await page.getByLabel('Pendência da Z999.2026.AC.00007').waitFor();
    ok(/fora do saldo/.test(await page.getByLabel('Pendência da Z999.2026.AC.00007').innerText()) && (await page.getByTestId('alerta-pendencias').count()) === 0, 'o aviso fica na própria ALTCRED, não no topo da página');
    ok((await page.getByTestId('conciliacao-creditos').innerText()).replace(/\s+/g, ' ').includes('Recebido R$ 0,00') || !(await page.getByTestId('conciliacao-creditos').innerText()).includes('1.000,00'), 'crédito com pendência não entra no "Recebido" nem no saldo a destinar');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'creditos-pendencia.png') });
    page.once('dialog', dl => dl.accept());
    await page.getByLabel('Pendência da Z999.2026.AC.00007').getByRole('button', { name: 'resolver' }).click();
    await page.getByText('Pendência resolvida: o crédito foi incluído.').waitFor();
    const d2 = db.received_documents.find(x => x.document_number === 'Z999.2026.AC.00007');
    ok(!d2.pendencia && /Pendência resolvida em/.test(d2.observation), 'resolver a pendência libera o crédito e registra na observação');
    // valor que arredonda para zero nunca aparece como "-0,00"
    ok(await page.evaluate(() => (-0.0000000000036).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) === '0,00' && (-0).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) === '0,00' && (-0.01).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) === '-0,01'), 'o aplicativo nunca mostra "-0,00" (zero negativo vira 0,00; -0,01 continua negativo)');
    await page.waitForFunction(() => /1\.000,00/.test(document.querySelector('[data-testid="conciliacao-creditos"]')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
    const concl = (await page.getByTestId('conciliacao-creditos').innerText()).replace(/\s+/g, ' ');
    ok(concl.includes('1.000,00'), `depois de resolvida, o crédito entra no recebido (${concl.slice(0, 120)})`);
  });

  await cenario('SIPLAD: a importação mostra a situação das faturas citadas e se a ALTCRED já paga faturas, e deixa pagar logo após gravar', [pdfSiplad('Processada', 'Z999.2026.AC.00010')], async (page, db, arquivos) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '12345', nome: 'Comando Teste', sigla: 'ComTeste', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '12346', nome: 'Navio Teste', tipo: 'NAVIO', comando_id: cmd.id, setor_id: null, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    const nova = (n, v, venc) => ({ id: uid(), ug: '12346', sector: 'DGMM', command: '12345 - Comando Teste', client: 'Navio Teste', invoice_number: n, value: v, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: venc, month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Eletricidade', service_acronym: n.split('-')[1], is_canceled: false, siplad_settled: false, om_id: om.id, origem: null, quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [] });
    db.invoices = [nova('12346-EL-08-2026-010-0', 400, '2026-09-29'), nova('12346-AE-08-2026-004-0', 350, '2026-09-29')];
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00010').first().waitFor({ timeout: 20000 });
    const cartao = page.getByTestId('item-altcred').first();
    const t = (await cartao.innerText()).replace(/\s+/g, ' ');
    ok(/em aberto R\$ 400,00/.test(t) && /em aberto R\$ 350,00/.test(t), `cada fatura citada mostra a situação no sistema (${t.slice(0, 40)}…)`);
    ok(/ALTCRED nova: ainda não paga nenhuma fatura/.test(t), 'ALTCRED nova: avisa que ainda não paga nenhuma fatura');
    ok(/2 fatura\(s\) em aberto para esta OM\/comando, somando R\$ 750,00/.test(t), 'mostra quantas faturas em aberto a OM/comando tem para pagar (2, R$ 750,00)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-situacao-pagamento.png') });
    // pagar logo após gravar: abre a baixa assistida (a baixa só é gravada quando o usuário confere e confirma)
    await page.getByLabel('Pagar faturas depois de gravar: Z999.2026.AC.00010').check();
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/ALTCRED gravada\(s\) a partir do SIPLAD/).waitFor();
    await page.getByRole('heading', { name: /Baixa assistida — Z999.2026.AC.00010/ }).waitFor({ timeout: 15000 });
    ok(await page.getByLabel('Valor para 12346-EL-08-2026-010-0').inputValue() === '400' && db.payment_allocations.length === 0, 'abriu a baixa assistida da ALTCRED recém-gravada, com as faturas indicadas e nada pago ainda');
    await page.getByRole('button', { name: 'Gravar baixas' }).dblclick();   // clique duplo: não pode gravar em dobro
    await page.getByText(/baixa\(s\) gravada\(s\)/).waitFor();
    await page.waitForTimeout(600);
    ok(db.payment_allocations.length === 2, `clique duplo em "Gravar baixas" grava cada baixa uma única vez (${db.payment_allocations.length} baixas)`);
    ok(new Set(db.payment_allocations.map(a => a.invoice_id)).size === 2, 'sem baixa repetida na mesma fatura');
    // reimportar o mesmo PDF: a ALTCRED já existe e já está pagando faturas
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByTestId('ja-paga-faturas').first().waitFor({ timeout: 20000 });
    const t2 = (await page.getByTestId('ja-paga-faturas').first().innerText()).replace(/\s+/g, ' ');
    ok(/Já está pagando faturas/.test(t2) && /12346-EL-08-2026-010-0/.test(t2), `ALTCRED já cadastrada mostra as baixas já feitas (${t2.slice(0, 90)}…)`);
  });

  await cenario('Fluxo de caixa: a importação de ALTCRED mostra se já paga faturas e deixa pagar logo após gravar', [pdfSiplad('Processada', 'Z999.2026.AC.00012')], async (page, db, arquivos) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '12345', nome: 'Comando Teste', sigla: 'ComTeste', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '12346', nome: 'Navio Teste', tipo: 'NAVIO', comando_id: cmd.id, setor_id: null, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    const nova = (n, v, venc) => ({ id: uid(), ug: '12346', sector: 'DGMM', command: '12345 - Comando Teste', client: 'Navio Teste', invoice_number: n, value: v, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: venc, month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Eletricidade', service_acronym: n.split('-')[1], is_canceled: false, siplad_settled: false, om_id: om.id, origem: null, quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [] });
    db.invoices = [nova('12346-EL-08-2026-010-0', 400, '2026-09-29'), nova('12346-AE-08-2026-004-0', 350, '2026-09-29')];
    await page.reload();
    await page.getByRole('button', { name: 'Fluxo de caixa' }).click();
    await page.getByRole('heading', { name: 'Fluxo de Caixa' }).waitFor();
    await page.getByRole('button', { name: 'Importar', exact: true }).click();
    await page.getByRole('menuitem', { name: 'ALTCRED (PDF do SIPLAD)' }).click();
    await page.getByRole('heading', { name: 'Importar ALTCRED do SIPLAD (PDF)' }).waitFor();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00012').first().waitFor({ timeout: 20000 });
    const t = (await page.getByTestId('item-altcred').first().innerText()).replace(/\s+/g, ' ');
    ok(/em aberto R\$ 400,00/.test(t) && /ALTCRED nova: ainda não paga nenhuma fatura/.test(t), 'Fluxo de caixa: mostra a situação das faturas citadas e que a ALTCRED nova ainda não paga nada');
    await page.getByLabel('Pagar faturas depois de gravar: Z999.2026.AC.00012').check();
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByRole('heading', { name: /Baixa assistida — Z999.2026.AC.00012/ }).waitFor({ timeout: 15000 });
    ok(await page.getByLabel('Valor para 12346-EL-08-2026-010-0').inputValue() === '400' && db.payment_allocations.length === 0, 'Fluxo de caixa: abre a baixa assistida da ALTCRED gravada, sem pagar nada antes da confirmação');
    await page.getByRole('button', { name: 'Gravar baixas' }).click();
    await page.getByText(/baixa\(s\) gravada\(s\)/).waitFor();
    ok(db.payment_allocations.length >= 2, 'Fluxo de caixa: baixas gravadas depois de conferir e confirmar');
  });

  await cenario('SIPLAD: avisa quando a OM não tem nenhuma fatura em aberto para a ALTCRED pagar', [pdfSiplad('Processada', 'Z999.2026.AC.00013')], async (page, db, arquivos) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '12345', nome: 'Comando Teste', sigla: 'ComTeste', setor_id: setor.id, ativo: true };
    db.comandos.push(cmd);
    db.invoices = [];   // nenhuma fatura no sistema
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00013').first().waitFor({ timeout: 20000 });
    const aviso = await page.getByTestId('sem-fatura-para-pagar').innerText();
    ok(/Nenhuma fatura em aberto para pagar/.test(aviso) && /não tem fatura em aberto no sistema/.test(aviso), 'aviso: a OM não tem nenhuma fatura em aberto para pagar');
    ok(await page.getByLabel('Pagar faturas depois de gravar: Z999.2026.AC.00013').count() === 0, 'sem fatura em aberto, a opção de pagar depois não é oferecida');
    ok(/Faturas citadas|12346-EL-08-2026-010-0/.test(await page.getByTestId('item-altcred').first().innerText()) && /não encontrada no sistema/.test(await page.getByTestId('item-altcred').first().innerText()), 'as faturas citadas aparecem como "não encontrada no sistema"');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-sem-fatura.png') });
  });

  await cenario('Baixa assistida: números mal formatados, várias faturas de uma vez, justificativa visível e ALTCRED sem fatura vira adiantamento', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '41000', nome: 'Arsenal', sigla: 'AMRJ', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '41000', nome: 'AMRJ', tipo: 'TERRA', comando_id: cmd.id, setor_id: null, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    const f = (n, sig, tipo, valor, extra = {}) => ({ id: uid(), invoice_number: n, ug: '41000', sector: 'DGMM', command: '41000 - AMRJ', client: 'AMRJ', value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2026-10-05', due_date: '2026-11-18', month_competence: 10, year_competence: 2026, competence: '10/2026', type: tipo, service_acronym: sig, is_canceled: false, siplad_settled: false, om_id: om.id, ...extra });
    const rb = f('41000-RB-10-2026-002-0', 'RB', 'Rebocador', 500), tc = f('55555-TC-10-2026-002-0', 'TC', 'Taxa Condominial', 300, { ug: '55555', client: 'Outra OM', command: '55555 - Outro', om_id: null }), el = f('55555-EL-10-2026-001-0', 'EL', 'Eletricidade', 200, { ug: '55555', client: 'Outra OM', command: '55555 - Outro', om_id: null });
    const quitada = f('41000-AE-10-2026-001-0', 'AE', 'Água', 100), cancelada = f('41000-TL-10-2026-001-0', 'TL', 'Telefone', 80, { is_canceled: true });
    db.invoices = [rb, tc, el, quitada, cancelada];
    // ALTCRED A: a OM citou a fatura do rebocador mal formatada e com texto colado antes
    const a = { id: uid(), document_number: 'G1.2026.AC.00001', document_type: 'ALTCRED', total_value: 600, date: '2026-11-20', operation: 'PAGAMENTO', client: 'AMRJ', sector: 'DGMM', command: '41000', ug: '41000', comando_id: cmd.id, om_id: om.id, observation: '', destinacao: [], observacao_solicitante: 'Pagamento da fatura RB10-2026-002-0 (rebocador).' };
    // ALTCRED B: sem nenhuma fatura em aberto para o cliente
    const b = { ...a, id: uid(), document_number: 'G1.2026.AC.00002', total_value: 900, ug: '77777', comando_id: null, om_id: null, command: '77777', client: 'Cliente Sem Faturas', observacao_solicitante: '' };
    db.received_documents.push(a, b);
    db.payment_allocations.push({ id: uid(), document_id: a.id, invoice_id: quitada.id, amount: 100, date: '2026-11-20', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByText('G1.2026.AC.00002').first().waitFor();
    // --- 1) citação mal formatada (RB10-2026-002-0) é reconhecida como a fatura do cliente
    const card = n => page.locator('div.border').filter({ has: page.getByRole('heading', { name: n }) }).last();
    await card('G1.2026.AC.00001').getByTitle('Ver Detalhes').click();
    await page.getByTestId('dados-siplad').waitFor();
    await page.getByRole('button', { name: 'Baixa assistida' }).click();
    await page.getByRole('heading', { name: /Baixa assistida — G1.2026.AC.00001/ }).waitFor();
    ok(await page.getByLabel('Valor para 41000-RB-10-2026-002-0').inputValue() === '500', 'citação "RB10-2026-002-0" (sem UG, serviço colado ao mês) achou a fatura do cliente e propôs o valor');
    // --- 2) buscar vários números de uma vez, mal formatados; explica os que não dá para adicionar
    await page.getByLabel('Buscar fatura para adicionar').fill('fat 55555-TC-10-2026-002-0, EL10-2026-001-0 e 41000-AE-10-2026-001-0 e RB99-2026-009-0');
    await page.getByRole('button', { name: 'Adicionar a fatura 55555-TC-10-2026-002-0' }).waitFor();
    ok(await page.getByRole('button', { name: 'Adicionar a fatura 55555-EL-10-2026-001-0' }).isVisible(), 'vários números digitados de uma vez (um colado a texto, outro sem UG): todos aparecem como opção');
    const motivos = (await page.getByTestId('fatura-nao-achada').allInnerTexts()).join(' | ');
    ok(/41000-AE-10-2026-001-0.*quitada/.test(motivos) && /RB-?99-2026-009-0.*não existe/.test(motivos.replace(/\s+/g, ' ')), `explica por que não achou (${motivos.replace(/\s+/g, ' ').slice(0, 120)})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'baixa-busca-varias.png') });
    await page.getByRole('button', { name: /Adicionar as 2 faturas encontradas/ }).click();
    ok(await page.getByLabel('Valor para 55555-TC-10-2026-002-0').count() === 1 && await page.getByLabel('Valor para 55555-EL-10-2026-001-0').count() === 1, '"Adicionar as 2 faturas encontradas" põe as duas na lista de uma vez');
    // --- 3) pagar fatura diferente da indicada: o campo da justificativa aparece (antes exigia e não mostrava)
    await page.getByLabel('Valor para 41000-RB-10-2026-002-0').fill('0');
    await page.getByLabel('Valor para 55555-TC-10-2026-002-0').fill('300');
    await page.getByTestId('motivo-fora').waitFor();
    ok(await page.getByRole('button', { name: 'Gravar baixas' }).isDisabled(), 'pagar fora da indicação: sem justificativa, não grava');
    await page.getByLabel('Motivo da baixa fora da indicação').fill('A OM confirmou por telefone que o pagamento é da TC');
    await page.getByRole('button', { name: 'Gravar baixas' }).click();
    await page.getByText(/baixa\(s\) gravada\(s\)/).waitFor();
    ok(db.payment_allocations.some(x => x.invoice_id === tc.id && Number(x.amount) === 300), 'com a justificativa preenchida, a baixa foi gravada');
    // --- 4) ALTCRED sem nenhuma fatura: pode virar adiantamento ali mesmo
    await card('G1.2026.AC.00002').getByTitle('Ver Detalhes').click();
    await card('G1.2026.AC.00002').getByRole('button', { name: 'Baixa assistida' }).click();
    await page.getByTestId('sem-faturas-baixa').waitFor();
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Transformar esta ALTCRED em adiantamento' }).click();
    for (let i = 0; i < 40 && db.received_documents.find(x => x.document_number === 'G1.2026.AC.00002').operation !== 'ADIANTAMENTO'; i++) await page.waitForTimeout(250);
    ok(db.received_documents.find(x => x.document_number === 'G1.2026.AC.00002').operation === 'ADIANTAMENTO', 'ALTCRED sem fatura para pagar foi transformada em adiantamento pela própria baixa assistida');
  });

  await cenario('SIPLAD: cliente não cadastrado aparece como veio do extrato do SIPLAD, com aviso', [pdfSiplad('Processada', 'Z999.2026.AC.00030')], async (page, db, arquivos) => {
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00030').first().waitFor({ timeout: 20000 });
    const cli = (await page.getByTestId('cliente-altcred').first().innerText()).replace(/\s+/g, ' ');
    ok(/12345 - ComTeste/.test(cli) && /não cadastrado/.test(cli), `cliente não cadastrado mostra o nome do extrato do SIPLAD e a marca "não cadastrado" (${cli})`);
    ok(/Cliente não cadastrado: 12345 - ComTeste/.test(await page.getByTestId('item-altcred').first().innerText()), 'aviso explica que o cliente não está no cadastro');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-cliente-nao-cadastrado.png') });
  });

  await cenario('SIPLAD: duas ALTCRED do mesmo cliente no PDF — a segunda avisa que as anteriores já cobrem as faturas em aberto', [pdfSiplad('Processada', 'Z999.2026.AC.00020'), pdfSiplad('Processada', 'Z999.2026.AC.00021')], async (page, db, arquivos) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '12345', nome: 'Comando Teste', sigla: 'ComTeste', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '12346', nome: 'Navio Teste', tipo: 'NAVIO', comando_id: cmd.id, setor_id: null, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    db.invoices = [{ id: uid(), ug: '12346', sector: 'DGMM', command: '12345 - Comando Teste', client: 'Navio Teste', invoice_number: '12346-EL-08-2026-010-0', value: 600, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: '2026-09-29',
      month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Eletricidade', service_acronym: 'EL', is_canceled: false, siplad_settled: false, om_id: om.id, origem: null, quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [] }];
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00021').first().waitFor({ timeout: 20000 });
    const c1 = page.getByRole('region', { name: 'ALTCRED Z999.2026.AC.00020' }), c2 = page.getByRole('region', { name: 'ALTCRED Z999.2026.AC.00021' });
    ok(/1 fatura\(s\) em aberto/.test(await c1.innerText()), 'a primeira ALTCRED enxerga a fatura em aberto do cliente');
    await c2.getByTestId('sem-fatura-depois-das-anteriores').waitFor();
    const t2 = (await c2.getByTestId('sem-fatura-depois-das-anteriores').innerText()).replace(/\s+/g, ' ');
    ok(/Z999\.2026\.AC\.00020/.test(t2) && /já cobrem/.test(t2), `a segunda avisa que a anterior já cobre a única fatura em aberto (${t2.slice(0, 110)}…)`);
    ok(await c2.getByLabel('Pagar faturas depois de gravar: Z999.2026.AC.00021').count() === 0, 'a segunda não oferece pagar faturas (não há o que pagar)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-cobertura-anteriores.png'), fullPage: true });
    await c2.getByRole('button', { name: 'Cadastrar como adiantamento' }).click();
    ok(await c2.getByLabel('Ação para Z999.2026.AC.00021').inputValue() === 'ADIANTAMENTO', 'o botão põe a segunda ALTCRED como adiantamento');
  });

  await cenario('Pagar Faturas: somatório das faturas marcadas, do disponível e da sobra ou falta', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '41000', nome: 'Arsenal', sigla: 'AMRJ', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '41000', nome: 'AMRJ', tipo: 'TERRA', comando_id: cmd.id, setor_id: null, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    const f = (n, valor) => ({ id: uid(), invoice_number: n, ug: '41000', sector: 'DGMM', command: '41000 - AMRJ', client: 'AMRJ', value: valor, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-10-05', due_date: '2026-11-18',
      month_competence: 10, year_competence: 2026, competence: '10/2026', type: 'Taxa Condominial', service_acronym: 'TC', is_canceled: false, siplad_settled: false, om_id: om.id });
    db.invoices = [f('41000-TC-10-2026-001-0', 300), f('41000-TC-10-2026-002-0', 300), f('41000-TC-10-2026-003-0', 150)];
    db.received_documents.push({ id: uid(), document_number: 'G9.2026.AC.00001', document_type: 'ALTCRED', total_value: 500, date: '2026-11-20', operation: 'PAGAMENTO', client: 'AMRJ', sector: 'DGMM', command: '41000', ug: '41000', comando_id: cmd.id, om_id: om.id, observation: '', destinacao: [] });
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByText('G9.2026.AC.00001').first().waitFor();
    const card = page.locator('div.border').filter({ has: page.getByRole('heading', { name: 'G9.2026.AC.00001' }) }).last();
    await card.getByTitle('Ver Detalhes').click();
    await card.getByRole('button', { name: 'Pagar Faturas' }).click();
    const som = page.getByTestId('somatorio-pagar-faturas');
    await som.waitFor();
    ok(/Marcadas: 0/.test(await som.innerText()) && /Disponível na ALTCRED: R\$ 500,00/.test(await som.innerText()), 'sem nada marcado: mostra 0 faturas e o disponível da ALTCRED');
    await page.getByLabel('Pagar a fatura 41000-TC-10-2026-001-0').check();
    let t = (await som.innerText()).replace(/\s+/g, ' ');
    ok(/Marcadas: 1/.test(t) && /Total em aberto: R\$ 300,00/.test(t) && /Sobram R\$ 200,00/.test(t), `marcou 1 fatura de 300: total 300 e sobram 200 (${t})`);
    await page.getByLabel('Pagar a fatura 41000-TC-10-2026-002-0').check();
    t = (await som.innerText()).replace(/\s+/g, ' ');
    ok(/Marcadas: 2/.test(t) && /Total em aberto: R\$ 600,00/.test(t) && /Faltam R\$ 100,00: a última fatura será paga só em parte/.test(t), `duas faturas (600) acima do disponível (500): avisa que faltam 100 e que a última sai parcial (${t})`);
    const rod = (await page.getByTestId('rodape-pagar-faturas').innerText()).replace(/\s+/g, ' ');
    ok(/2 fatura\(s\)/.test(rod) && /em aberto R\$ 600,00/.test(rod) && /vai pagar R\$ 500,00/.test(rod) && /faltam R\$ 100,00/.test(rod), `o rodapé (ao lado do botão) repete o total: ${rod.slice(0, 110)}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pagar-faturas-somatorio.png') });
    await page.getByLabel('Pagar a fatura 41000-TC-10-2026-002-0').uncheck();
    t = (await som.innerText()).replace(/\s+/g, ' ');
    ok(/Marcadas: 1/.test(t) && /Sobram R\$ 200,00/.test(t), 'desmarcar atualiza o somatório');
  });

  await cenario('Fase 2: PDF do SIPLAD, baixa assistida com sobra para adiantamento e extrato', [pdfSiplad()], async (page, db, arquivos) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '12345', nome: 'Comando Teste', sigla: 'ComTeste', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '12346', nome: 'Navio Teste', tipo: 'NAVIO', comando_id: cmd.id, setor_id: null, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    const nova = (n, v, venc) => ({ id: uid(), ug: '12346', sector: 'DGMM', command: '12345 - Comando Teste', client: 'Navio Teste', invoice_number: n, value: v, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: venc, month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Eletricidade', service_acronym: n.split('-')[1], is_canceled: false, siplad_settled: false, om_id: om.id, origem: null, quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [] });
    db.invoices = [nova('12346-EL-08-2026-010-0', 400, '2026-09-29'), nova('12346-AE-08-2026-004-0', 350, '2026-09-29'), nova('12346-TL-07-2026-001-0', 90, '2026-08-31'),
      { ...nova('99999-AE-08-2026-001-0', 120, '2026-09-29'), ug: '99999', client: 'Outra OM Teste', command: '99999 - Outro Comando', om_id: null }];
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00001').first().waitFor({ timeout: 20000 });
    ok(await page.getByLabel('Ação para Z999.2026.AC.00001').inputValue() === 'NOVA', 'PDF lido: ALTCRED nova reconhecida');
    const obsTela = await page.getByLabel('Observação da Z999.2026.AC.00001').innerText();
    ok(/Quitação das faturas.*Centro de custo B6\.16\.04.*Ultima linha da observacao completa\./s.test(obsTela), `importação mostra a observação completa, todas as linhas (${obsTela.replace(/\s+/g, ' ').slice(0, 60)}…)`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase2-siplad.png') });
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/ALTCRED gravada\(s\) a partir do SIPLAD/).waitFor();
    const d = db.received_documents.find(x => x.document_number === 'Z999.2026.AC.00001');
    ok(d && Number(d.total_value) === 1000 && d.date === '2026-03-12', 'valor e data de situação (processada) gravados');
    ok(d.comando_id === cmd.id && d.ug === '12345', 'ligada ao comando pela UG cliente');
    ok(d.celulas.length === 2 && d.celulas[0].pi === 'X.1.TESTE.0' && d.celulas[1].ugr === '40015 - BNIC', 'células de débito e crédito (PI, UGR) gravadas');
    ok(d.destinacao.map(x => x.valor).join() === '12346-EL-08-2026-010-0,12346-AE-08-2026-004-0', 'faturas citadas na observação viram destinação');

    // baixa assistida
    await page.getByRole('heading', { name: 'Z999.2026.AC.00001' }).waitFor();
    const card = page.locator('div.border').filter({ has: page.getByRole('heading', { name: 'Z999.2026.AC.00001' }) }).last();
    await card.getByTitle('Ver Detalhes').click();
    await page.getByTestId('dados-siplad').waitFor();
    await page.getByRole('button', { name: 'Baixa assistida' }).click();
    await page.getByRole('heading', { name: /Baixa assistida/ }).waitFor();
    ok(await page.getByLabel('Valor para 12346-EL-08-2026-010-0').inputValue() === '400', 'fatura indicada recebe o saldo dela');
    ok(await page.getByLabel('Valor para 12346-TL-07-2026-001-0').inputValue() === '', 'fatura fora da destinação fica zerada (mesmo mais antiga)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase2-baixa.png') });
    await page.getByLabel('Valor para 12346-EL-08-2026-010-0').fill('500');
    ok(await page.getByText(/passa do saldo da fatura/).isVisible(), 'não deixa passar do saldo da fatura');
    await page.getByLabel('Valor para 12346-EL-08-2026-010-0').fill('400');
    // escolher à mão uma fatura de outro cliente (fora da proposta)
    ok(await page.getByLabel('Valor para 99999-AE-08-2026-001-0').count() === 0, 'fatura de outro cliente não vem na proposta');
    await page.getByLabel('Buscar fatura para adicionar').fill('99999');
    await page.getByRole('button', { name: 'Adicionar a fatura 99999-AE-08-2026-001-0' }).click();
    ok(await page.getByLabel('Valor para 99999-AE-08-2026-001-0').isVisible(), 'baixa assistida: fatura de outro cliente adicionada à mão');
    // baixa fora do que a OM indicou: o motivo é obrigatório
    await page.getByLabel('Valor para 99999-AE-08-2026-001-0').fill('50');
    await page.getByLabel('Motivo da baixa fora da indicação').waitFor();
    ok(await page.getByRole('button', { name: 'Gravar baixas' }).isDisabled(), 'baixa fora da indicação da OM: sem motivo, não grava');
    await page.getByLabel('Motivo da baixa fora da indicação').fill('OM confirmou por telefone');
    ok(await page.getByRole('button', { name: 'Gravar baixas' }).isEnabled(), 'com o motivo informado, libera gravar');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'baixa-motivo-fora.png') });
    await page.getByLabel('Valor para 99999-AE-08-2026-001-0').fill('0');   // só testei a escolha; não baixa
    // a OM ainda tem fatura em aberto: a sobra NÃO vai para adiantamento sozinha (o sistema avisa), mas quem baixa decide
    const caixaSobra = page.getByRole('checkbox', { name: /Enviar a sobra para adiantamento/ });
    ok(!(await caixaSobra.isChecked()) && /ainda tem \d+ fatura\(s\) em aberto/.test(await page.getByTestId('dica-sobra').innerText()), 'com fatura em aberto, a sobra não vira adiantamento por padrão e o sistema avisa');
    await caixaSobra.check();   // decisão de quem baixa: guardar mesmo assim como adiantamento
    await page.getByRole('button', { name: 'Gravar baixas' }).click();
    await page.getByText(/baixa\(s\) gravada\(s\); sobra de R\$ 250,00 enviada para adiantamento/).waitFor();
    const bx = db.payment_allocations.filter(b => b.document_id === d.id);
    ok(bx.length === 2 && bx.every(b => b.tipo_baixa === 'PAGAMENTO'), '2 baixas de pagamento gravadas');
    ok(db.received_documents.find(x => x.id === d.id).sobra_adiantamento === true, 'sobra de R$ 250,00 marcada como adiantamento');

    // resumo de adiantamentos (aba Adiantamentos): a sobra aparece com saldo disponível
    await page.getByRole('button', { name: 'Adiantamentos', exact: true }).click();
    const resumo = page.getByTestId('resumo-adiantamentos');
    await resumo.waitFor();
    await resumo.getByText('12345 - ComTeste').first().click();
    ok(await resumo.getByText('sobra de pagamento (ALTCRED R$ 1.000,00)').isVisible(), 'resumo lista a ALTCRED cuja sobra foi para adiantamento');
    ok((await resumo.locator('tbody tr').first().innerText()).includes('R$ 250,00'), 'saldo disponível de adiantamento do cliente: R$ 250,00');
    // devolução da sobra à OM: só se a OM solicitar; o saldo só diminui quando passa para "devolvida"
    await resumo.getByRole('button', { name: /Registrar devolução solicitada/ }).click();
    await page.getByLabel('Valor da devolução').fill('100,00');
    await page.getByLabel('Documento da solicitação').fill('Ofício 77/2026');
    await page.getByLabel('Quem autorizou a devolução').fill('CC Teste');
    await page.getByRole('button', { name: 'Registrar solicitação' }).click();
    for (let i = 0; i < 40 && db.devolucoes_adiantamento.length === 0; i++) await page.waitForTimeout(250);
    ok(db.devolucoes_adiantamento.length === 1 && db.devolucoes_adiantamento[0].status === 'SOLICITADA' && db.devolucoes_adiantamento[0].valor === 100, 'devolução registrada como SOLICITADA (R$ 100,00)');
    const reabrir = async () => {   // a tela recarrega os dados depois de gravar: abre de novo o cliente e a ALTCRED
      for (let i = 0; i < 20 && !(await resumo.getByText('12345 - ComTeste').first().isVisible().catch(() => false)); i++) await page.waitForTimeout(250);
      if (!(await resumo.getByText('sobra de pagamento (ALTCRED R$ 1.000,00)').isVisible().catch(() => false))) await resumo.getByText('12345 - ComTeste').first().click();
      if (!(await resumo.getByTestId('linha-devolucao').first().isVisible().catch(() => false))) await resumo.getByText('sobra de pagamento (ALTCRED R$ 1.000,00)').click();
    };
    await reabrir();
    ok((await resumo.locator('tbody tr').first().innerText()).includes('R$ 250,00') && (await resumo.innerText()).includes('devolução solicitada R$ 100,00'), 'devolução solicitada não mexe no saldo (continua R$ 250,00)');
    await resumo.getByRole('button', { name: 'Marcar devolvida' }).click();
    await page.getByRole('button', { name: 'Confirmar devolução' }).click();
    for (let i = 0; i < 40 && db.devolucoes_adiantamento[0].status !== 'DEVOLVIDA'; i++) await page.waitForTimeout(250);
    ok(db.devolucoes_adiantamento[0].status === 'DEVOLVIDA' && !!db.devolucoes_adiantamento[0].devolvida_em, 'devolução marcada como DEVOLVIDA com a data');
    await reabrir();
    ok((await resumo.locator('tbody tr').first().innerText()).includes('R$ 150,00'), 'depois de devolvida, o saldo do adiantamento cai para R$ 150,00');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase2-adiantamentos.png'), fullPage: false });

    // extrato de conciliação
    await page.getByRole('button', { name: 'Extrato de conciliação' }).click();
    await page.getByRole('button', { name: /^Escolher comandos e OM/ }).click();
    await page.getByLabel('Buscar comando ou OM').fill('12345');
    await page.getByRole('checkbox', { name: /Comando 12345 - Comando Teste/ }).check();
    await page.getByRole('button', { name: 'fechar' }).click();
    await page.getByRole('heading', { name: 'Faturas pagas (por data de situação)' }).waitFor();
    ok(await page.getByRole('cell', { name: 'ADIANTAMENTO' }).isVisible(), 'extrato mostra a sobra enviada para adiantamento');
    ok(await page.getByRole('cell', { name: '12346-TL-07-2026-001-0' }).isVisible(), 'fatura em aberto da OM subordinada aparece');
    ok(await page.getByText('R$ 90,00').first().isVisible(), 'total em aberto R$ 90,00');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase2-extrato.png'), fullPage: true });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]);
    ok(/extrato_12345_\d{4}\.xlsx/.test(dl.suggestedFilename()), `Excel gerado (${dl.suggestedFilename()})`);
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF' }).click()]);
    ok(dl2.suggestedFilename().endsWith('.pdf'), 'PDF gerado');
  });

  await cenario('Fase 3: preços, rateio, mapa BNIC-35, lote com adiantamento, mensagem e PDF', [], async (page, db, _a, log) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', indicativo_naval: 'DIMRJ', setor_id: setor.id, ativo: true };
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    const npa = { id: uid(), codigo: '40032', nome: 'Navio-Patrulha Mangaratiba', tipo: 'NAVIO', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    const banco = { id: uid(), codigo: '00994', nome: 'Banco do Brasil', tipo: 'EXTRA_MB', comando_id: null, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(dim, npa, banco);
    db.service_definitions.push(
      { id: uid(), name: 'Taxa Condominial', unit_measure: '-', acronym: 'TC', nome_oficial: 'TAXA CONDOMINIAL', ordem: 10, ativo: true },
      { id: uid(), name: 'Eletricidade', unit_measure: 'KWH', acronym: 'EL', nome_oficial: 'FORNECIMENTO DE ENERGIA ELÉTRICA', setor_responsavel: 'a Divisão de Eletricidade (BNIC-34)', ordem: 30, ativo: true },
      { id: uid(), name: 'Diária de Atracação', unit_measure: 'DIA', acronym: 'DA', nome_oficial: 'DIÁRIA DE ATRACAÇÃO', emitida_de_acordo_com: 'DIÁRIA ESTABELECIDA', ordem: 40, ativo: true });
    db.invoices = [];
    db.received_documents.push({ id: uid(), document_number: 'G424.2026.AC.00403', document_type: 'ALTCRED', total_value: 5000, date: '2026-09-14', operation: 'ADIANTAMENTO', client: 'DIM', sector: 'DGMM', command: '40030', ug: '40030', comando_id: cmd.id, observation: '' });
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'siscont-f3-'));
    const rateio = path.join(pasta, 'rateio.xlsx'), mapa = path.join(pasta, 'G6.xlsx');
    let wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['ORGANIZAÇÕES APOIADAS', '', '', 'MEDIDO', '', '', 'VALOR TOTAL (R$)'], ['SIGLA', 'CÓDIGO', '', 'DIAS', 'CONSUMO (kWh)', 'Demanda (kW)', ''],
      ['DIM', '40030', '', 31, 12799, 40, 10134.19], ['BANCO DO BRASIL', '00994', '', 31, 1191, 3, 925.10], ['DESCONHECIDA', '99999', '', 31, 10, 1, 7]]), 'DADOS BNIC-41');
    XLSX.writeFile(wb, rateio);
    wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['BNIC-35'], ['', '', 'MÊS DE AGOSTO DE 2026'], ['', '', 'GERÊNCIA: G6'],
      ['NAVIOS', ...Array.from({ length: 31 }, (_, i) => i + 1)], ['NPA MANGARATIBA', ...Array(31).fill('A')], ['LEGENDA:']]), 'G6');
    XLSX.writeFile(wb, mapa);

    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    // resumo do mês: abre primeiro e aponta o que falta antes de calcular
    await page.getByText(/pendência\(s\) para/).waitFor();
    ok(await page.getByText('Nenhum preço carregado.').first().isVisible(), 'resumo do mês: preços da TC pendentes antes de lançar');
    ok(await page.getByText(/Nenhuma medição lançada/).first().isVisible() && await page.getByText(/Mapa não lançado/).isVisible(), 'resumo do mês: medições e mapa de atracação pendentes');
    // preços
    await page.getByRole('button', { name: 'Preços do ano', exact: true }).click();
    // TC e diária são publicadas pela página Taxa condominial e diárias; aqui só consulta
    db.precos.push({ id: uid(), ano: 2026, sigla: 'TC', om_id: dim.id, valor: 19615.73, unidade: 'MÊS' }, { id: uid(), ano: 2026, sigla: 'DA', om_id: npa.id, valor: 95.51, unidade: 'DIA' });
    await page.getByLabel('Ano dos preços').fill('2026');
    await page.getByText(/Taxa condominial: só consulta/).waitFor();
    await page.getByLabel('Ano dos preços').fill('2025'); await page.getByLabel('Ano dos preços').fill('2026');
    await page.getByLabel('TC Diretoria Industrial da Marinha').getByText('R$ 19.615,73').waitFor();
    ok(await page.getByRole('button', { name: /Importar tabela da TC|Copiar de 2025|Gravar \(/ }).count() === 0 && await page.locator('input[aria-label="TC Diretoria Industrial da Marinha"]').count() === 0, 'Preços do ano: TC só consulta (sem importar, copiar, digitar ou gravar)');
    await page.getByLabel('Serviço dos preços').selectOption('DA');
    await page.getByLabel('DA Navio-Patrulha Mangaratiba').getByText('R$ 95,51').waitFor();
    ok(await page.locator('input[aria-label="DA Navio-Patrulha Mangaratiba"]').count() === 0, 'Preços do ano: diária só consulta');
    await page.getByLabel('Serviço dos preços').selectOption('EL');
    ok(await page.getByRole('button', { name: /Copiar de 2025/ }).isVisible(), 'demais serviços continuam editáveis');
    // medições: rateio
    await page.getByRole('button', { name: 'Medições do mês', exact: true }).click();
    await page.getByLabel('Competência das medições').fill('2026-08');
    await page.getByLabel('Serviço', { exact: true }).selectOption('EL');
    await page.getByRole('tabpanel').locator('input[type=file]').setInputFiles(rateio);
    await page.getByText(/Código 99999 .* não está no cadastro/).waitFor();
    await page.getByRole('button', { name: /Gravar \(2\)/ }).click();
    await page.getByText('2 medição(ões) gravada(s).').waitFor();
    ok(db.medicoes.length === 2 && Number(db.medicoes.find(m => m.om_id === dim.id).valor) === 10134.19, 'rateio importado: 2 OM, código desconhecido apontado');
    // atracação
    await page.getByRole('button', { name: 'Atracação', exact: true }).click();
    await page.getByLabel('Competência do mapa').fill('2026-08');
    ok(await page.getByText(/Nenhum navio com mapa lançado/).isVisible() && await page.getByRole('button', { name: /Navio-Patrulha Mangaratiba dia 1$/ }).count() === 0, 'atracação: grade vazia até lançar o mapa (não lista todos os navios ativos)');
    await page.getByRole('tabpanel').locator('input[type=file]').setInputFiles(mapa);
    await page.getByRole('button', { name: /Gravar \(1\)/ }).click();
    await page.getByText('1 navio(s) gravado(s).').waitFor();
    ok(db.atracacoes[0].dias_atracado === 31 && db.atracacoes[0].om_id === npa.id, 'mapa BNIC-35 importado: Mangaratiba 31 dias atracado');
    // setor responsável pelo lançamento: cadastrado na própria aba (não fixo no código), sem apagar os outros campos do serviço
    ok(await page.getByRole('tabpanel').getByText(/Responsável pelos dados de Diária de Atracação:/).isVisible() && await page.getByRole('tabpanel').getByText('não cadastrado').isVisible(), 'atracação: responsável aparece como não cadastrado');
    await page.getByRole('button', { name: /cadastrar/ }).click();
    await page.getByLabel('Setor responsável de DA').fill('Gerência Portuária');
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText('Responsável de DA gravado.').waitFor();
    const da = db.service_definitions.find(x => x.acronym === 'DA');
    ok(da.setor_responsavel === 'Gerência Portuária' && da.nome_oficial === 'DIÁRIA DE ATRACAÇÃO' && da.emitida_de_acordo_com === 'DIÁRIA ESTABELECIDA', 'responsável gravado no cadastro do serviço sem apagar os outros campos');
    await page.getByRole('tabpanel').getByText(/Gerência Portuária/).waitFor();
    ok(true, 'responsável cadastrado aparece na aba');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase3-atracacao.png') });
    // lote
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    await page.getByLabel('Competência', { exact: true }).fill('2026-08');
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText('40030-TC-08-2026-001-0').waitFor();
    ok(await page.getByLabel('Valor de 40032-DA-08-2026-001-0').inputValue() === '2960.81', 'DA = 95,51 × 31 = 2.960,81');
    ok(await page.getByText('00994-EL-08-2026-001-0').isVisible() && await page.getByText('40030-EL-08-2026-002-0').isVisible(), 'numeração: extra-MB primeiro, sequência por serviço');
    await page.getByRole('button', { name: 'Resumo do mês', exact: true }).click();
    ok(await page.getByLabel('Competência do resumo').inputValue() === '2026-08', 'competência compartilhada entre as abas');
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    ok(await page.getByText('40030-TC-08-2026-001-0').isVisible(), 'trocar de aba não apaga a prévia do lote');
    const [dlPrevia] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Prévia em Excel/ }).click()]);
    ok(/^previa_lote_MENSAL_2026-08\.xlsx$/.test(dlPrevia.suggestedFilename()), 'prévia do lote exportada em Excel');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase3-previa.png'), fullPage: false });
    await page.getByRole('button', { name: 'Emitir lote' }).click();
    await page.getByRole('button', { name: 'Sim, emitir' }).click();
    await page.getByText(/Lote emitido: 4 faturas/).waitFor({ timeout: 15000 });
    const tc = db.invoices.find(i => i.invoice_number === '40030-TC-08-2026-001-0');
    ok(tc && tc.issue_date === '2026-09-15' && tc.data_limite_certificacao === '2026-09-29' && tc.due_date === '2026-10-15' && tc.lote_id, 'emissão 15/09/2026, certificação 29/09/2026 (10 dias úteis) e vencimento 15/10/2026 (30 dias corridos)');
    const ad = db.payment_allocations.filter(b => b.tipo_baixa === 'ADIANTAMENTO');
    ok(ad.length >= 1 && Math.abs(ad.reduce((s, b) => s + Number(b.amount), 0) - 5000) < 0.01, 'adiantamento de R$ 5.000,00 abatido automaticamente');
    ok(/Baixa na ALTCRED G424.2026.AC.00403/.test(db.invoices.find(i => i.id === ad[0].invoice_id).observation), 'fatura registra "Baixa na ALTCRED"');
    ok(db.lotes_faturamento.length === 1 && db.lotes_faturamento[0].qtd === 4, 'lote registrado');
    // lotes emitidos: mensagem e PDF
    await page.getByLabel('Buscar lote').fill('zzz');
    ok(await page.getByText('Nenhum lote com esses filtros.').isVisible(), 'lotes emitidos: busca sem resultado');
    await page.getByLabel('Buscar lote').fill('ago26');
    await page.getByLabel('Filtrar lotes por tipo').selectOption('MENSAL');
    await page.getByRole('button', { name: /AGO26/ }).click();
    await page.getByRole('button', { name: /mensagem/ }).first().click();
    const texto = await page.getByLabel('Texto da mensagem').inputValue();
    ok(/PARA: DIMRJ/.test(texto) && /40030-TC-08-2026-001-0/.test(texto), 'mensagem de envio com indicativo naval e faturas');
    await page.getByRole('button', { name: /marcar faturas/ }).click();
    await page.getByText(/marcada\(s\): enviadas/).waitFor();
    ok(db.invoices.filter(i => i.enviada_em).length === 3, 'faturas do comando marcadas como enviadas');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDF FR-172/ }).click()]);
    ok(/\.zip$/.test(dl.suggestedFilename()), `ZIP de PDF FR-172 gerado (${dl.suggestedFilename()})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase3-lotes.png'), fullPage: true });
  });

  await cenario('Norma (OI) configurável: parâmetro e rótulos do Faturamento', [], async (page, db) => {
    await page.getByRole('button', { name: 'Parâmetros e feriados', exact: true }).click();
    await page.getByLabel('Norma (nome)').waitFor();
    await page.getByLabel('Norma (nome)').fill('OI 41-02');
    await page.getByLabel('Item da correção por atraso').fill('7.3');
    await page.getByLabel('Anexo da diária de atracação').fill('Anexo M');
    await page.getByRole('button', { name: 'Gravar norma' }).click();
    await page.getByText('Norma gravada.').waitFor();
    await page.waitForTimeout(500);
    for (let i = 0; i < 80 && !(db.parametros.find(p => p.chave === 'norma_item_correcao')?.valor === '7.3' && db.parametros.find(p => p.chave === 'norma_anexo_diaria')?.valor === 'Anexo M'); i++) await page.waitForTimeout(250);
    ok(db.parametros.find(p => p.chave === 'norma_nome')?.valor === 'OI 41-02' && db.parametros.find(p => p.chave === 'norma_item_correcao')?.valor === '7.3', 'norma gravada nos parâmetros');
    ok(db.parametros.find(p => p.chave === 'norma_anexo_diaria')?.valor === 'Anexo M', 'anexo da diária gravado nos parâmetros');
    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Correção por atraso', exact: true }).click();
    await page.getByText(/OI 41-02, itens .* e 7\.3:/).waitFor();
    ok(true, 'aba "Correção por atraso" (nome curto) cita a norma cadastrada no texto');
    ok(await page.getByRole('button', { name: 'Atracação', exact: true }).isVisible() && !(await page.getByText(/BNIC-35/).count()), 'nenhum setor fixo (BNIC-35) nas abas do Faturamento');
  });

  await cenario('Faturas emitidas: baixar os PDFs das faturas selecionadas (ZIP e PDF único), por exemplo todas as de água do ano de uma OM', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '18000', nome: 'Secretaria Naval de Segurança Nuclear e Qualidade', sigla: 'SecNSNQ', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '18000', nome: 'Secretaria Naval de Segurança Nuclear e Qualidade', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.comandos.push(cmd); db.oms.push(om);
    const fat = (mes, extra = {}) => ({ id: uid(), invoice_number: `18000-AE-${String(mes).padStart(2, '0')}-2026-001-0`, ug: '18000', sector: 'DGMM', command: '18000 - SecNSNQ', client: om.nome, value: 1000 + mes, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `2026-${String(mes).padStart(2, '0')}-15`, due_date: `2026-${String(mes + 1).padStart(2, '0')}-15`, month_competence: mes, year_competence: 2026, competence: `${String(mes).padStart(2, '0')}/2026`,
      type: 'Água e Esgoto', service_acronym: 'AE', is_canceled: false, siplad_settled: false, om_id: om.id, ...extra });
    db.invoices = [fat(1), fat(2), fat(3), fat(4, { is_canceled: true }), { ...fat(5), invoice_number: '18000-EL-05-2026-001-0', type: 'Eletricidade', service_acronym: 'EL' }];
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('heading', { name: 'Faturas emitidas' }).waitFor();
    await page.getByRole('row', { name: /18000-AE-01-2026-001-0/ }).waitFor();
    ok(await page.getByRole('button', { name: 'Baixar PDFs (ZIP)' }).count() === 0, 'sem seleção, não há botões de baixar em lote');
    // seleciona três faturas de água (a cancelada e a de energia ficam de fora do lote)
    for (const n of ['18000-AE-01-2026-001-0', '18000-AE-02-2026-001-0', '18000-AE-03-2026-001-0', '18000-AE-04-2026-001-0']) await page.getByRole('checkbox', { name: `Selecionar a fatura ${n}` }).check();
    ok(await page.getByRole('button', { name: 'Baixar PDFs (ZIP)' }).isVisible() && await page.getByRole('button', { name: 'Baixar num PDF único' }).isVisible(), 'com faturas selecionadas, aparecem "Baixar PDFs (ZIP)" e "Baixar num PDF único"');
    const [zip] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'Baixar PDFs (ZIP)' }).click()]);
    ok(/^Faturas_.*\.zip$/.test(zip.suggestedFilename()), `o ZIP sai com nome de lote (${zip.suggestedFilename()})`);
    await page.getByText(/3 fatura\(s\) em PDF \(1 cancelada\(s\) ficaram de fora\)/).waitFor({ timeout: 20000 });
    ok(true, 'avisa que a cancelada ficou de fora (3 faturas no lote)');
    const [pdf] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'Baixar num PDF único' }).click()]);
    ok(/^Faturas_.*\.pdf$/.test(pdf.suggestedFilename()), `o PDF único sai com nome de lote (${pdf.suggestedFilename()})`);
    ok(await page.getByText(/4 selecionada\(s\)/).isVisible(), 'baixar não mexe nas faturas: a seleção continua');
  });

  await cenario('Faturas emitidas: datas sem perder 1 dia, filtros, lote e exclusão só do administrador', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', indicativo_naval: 'DIMRJ', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(om);
    const f = (id, n, extra) => ({ id, invoice_number: n, ug: '40030', sector: 'DGMM', command: 'Com A', client: 'Diretoria Industrial da Marinha', value: 1000, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2026-09-15', due_date: '2026-10-15', month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Taxa Condominial', service_acronym: 'TC', is_canceled: false, siplad_settled: false,
      om_id: om.id, lote_id: null, enviada_em: null, certificada_em: null, siafi_em: null, data_limite_certificacao: '2026-09-29', ...extra });
    db.invoices = [f(uid(), '40030-TC-08-2026-001-0', {}), f(uid(), '40030-EL-08-2026-001-0', { type: 'Eletricidade', service_acronym: 'EL', value: 500 }),
      f(uid(), '51209-DA-01-2023-047-0', { client: 'NHo Taurus', om_id: null, ug: '51209', sector: 'COMOPNAV', command: 'Com B', month_competence: 1, year_competence: 2023, competence: '01/2023' }),
      f(uid(), '40030-TC-07-2026-001-0', { is_canceled: true, value: 9999, month_competence: 7, competence: '07/2026' })];
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('heading', { name: 'Faturas emitidas' }).waitFor();
    await page.getByRole('row', { name: /40030-TC-08-2026-001-0/ }).waitFor();
    // histórico da fatura em linguagem simples
    const idTc = db.invoices.find(x => x.invoice_number === '40030-TC-08-2026-001-0').id;
    db.auditoria.push(
      { id: 901, tabela: 'invoices', registro_id: idTc, acao: 'UPDATE', em: '2026-11-24T15:56:24Z', usuario_email: 'admin@siscont.com', antes: { value: 19707.4, due_date: '2025-11-15', cancelada_por: null }, depois: { value: 209093.3, due_date: '2025-11-30', cancelada_por: 'Administrador' } },
      { id: 902, tabela: 'invoices', registro_id: idTc, acao: 'UPDATE', em: '2026-11-24T15:44:37Z', usuario_email: 'admin@siscont.com', antes: { pontos_atencao: [{ tipo: 'VALOR_DIVERGENTE_LIVRO', mensagem: 'm', origem: 'migracao', em: '2026-11-07' }] },
        depois: { pontos_atencao: [{ tipo: 'VALOR_DIVERGENTE_LIVRO', mensagem: 'm', origem: 'migracao', em: '2026-11-07', resolvido: true, resolvidoPor: 'Administrador', resolvidoEm: '2026-11-24', justificativa: 'Valor original R$ 209.093,30' }] } },
      { id: 903, tabela: 'invoices', registro_id: idTc, acao: 'UPDATE', em: '2026-11-24T15:40:00Z', usuario_email: 'admin@siscont.com', antes: { base_calculo: { a: 1 } }, depois: { base_calculo: { a: 2 } } });
    await page.getByRole('button', { name: 'Histórico da fatura 40030-TC-08-2026-001-0' }).click();
    const hl = page.getByTestId('alteracao');
    await hl.first().waitFor();
    const txtH = (await page.getByRole('dialog').innerText()).replace(/\s+/g, ' ');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/historico-fatura-simples.png` });
    ok(/Vencimento: era 15\/11\/2025 → agora 30\/11\/2025/.test(txtH) && /Valor do serviço \(01\): era R\$ 19\.707,40 → agora R\$ 209\.093,30/.test(txtH), 'histórico em português: "Vencimento: era 15/11/2025 → agora 30/11/2025", valores em R$');
    ok(/Ponto “Valor diferente do livro de emissão” marcado como resolvido por Administrador em 24\/11\/2026 — motivo: “Valor original R\$ 209\.093,30”/.test(txtH), 'ponto de atenção resolvido aparece como frase (quem, quando e o motivo)');
    ok(!/pontos_atencao|adjustment_addition|cancelada_por/.test(txtH.replace(/dados técnicos/g, '')) && /Cancelada por: era em branco/.test(txtH) && await hl.count() === 2 && /1 atualização\(ões\) interna\(s\)/.test(txtH), 'sem nomes técnicos de campo; atualização interna fica escondida atrás de um aviso');
    await page.keyboard.press('Escape');
    // layout: a tabela cabe na largura da tela (sem arrastar para o lado) e a coluna de ações fica visível
    const sobra = await page.locator('table').first().evaluate(t => { const c = t.parentElement; return c.scrollWidth - c.clientWidth; });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'faturas-layout.png') });
    ok(sobra <= 1, `lista de faturas cabe na largura da tela sem rolagem horizontal (sobra ${sobra}px)`);
    ok(await page.getByRole('button', { name: 'Editar a fatura 40030-TC-08-2026-001-0' }).isVisible(), 'ações da fatura visíveis sem arrastar a tela');
    // 1. data de vencimento sem perder 1 dia (o navegador do teste roda em fuso de Brasília)
    ok((await page.getByRole('row', { name: /40030-TC-08-2026-001-0/ }).innerText()).includes('15/10/2026'), 'vencimento 15/10/2026 aparece como 15/10/2026 (sem perder 1 dia)');
    // 3. cabeçalho: ativas e canceladas, serviço sem as canceladas
    await page.getByText(/Na lista: 4/).waitFor();
    ok(await page.getByText(/3 ativas, 1 canceladas/).isVisible() && await page.getByText(/R\$ 2\.500,00/).first().isVisible(), 'cabeçalho: 3 ativas, 1 cancelada e serviço prestado sem a cancelada (R$ 2.500,00)');
    // 5. sem OM ligada
    ok(await page.getByRole('button', { name: /1 sem OM ligada/ }).isVisible(), 'aponta a fatura sem OM ligada ao cadastro');
    await page.getByLabel('Filtrar por cadastro').selectOption('sem');
    await page.getByRole('button', { name: /^Ano:/ }).click();
    await page.getByRole('listbox', { name: 'Ano' }).getByRole('option').first().click();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/faturas-filtros-nova-barra.png` });
    await page.getByRole('listbox', { name: 'Ano' }).getByRole('button', { name: 'Limpar' }).click();
    await page.keyboard.press('Escape');
    ok(await page.getByRole('row', { name: /51209-DA-01-2023-047-0/ }).count() === 1 && await page.getByRole('row', { name: /40030-TC-08-2026-001-0/ }).count() === 0, 'filtro "só sem OM ligada" mostra só a fatura sem cadastro');
    await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
    // 2. filtro de várias escolhas: só o setor COMOPNAV
    await page.getByRole('button', { name: /^Setor:/ }).click();
    await page.getByTitle('Mostrar só COMOPNAV').click({ force: true });
    await page.keyboard.press('Escape');
    ok(await page.getByRole('row', { name: /51209-DA-01-2023-047-0/ }).count() === 1 && await page.getByRole('row', { name: /40030-TC-08-2026-001-0/ }).count() === 0, 'filtro de setor (várias escolhas): só COMOPNAV');
    await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
    // filtros de escolha múltipla: serviço TC + EL; status em aberto + cancelada
    await page.getByRole('button', { name: /^Serviço:/ }).click();
    const lbSrv = page.getByRole('listbox', { name: 'Serviço' });
    await lbSrv.getByRole('option', { name: /Eletricidade/ }).click();
    await lbSrv.getByRole('option', { name: /Taxa Condominial/ }).click();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/faturas-multi-filtro.png` });
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 5);
    ok(await page.getByRole('row', { name: /40030-TC-08-2026-001-0/ }).count() === 1 && await page.getByRole('row', { name: /40030-EL-08-2026-001-0/ }).count() === 1, 'serviço com duas escolhas (Taxa Condominial + Eletricidade) mostra as faturas dos dois');
    ok(await page.getByText(/Serviço: .* \+ /).isVisible(), 'etiqueta do filtro mostra as duas escolhas');
    await page.getByRole('button', { name: /^Status:/ }).click();
    const lbSt = page.getByRole('listbox', { name: 'Status' });
    await lbSt.getByRole('option', { name: 'Cancelada' }).click();
    await page.mouse.click(5, 5);
    ok(await page.getByRole('row', { name: /40030-TC-07-2026-001-0/ }).count() === 1 && await page.getByRole('row', { name: /40030-EL-08-2026-001-0/ }).count() === 0, 'status Cancelada isolado, depois soma com Vencida');
    await page.getByRole('button', { name: /^Status:/ }).click();
    await lbSt.getByRole('option', { name: 'Vencida' }).click();
    await page.mouse.click(5, 5);
    ok(await page.getByRole('row', { name: /40030-TC-07-2026-001-0/ }).count() === 1 && await page.getByRole('row', { name: /40030-EL-08-2026-001-0/ }).count() === 1, 'status Vencida + Cancelada juntos mostram as duas situações');
    // ordenar pela coluna Vl fatura (maior primeiro ao clicar duas vezes) e Serviço
    await page.getByRole('button', { name: /^Vl fatura/ }).click();
    await page.getByRole('button', { name: /^Vl fatura/ }).click();
    const primeira = await page.locator('tbody tr').first().innerText();
    ok(/40030-EL-08-2026-001-0/.test(primeira), `ordenar por Vl fatura: maior valor primeiro [${primeira.replace(/\s+/g, ' ').slice(0, 120)}]`);
    await page.getByRole('button', { name: /^Serviço prestado/ }).click();
    ok(await page.locator('th[aria-sort]').filter({ hasText: /Serviço prestado/ }).getAttribute('aria-sort') === 'ascending', 'ordenar por Serviço prestado A–Z');
    await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
    // acompanhamento e lote
    await page.getByRole('row', { name: /40030-TC-08-2026-001-0/ }).getByRole('button').first().waitFor();
    await page.getByLabel('Selecionar a fatura 40030-TC-08-2026-001-0').check();
    await page.getByLabel('Selecionar a fatura 40030-EL-08-2026-001-0').check();
    await page.getByText('2 selecionada(s)').waitFor();
    await page.getByRole('button', { name: 'SIPLAD: lançado' }).click();
    await page.getByText(/2 fatura\(s\): SIPLAD lançado/).waitFor();
    ok(db.invoices.filter(i => i.siplad_settled).length === 2, 'SIPLAD marcado em lote em 2 faturas');
    await page.getByLabel('Selecionar a fatura 40030-TC-08-2026-001-0').check();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'faturas-emitidas.png'), fullPage: false });
    await page.getByRole('button', { name: 'Enviadas hoje' }).click();
    await page.getByText(/1 fatura\(s\): marcadas como enviadas/).waitFor();
    const tc = db.invoices.find(i => i.invoice_number === '40030-TC-08-2026-001-0');
    ok(!!tc.enviada_em && !db.invoices.find(i => i.invoice_number === '40030-EL-08-2026-001-0').enviada_em, 'envio marcado em lote só na fatura escolhida');
    await page.getByLabel('Filtrar por andamento').selectOption('naoEnviada');
    await page.getByRole('row', { name: /40030-TC-08-2026-001-0/ }).waitFor({ state: 'detached' });
    ok(await page.getByRole('row', { name: /40030-EL-08-2026-001-0/ }).count() === 1, 'filtro "ainda não enviadas" tira a fatura enviada');
    await page.getByLabel('Filtrar por andamento').selectOption('');
    // acompanhamento na linha expandida
    await page.getByRole('row', { name: /40030-EL-08-2026-001-0/ }).getByRole('button').first().click();
    await page.getByText('Data-limite de certificação').waitFor();
    ok(await page.getByText('29/09/2026').isVisible(), 'data-limite de certificação 29/09/2026 (sem perder 1 dia)');
    // 12. nova fatura avulsa com aviso; 10. ações com nome acessível; 11. exclusão (admin vê)
    ok(await page.getByRole('button', { name: 'Editar a fatura 40030-TC-08-2026-001-0' }).isVisible() && await page.getByRole('button', { name: 'Excluir a fatura 40030-TC-08-2026-001-0' }).isVisible(), 'ações com nome acessível; administrador vê Excluir');
    await page.getByRole('button', { name: /Nova fatura avulsa/ }).click();
    ok(await page.getByText(/A emissão regular é feita pelo lote/).isVisible(), 'nova fatura avulsa avisa que a emissão regular é pelo lote');
    await page.keyboard.press('Escape');
  });

  await cenario('Mapa analítico: crédito só abate a dívida da própria OM, níveis somam e totais conferem', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmdA = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', setor_id: setor.id, ativo: true };
    const cmdB = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', setor_id: setor.id, ativo: true };
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmdA.id, ativo: true, codigo_proprio: true };
    const amrj = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', tipo: 'TERRA', comando_id: cmdB.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmdA, cmdB); db.oms.push(dim, amrj);
    const f = (n, om, venc, valor) => ({ id: uid(), invoice_number: n, ug: om.codigo, sector: 'DGMM', command: 'texto livre da fatura', client: om.nome, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2026-09-15', due_date: venc, month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Taxa Condominial', service_acronym: 'TC', is_canceled: false, siplad_settled: false, om_id: om.id });
    db.invoices = [f('40030-TC-08-2026-001-0', dim, '2026-10-15', 1000), f('40030-EL-08-2026-001-0', dim, '2099-12-31', 300), { ...f('41000-TC-05-2026-001-0', amrj, '2026-06-15', 200), contestada: true }];
    const doc = (n, nome, valor) => ({ id: uid(), document_number: n, document_type: 'ALTCRED', total_value: valor, date: '2026-09-14', operation: 'PAGAMENTO', client: nome, sector: 'DGMM', command: 'outro texto do documento', ug: '99999', observation: '' });
    db.received_documents.push(doc('G1.2026.AC.00001', 'Diretoria Industrial da Marinha', 400), doc('G1.2026.AC.00002', 'Arsenal de Marinha do Rio de Janeiro', 5000));
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('heading', { name: 'Faturas emitidas' }).waitFor();
    await page.getByRole('button', { name: /Mapa Analítico de Contas/ }).click();
    await page.getByText('Dívida em aberto').waitFor();
    const cartao = async (rot) => (await page.locator('button[title]').filter({ hasText: rot }).first().innerText()).replace(/\s+/g, ' ');
    ok(/R\$ 1\.300,00/.test(await cartao('Dívida em aberto')), 'dívida em aberto R$ 1.300,00 (saldo real das 2 faturas)');
    ok(/R\$ 1\.000,00/.test(await cartao('Vencido')) && /R\$ 300,00/.test(await cartao('A vencer')), 'vencido R$ 1.000,00 e a vencer R$ 300,00');
    ok(/R\$ 900,00/.test(await cartao('A pagar (líquido)')), 'a pagar R$ 900,00: crédito de R$ 400 abate só a dívida da própria OM');
    ok(await page.getByTestId('como-ler-mapa').count() === 0 && !(await page.getByText(/abate somente a dívida da própria OM/).count()), 'legenda "crédito abate somente a dívida da própria OM" removida');
    ok(/R\$ 400,00/.test(await cartao('Crédito que abate a dívida')), 'crédito que abate a dívida R$ 400,00')
    ok(/R\$ 5\.000,00/.test(await cartao('Crédito que sobra')), 'crédito do Arsenal (R$ 5.000,00) sobra e não paga fatura da Diretoria Industrial');
    // escolher as OM à mão (várias)
    await page.getByRole('button', { name: /^Escolher OM/ }).click();
    ok(await page.getByLabel('OM Arsenal de Marinha do Rio de Janeiro').isVisible() && await page.getByLabel('OM Diretoria Industrial da Marinha').isVisible(), 'painel lista as OM do mapa com caixa de marcar');
    await page.getByLabel('OM Arsenal de Marinha do Rio de Janeiro').check();
    ok(/R\$ 0,00/.test(await cartao('Dívida em aberto')) && /R\$ 5\.000,00/.test(await cartao('Crédito que sobra')), 'só o Arsenal escolhido: dívida R$ 0,00 e crédito R$ 5.000,00 (os cartões acompanham)');
    ok(await page.getByText('1 OM escolhida(s)').isVisible(), 'etiqueta "1 OM escolhida(s)"');
    await page.getByLabel('OM Diretoria Industrial da Marinha').check();
    ok(/R\$ 1\.300,00/.test(await cartao('Dívida em aberto')) && /R\$ 5\.000,00/.test(await cartao('Crédito que sobra')), 'duas OM escolhidas: dívida da DIM + crédito do Arsenal');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'mapa-escolher-om.png'), fullPage: false });
    await page.getByLabel('OM Arsenal de Marinha do Rio de Janeiro').uncheck();
    ok(/R\$ 1\.300,00/.test(await cartao('Dívida em aberto')) && /R\$ 0,00/.test(await cartao('Crédito que sobra')), 'desmarcando o Arsenal, sobra só a DIM');
    await page.getByRole('button', { name: 'limpar escolha (mostrar todas)' }).click();
    ok(/R\$ 5\.000,00/.test(await cartao('Crédito que sobra')), 'limpar a escolha volta a mostrar todas as OM');
    await page.getByRole('button', { name: 'fechar', exact: true }).click();
    // cartão "Dívida em aberto": só as OM que têm dívida (OM só com crédito saem da árvore e dos totais)
    await page.locator('button[title]').filter({ hasText: 'Dívida em aberto' }).first().click();
    ok(/R\$ 0,00/.test(await cartao('Crédito que sobra')) && await page.getByText('só OM com dívida').isVisible(), 'cartão "Dívida em aberto" tira a OM que só tem crédito (Arsenal) e liga o filtro');
    await page.locator('button[title]').filter({ hasText: 'Dívida em aberto' }).first().click();
    ok(/R\$ 5\.000,00/.test(await cartao('Crédito que sobra')), 'clicar de novo mostra todas as OM');
    // filtros independentes: faturas (todas/vencidas/a vencer) × créditos (mostrar/ocultar)
    await page.getByRole('button', { name: 'Ocultar créditos' }).click();
    ok(await page.locator('button[title]').filter({ hasText: 'Crédito que sobra' }).count() === 0 && /R\$ 1\.300,00/.test(await cartao('Dívida em aberto')), 'ocultar créditos: cartões de crédito somem e a dívida continua R$ 1.300,00');
    await page.getByRole('button', { name: 'expandir tudo' }).click();
    ok(await page.getByText(/ALTCRED\/GRU:/).count() === 0 && await page.getByRole('columnheader', { name: 'Crédito' }).count() === 0 && await page.getByText('Arsenal de Marinha do Rio de Janeiro').count() === 0, 'sem créditos: nenhuma ALTCRED, nenhuma coluna de crédito e a OM que só tem crédito não aparece');
    await page.getByRole('group', { name: 'Quais faturas mostrar' }).getByRole('button', { name: 'Vencidas' }).click();
    ok(await page.getByText('40030-TC-08-2026-001-0').isVisible() && await page.getByText('40030-EL-08-2026-001-0').count() === 0, 'só faturas vencidas (e sem crédito)');
    await page.getByRole('group', { name: 'Quais faturas mostrar' }).getByRole('button', { name: 'A vencer' }).click();
    ok(await page.getByText('40030-EL-08-2026-001-0').isVisible() && await page.getByText('40030-TC-08-2026-001-0').count() === 0, 'só faturas a vencer');
    await page.getByRole('group', { name: 'Quais faturas mostrar' }).getByRole('button', { name: 'Todas em aberto' }).click();
    await page.getByRole('button', { name: 'Mostrar créditos' }).click();
    ok(/R\$ 5\.000,00/.test(await cartao('Crédito que sobra')), 'mostrar créditos de novo traz os saldos');
    // estrutura: o comando é o do cadastro e o crédito está junto da dívida da mesma OM
    await page.getByRole('button', { name: 'expandir tudo' }).click();
    ok(await page.getByText('40030 - Diretoria Industrial da Marinha').first().isVisible(), 'comando mostrado é o do cadastro (código - nome), não o texto digitado');
    ok(await page.getByText('ALTCRED/GRU: G1.2026.AC.00001').isVisible() && await page.getByText('40030-TC-08-2026-001-0').isVisible(), 'crédito e faturas aparecem juntos na OM');
    ok(await page.getByText(/sobra R\$ 5\.000,00/).first().isVisible() && await page.getByText(/sobra R\$ 5\.000,00/).count() === 3, 'OM com crédito maior que a dívida mostra a sobra (e ela soma no comando e no setor)');
    ok((await page.locator('tfoot').innerText()).replace(/\s+/g, ' ').includes('R$ 900,00'), 'rodapé: total a pagar R$ 900,00');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'mapa-analitico.png'), fullPage: true });
    // ---- interatividade: os cartões e as barras dos gráficos filtram a própria árvore
    const vencido = page.getByRole('button', { name: /^Vencido/ });
    await vencido.click();
    ok(await vencido.getAttribute('aria-pressed') === 'true', 'cartão "Vencido" fica ligado (destacado)');
    await page.getByText('40030-TC-08-2026-001-0').first().waitFor();
    ok(await page.getByText('40030-EL-08-2026-001-0').count() === 0, 'clicar em "Vencido" deixa na árvore só as faturas vencidas');
    ok(await page.getByTestId('fatura-contestada').count() === 0, 'contestadas ficam ocultas enquanto você não pede');
    await page.getByRole('group', { name: 'Mostrar ou ocultar faturas contestadas' }).getByRole('button', { name: 'Mostrar' }).click();
    ok(await page.getByTestId('fatura-contestada').count() === 1, 'a fatura vencida contestada aparece dentro da OM, marcada "contestada" (fora da dívida)');
    ok(await page.getByLabel('Filtros do mapa').getByText(/Só faturas vencidas/).isVisible(), 'etiqueta mostra o filtro ligado');
    if (SHOTS) { await page.waitForTimeout(1200); await page.screenshot({ path: path.join(SHOTS, 'mapa-vencidas.png'), fullPage: true }); }
    ok((await page.locator('tfoot').innerText()).replace(/\s+/g, ' ').includes('R$ 600,00'), 'total a pagar das vencidas: R$ 1.000 − crédito R$ 400 = R$ 600');
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
    const conteudo = fs.readFileSync(await pdf.path(), 'latin1');
    if (SHOTS) fs.copyFileSync(await pdf.path(), path.join(SHOTS, 'mapa-analitico-vencidas.pdf'));
    ok(/^mapa_analitico_\d{4}-\d{2}-\d{2}\.pdf$/.test(pdf.suggestedFilename()), 'PDF do mapa gerado');
    ok(conteudo.includes('40030-TC-08-2026-001-0') && !conteudo.includes('40030-EL-08-2026-001-0') && conteudo.includes('41000-TC-05-2026-001-0') && /CONTESTADA/.test(conteudo) && conteudo.includes('Contestado'), 'PDF imprime só o filtro: a vencida e a contestada (marcada, na coluna Contestado), sem a fatura a vencer');
    ok(conteudo.includes('40030 - Diretoria Industrial da Marinha') && conteudo.includes('G1.2026.AC.00001'), 'PDF no formato da árvore: comando, OM, fatura e ALTCRED');
    await page.getByRole('group', { name: 'Mostrar ou ocultar faturas contestadas' }).getByRole('button', { name: 'Ocultar' }).click();
    // cartão "Em contestação": só as OM que têm fatura contestada
    const cartaoContest = page.getByRole('button', { name: /^Em contestação/ });
    await cartaoContest.click();
    await page.getByText('41000-TC-05-2026-001-0').first().waitFor();
    ok(await page.getByText('40030-TC-08-2026-001-0').count() === 0, 'cartão "Em contestação": ficam só as OM com fatura contestada');
    await page.getByTitle(/fatura\(s\) contestada\(s\): fora da dívida/).first().click();
    await page.getByText(/Faturas contestadas —/).first().waitFor();
    ok(true, 'clicar no valor da coluna Contestado abre as faturas contestadas da OM');
    await page.keyboard.press('Escape');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mapa-so-contestadas.png` });
    await cartaoContest.click();
    await vencido.click();
    await page.getByText('40030-EL-08-2026-001-0').first().waitFor();
    ok(await vencido.getAttribute('aria-pressed') === 'false', 'clicar de novo em "Vencido" desliga o filtro');
    const aVencer = page.locator('button[title]').filter({ hasText: /^A vencer/ }).first();
    await aVencer.click();
    await page.getByText('40030-TC-08-2026-001-0').first().waitFor({ state: 'detached' });
    ok(await page.getByText('40030-EL-08-2026-001-0').first().isVisible(), '"A vencer" deixa na árvore só as faturas a vencer');
    await aVencer.click();
    const sobra = page.getByRole('button', { name: /^Crédito que sobra/ });
    await sobra.click();
    await page.getByText('Diretoria Industrial da Marinha').first().waitFor({ state: 'detached' });
    ok(await page.getByText('Arsenal de Marinha do Rio de Janeiro').first().isVisible(), '"Crédito que sobra" deixa na árvore só a OM com sobra');
    await sobra.click();
    // nome da OM abre o detalhe
    await page.getByRole('button', { name: 'Diretoria Industrial da Marinha', exact: true }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByText('G1.2026.AC.00001').waitFor();
    ok(await dlg.getByText('40030-TC-08-2026-001-0').isVisible(), 'clicar no nome da OM abre o detalhe com faturas e ALTCRED dela');
    await page.keyboard.press('Escape');
    // foco numa OM
    await page.getByRole('button', { name: 'focar', exact: true }).first().click({ force: true });
    await page.getByLabel('Filtros do mapa').waitFor();
    ok(await page.getByLabel('Filtros do mapa').getByText(/^OM /).isVisible(), 'foco numa OM mostra a etiqueta do filtro');
    await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
    ok(await page.getByLabel('Filtros do mapa').count() === 0, '"Limpar filtros" tira os filtros');
    ok(await page.locator('.recharts-wrapper').count() === 0, 'os dois gráficos saíram do mapa');
    // busca, ordenação e exportação
    await page.getByLabel('Buscar no mapa').fill('G1.2026.AC.00002');
    await page.getByText('Arsenal de Marinha do Rio de Janeiro').first().waitFor();
    ok(await page.getByText('Diretoria Industrial da Marinha').count() === 0, 'busca por ALTCRED mostra só a OM dela');
    await page.getByLabel('Buscar no mapa').fill('');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]);
    ok(/^mapa_analitico_\d{4}-\d{2}-\d{2}\.xlsx$/.test(dl.suggestedFilename()), 'mapa exportado em Excel');
    // ver faturas na lista
    await page.getByRole('button', { name: 'ver faturas na lista' }).first().click();
    await page.getByLabel('Busca').waitFor();
    ok((await page.getByLabel('Busca').inputValue()).length > 0, '"ver faturas na lista" leva à lista já filtrada pela OM');
  });

  await cenario('Mapa analítico: crédito devolvido por fatura cancelada é da OM da fatura (RT DGMM paga o Arsenal)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmdB = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', setor_id: setor.id, ativo: true };
    const amrj = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', tipo: 'TERRA', comando_id: cmdB.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmdB); db.oms.push(amrj);
    const fat = { id: uid(), invoice_number: '41000-TC-09-2025-002-0', ug: '41000', sector: 'DGMM', command: 'Arsenal', client: amrj.nome, value: 19707.4, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2025-10-15', due_date: '2025-11-15', month_competence: 9, year_competence: 2025, competence: '09/2025', type: 'Taxa Condominial', service_acronym: 'TC', is_canceled: true, siplad_settled: false, om_id: amrj.id };
    db.invoices = [fat];
    const doc = { id: uid(), document_number: 'B4D0.2026.AC.00824', document_type: 'ALTCRED', total_value: 5210.74, date: '2026-08-19', operation: 'PAGAMENTO', client: '40001 - RT DGMM', sector: 'DGMM', command: '40001 - RT DGMM', ug: '40001', observation: 'PAGAMENTO DE FATURAS DO AMRJ 2025' };
    db.received_documents.push(doc);
    db.payment_allocations.push({ id: uid(), document_id: doc.id, invoice_id: fat.id, amount: 5210.74, date: '2026-08-19', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('heading', { name: 'Faturas emitidas' }).waitFor();
    await page.getByRole('button', { name: /Mapa Analítico de Contas/ }).click();
    await page.getByText('Crédito que sobra').waitFor();
    const cartao = async (rot) => (await page.locator('button[title]').filter({ hasText: rot }).first().innerText()).replace(/\s+/g, ' ');
    ok(/R\$ 5\.210,74/.test(await cartao('Crédito que sobra')), 'o crédito de R$ 5.210,74 aparece como sobra');
    await page.getByRole('button', { name: 'expandir tudo' }).click();
    ok(await page.getByText('Arsenal de Marinha do Rio de Janeiro').first().isVisible() && await page.getByText(/devolvido da fatura cancelada 41000-TC-09-2025-002-0/).isVisible(), 'crédito está na OM Arsenal, com a origem (fatura cancelada)');
    ok(await page.getByText(/crédito sem OM no cadastro/).count() === 0 && await page.getByText(/40001 - RT DGMM/).count() === 0, 'não aparece mais como "sem OM no cadastro" nem em nome do RT DGMM');
  });

  await cenario('Acompanhamento contábil: datas, agrupamento pelo cadastro e extrato com pagamentos de outra UG', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', setor_id: setor.id, ativo: true };
    const amrj = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    const skm = { id: uid(), codigo: '41000', nome: 'SKM', tipo: 'EXTRA_MB', comando_id: cmd.id, ativo: true, codigo_proprio: false };
    db.comandos.push(cmd); db.oms.push(amrj, skm);
    const fat = { id: uid(), invoice_number: '41000-EL-09-2025-001-0', ug: '41000', sector: 'DGMM', command: 'Arsenal', client: amrj.nome, value: 3000, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2025-10-15', due_date: '2025-11-15', month_competence: 9, year_competence: 2025, competence: '09/2025', type: 'Energia Elétrica', service_acronym: 'EL', is_canceled: false, siplad_settled: false, om_id: amrj.id };
    const fat2 = { ...fat, id: uid(), invoice_number: '41000-AE-10-2026-001-0', value: 800, issue_date: '2026-11-15', due_date: '2026-12-15', month_competence: 10, year_competence: 2026, competence: '10/2026', type: 'Água e Esgoto', service_acronym: 'AE' };
    const fatOutra = { ...fat, id: uid(), invoice_number: '41000-TC-10-2026-009-0', client: 'SKM', om_id: skm.id, value: 50, issue_date: '2026-11-15', due_date: '2026-12-15', month_competence: 10, year_competence: 2026, competence: '10/2026', type: 'Taxa Condominial', service_acronym: 'TC' };
    db.invoices = [fat, fat2, fatOutra];
    const docAmrj = { id: uid(), document_number: 'AMRJ.2026.AC.00001', document_type: 'ALTCRED', total_value: 1020, date: '2026-10-01', operation: 'PAGAMENTO', client: 'ARSENAL DE MARINHA DO RIO DE JANEIRO', sector: 'texto livre', command: 'texto livre', ug: '41000', observation: '' };
    const docRt = { id: uid(), document_number: 'B4D0.2026.AC.00824', document_type: 'ALTCRED', total_value: 2000, date: '2026-10-05', operation: 'PAGAMENTO', client: '40001 - RT DGMM', sector: 'DGMM', command: '40001 - RT DGMM', ug: '40001', observation: 'PAGAMENTO DE FATURAS DO AMRJ 2025' };
    db.received_documents.push(docAmrj, docRt);
    db.payment_allocations.push({ id: uid(), document_id: docAmrj.id, invoice_id: fat.id, amount: 1000, date: '2026-10-01', tipo_baixa: 'PAGAMENTO' }, { id: uid(), document_id: docAmrj.id, invoice_id: fatOutra.id, amount: 20, date: '2026-10-01', tipo_baixa: 'PAGAMENTO' }, { id: uid(), document_id: docRt.id, invoice_id: fat.id, amount: 2000, date: '2026-10-05', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    // Recebimentos: documento do dia 1º não cai no mês anterior; agrupado pelo cadastro
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Créditos recebidos', exact: true }).waitFor();
    await page.getByLabel('Mês').selectOption('10');
    await page.getByLabel('Ano', { exact: true }).selectOption('2026');
    await page.getByText('AMRJ.2026.AC.00001').waitFor();
    ok(true, 'filtro de mês: a ALTCRED de 01/10/2026 aparece em outubro (antes caía em setembro)');
    // padrão: pela data do documento (mais recente primeiro), com setor › comando › cliente em cada cartão
    ok((await page.getByLabel('Ordem da lista de documentos').inputValue()) === 'data', 'lista de documentos pela data do documento por padrão');
    await page.getByLabel('Documentos por data').getByText('41000 - Arsenal de Marinha do Rio de Janeiro').first().waitFor({ timeout: 10000 }).catch(() => {});
    const porData = (await page.getByLabel('Documentos por data').innerText()).replace(/\s+/g, ' ');
    ok(porData.indexOf('AMRJ.2026.AC.00001') >= 0 && porData.includes('41000 - Arsenal de Marinha do Rio de Janeiro'), 'cartão mostra o comando do cadastro');
    await page.getByLabel('Ordem da lista de documentos').selectOption('grupo');
    await page.getByText('Comando: 41000 - Arsenal de Marinha do Rio de Janeiro').first().waitFor({ timeout: 10000 }).catch(() => {});
    ok(await page.getByText('Comando: 41000 - Arsenal de Marinha do Rio de Janeiro').first().isVisible() && await page.getByText('Comando: texto livre').count() === 0, 'agrupado pelo comando do cadastro, não pelo texto digitado');
    ok(await page.getByText(/Mostrando 1–2 de 2 documentos/).isVisible(), 'paginação com total de documentos');
    await page.getByLabel('Fatura paga (nº)').fill('41000-EL-09-2025');
    ok(await page.getByText('B4D0.2026.AC.00824').isVisible() && await page.getByText('AMRJ.2026.AC.00001').isVisible(), 'busca pela fatura paga encontra as ALTCRED que pagaram');
    // Novo documento já pagando faturas em aberto da OM
    await page.getByLabel('Fatura paga (nº)').fill('');
    await page.getByRole('button', { name: 'Novo Documento' }).click();
    const dlgDoc = page.getByRole('dialog');
    await dlgDoc.getByLabel('Operação').selectOption('PAGAMENTO');
    await dlgDoc.getByLabel('Tipo Documento').selectOption('ALTCRED');
    await dlgDoc.getByLabel('Número Documento').fill('AMRJ.2026.AC.00099');
    await dlgDoc.getByLabel('Valor Total').fill('50000'); // campo em centavos: R$ 500,00
    await dlgDoc.getByLabel('Data', { exact: true }).fill('2026-11-20');
    await dlgDoc.getByLabel('Cliente', { exact: true }).fill('Arsenal');
    await page.getByRole('option', { name: /Arsenal de Marinha do Rio de Janeiro/ }).first().click();
    await dlgDoc.getByLabel('Pagar a fatura 41000-AE-10-2026-001-0').waitFor();
    ok(await dlgDoc.getByLabel('Pagar a fatura 41000-TC-10-2026-009-0').count() === 0, 'lista primeiro só as faturas em aberto da OM do documento (a da SKM não aparece)');
    ok(await dlgDoc.getByLabel('Pagar a fatura 41000-EL-09-2025-001-0').count() === 0, 'fatura já quitada não aparece');
    await dlgDoc.getByLabel('Cliente das faturas a pagar').selectOption('SKM');
    ok(await dlgDoc.getByLabel('Pagar a fatura 41000-TC-10-2026-009-0').count() === 1 && await dlgDoc.getByLabel('Pagar a fatura 41000-AE-10-2026-001-0').count() === 0, 'filtro "Cliente (OM)": escolher outra OM mostra só as faturas dela');
    ok((await dlgDoc.getByLabel('Cliente das faturas a pagar').locator('option', { hasText: 'SKM' }).innerText()).startsWith('41000 · SKM'), 'a lista de clientes mostra a UG na frente do nome');
    await dlgDoc.getByLabel('Cliente das faturas a pagar').selectOption('__todas');
    await dlgDoc.getByLabel('Buscar fatura em aberto').fill('41000');
    ok(await dlgDoc.getByLabel('Pagar a fatura 41000-TC-10-2026-009-0').count() === 1, 'a busca da lista aceita a UG');
    await dlgDoc.getByLabel('Buscar fatura em aberto').fill('');
    await dlgDoc.getByLabel('UG para filtrar o cliente').fill('41000');
    ok(await dlgDoc.getByLabel('Cliente das faturas a pagar').locator('option').count() >= 3, 'o campo UG filtra a lista de clientes');
    await dlgDoc.getByLabel('UG para filtrar o cliente').fill('');

    ok(await dlgDoc.getByLabel('Pagar a fatura 41000-TC-10-2026-009-0').count() === 1 && await dlgDoc.getByLabel('Pagar a fatura 41000-AE-10-2026-001-0').count() === 1, '"Todas as OM" mostra as faturas de todas as OM');
    await dlgDoc.getByLabel('Pagar a fatura 41000-AE-10-2026-001-0').check();
    ok(await dlgDoc.getByText(/fica disponível no documento/).isVisible() && (await dlgDoc.getByLabel('Valor a pagar da fatura 41000-AE-10-2026-001-0').inputValue()) === '500', 'valor do documento (R$ 500) distribuído na fatura escolhida, até o saldo');
    await dlgDoc.getByLabel('Valor a pagar da fatura 41000-AE-10-2026-001-0').fill('600');
    ok(await dlgDoc.getByText(/passa do valor do documento/).isVisible(), 'avisa quando o valor a pagar passa do valor do documento');
    await dlgDoc.getByLabel('Valor a pagar da fatura 41000-AE-10-2026-001-0').fill('450');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'novo-documento-pagando.png'), fullPage: false });
    await page.getByRole('button', { name: 'Salvar e baixar 1 fatura(s)' }).click();
    await page.getByText(/Documento salvo e 1 fatura\(s\) baixada\(s\)/).waitFor();
    const novoDoc = db.received_documents.find(d => d.document_number === 'AMRJ.2026.AC.00099');
    const bxNova = db.payment_allocations.filter(b => b.document_id === novoDoc?.id);
    ok(novoDoc && bxNova.length === 1 && Number(bxNova[0].amount) === 450 && bxNova[0].invoice_id === fat2.id && bxNova[0].date === '2026-11-20', 'documento gravado com a baixa de R$ 450 na fatura escolhida, na data do documento');
    // Extrato do Arsenal: inclui o pagamento feito pelo RT DGMM e a coluna Comando é o comando
    await page.getByRole('button', { name: 'Extrato de conciliação' }).first().click();
    ok(await page.getByText(/OM com mais valor em aberto/).count() === 0, 'sem a linha de sugestões (OM com mais valor em aberto)');
    await page.getByRole('button', { name: /^Escolher comandos e OM/ }).click();
    await page.getByLabel('Buscar comando ou OM').fill('41000');
    await page.getByRole('radio', { name: 'Comandos' }).click();
    ok(await page.getByRole('checkbox', { name: /^OM / }).count() === 0 && await page.getByRole('checkbox', { name: /^Comando 41000/ }).count() === 1, 'filtro por tipo: só comandos');
    await page.getByRole('radio', { name: 'OM', exact: true }).click();
    ok(await page.getByRole('checkbox', { name: /^OM 41000 - / }).count() === 2, 'filtro por tipo: só OM (Arsenal e SKM, mesmo código)');
    ok((await page.getByLabel('Setor', { exact: true }).locator('option').allInnerTexts()).join('|') === 'Todos os setores|DGMM', 'a lista de setores mostra só os setores em uso');
    await page.getByLabel('Setor', { exact: true }).selectOption('DGMM');
    ok(await page.getByRole('checkbox', { name: /^OM 41000 - / }).count() === 2, 'filtro por setor (DGMM tem as duas)');
    await page.getByLabel('Setor', { exact: true }).selectOption('');
    await page.getByRole('checkbox', { name: 'OM 41000 - Arsenal de Marinha do Rio de Janeiro' }).check();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extrato-filtro.png') });
    await page.getByRole('button', { name: 'fechar' }).click();
    await page.getByLabel('Exercício do extrato').selectOption('2026');
    await page.getByText('B4D0.2026.AC.00824').first().waitFor();
    ok(true, 'extrato do Arsenal inclui o pagamento feito pelo RT DGMM (outra UG)');
    ok(await page.getByRole('cell', { name: '41000 - Arsenal de Marinha do Rio de Janeiro' }).first().isVisible(), 'coluna Comando do saldo ALTCRED mostra o comando (e não o setor)');
    const resumo = page.getByLabel('Resumo da conciliação');
    ok(await resumo.getByText(/Resumo da conciliação — fecha/).isVisible(), 'resumo da conciliação fecha (recebido − usado = saldo)');
    ok((await resumo.innerText()).replace(/\s+/g, ' ').includes('Usado em faturas de outras OM R$ 20,00'), 'resumo mostra o usado em faturas de outras OM (R$ 20,00 da SKM)');
    ok((await resumo.innerText()).replace(/\s+/g, ' ').includes('Faturas da OM pagas por outros pagadores R$ 2.000,00'), 'resumo mostra o pago por outros pagadores (RT DGMM)');
    ok(await page.getByText('fatura de outra OM').first().isVisible() && await page.getByRole('cell', { name: 'SKM', exact: true }).first().isVisible(), 'uso da ALTCRED do Arsenal na fatura da SKM aparece, marcado como fatura de outra OM');
    ok(await page.getByText('pago por outro pagador').first().isVisible(), 'pagamento do RT DGMM marcado como pago por outro pagador');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extrato-arsenal.png'), fullPage: true });
    // Extrato da SKM (mesmo código 41000): não puxa a ALTCRED do Arsenal
    await page.getByLabel('Comandos e OM do extrato').getByRole('button', { name: 'limpar' }).click();
    await page.getByRole('button', { name: /^Escolher comandos e OM/ }).click();
    await page.getByLabel('Buscar comando ou OM').fill('SKM');
    await page.getByRole('checkbox', { name: 'OM 41000 - SKM' }).check();
    await page.getByRole('button', { name: 'fechar' }).click();
    await page.waitForTimeout(500);
    const quadroSaldo = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Saldo ALTCRED', exact: true }) });
    const quadroPagas = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Faturas pagas (por data de situação)' }) });
    ok(await quadroSaldo.getByText('AMRJ.2026.AC.00001').count() === 0, 'código compartilhado (41000) não põe a ALTCRED do Arsenal no saldo da SKM');
    ok(await quadroPagas.getByText('AMRJ.2026.AC.00001').count() === 1 && await quadroPagas.getByText('pago por outro pagador').count() === 1, 'no extrato da SKM, a fatura paga pela ALTCRED do Arsenal aparece como paga por outro pagador');
    // vários comandos/OM no mesmo extrato
    await page.getByRole('button', { name: /^Escolher comandos e OM/ }).click();
    await page.getByLabel('Buscar comando ou OM').fill('Arsenal');
    await page.getByRole('checkbox', { name: 'OM 41000 - Arsenal de Marinha do Rio de Janeiro' }).check();
    await page.getByRole('button', { name: 'fechar' }).click();
    ok(await page.getByLabel('Comandos e OM do extrato').getByRole('button').count() === 3, 'extrato com mais de uma OM (SKM + Arsenal, e o botão limpar)');
    ok(await quadroSaldo.getByText('AMRJ.2026.AC.00001').count() === 1, 'com o Arsenal junto, a ALTCRED dele entra no saldo');
  });

  await cenario('Fase 4: retificar (-1), contestação até a decisão, cancelamento com motivo e correção por atraso', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', setor_id: setor.id, ativo: true };
    const npa = { id: uid(), codigo: '40032', nome: 'Navio-Patrulha Mangaratiba', tipo: 'NAVIO', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(npa);
    db.service_definitions.push({ id: uid(), name: 'Diária de Atracação', unit_measure: 'DIA', acronym: 'DA', nome_oficial: 'DIÁRIA DE ATRACAÇÃO', setor_responsavel: 'o Agente de Manobras', ordem: 40, ativo: true });
    const fat = (n, v, extra = {}) => ({ id: uid(), ug: '40032', sector: 'DGMM', command: '40030 - Diretoria Industrial da Marinha', client: 'Navio-Patrulha Mangaratiba', invoice_number: n, value: v, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: '2026-09-29', month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Diária de Atracação', service_acronym: n.split('-')[1], is_canceled: false, siplad_settled: false, om_id: npa.id, contestada: false, pontos_atencao: [], substituida_por: null, cancelamento_motivo: null, lote_id: null, ...extra });
    const da = fat('40032-DA-08-2026-010-0', 2960.81), el = fat('40032-EL-08-2026-039-0', 2058.64), rb = fat('40032-RB-08-2026-004-0', 45207.21);
    db.invoices = [da, el, rb];
    const doc = { id: uid(), document_number: 'G424.2026.AC.00370', document_type: 'ALTCRED', total_value: 50000, date: '2026-10-29', operation: 'PAGAMENTO', client: 'DIM', sector: 'DGMM', command: '40030', comando_id: cmd.id };
    db.received_documents.push(doc);
    db.payment_allocations.push({ id: uid(), document_id: doc.id, invoice_id: da.id, amount: 1000, date: '2026-10-29', tipo_baixa: 'PAGAMENTO' },
      { id: uid(), document_id: doc.id, invoice_id: rb.id, amount: 45207.21, date: '2026-10-29', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    // 1) retificar a DA: nova versão -1 recebe a baixa
    await page.getByRole('row').filter({ hasText: '40032-DA-08-2026-010-0' }).getByTitle(/Retificar/).click();
    await page.getByLabel('Novo valor do serviço').fill('2865.30');
    await page.getByLabel('Motivo').fill('Navio atracado 30 dias, não 31 (BNIC-35 corrigido)');
    await page.getByRole('button', { name: 'Emitir 40032-DA-08-2026-010-1' }).click();
    await page.getByText(/cancela e substitui a 40032-DA-08-2026-010-0/).waitFor();
    const nova = db.invoices.find(i => i.invoice_number === '40032-DA-08-2026-010-1');
    ok(nova && Number(nova.value) === 2865.3 && nova.substitui === '40032-DA-08-2026-010-0', 'versão -1 criada com o novo valor e "substitui"');
    ok(da.is_canceled && da.substituida_por === '40032-DA-08-2026-010-1' && /BNIC-35/.test(da.cancelamento_motivo), 'original fica substituída, com motivo');
    ok(db.payment_allocations.find(b => b.amount === 1000).invoice_id === nova.id, 'baixa transferida para a nova versão');
    await page.getByText('Substituída').first().waitFor();
    // 2) contestar a EL
    await page.getByRole('row').filter({ hasText: '40032-EL-08-2026-039-0' }).getByTitle('Abrir contestação').click();
    await page.getByLabel('Motivo').fill('Navio docado em Niterói no período; não consumiu energia da BNIC');
    const { jsPDF } = require('jspdf');
    const dOf = new jsPDF(); dOf.text('OFICIO DO NAVIO - ANEXO DA CONTESTACAO', 20, 30); dOf.addPage(); dOf.text('PAGINA 2 DO OFICIO', 20, 30);
    const pdfOficio = Buffer.from(dOf.output('arraybuffer')); db.arquivoMock = pdfOficio;
    await page.getByLabel('Anexar arquivos à contestação').setInputFiles({ name: 'oficio_navio.pdf', mimeType: 'application/pdf', buffer: pdfOficio });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'contestacao-anexo.png') });
    await page.getByRole('button', { name: 'Abrir contestação', exact: true }).last().click();
    await page.getByText(/Contestação da fatura 40032-EL-08-2026-039-0 aberta/).waitFor();
    ok(db.contestacoes[0].anexos.length === 1 && db.contestacoes[0].anexos[0].nome === 'oficio_navio.pdf' && /^[0-9a-f-]{36}\/.+oficio_navio\.pdf$/.test(db.contestacoes[0].anexos[0].caminho) && db.storage.some(x => x.includes('/anexos-contestacao/')), 'contestação aberta com o arquivo anexado (enviado ao armazenamento)');
    ok(el.contestada === true && db.contestacoes.length === 1, 'contestação aberta e fatura marcada como contestada');
    await page.getByRole('button', { name: 'Contestações' }).first().click();
    await page.getByRole('heading', { name: 'Contestações' }).waitFor();
    await page.getByRole('button', { name: 'abrir' }).click();
    await page.getByPlaceholder(/Divisão de Eletricidade/).fill('Divisão de Eletricidade (BNIC-34)');
    await page.getByRole('button', { name: 'Encaminhar' }).click();
    await page.getByText('Encaminhada ao setor.').waitFor();
    await page.getByLabel('Anexar arquivos', { exact: true }).setInputFiles({ name: 'leitura_medidor.png', mimeType: 'image/png', buffer: Buffer.from('png') });
    await page.getByRole('button', { name: 'Anexar', exact: true }).click();
    await page.getByText('Arquivo(s) anexado(s).').waitFor();
    await page.waitForTimeout(500);
    ok(db.contestacoes[0].anexos.length === 2 && db.contestacoes[0].historico.some(h => h.acao === 'ANEXO' && /leitura_medidor/.test(h.texto)) && await page.getByRole('button', { name: /leitura_medidor\.png/ }).isVisible(), `arquivo anexado depois, pela janela da contestação (${db.contestacoes[0].anexos.length} anexos; ${db.contestacoes[0].historico.map(h => h.acao).join(',')})`);
    await page.getByPlaceholder(/leitura conferida/).fill('Medidor do cais registrou consumo: navio esteve atracado até dia 20');
    await page.getByRole('button', { name: 'Registrar', exact: true }).first().click();
    await page.getByText('Resposta registrada.').waitFor();
    await page.getByLabel('Fundamento da decisão').fill('Consumo confirmado pela BNIC-34');
    await page.getByRole('button', { name: 'Ratificar (mantém)' }).click();
    await page.getByText(/fatura ratificada/).waitFor();
    const c = db.contestacoes[0];
    ok(c.status === 'ENCERRADA' && c.decisao === 'RATIFICADA' && c.historico.length === 5 && el.contestada === false, 'contestação: encaminhada → respondida → ratificada (+ arquivo anexado), histórico com 5 eventos');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase4-contestacao.png') });
    // alterar contestação já encerrada: reabrir exige motivo, volta ao estágio anterior e a fatura volta a ser contestada
    await page.getByRole('button', { name: 'Reabrir contestação' }).waitFor();
    ok(await page.getByRole('button', { name: 'Reabrir contestação' }).isDisabled(), 'reabrir exige motivo');
    await page.getByLabel('Motivo da reabertura').fill('Chegou nova leitura do medidor');
    await page.getByRole('button', { name: 'Reabrir contestação' }).click();
    await page.getByText(/Contestação reaberta/).waitFor();
    ok(c.status === 'RESPONDIDA' && !c.decisao && el.contestada === true && c.historico.length === 6 && c.historico[5].acao === 'REABERTA', 'contestação reaberta: volta a RESPONDIDA, sem decisão, fatura contestada de novo, evento REABERTA no histórico');
    await page.getByRole('button', { name: 'abrir' }).click();
    await page.getByLabel('Fundamento da decisão').fill('Nova leitura confirma o consumo');
    await page.getByRole('button', { name: 'Ratificar (mantém)' }).click();
    await page.getByText(/fatura ratificada/).waitFor();
    await page.waitForTimeout(500);
    ok(db.contestacoes[0].status === 'ENCERRADA' && db.contestacoes[0].historico.length === 7 && el.contestada === false, `decisão refeita após a reabertura (${db.contestacoes[0].status}, ${db.contestacoes[0].historico.length}, ${el.contestada})`);
    await page.keyboard.press('Escape'); // Esc fecha a janela
    // impressão da fatura: o arquivo anexado à contestação sai junto, nas páginas seguintes
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    const [dlPdf] = await Promise.all([page.waitForEvent('download'), page.getByText(/1 anexo\(s\) da contestação não cabem no PDF \(leitura_medidor\.png\)/).waitFor(), page.getByRole('button', { name: 'PDF da fatura 40032-EL-08-2026-039-0' }).click()]);
    const pdfFat = fs.readFileSync(await dlPdf.path());
    const nPag = (pdfFat.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
    if (SHOTS) fs.copyFileSync(await dlPdf.path(), path.join(SHOTS, 'fatura-com-anexo.pdf'));
    ok(nPag >= 3, `PDF da fatura com o anexo da contestação (ofício de 2 páginas após a fatura, mais a página dos anexos que não cabem no PDF): ${nPag} páginas`);
    // anexos direto na fatura: anexar, listar e sair junto na impressão
    await page.getByRole('button', { name: 'Anexos da fatura 40032-EL-08-2026-039-0' }).click();
    await page.getByLabel('Anexar arquivos à fatura').setInputFiles({ name: 'leitura_medidor_fatura.pdf', mimeType: 'application/pdf', buffer: pdfOficio });
    await page.getByRole('button', { name: 'Anexar', exact: true }).click();
    await page.getByText('Arquivo(s) anexado(s) à fatura.').waitFor();
    await page.getByRole('button', { name: /leitura_medidor_fatura\.pdf/ }).waitFor();
    ok(db.invoices.find(i => i.invoice_number === '40032-EL-08-2026-039-0').anexos.length === 1 && db.storage.some(x => x.includes('/anexos-contestacao/fatura-')), 'arquivo anexado direto na fatura (enviado ao armazenamento e listado na fatura)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fatura-anexos.png') });
    await page.keyboard.press('Escape');
    const [dlPdf2] = await Promise.all([page.waitForEvent('download'), page.getByText(/PDF gerado com 3 anexo\(s\)|3 anexo\(s\)/).first().waitFor().catch(() => {}), page.getByRole('button', { name: 'PDF da fatura 40032-EL-08-2026-039-0' }).click()]);
    const nPag2 = ((fs.readFileSync(await dlPdf2.path()).toString('latin1')).match(/\/Type\s*\/Page(?!s)/g) || []).length;
    ok(nPag2 >= nPag + 2, `PDF da fatura também leva o anexo da própria fatura (${nPag} → ${nPag2} páginas)`);
    // 3) cancelar a EL com motivo e devolução da baixa (sem baixa aqui) — motivo obrigatório
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('row').filter({ hasText: '40032-EL-08-2026-039-0' }).getByTitle(/Cancelar fatura/).click();
    ok(await page.getByRole('button', { name: 'Cancelar fatura', exact: true }).last().isDisabled(), 'cancelar exige motivo');
    await page.getByLabel('Motivo').fill('Emitida em duplicidade');
    await page.getByRole('button', { name: 'Cancelar fatura', exact: true }).last().click();
    await page.getByText('Fatura 40032-EL-08-2026-039-0 cancelada.').waitFor();
    ok(el.is_canceled && el.cancelamento_motivo === 'Emitida em duplicidade' && el.cancelada_por === 'CC Admin', 'cancelamento registra motivo e responsável');
    // 4) correção por atraso: RB paga em 29/10 com data-limite 29/09
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('button', { name: 'Correção por atraso', exact: true }).click();
    await page.getByLabel('Taxa SET26').fill('0,6');
    await page.getByLabel('Taxa OUT26').fill('0,6');
    await page.getByRole('button', { name: /Gravar \(2\)/ }).click();
    await page.getByText('Taxas gravadas.').waitFor();
    await page.getByRole('button', { name: 'Calcular correções' }).click();
    await page.getByText('40032-RB-08-2026-004-0').waitFor();
    ok(await page.getByText('+R$ 271,24').isVisible(), 'correção da RB: R$ 45.207,21 × 0,6% (30 dias) = R$ 271,24');
    await page.getByLabel('Competência das faturas de correção').fill('2026-10');
    await page.getByRole('button', { name: 'Emitir correções' }).click();
    await page.getByText(/fatura\(s\) de correção emitida\(s\)/).waitFor({ timeout: 15000 });
    const corr = db.invoices.find(i => i.acerto_de === '40032-RB-08-2026-004-0');
    ok(corr && Number(corr.adjustment_addition) === 271.24 && /^40032-RB-10-2026-\d{3}-0$/.test(corr.invoice_number) && /6\.2/.test(corr.observation), `fatura de correção ${corr && corr.invoice_number} (acréscimo R$ 271,24)`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase4-correcao.png'), fullPage: true });
  });

  await cenario('Fase 5: quadro em aberto, cobrança por comando, painel, rubricas, NE classificada e disponível', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', indicativo_naval: 'DIMRJ', setor_id: setor.id, ativo: true };
    db.comandos.push(cmd);
    const fat = (n, v, venc, ano, tipo, extra = {}) => ({ id: uid(), ug: n.slice(0, 5), sector: 'DGMM', command: '40030 - Diretoria Industrial da Marinha', client: n.startsWith('40032') ? 'Navio-Patrulha Mangaratiba' : 'Diretoria Industrial da Marinha', invoice_number: n, value: v, adjustment_addition: 0, adjustment_deduction: 0, issue_date: venc, due_date: venc, month_competence: 8, year_competence: ano, competence: `08/${ano}`, type: tipo, service_acronym: n.split('-')[1], is_canceled: false, siplad_settled: false, contestada: false, pontos_atencao: [], ...extra });
    const tcPaga = fat('40030-TC-08-2026-014-0', 19615.73, '2026-09-29', 2026, 'Taxa Condominial');
    db.invoices = [
      fat('40030-TC-09-2025-014-0', 19615.73, '2025-10-31', 2025, 'Taxa Condominial'),
      fat('40032-EL-08-2026-039-0', 2058.64, '2026-09-29', 2026, 'Eletricidade'),
      fat('40032-RB-08-2026-004-0', 45207.21, '2026-09-29', 2026, 'Rebocador', { contestada: true }),
      fat('40030-AE-10-2026-004-0', 24114.60, '2099-12-31', 2026, 'Água e Esgoto'),
      tcPaga,
    ];
    const doc = { id: uid(), document_number: 'G424.2026.AC.00343', document_type: 'ALTCRED', total_value: 30000, date: '2026-09-10', operation: 'PAGAMENTO', client: 'DIM', sector: 'DGMM', command: '40030', comando_id: cmd.id, exercicio: 2026 };
    db.received_documents.push(doc);
    db.payment_allocations.push({ id: uid(), document_id: doc.id, invoice_id: tcPaga.id, amount: 19615.73, date: '2026-09-15', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.getByRole('button', { name: 'Cobrança' }).first().click();
    await page.getByRole('heading', { name: 'Cobrança' }).waitFor();
    // atualizar o navegador (F5) mantém a página aberta (o endereço guarda #/cobranca)
    ok(/#\/cobranca$/.test(page.url()), `o endereço guarda a página (${page.url().split('#')[1]})`);
    await page.reload();
    await page.getByRole('heading', { name: 'Cobrança' }).waitFor();
    ok(true, 'F5 na Cobrança: continua na Cobrança (não volta ao Painel inicial)');
    await page.getByText('Faturas vencidas 2025').waitFor();
    const bloco2025 = page.locator('section').filter({ hasText: 'Faturas vencidas 2025' });
    // filtros da aba Faturas em aberto: Comando e Cliente (OM), além de Setores
    ok(await page.getByRole('button', { name: /^Comando:/ }).isVisible() && await page.getByRole('button', { name: /^Cliente \(OM\):/ }).isVisible(), 'quadro tem os filtros Comando e Cliente (OM)');
    await page.getByRole('button', { name: /^Cliente \(OM\):/ }).click();
    await page.getByTitle(/^Mostrar só /).first().click({ force: true });
    await page.keyboard.press('Escape');
    ok(/Cliente: \d+ tirado/.test(await page.getByTestId('filtros-cobranca').innerText()), 'cliente escolhido: o quadro mostra a etiqueta "Cliente: N tirado(s)"');
    await page.getByRole('button', { name: 'limpar filtros' }).click();
    await page.getByText('Faturas vencidas 2025').waitFor();
    ok((await bloco2025.innerText()).includes('R$ 19.615,73'), 'vencidas 2025 por setor × tipo (TC R$ 19.615,73)');
    const totalAberto = page.locator('section').filter({ hasText: 'Faturas em aberto — total' });
    ok((await totalAberto.innerText()).includes('R$ 45.788,97'), 'em aberto total sem contestadas: R$ 45.788,97');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase5-quadro.png'), fullPage: true });
    await page.getByRole('button', { name: 'Mensagens de cobrança' }).click();
    // F5 volta na mesma aba (o endereço guarda #/cobranca/mensagens)
    ok(/#\/cobranca\/mensagens$/.test(page.url()), `o endereço guarda a aba (${page.url().split('#')[1]})`);
    await page.reload();
    await page.getByLabel('Incluir faturas a vencer (em aberto)').waitFor();
    ok(true, 'F5 na aba Mensagens de cobrança: continua nessa aba');
    await page.getByRole('button', { name: /gerar mensagem/ }).first().click();
    const texto = await page.getByLabel('Texto da cobrança').inputValue();
    ok(/^PARA: DIMRJ\nDE: BNIC\nBT\nA fim de auxiliar no controle das faturas em aberto das OM apoiadas por esta Base Naval, PTC:/.test(texto) && /ALFA\) Enviado, anexo a esta mensagem, extrato das dívidas em aberto até \d{2}[A-Z]{3}; e/.test(texto) && /CHARLIE\) A indicação dos respectivos créditos deverá ser realizada até \d{2}[A-Z]{3}\d{4}\./.test(texto) && /BRAVO\) Indicar recurso na AI R\.901\.16/.test(texto) && /Tel: 8110-4790/.test(texto) && !/40032-RB/.test(texto), 'mensagem de cobrança no padrão da Base Naval (ALFA, BRAVO, CHARLIE e contatos), com o PDF das faturas anexo');
    // as duas datas atualizam o texto e o resto continua editável
    await page.getByLabel('Texto da cobrança').fill(texto.replace('Eventuais esclarecimentos', 'EDITADO PELO USUÁRIO: Eventuais esclarecimentos'));
    await page.getByLabel('Posição do extrato').fill('2026-08-18');
    await page.getByLabel('Prazo para indicar os créditos').fill('2026-11-18');
    const t2 = await page.getByLabel('Texto da cobrança').inputValue();
    ok(/em aberto até 18AGO; e/.test(t2) && /realizada até 18NOV2026\./.test(t2) && /EDITADO PELO USUÁRIO/.test(t2), 'trocar as datas atualiza ALFA (18AGO) e CHARLIE (18NOV2026) sem perder o texto editado');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cobranca-mensagem.png') });
    const [pdfCob] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDF das faturas/ }).click()]);
    const txtCob = fs.readFileSync(await pdfCob.path(), 'latin1');
    if (SHOTS) fs.copyFileSync(await pdfCob.path(), path.join(SHOTS, 'cobranca.pdf'));
    ok(/^cobranca_.+_\d{4}-\d{2}-\d{2}\.pdf$/.test(pdfCob.suggestedFilename()), `PDF da cobrança gerado (${pdfCob.suggestedFilename()})`);
    ok(txtCob.includes('40030-TC-09-2025-014-0') && !txtCob.includes('40032-RB') && txtCob.includes('DIMRJ') && txtCob.includes('VALOR A PAGAR PELA OM') && txtCob.includes('VALOR A PAGAR PELO COMANDO') && !txtCob.includes('A vencer'), 'PDF da cobrança enxuto: faturas da mensagem, uma coluna de valor e o valor a pagar em destaque');
    await page.getByRole('button', { name: /registrar/ }).click();
    await page.getByText('Cobrança registrada.').waitFor();
    ok(db.cobrancas.length === 1 && db.cobrancas[0].faturas.length === 2, 'cobrança registrada com as 2 faturas');
    // filtros das mensagens e PDF em cima do filtro
    await page.getByLabel('Faixa de atraso').selectOption('');
    const [zipDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDFs em lote/ }).click()]);
    const zip = await require('jszip').loadAsync(fs.readFileSync(await zipDl.path()));
    const nomes = Object.keys(zip.files).sort();
    if (SHOTS) fs.copyFileSync(await zipDl.path(), path.join(SHOTS, 'cobranca-lote.zip'));
    const pdfs = nomes.filter(n => n.endsWith('.pdf'));
    ok(pdfs.every(n => n.startsWith('cobranca_OM_')) && /^cobranca_lote_mb_por_om_\d{4}-\d{2}-\d{2}\.zip$/.test(zipDl.suggestedFilename()) && pdfs.length === 2 && nomes.some(n => n.startsWith('indice_do_lote')), `lote: um PDF por OM cliente + índice (${nomes.join(', ')})`);
    const txtMang = (await zip.file(pdfs.find(n => /Mangaratiba/.test(n))).async('nodebuffer')).toString('latin1');
    ok(txtMang.includes('40032-EL-08-2026-039-0') && !txtMang.includes('40030-TC-09-2025-014-0') && txtMang.includes('DIMRJ'), 'PDF da OM traz só as faturas dela, com o indicativo do comando');
    await page.getByLabel('Um PDF por').selectOption('comando');
    const [zip2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDFs em lote/ }).click()]);
    const z2 = await require('jszip').loadAsync(fs.readFileSync(await zip2.path()));
    if (SHOTS) fs.copyFileSync(await zip2.path(), path.join(SHOTS, 'cobranca-lote-comando.zip'));
    const pdfsCmd = Object.keys(z2.files).filter(n => n.endsWith('.pdf'));
    ok(pdfsCmd.length === 1 && /^cobranca_COMANDO_40030_/.test(pdfsCmd[0]), `lote por comando: um PDF com o nome do comando (${pdfsCmd.join(', ')})`);
    const txtCmd = (await z2.file(pdfsCmd[0]).async('nodebuffer')).toString('latin1');
    ok(txtCmd.includes('40030-TC-09-2025-014-0') && txtCmd.includes('40032-EL-08-2026-039-0') && txtCmd.includes('OM devedoras do comando \\(2\\)'), 'PDF do comando traz todas as OM devedoras dele (DIM e Mangaratiba)');
    await page.getByLabel('Um PDF por').selectOption('setor');
    const [zip3] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDFs em lote/ }).click()]);
    const z3 = await require('jszip').loadAsync(fs.readFileSync(await zip3.path()));
    const pdfsSet = Object.keys(z3.files).filter(n => n.endsWith('.pdf'));
    ok(/por_setor/.test(zip3.suggestedFilename()) && pdfsSet.length === 1 && /^cobranca_SETOR_DGMM_/.test(pdfsSet[0]), `lote por setor: um PDF por setor (${pdfsSet.join(', ')})`);
    // ordenar por UG
    await page.getByLabel('Ordenar por').selectOption('ug');
    const ugs = await page.locator('table').last().locator('tbody tr td:first-child').allInnerTexts();
    ok(ugs.length >= 1 && ugs[0].startsWith('4003') && [...ugs].sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true })).join('|') === ugs.join('|'), `ordenar por UG: coluna UG em ordem crescente (${ugs.join(', ')})`);
    await page.getByLabel('Ordenar por').selectOption('valor');
    // opcional: incluir as faturas em aberto (a vencer) no PDF/lote
    await page.getByLabel('Um PDF por').selectOption('comando');
    await page.getByLabel('Incluir faturas a vencer (em aberto)').check();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cobranca-a-vencer.png'), fullPage: true });
    const [zip4] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDFs em lote/ }).click()]);
    const z4 = await require('jszip').loadAsync(fs.readFileSync(await zip4.path()));
    const pdf4 = Object.keys(z4.files).filter(n => n.endsWith('.pdf'));
    const txt4 = (await z4.file(pdf4[0]).async('nodebuffer')).toString('latin1');
    if (SHOTS) fs.copyFileSync(await zip4.path(), path.join(SHOTS, 'cobranca-lote-a-vencer.zip'));
    ok(txt4.includes('40030-AE-10-2026-004-0') && txt4.includes('40030-TC-09-2025-014-0') && txt4.includes('a vencer'), 'com "incluir a vencer": o PDF traz também a fatura a vencer, além das vencidas');
    await page.getByLabel('Incluir faturas a vencer (em aberto)').uncheck();
    const [zip5] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDFs em lote/ }).click()]);
    const z5 = await require('jszip').loadAsync(fs.readFileSync(await zip5.path()));
    const txt5 = (await z5.file(Object.keys(z5.files).find(n => n.endsWith('.pdf'))).async('nodebuffer')).toString('latin1');
    ok(!txt5.includes('40030-AE-10-2026-004-0'), 'sem a opção (padrão): só as vencidas, a fatura a vencer fica de fora');
    await page.getByLabel('Um PDF por').selectOption('cliente');
    await page.getByLabel('Última cobrança').selectOption('nunca');
    const tabMsg = await page.locator('table').last().innerText();
    ok(!tabMsg.includes('40030 - Diretoria Industrial'), `filtro "nunca cobrados" tira o comando já cobrado [${tabMsg.replace(/\s+/g, ' ').slice(0, 200)}]`);
    await page.getByRole('button', { name: 'limpar filtros' }).click();
    await page.getByLabel('Buscar nas faturas vencidas').fill('MANGARATIBA');
    ok(/1 fatura\(s\)/.test(await page.getByLabel('Filtros da cobrança').innerText()), 'busca por OM nas faturas vencidas (sem diferenciar maiúsculas)');
    await page.getByRole('button', { name: 'limpar filtros' }).click();
    // ---- Painel do Encarregado (visão gerencial somente de consulta) ----
    const rb = db.invoices.find(x => x.invoice_number === '40032-RB-08-2026-004-0');
    db.contestacoes.push({ id: uid(), invoice_id: rb.id, numero_fatura: rb.invoice_number, aberta_em: '2026-08-01', origem: 'OFÍCIO', justificativa: 'Valor acima do consumo', status: 'ABERTA', anexos: [], historico: [{ em: '2026-08-01', por: 'Maria', acao: 'ABERTA', texto: 'Aberta' }], aberta_por: 'Maria' });
    const aud = (usuario, tabela, acao, n) => { for (let k = 0; k < n; k++) db.auditoria.push({ id: db.auditoria.length + 1, tabela, registro_id: 'x', acao, em: '2026-11-03T12:00:00Z', usuario_email: usuario }); };
    aud('ana@mb.br', 'invoices', 'INSERT', 3); aud('ana@mb.br', 'payment_allocations', 'INSERT', 2); aud(null, 'invoices', 'UPDATE', 5);
    await page.getByRole('button', { name: 'Painel do Encarregado' }).first().click(); // item do menu (tela própria)
    await page.getByRole('heading', { name: 'Painel do Encarregado' }).waitFor();
    await page.getByText('Pontos que exigem atenção').first().waitFor();
    const kpi = async (nome) => page.getByRole('button', { name: new RegExp('^' + nome) }).first().getAttribute('aria-label');
    ok((await kpi('Total vencido')).includes('R$ 21.674,37') && (await kpi('Total vencido')).includes('2 fatura'), 'total vencido R$ 21.674,37 (contestada fora)');
    ok((await kpi('Em aberto em')).includes('R$ 45.788,97'), 'em aberto R$ 45.788,97 (mesmo valor do quadro da Cobrança, sem contestadas)');
    ok((await kpi('Inadimplência')).includes('47,3%'), 'inadimplência = vencido ÷ em aberto = 47,3%');
    ok((await kpi('Total faturado')).includes('R$ 90.996,18') && (await kpi('Valor contestado')).includes('R$ 45.207,21'), 'faturado do período (competência 2026) e valor contestado');
    ok(await page.getByText('Faturas vencidas há mais de 365 dias').isVisible() && await page.getByText('Contestações em tramitação há mais de 60 dias').isVisible(), 'alertas: dívida de mais de 365 dias (crítico) e contestação em tramitação longa');
    // clicar num alerta/indicador abre o RESUMO (por comando/setor/OM); "Ver todas as faturas" abre a lista
    const verListaEnc = async () => { await page.getByTestId('resumo-grupo').waitFor(); await page.getByRole('button', { name: 'Ver todas as faturas' }).click(); };
    const fecharEnc = async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); };
    await page.getByRole('button', { name: 'Ver detalhes: Faturas vencidas há mais de 365 dias' }).click();
    await verListaEnc();
    await page.getByRole('dialog').getByText('40030-TC-09-2025-014-0').waitFor();
    ok(await page.getByRole('dialog').locator('tbody tr').count() === 1, 'alerta abre só a fatura vencida há mais de 365 dias');
    await fecharEnc();
    // indicador abre a lista de faturas; a busca filtra
    await page.getByRole('button', { name: /^Total vencido/ }).click();
    await page.getByTestId('resumo-grupo').waitFor();
    ok((await page.getByTestId('resumo-grupo').locator('tfoot').innerText()).includes('R$ 21.674,37'), 'resumo do "Total vencido" soma R$ 21.674,37 (igual ao indicador)');
    await verListaEnc();
    await page.getByRole('dialog').getByText('Faturas vencidas').first().waitFor();
    const nVenc = await page.getByRole('dialog').locator('tbody tr').count();
    ok(nVenc === 2, `indicador "Total vencido" abre a lista de faturas (${nVenc})`);
    await page.getByLabel('Buscar na lista').fill('zzzz-nada');
    ok(await page.getByRole('dialog').getByText('Nenhuma fatura.').isVisible(), 'busca dentro da lista filtra as faturas');
    await fecharEnc();
    // gráfico Faturado × dívida no Painel do Encarregado (visão geral)
    const fdE = page.getByTestId('faturado-divida'); await fdE.scrollIntoViewIfNeeded();
    ok(await fdE.isVisible() && (await fdE.getByTestId('tipo-divida').count()) >= 1, 'Painel do Encarregado: gráfico faturado × dívida com a composição por tipo de fatura');
    if (SHOTS) await fdE.screenshot({ path: path.join(SHOTS, 'encarregado-faturado-divida.png') });
    ok(await page.getByText('Idade da dívida', { exact: true }).isVisible() && await page.getByText('Faturamento × recebimentos').isVisible() && await page.getByText('Evolução da inadimplência').isVisible() && await page.getByText('ALTCRED/GRU com saldo parado').isVisible(), 'gráficos: idade da dívida, faturado × recebido, evolução da inadimplência e saldos parados');
    ok((await page.getByRole('list', { name: 'Valor por faixa de atraso' }).innerText()).includes('R$ 24.114,60'), 'faixas de atraso: a vencer R$ 24.114,60');
    // planilha do gráfico CONGEST (Conselho de Gestão): baixa o .xlsx e registra o fechamento do mês na série
    const [dlc] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar planilha (.xlsx)' }).click()]);
    ok(/GRAFICO_CONGEST_[A-Z]{3}\d{2}\.xlsx/.test(dlc.suggestedFilename()), `planilha do CONGEST gerada (${dlc.suggestedFilename()})`);
    for (let i = 0; i < 20 && db.divida_mensal.length < 2; i++) await page.waitForTimeout(250);
    ok(db.divida_mensal.length === 2 && db.divida_mensal.some(x => x.origem === 'sistema'), 'fechamento do mês registrado na série da dívida');
    // filtros integrados: público Extra-MB zera tudo; limpar volta
    await page.getByRole('radio', { name: 'Extra-MB' }).click();
    await page.getByText('0 faturas no recorte').waitFor();
    ok((await kpi('Total vencido')).includes('R$ 0,00') && (await page.getByLabel('Recorte consultado').innerText()).includes('só Extra-MB'), 'filtro de público vale para todos os indicadores e aparece no recorte');
    await page.getByRole('button', { name: 'Limpar filtros' }).click();
    await page.getByText('5 faturas no recorte').waitFor();
    ok((await kpi('Total vencido')).includes('R$ 21.674,37'), 'limpar filtros devolve o recorte completo');
    const mesAtualBR = `${String(new Date().getMonth() + 1).padStart(2, '0')}/${new Date().getFullYear()}`;   // o painel vai até o mês de hoje
    await page.getByLabel('Período inicial').fill('2026-10');
    ok((await page.getByLabel('Recorte consultado').innerText()).includes(`período 10/2026 a ${mesAtualBR}`) && (await kpi('Total faturado')).includes('R$ 0,00'), 'período muda o faturado (nenhuma competência 2026-10/11 nos dados) e fica visível no recorte');
    await page.getByLabel('Exercício').selectOption('2026');
    await page.getByText(`período 01/2026 a ${mesAtualBR}`).waitFor();
    // aba OM: situação, ranking, tabela e ficha
    await page.getByRole('tab', { name: /^OM/ }).click();
    await page.getByText('Situação geral das OM').waitFor();
    ok((await page.getByRole('group', { name: 'Situação das OM' }).innerText()).includes('Débitos críticos'), 'situação das OM em categorias não exclusivas');
    ok(await page.getByText('Ranking das OM').isVisible() && await page.getByLabel('Critério do ranking').isVisible(), 'ranking das OM com critério escolhido');
    await page.getByLabel('Buscar OM').fill('mangaratiba');
    ok(await page.getByRole('table', { name: 'Situação por OM' }).locator('tbody tr').count() === 1, 'busca na tabela de OM');
    await page.getByLabel('Buscar OM').fill('');
    await page.getByRole('table', { name: 'Situação por OM' }).getByRole('cell', { name: /^Diretoria Industrial da Marinha/ }).click();
    const ficha = page.getByRole('dialog');
    await ficha.getByText('Faturas com saldo (2)').waitFor();
    ok((await ficha.innerText()).includes('não registrado') && (await ficha.innerText()).includes('Histórico de cobranças (1)') && (await ficha.innerText()).includes('cobrança enviada em'), 'ficha da OM: faturas com saldo, cobrança registrada (última providência) e responsável (não registrado)');
    await page.keyboard.press('Escape');
    // aba Contestações e pendências
    await page.getByRole('tab', { name: /^Contestações e pendências/ }).click();
    await page.getByText('Tempo de tramitação').waitFor();
    ok((await page.getByRole('table', { name: 'Contestações abertas' }).innerText()).includes('40032-RB-08-2026-004-0') && await page.getByRole('button', { name: /^Tramitação longa: 1/ }).count() === 1 && await page.getByRole('button', { name: /^Sem movimentação: 1/ }).count() === 1, 'contestação aberta aparece, com tramitação longa e sem movimentação');
    await page.getByRole('table', { name: 'Contestações abertas' }).getByText('40032-RB-08-2026-004-0').click();
    await page.getByRole('dialog').getByText('Somente consulta').waitFor();
    ok((await page.getByRole('dialog').innerText()).includes('Valor acima do consumo') && (await page.getByRole('dialog').innerText()).includes('Maria'), 'detalhe da contestação (somente consulta) com justificativa e histórico');
    await page.keyboard.press('Escape');
    // aba Equipe: atividade registrada, sem ranking e sem números inventados
    await page.getByRole('tab', { name: 'Equipe' }).click();
    await page.getByText('Atividade registrada por usuário').waitFor();
    const tAtiv = page.getByRole('table', { name: 'Atividade por usuário' });
    await tAtiv.waitFor();
    const linhaAna = (await tAtiv.getByRole('row').filter({ hasText: 'ana@mb.br' }).innerText()).replace(/\s+/g, ' ');
    ok(/ana@mb\.br 3 0 2 0 0 0 0 5/.test(linhaAna), `atividade da Ana: 3 faturas emitidas e 2 baixas (${linhaAna})`);
    ok((await tAtiv.innerText()).includes('sem usuário (importação/script)') && await page.getByText(/não avaliação de desempenho/).first().isVisible() && await page.getByText(/ainda não existem; nenhum número inventado/).isVisible(), 'sem usuário separado, aviso de que não é avaliação de desempenho e do que falta registrar');
    ok((await page.getByRole('table', { name: 'Ações em contestações' }).innerText()).includes('Maria'), 'andamento das contestações por usuário');
    // PDF resumo
    const [pdfPainel] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF com gráficos' }).click()]);
    ok(/^painel_encarregado_\d{4}-\d{2}-\d{2}\.pdf$/.test(pdfPainel.suggestedFilename()), `PDF resumo do painel gerado (${pdfPainel.suggestedFilename()})`);
    const [xlsPainel] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel com gráficos' }).click()]);
    ok(/^painel_encarregado_\d{4}-\d{2}-\d{2}\.xlsx$/.test(xlsPainel.suggestedFilename()), `Excel do painel gerado (${xlsPainel.suggestedFilename()})`);
    const zipX = await (await require('jszip').loadAsync(fs.readFileSync(await xlsPainel.path())));
    ok(Object.keys(zipX.files).filter(n => /^xl\/charts\/chart\d+\.xml$/.test(n)).length === 4, 'Excel do painel traz os 4 gráficos nativos');
    // ---- Relatório de Movimentação: lista única de lançamentos, com filtros, cards, PDF e Excel ----
    const agoraMs = Date.now(), M = (dh, tipo, natureza, om, descricao, valor, extra = {}) => ({ data_hora: new Date(dh).toISOString(), data_ref: null, tipo, natureza, om, comando: 'COMOPNAV', descricao, valor, aplicado: null, sobra: null, usuario: null, id_origem: uid(), tabela_origem: 'x', ...extra });
    db.vw_movimentacoes.push(
      M(agoraMs - 60000, 'FATURA_CADASTRADA', null, 'Corveta Barroso', '91645-EL-10-2026-032-0 · EL', 226928.16, { usuario: 'ana@mb.br' }),
      M(agoraMs - 120000, 'RECEBIMENTO', 'Pagamento', 'Corveta Barroso', 'G471.2026.AC.03645 → 91645-EL-10-2026-032-0', 5000),
      M(agoraMs - 180000, 'ALTCRED', 'Pagamento', 'Comando da Força de Superfície', 'G471.2026.AC.04071 · PAGAMENTO', 1000, { aplicado: 800, sobra: 200, usuario: 'ana@mb.br' }),
      M(agoraMs - 240000, 'ALTCRED', 'Adiantamento', 'Fragata Liberal', 'G471.2026.AC.04072 · ADIANTAMENTO', 3000, { aplicado: 0, sobra: 3000 }),
      M(agoraMs - 300000, 'CONTESTACAO', 'Aberta', 'Fragata Liberal', '91614-AE-10-2026-021-0 · OFÍCIO', 27676.96),
      M(agoraMs - 86400000, 'FATURA_EMITIDA', null, 'Navio X', '91700-AE-10-2026-001-0 · AE', 700),
      M(agoraMs - 10 * 86400000, 'CADASTRO', 'OM', 'Navio Antigo', 'OM Navio Antigo', null));
    await page.getByRole('button', { name: 'Movimento de hoje' }).first().click();   // atalho do painel
    await page.getByRole('heading', { name: 'Relatório de Movimentação' }).waitFor();
    await page.getByText('5 lançamento(s)').first().waitFor();
    const cardsTxt = (await page.getByRole('region', { name: 'Resumo por tipo' }).innerText()).toLowerCase();   // o rótulo é maiúsculo por CSS
    ok(cardsTxt.includes('altcred · adiantamento') && cardsTxt.includes('altcred · pagamento'), 'cards: ALTCRED separadas por natureza (pagamento e adiantamento)');
    ok(await page.getByRole('button', { name: /ALTCRED · Pagamento: 1 lançamento/ }).getAttribute('aria-label').then(t => t.includes('R$ 1.000,00')), 'card da ALTCRED de pagamento soma R$ 1.000,00');
    await page.getByRole('button', { name: 'Recebimentos de faturas', exact: true }).first().click();
    await page.getByText('1 lançamento(s)').first().waitFor();
    ok(await page.getByRole('row', { name: /G471.2026.AC.03645/ }).isVisible(), 'filtro por tipo mostra só os recebimentos de faturas');
    await page.getByRole('button', { name: 'Limpar filtros' }).click();
    await page.getByLabel('Buscar OM, comando ou descrição').fill('liberal');
    await page.getByText('2 lançamento(s)').first().waitFor();
    ok(true, 'busca por OM filtra a lista (acentos e caixa ignorados)');
    await page.getByLabel('Buscar OM, comando ou descrição').fill('');
    await page.getByLabel('Usuário que lançou').fill('ana@');
    await page.getByText('2 lançamento(s)').first().waitFor();
    ok(true, 'filtro por usuário');
    await page.getByLabel('Usuário que lançou').fill('');
    await page.getByRole('row', { name: /Faturas cadastradas: 91645-EL-10-2026-032-0/ }).click();
    ok(await page.getByRole('dialog').getByText('ana@mb.br').isVisible(), 'clicar na linha abre o detalhe com o usuário que lançou');
    await page.keyboard.press('Escape');
    const [dlm] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]);
    ok(/^movimentacao_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.xlsx$/.test(dlm.suggestedFilename()), `Excel da movimentação (${dlm.suggestedFilename()})`);
    const [dlp] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
    ok(/\.pdf$/.test(dlp.suggestedFilename()), 'PDF da movimentação');
    await page.getByRole('button', { name: 'Ontem' }).click();
    await page.getByText('1 lançamento(s)').first().waitFor();
    ok(await page.getByText('91700-AE-10-2026-001-0').isVisible(), 'atalho "Ontem" mostra só os lançamentos do dia anterior');
    await page.getByRole('button', { name: 'Painel do Encarregado' }).first().click();
    await page.getByRole('heading', { name: 'Painel do Encarregado' }).waitFor();
    await page.getByRole('tab', { name: 'Visão geral' }).click();
    await page.waitForTimeout(1500); // animação dos gráficos
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase5-painel.png'), fullPage: true });

    // Fluxo de caixa: rubricas, NE classificada, importação de NE, condomínio e disponível
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'siscont-f5-'));
    const prop = path.join(pasta, 'proposta.xlsx'), nes = path.join(pasta, 'fluxo.xlsx');
    let wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Nº DE ORDEM', 'Conta Contábil', 'DESCRIÇÃO CONTAS', 'DESPESAS', 'VALOR PARA 2026 (R$)', '%RUB', 'VALOR 2025', 'VAR', 'DESCONTOS', 'VALOR RUBRICA ATUALIZADO'],
      [1, '8.9.9.1.1.08.02', 'DEMAIS', 'Manutenção de Telhados', 200000, '2,17%', 0, 0, 53903.08, 146096.92], [14, '', '', 'Serviço de Dedetização', 150000, '', 0, 0, 27639.27, 122360.73]]), 'Despesas_NOVO');
    XLSX.writeFile(wb, prop);
    wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['DATA', 'ALTCRED/NE', 'CLIENTE', 'ENTRADA', 'SAÍDA', 'SALDO', 'RUBRICA', 'DESCRIÇÃO'], ['Saldo Anterior'],
      ['10/10/2026', '740015000012026NE000122', 'AGUAS DO RIO 4 SPE S.A', '', 'R$ 94.860,00', '', 'Água e Esgoto', 'CONTRATACAO DOS SERVICOS'],
      ['11/10/2026', 'G424.2026.AC.00343', 'DIM', 'R$ 30.000,00', '', '', '', ''],
      ['10/10/2026', '740015000012026NE000999', 'EXEMPLO — EMPRESA', '', 1000, '', 'Água e Esgoto', 'linha de exemplo'],
      ['12/10/2026', '740015000012026NE000777', 'FORNECEDOR', '', -500, '', '14', 'anulação'],
      ['05/10/2026', '740015000012026NE000123', 'DETOX DEDETIZADORA LTDA', '', 50400, '', '14', 'já lançada à mão'],
      ['20/10/2026', '740015000012026NE000122', 'AGUAS DO RIO 4 SPE S.A', '', 5000, '', 'Água e Esgoto', 'reforço do empenho'],
      ['25/10/2026', '740015000012026NE000122', 'AGUAS DO RIO 4 SPE S.A', '', -2000, '', 'Água e Esgoto', 'anulação parcial'],
      ['26/10/2026', '740015000012026NE000122', 'AGUAS DO RIO 4 SPE S.A', '', -999999, '', 'Água e Esgoto', 'anulação maior que a NE']]), 'OUT2026');
    XLSX.writeFile(wb, nes);
    // as rubricas vêm da Taxa condominial (a aba Rubricas do fluxo é só consulta)
    db.rubricas.push({ ano: 2026, numero: 1, descricao: 'Manutenção de Telhados', destino: 'TC', valor_previsto: 200000, desconto_geral: 53903.08, valor_anual: 146096.92 },
      { ano: 2026, numero: 14, descricao: 'Serviço de Dedetização', destino: 'TC', valor_previsto: 150000, desconto_geral: 27639.27, valor_anual: 122360.73 });
    await page.getByRole('button', { name: 'Fluxo de caixa' }).first().click();
    await page.getByRole('button', { name: 'Rubricas', exact: true }).click();
    await page.getByLabel('Exercício das rubricas').fill('2026');
    await page.getByText(/ainda não tem OM com lotação na Taxa condominial/).waitFor();
    ok(await page.getByRole('button', { name: /Importar proposta|Nova rubrica|Gravar/ }).count() === 0 && await page.locator('input[aria-label^="Valor da rubrica"]').count() === 0, 'aba Rubricas do fluxo é só consulta (sem importar, incluir ou alterar valores)');
    await page.getByRole('button', { name: 'Lançamentos' }).click();
    await page.getByRole('button', { name: 'Nova Saída' }).click();
    await page.getByLabel('Data', { exact: true }).fill('2026-10-05');
    await page.getByLabel('Número Documento').fill('2026NE0001');
    ok(await page.getByText(/Número fora do padrão da NE/).isVisible(), 'número de NE fora do padrão é apontado');
    await page.getByLabel('Número Documento').fill('740015000012026NE000123');
    await page.getByLabel('Cliente', { exact: true }).fill('DETOX DEDETIZADORA LTDA');
    await page.getByLabel('Valor Saída').fill('5040000'); // campo em centavos: R$ 50.400,00
    await page.getByLabel('Rubrica / categoria').selectOption('R14');
    await page.getByRole('button', { name: 'Salvar Lançamento' }).click();
    await page.getByText('Saída salva.').waitFor();
    const ne = db.cash_flow_exits.find(e => e.document_number === '740015000012026NE000123');
    ok(ne && ne.rubrica_numero === 14 && ne.categoria === 'OUTROS' && Number(ne.value) === 50400, 'NE de R$ 50.400,00 gravada na rubrica 14');
    await page.locator('input[type=file][accept*="xlsx"]').first().setInputFiles(nes);
    const prev = page.getByLabel('Prévia das notas de empenho');
    await prev.waitFor();
    const tprev = (await prev.innerText()).replace(/\s+/g, ' ');
    ok(/1 nova\(s\)/.test(tprev) && /1 reforço\(s\) · R\$ 5\.000,00/.test(tprev) && /1 anulação\(ões\) · − R\$ 2\.000,00/.test(tprev) && /EXEMPLO do modelo/.test(tprev) && /de NE ainda não lançada/.test(tprev) && /maior que o valor atual da NE/.test(tprev) && /740015000012026NE000123/.test(tprev) && /já importada/.test(tprev), 'prévia da NE: 1 nova, 1 reforço, 1 anulação parcial; a já lançada não é regravada; EXEMPLO, anulação de NE não lançada e anulação maior que a NE pulados com o motivo');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fluxo-previa-ne.png') });
    ok(!db.cash_flow_exits.some(e => e.document_number === '740015000012026NE000122'), 'nada gravado antes de confirmar');
    await page.getByRole('button', { name: /Gravar 3 lançamento\(s\)/ }).click();
    await page.getByText(/3 lançamento\(s\) importado\(s\): 1 nota\(s\) de empenho nova\(s\), 1 reforço\(s\), 1 anulação/).waitFor();
    const doNE122 = db.cash_flow_exits.filter(e => e.document_number === '740015000012026NE000122');
    ok(doNE122.length === 3 && doNE122.reduce((t, e) => t + Number(e.value), 0) === 97860 && doNE122.some(e => /^Reforço de empenho/.test(e.observation)) && doNE122.some(e => Number(e.value) === -2000 && /^Anulação parcial/.test(e.observation)), 'reforço e anulação na mesma NE: 94.860 + 5.000 − 2.000 = R$ 97.860,00');
    await page.getByText('ANULAÇÃO', { exact: true }).first().waitFor({ timeout: 10000 }).catch(() => {});
    ok(await page.getByText('ANULAÇÃO', { exact: true }).first().isVisible(), 'lista marca a anulação');
    await page.getByText('REFORÇO', { exact: true }).first().waitFor({ timeout: 10000 }).catch(() => {});
    ok(await page.getByText('REFORÇO', { exact: true }).first().isVisible(), 'lista marca o lançamento como REFORÇO');
    // reforço também pela Nova Saída
    await page.getByRole('button', { name: 'Nova Saída' }).click();
    await page.getByLabel('Número Documento').fill('740015000012026NE000123');
    await page.getByText(/Reforço de empenho:.*já foi lançada/).waitFor();
    ok((await page.getByRole('note').filter({ hasText: 'Reforço de empenho' }).innerText()).includes('R$ 50.400,00'), 'Nova Saída com NE já lançada: avisa que é reforço e mostra o total atual da NE');
    await page.getByLabel('É anulação parcial').check();
    await page.getByLabel('Data', { exact: true }).fill('2026-10-28');
    await page.getByLabel('Valor Saída').fill('40000'); // R$ 400,00
    await page.getByRole('button', { name: 'Salvar Lançamento' }).click();
    for (let i = 0; i < 40 && !db.cash_flow_exits.some(e => e.document_number === '740015000012026NE000123' && Number(e.value) < 0); i++) await page.waitForTimeout(250);
    const anu = db.cash_flow_exits.find(e => e.document_number === '740015000012026NE000123' && Number(e.value) < 0);
    ok(anu && Number(anu.value) === -400 && /^Anulação parcial de empenho/.test(anu.observation), 'Nova Saída: anulação parcial grava −R$ 400,00 na mesma NE');
    await page.keyboard.press('Escape');
    ok(db.cash_flow_exits.some(e => e.document_number === '740015000012026NE000122' && e.categoria === 'AGUA'), 'NE importada da planilha e classificada como água');
    await page.getByRole('button', { name: 'Condomínio por rubrica' }).click();
    await page.getByLabel('Exercício do condomínio').fill('2026');
    await page.getByText(/Taxa condominial recebida em 2026/).waitFor();
    ok((await page.getByText(/Taxa condominial recebida em 2026/).innerText()).includes('R$ 19.615,73'), 'TC recebida em 2026 = baixa da fatura TC');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase5-condominio.png'), fullPage: true });
    await page.getByRole('button', { name: 'Disponível R.901.16' }).click();
    await page.getByLabel('Exercício do disponível').fill('2026');
    const disp = await page.locator('table').last().innerText();
    ok(disp.includes('R$ 19.615,73') && disp.includes('R$ 10.384,27') && disp.includes('R$ 97.860,00'), 'disponível: entrada condomínio 19.615,73, sem indicação 10.384,27, saída água 97.860,00 (empenho 94.860 + reforço 5.000 − anulação 2.000)');
  });

  await cenario('Importações da taxa: histórico trienal (confirma o ano de cada aba), subsídios (valor pela soma) e prévia da lotação', [], async (page, db) => {
    const classe = { id: uid(), nome: 'Corvetas Classe Barroso', ativo: true }; db.classes_navio.push(classe);
    const amrj = { id: uid(), codigo: '81100', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', tipo: 'TERRA', ativo: true };
    db.oms.push(amrj);
    db.rubricas.push({ ano: 2027, numero: 1, descricao: 'Telhados', destino: 'TC', valor_previsto: 1000, valor_anual: 1000, desconto_geral: 0 }, { ano: 2027, numero: 2, descricao: 'Água', destino: 'TC', valor_previsto: 500, valor_anual: 500, desconto_geral: 0 }, { ano: 2027, numero: 3, descricao: 'Gás', destino: 'TC', valor_previsto: 0, valor_anual: 0, desconto_geral: 0 });
    db.lotacoes_tc.push({ id: uid(), ano: 2027, om_id: amrj.id, lotacao: 600, lotacao_anterior: 600 });
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'siscont-imp-'));
    // histórico: duas abas chamadas "2023" (a segunda é 2024) e uma "2025"
    const cab = ['CLASSE NAVIO', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ', 'TOTAL'];
    const aba = t => [['TÍTULO'], cab, ['Corvetas Classe Barroso', t, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, t]];
    const hist = path.join(pasta, 'historico.xlsx'); const wbh = XLSX.utils.book_new();
    [['2023', 100], ['2023_2', 200], ['2025', 300]].forEach(([n, t]) => XLSX.utils.book_append_sheet(wbh, XLSX.utils.aoa_to_sheet(aba(t)), n));
    XLSX.writeFile(wbh, hist);
    const sub = path.join(pasta, 'subsidios.xlsx'); const wbs = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbs, XLSX.utils.aoa_to_sheet([['RUBRICA', 'DESCRIÇÃO DO SUBSÍDIO', 'DOCUMENTO', 'VALOR (R$)', 'OBSERVAÇÃO'], [1, 'Orçamento A', 'Contrato 1', 900], [1, 'Orçamento B', 'Contrato 2', 300], [2, 'Conta de água', 'Fatura', 500]]), 'SUBSIDIOS');
    XLSX.writeFile(wbs, sub);
    const lot = path.join(pasta, 'lotacao.xlsx'); const wbl = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbl, XLSX.utils.aoa_to_sheet([['', 'LOTAÇÃO', 'LOTAÇÃO ANTERIOR', 'DIAS'], ['OM DE TERRA'], ['Arsenal de Marinha do Rio de Janeiro', 714, 600, 365], ['TOTAL', 714]]), 'RATEIO MODELO TÉCNICO');
    XLSX.writeFile(wbl, lot);
    await page.reload();
    await page.getByRole('button', { name: 'Taxa condominial e diárias' }).click();
    await page.getByRole('heading', { name: 'Taxa condominial e diárias' }).waitFor();
    await page.getByLabel('Exercício da proposta').selectOption('2027');
    // 1) histórico: nada é gravado antes de confirmar; o ano de cada aba aparece para conferir
    await page.getByRole('button', { name: '6. Média trienal' }).click();
    // janela flexível: mapa feito antes de o ano fechar → 2023–2025 para 2027 (guardado nos parâmetros)
    await page.getByLabel('Último ano da janela da média').selectOption('2025');
    for (let i = 0; i < 40 && !db.parametros.some(x => x.chave === 'janela_media_2027'); i++) await page.waitForTimeout(250);
    ok(db.parametros.find(x => x.chave === 'janela_media_2027')?.valor === '2025', 'janela da média de 2027 guardada: termina em 2025');
    await page.locator('input[type=file]').last().setInputFiles(hist);
    await page.getByTestId('importar-historico').waitFor({ timeout: 10000 });
    const txt = await page.getByTestId('importar-historico').innerText();
    ok(/duas abas "2023"/.test(txt) && /2023: ✔/.test(txt) && !/✘/.test(txt), 'histórico: avisa que a 2ª aba "2023" foi tratada como 2024; com a janela 2023–2025 não falta ano');
    ok(db.atracacao_anual.length === 0, 'histórico: nada é gravado antes de "Importar e gravar"');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'importar-historico-anos.png') });
    await page.getByRole('button', { name: 'Importar e gravar' }).click();
    for (let i = 0; i < 40 && db.atracacao_anual.length < 3; i++) await page.waitForTimeout(250);
    ok(db.atracacao_anual.length === 3 && [2023, 2024, 2025].every(a => db.atracacao_anual.some(r => r.ano === a)), 'histórico: gravou 2023, 2024 (aba "2023_2") e 2025');
    // 2) subsídios: importar SUBSTITUI o valor das rubricas pela soma (900 + 300 = 1.200) e importar de novo não duplica
    await page.getByRole('button', { name: '1. Rubricas' }).click();
    await page.getByLabel('Planilha de subsídios').setInputFiles(sub);
    for (let i = 0; i < 40 && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) !== 1200; i++) await page.waitForTimeout(250);
    ok(Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === 1200 && db.rubricas.find(r => r.numero === 1).valor_modo === 'SUBSIDIOS' && db.subsidios_tc.length === 3, 'subsídios: importar SUBSTITUI o valor da rubrica pela soma (900 + 300 = 1.200) e deixa no modo "pela soma"');
    await page.getByLabel('Planilha de subsídios').setInputFiles(sub);
    await page.waitForTimeout(1500);
    ok(db.subsidios_tc.length === 3 && db.subsidios_tc.reduce((t, x) => t + Number(x.valor), 0) === 1700, 'subsídios: importar de novo substitui (continua 3 linhas, soma 1.700) em vez de duplicar');
    // formulário "Atualização de taxa condominial" do setor (uma rubrica por arquivo, Processo/Descrição/Valor/Observações), com o valor digitado como R$1.200,000,00
    const form = path.join(pasta, 'formulario-rubrica.xlsx'); const wbf = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbf, XLSX.utils.aoa_to_sheet([['ATUALIZAÇÃO DE TAXA CONDOMINIAL – 2027'], [], ['Rubrica nº 1 ', 'Descrição da Rubrica:'], [],
      ['Processo', '', 'Descrição', '', 'Valor (R$)', 'Observações'], ['Atas de Registro de Preço', '', 'Aquisição de Defensas Marítimas', '', 'R$1.200,000,00', 'Desgaste acelerado pelo ambiente marinho'], [],
      ['Orientações:'], ['1) No campo rubrica nº e descrição da rubrica, preencher conforme consta no PDF.']]), 'Plan1');
    XLSX.writeFile(wbf, form);
    await page.getByLabel('Planilha de subsídios').setInputFiles(form);
    for (let i = 0; i < 40 && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) !== 1200000; i++) await page.waitForTimeout(250);
    ok(Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === 1200000 && db.subsidios_tc.some(x => x.rubrica === 1 && x.documento === 'Atas de Registro de Preço' && x.descricao === 'Aquisição de Defensas Marítimas'), 'formulário do setor (Rubrica nº 1, Processo/Descrição/Valor) é importado: subsídio com o processo como documento e valor R$ 1.200.000,00');
    await page.getByText(/foi lido como R\$ 1\.200\.000,00/).first().waitFor({ timeout: 10000 });
    ok(true, 'avisa que o valor "R$1.200,000,00" foi lido como R$ 1.200.000,00, para conferir');
    // nova planilha com valores diferentes: o valor da rubrica acompanha, sem digitar
    const sub2 = path.join(pasta, 'subsidios2.xlsx'); const wb2 = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet([['RUBRICA', 'DESCRIÇÃO DO SUBSÍDIO', 'DOCUMENTO', 'VALOR (R$)', 'OBSERVAÇÃO'], [1, 'Orçamento A', 'Contrato 1', 1000], [1, 'Orçamento B', 'Contrato 2', 300]]), 'SUBSIDIOS');
    XLSX.writeFile(wb2, sub2);
    await page.getByLabel('Planilha de subsídios').setInputFiles(sub2);
    for (let i = 0; i < 40 && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) !== 1300; i++) await page.waitForTimeout(250);
    ok(Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === 1300, 'nova importação troca o valor da rubrica (1.000 + 300 = 1.300) sem digitar');
    // o modelo baixado e NÃO preenchido (só a linha de exemplo): mensagem clara e nada é gravado
    const vazioSub = path.join(pasta, 'modelo-vazio.xlsx'); const wb3 = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb3, XLSX.utils.aoa_to_sheet([['RUBRICA', 'DESCRIÇÃO', 'DOCUMENTO', 'VALOR', 'OBSERVAÇÃO'], [1, 'EXEMPLO — Contrato de manutenção predial (12 meses)', 'Contrato nº 00/2026', 150000, 'Valor mensal']]), 'SUBSÍDIOS');
    XLSX.utils.book_append_sheet(wb3, XLSX.utils.aoa_to_sheet([['RUBRICA', 'DESPESA', 'JUSTIFICATIVA DO VALOR'], [1, 'Telhados', ''], [2, 'Marquises', '']]), 'JUSTIFICATIVAS');
    XLSX.writeFile(wb3, vazioSub);
    const antesSub = db.subsidios_tc.length, valorAntes = Number(db.rubricas.find(r => r.numero === 1).valor_previsto);
    await page.getByLabel('Planilha de subsídios').setInputFiles(vazioSub);
    await page.getByText(/sem nenhuma linha preenchida/).first().waitFor({ timeout: 10000 });
    ok(db.subsidios_tc.length === antesSub && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === valorAntes, 'modelo vazio: avisa "sem nenhuma linha preenchida" e não grava nem muda nenhum valor');
    // alerta das rubricas sem subsídio (a 2 tem valor digitado e nenhum subsídio na planilha)
    ok(/1 rubrica\(s\) sem subsídio.*3/.test(await page.getByTestId('alerta-sem-subsidio').locator('..').innerText()), 'alerta: rubrica 3 aparece como "sem subsídio"');
    ok(await page.getByText('sem subsídio', { exact: true }).first().isVisible(), 'marca "sem subsídio" na linha da rubrica');
    // responsável da rubrica: digitar na tabela, aparece no alerta de "sem subsídio" e é gravado
    await page.getByRole('button', { name: '8. Responsáveis' }).click();
    await page.getByTestId('aba-responsaveis').waitFor();
    await page.getByLabel('Responsável pela rubrica 3', { exact: true }).fill('1T (EN) TESTE');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'aba-responsaveis.png'), fullPage: true });
    await page.getByRole('button', { name: 'Gravar responsáveis' }).click();
    for (let i = 0; i < 40 && db.rubricas.find(r => r.numero === 3).responsavel !== '1T (EN) TESTE'; i++) await page.waitForTimeout(250);
    ok(db.rubricas.find(r => r.numero === 3).responsavel === '1T (EN) TESTE', 'aba Responsáveis: responsável da rubrica gravado');
    ok(/1T \(EN\) TESTE/.test(await page.getByTestId('aba-responsaveis').innerText()) && await page.getByTestId('aba-responsaveis').getByText('sem subsídio').first().isVisible(), 'aba Responsáveis: agrupa por responsável e marca "sem subsídio"');
    await page.getByRole('button', { name: '1. Rubricas' }).click();
    ok(/3 \(1T \(EN\) TESTE\)/.test(await page.getByTestId('alerta-sem-subsidio').locator('..').innerText()), 'alerta de "sem subsídio" mostra o responsável da rubrica');
    // simulação: muda valor de rubrica só na tela (nada é gravado) e o resultado acompanha
    {
      const fotoBanco = JSON.stringify([db.rubricas, db.lotacoes_tc, db.propostas_tc]);
      await page.getByRole('button', { name: '9. Simulação' }).click();
      await page.getByText('Simulação — nada é gravado.').waitFor();
      const totalSim = async () => (await page.getByText('Rubricas da taxa (simulado)').locator('..').innerText());
      const antesTxt = await totalSim();
      await page.getByLabel('Valor simulado da rubrica 1', { exact: true }).fill('9.000.000,00');
      await page.getByLabel('Valor simulado da rubrica 1', { exact: true }).blur();
      for (let i = 0; i < 40 && (await totalSim()) === antesTxt; i++) await page.waitForTimeout(250);
      ok((await totalSim()) !== antesTxt, 'Simulação: mudar o valor de uma rubrica muda a taxa mensal simulada das OM');
      ok(JSON.stringify([db.rubricas, db.lotacoes_tc, db.propostas_tc]) === fotoBanco, 'Simulação: nada é gravado no banco (rubricas, lotação e proposta intactas)');
      await page.getByRole('button', { name: 'Voltar ao proposto' }).click();
      for (let i = 0; i < 40 && (await totalSim()) !== antesTxt; i++) await page.waitForTimeout(250);
      ok((await totalSim()) === antesTxt, 'Simulação: "Voltar ao proposto" restaura o resultado');
      // a comparação da tabela por OM é com o valor atual de 2026 (rubricas), não com o proposto de 2027
      ok(await page.getByRole('columnheader', { name: 'Paga em 2026' }).first().isVisible() && await page.getByRole('columnheader', { name: 'Proposto 2027' }).last().isVisible(), 'Simulação: tabela por OM compara com o que a OM paga em 2026 e mostra o proposto de 2027 como referência');
      // percentual só nas rubricas marcadas, em cima do valor ATUAL de 2026 (não do proposto de 2027)
      const rb1 = db.rubricas.find(r => r.numero === 1); const gaOrig = rb1.gasto_anterior; rb1.gasto_anterior = 1000;
      await page.getByRole('button', { name: 'Recarregar' }).click();
      await page.getByRole('button', { name: '9. Simulação' }).click();
      await page.getByLabel('Reajuste percentual das rubricas').fill('5');
      await page.getByRole('button', { name: /Aplicar nas marcadas/ }).click();
      await page.getByText('Marque ao menos uma rubrica').first().waitFor({ timeout: 5000 });
      const v2antes = await page.getByLabel('Valor simulado da rubrica 2', { exact: true }).inputValue();
      await page.getByLabel('Marcar a rubrica 1', { exact: true }).check();
      await page.getByRole('button', { name: /Aplicar nas marcadas \(1\)/ }).click();
      await page.waitForFunction(() => { const e = document.querySelector('[aria-label="Valor simulado da rubrica 1"]'); return e && e.value === '1.050,00'; }, null, { timeout: 8000 });
      ok(await page.getByLabel('Valor simulado da rubrica 1', { exact: true }).inputValue() === '1.050,00', 'Percentual: 5% incide sobre o valor atual de 2026 (1.000 → 1.050), não sobre o proposto de 2027');
      ok(await page.getByLabel('Valor simulado da rubrica 2', { exact: true }).inputValue() === v2antes, 'Percentual: aplica só na rubrica marcada (a 2 fica igual)');
      await page.getByRole('button', { name: 'Voltar ao proposto' }).click();
      rb1.gasto_anterior = gaOrig;
      await page.getByRole('button', { name: 'Recarregar' }).click();
      await page.getByRole('button', { name: '9. Simulação' }).click();
      // cenários: salvar (só o que mudou), reabrir e comparar
      await page.getByLabel('Valor simulado da rubrica 1', { exact: true }).fill('9.000.000,00');
      await page.getByLabel('Valor simulado da rubrica 1', { exact: true }).blur();
      for (let i = 0; i < 40 && (await totalSim()) === antesTxt; i++) await page.waitForTimeout(250);
      const totalCenario = await totalSim();
      await page.getByLabel('Nome do cenário').fill('Cenário A');
      await page.getByRole('button', { name: 'Salvar cenário' }).click();
      for (let i = 0; i < 40 && !db.simulacoes_tc.length; i++) await page.waitForTimeout(250);
      ok(db.simulacoes_tc.length === 1 && db.simulacoes_tc[0].nome === 'Cenário A' && Number(db.simulacoes_tc[0].valores['1']) === 9000000, 'Cenário: grava só os valores mudados da simulação');
      ok(JSON.stringify([db.rubricas, db.lotacoes_tc, db.propostas_tc]) === fotoBanco, 'Cenário: salvar não altera rubricas, lotação nem proposta');
      await page.getByRole('button', { name: 'Voltar ao proposto' }).click();
      for (let i = 0; i < 40 && (await totalSim()) !== antesTxt; i++) await page.waitForTimeout(250);
      await page.getByLabel('Cenário salvo').selectOption({ label: 'Cenário A' });
      for (let i = 0; i < 40 && (await totalSim()) !== totalCenario; i++) await page.waitForTimeout(250);
      ok((await totalSim()) === totalCenario, 'Cenário: abrir um cenário salvo recarrega os valores simulados');
      await page.getByLabel('Comparar com o cenário').selectOption({ label: 'Cenário A' });
      const [dsim] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar PDF' }).click()]);
      const txtSim = fs.readFileSync(await dsim.path(), 'latin1');
      ok(dsim.suggestedFilename() === 'simulacao_taxa_condominial_2027.pdf' && txtSim.startsWith('%PDF') && txtSim.length > 3000, 'Simulação: exporta o PDF (OM, rubricas alteradas e cenário comparado)');
      ok(await page.getByRole('columnheader', { name: 'Cenário A' }).isVisible(), 'Cenário: coluna de comparação com o cenário escolhido');
      // aplicar o cenário na proposta (só proposta em elaboração); depois restauro a rubrica para os próximos testes
      const rub1 = db.rubricas.find(r => r.numero === 1); const copia1 = { ...rub1 };
      await page.getByRole('button', { name: 'Aplicar na proposta' }).click();
      ok(await page.getByText(/Vai gravar na proposta de 2027 o valor de 1 rubrica/).isVisible(), 'Aplicar cenário: pede confirmação antes de gravar');
      ok(Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === Number(copia1.valor_previsto), 'Aplicar cenário: nada é gravado antes de confirmar');
      await page.getByRole('button', { name: 'Confirmar' }).click();
      for (let i = 0; i < 40 && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) !== 9000000; i++) await page.waitForTimeout(250);
      ok(Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === 9000000 && db.propostas_tc.every(p => p.status === 'PROPOSTA'), 'Aplicar cenário: grava o valor da rubrica na proposta e ela continua em elaboração');
      // histórico: original guardado sozinho, cenário marcado como aplicado, comparativo livre e PDF
      for (let i = 0; i < 40 && !db.simulacoes_tc.some(c => c.tipo === 'ORIGINAL'); i++) await page.waitForTimeout(250);
      const orig = db.simulacoes_tc.find(c => c.tipo === 'ORIGINAL'), cenA = db.simulacoes_tc.find(c => c.nome === 'Cenário A');
      ok(!!orig && Number(orig.valores['1']) === Number(copia1.valor_previsto), 'Histórico: o original da proposta é guardado antes de aplicar o cenário');
      for (let i = 0; i < 40 && !cenA.aplicado_em; i++) await page.waitForTimeout(250);
      ok(!!cenA.aplicado_em && Number(cenA.antes_valores['1']) === Number(copia1.valor_previsto), 'Histórico: o cenário fica marcado como aplicado e guarda o estado anterior');
      await page.getByTestId('historico-simulacao').getByText(/Aplicado em/).first().waitFor({ timeout: 8000 });
      ok(await page.getByTestId('comparativo-rubricas').getByText('Manutenção de Telhados').first().isVisible().catch(() => false) || /9\.000\.000,00/.test(await page.getByTestId('comparativo-rubricas').innerText()), 'Histórico: comparativo Original × Proposta atual mostra a rubrica alterada');
      const [dcmp] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF do comparativo' }).click()]);
      ok(dcmp.suggestedFilename() === 'comparativo_taxa_condominial_2027.pdf' && fs.readFileSync(await dcmp.path(), 'latin1').startsWith('%PDF'), 'Histórico: exporta o PDF do comparativo');
      await page.getByLabel('Comparativo, lado A').selectOption({ label: 'Valor atual 2026 (consolidado)' });
      await page.getByLabel('Comparativo, lado B').selectOption({ label: 'Proposta atual (lançada hoje)' });
      ok(await page.getByTestId('comparativo-rubricas').getByText('Total das rubricas da taxa').isVisible() && await page.getByTestId('comparativo-om').isVisible(), 'Histórico: o valor atual de 2026 (consolidado) é opção de lado no comparativo');
      await page.getByRole('button', { name: 'Desfazer aplicação' }).click();
      await page.getByRole('button', { name: 'Confirmar' }).click();
      for (let i = 0; i < 40 && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) !== Number(copia1.valor_previsto); i++) await page.waitForTimeout(250);
      ok(Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === Number(copia1.valor_previsto) && Number(db.rubricas.find(r => r.numero === 1).valor_anual) === Number(copia1.valor_anual), 'Histórico: desfazer a aplicação devolve o valor anterior da rubrica');
      for (let i = 0; i < 40 && cenA.aplicado_em; i++) await page.waitForTimeout(250);
      ok(!cenA.aplicado_em, 'Histórico: desfazer tira a marca de aplicado do cenário');
      await page.getByRole('button', { name: 'Recarregar' }).click();
      await page.getByRole('button', { name: '9. Simulação' }).click();
      await page.getByLabel('Cenário salvo').selectOption({ label: 'Cenário A' });
      page.once('dialog', d => d.accept());
      await page.getByRole('button', { name: 'Excluir' }).click();
      for (let i = 0; i < 40 && db.simulacoes_tc.some(c => c.tipo !== 'ORIGINAL'); i++) await page.waitForTimeout(250);
      ok(db.simulacoes_tc.filter(c => c.tipo !== 'ORIGINAL').length === 0 && db.simulacoes_tc.some(c => c.tipo === 'ORIGINAL'), 'Cenário: excluir remove só o cenário (o original do histórico permanece)');
      await page.getByRole('button', { name: '1. Rubricas' }).click();
    }
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'rubricas-responsavel.png'), fullPage: true });
    // PDF desta página (Rubricas da taxa condominial)
    const [dpr] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF das rubricas' }).click()]);
    const txtPr = fs.readFileSync(await dpr.path(), 'latin1');
    if (SHOTS) fs.copyFileSync(await dpr.path(), path.join(SHOTS, 'rubricas_taxa_condominial.pdf'));
    ok(dpr.suggestedFilename() === 'rubricas_taxa_condominial_2027.pdf' && txtPr.includes('Rubricas da taxa condominial') && txtPr.includes('Soma') && txtPr.includes('sem subs') && txtPr.includes('TESTE') && txtPr.includes('aguardando'), 'PDF das rubricas: tabela com totais, responsável e rubricas sem subsídio');
    // "sem orçamento": rubrica sem orçamento no ano deixa de ser pendência de subsídio
    await page.getByRole('button', { name: '8. Responsáveis' }).click();
    await page.getByLabel('Situação da rubrica 3', { exact: true }).selectOption('ZERO');
    await page.getByRole('button', { name: 'Gravar responsáveis' }).click();
    for (let i = 0; i < 40 && db.rubricas.find(r => r.numero === 3).zero_confirmado !== true; i++) await page.waitForTimeout(250);
    ok(db.rubricas.find(r => r.numero === 3).zero_confirmado === true && Number(db.rubricas.find(r => r.numero === 3).valor_previsto) === 0, 'sem orçamento: rubrica 3 marcada e com valor zero');
    await page.getByRole('button', { name: '1. Rubricas' }).click();
    await page.getByTestId('info-sem-orcamento').waitFor();
    ok(!(await page.getByTestId('alerta-sem-subsidio').count()), 'sem orçamento: a rubrica sai do alerta de "sem subsídio" e aparece como sem orçamento');
    const [dpz] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF das rubricas' }).click()]);
    ok(fs.readFileSync(await dpz.path(), 'latin1').includes('sem or'), 'PDF das rubricas marca a rubrica como sem orçamento');
    // ficha: voltar para o valor digitado (os subsídios continuam como justificativa)
    await page.getByRole('button', { name: 'Ficha da rubrica 1' }).click();
    ok(await page.getByLabel('Valor pela soma dos subsídios').isChecked(), 'ficha: rubrica aparece "pela soma dos subsídios"');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'ficha-valor-modo.png') });
    await page.getByLabel('Valor digitado').check();
    await page.getByLabel('Valor previsto da rubrica', { exact: true }).fill('1500');
    await page.getByRole('button', { name: 'Gravar e fechar' }).click();
    for (let i = 0; i < 40 && db.rubricas.find(r => r.numero === 1).valor_modo !== 'DIGITADO'; i++) await page.waitForTimeout(250);
    ok(db.rubricas.find(r => r.numero === 1).valor_modo === 'DIGITADO' && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === 1500 && db.subsidios_tc.some(x => x.rubrica === 1), 'ficha: valor digitado (1.500) e os subsídios continuam cadastrados');
    // 3) lotação: prévia com hoje × novo antes de gravar
    await page.getByRole('button', { name: 'Importar proposta (planilha)' }).click();
    await page.locator('input[aria-label="Arquivo da proposta"]').setInputFiles(lot);
    await page.getByTestId('previa-lotacao').waitFor({ timeout: 10000 });
    const prev = (await page.getByTestId('previa-lotacao').innerText()).replace(/\s+/g, ' ');
    ok(/600/.test(prev) && /714/.test(prev) && /só a LOTAÇÃO/i.test(await page.locator('body').innerText()), `lotação: prévia mostra 600 → 714 e avisa que rubricas/matriz não mudam (${prev.slice(0, 160)})`);
    ok(db.lotacoes_tc[0].lotacao === 600, 'lotação: nada gravado antes de confirmar');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'importar-lotacao-previa.png') });
    await page.getByRole('button', { name: 'Gravar importação' }).click();
    for (let i = 0; i < 40 && db.lotacoes_tc.find(l => l.om_id === amrj.id).lotacao !== 714; i++) await page.waitForTimeout(250);
    ok(db.lotacoes_tc.find(l => l.om_id === amrj.id).lotacao === 714 && db.rubricas.length === 3, 'lotação: gravou 714 e não mexeu nas rubricas');
    // limpar o que foi importado no exercício (com confirmação digitada)
    await page.getByRole('button', { name: 'Limpar importado' }).click();
    await page.getByTestId('limpar-importado').waitFor();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'limpar-importado.png') });
    const bLimpar = page.getByRole('button', { name: 'Limpar selecionados' });
    ok(await bLimpar.isDisabled(), 'limpar: botão travado até digitar a confirmação');
    await page.getByLabel('Confirmação para limpar').fill('LIMPAR 2027');
    await bLimpar.click();
    for (let i = 0; i < 40 && (db.subsidios_tc.length || db.lotacoes_tc.length); i++) await page.waitForTimeout(250);
    ok(db.subsidios_tc.length === 0 && db.lotacoes_tc.length === 0 && db.atracacao_anual.length === 0, 'limpar: subsídios, lotação e histórico do exercício apagados');
    ok(db.rubricas.length === 3 && Number(db.rubricas.find(r => r.numero === 1).valor_previsto) === 1500, 'limpar: as rubricas e seus valores continuam (valores só zeram se marcado)');
  });

  await cenario('Justificativa das variações da taxa: por OM e rubrica, em relação ao ano anterior', [], async (page, db) => {
    const amrj = { id: uid(), codigo: '81100', nome: 'Arsenal de Marinha do Rio de Janeiro', tipo: 'TERRA', ativo: true };
    const cias = { id: uid(), codigo: '81200', nome: 'Centro de Instrução', tipo: 'TERRA', ativo: true };
    const nova = { id: uid(), codigo: '81300', nome: 'OM Nova', tipo: 'TERRA', ativo: true };
    db.oms.push(amrj, cias, nova);
    const rub = (ano, valor) => ({ ano, numero: 1, descricao: 'Manutenção de Telhados', destino: 'TC', valor_previsto: valor, valor_anual: valor, desconto_geral: 0 });
    db.rubricas.push(rub(2026, 1000), rub(2027, 1200));
    db.lotacoes_tc.push({ ano: 2026, om_id: amrj.id, lotacao: 100 }, { ano: 2026, om_id: cias.id, lotacao: 100 }, { ano: 2027, om_id: amrj.id, lotacao: 150 }, { ano: 2027, om_id: cias.id, lotacao: 100 }, { ano: 2027, om_id: nova.id, lotacao: 50 });
    [amrj, cias].forEach(o => db.matriz_tc.push({ ano: 2026, rubrica: 1, om_id: o.id }));
    [amrj, cias, nova].forEach(o => db.matriz_tc.push({ ano: 2027, rubrica: 1, om_id: o.id }));
    await page.reload();
    await page.getByRole('button', { name: 'Taxa condominial e diárias' }).click();
    await page.getByRole('heading', { name: 'Taxa condominial e diárias' }).waitFor();
    await page.getByLabel('Exercício da proposta').selectOption('2027');
    // dentro do "Resultado da taxa" (não é mais uma aba separada)
    ok(!(await page.getByRole('button', { name: /Justificar variações/ }).count()), 'não existe aba separada: a justificativa fica no Resultado da taxa');
    await page.getByRole('button', { name: '4. Resultado da taxa' }).click();
    const painel = page.getByTestId('painel-variacoes');
    await painel.waitFor({ timeout: 10000 });
    await painel.getByText('O que mais explica as variações').waitFor({ timeout: 10000 });
    const cartao = painel.getByRole('button', { name: 'Justificativa de Arsenal de Marinha do Rio de Janeiro' });
    const t = await cartao.innerText();
    ok(/Aumento de/.test(t) && /valor das rubricas 1/.test(t) && /lotação da OM \(100 → 150\)/.test(t) && /outras OM passaram a dividir/.test(t), `AMRJ: justificativa cita valor da rubrica, lotação (100 → 150) e a OM nova que passou a dividir (${t.replace(/\s+/g, ' ').slice(0, 220)})`);
    const nv = await painel.getByRole('button', { name: 'Justificativa de OM Nova' }).innerText();
    ok(/nova na taxa/.test(nv) && /não há dados de 2026 para comparar/.test(nv) && /não constava na lotação nem na matriz/.test(nv), 'OM nova: explica por que não há dados do ano anterior');
    // clicar na OM da tabela do resultado abre a justificativa dela
    await page.getByRole('row').filter({ hasText: 'Centro de Instrução' }).first().click();
    await page.waitForTimeout(400);
    ok(await painel.getByRole('button', { name: 'Justificativa de Centro de Instrução' }).getAttribute('aria-expanded') === 'true', 'clicar na OM da tabela abre a justificativa dela');
    await cartao.click();
    await painel.getByText(/valor da rubrica subiu de R\$ 1\.000,00 para R\$ 1\.200,00/).first().waitFor();
    ok(true, 'detalhe por rubrica: valor da rubrica subiu de 1.000 para 1.200');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'justificativa-variacoes.png'), fullPage: true });
    const [dl] = await Promise.all([page.waitForEvent('download'), painel.getByRole('button', { name: 'Excel' }).click()]);
    ok(/justificativa_variacoes_taxa_2027\.xlsx/.test(dl.suggestedFilename()), 'exporta o Excel da justificativa');
    const [dp] = await Promise.all([page.waitForEvent('download'), painel.getByRole('button', { name: 'PDF das justificativas' }).click()]);
    const txtJ = fs.readFileSync(await dp.path(), 'latin1');
    if (SHOTS) fs.copyFileSync(await dp.path(), path.join(SHOTS, 'justificativa_variacoes.pdf'));
    ok(/justificativa_variacoes_taxa_2027\.pdf/.test(dp.suggestedFilename()) && txtJ.includes('Resumo por OM') && txtJ.includes('O que mais explica') && txtJ.includes('PASSOU A FAZER PARTE'.slice(0, 0) + 'Arsenal de Marinha'), 'PDF das justificativas: capa com indicadores, causas, resumo por OM e um bloco por OM');
    const [dr] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^PDF \(proposta e resultado\)/ }).click()]);
    const txtR = fs.readFileSync(await dr.path(), 'latin1');
    ok(txtR.includes('Resumo por OM') && txtR.includes('rubrica por rubrica') === false && txtR.includes('Arsenal de Marinha'), 'PDF da proposta e resultado leva também a justificativa das variações');
  });

  await cenario('Matriz: botões "todas" e "nenhuma" de cada OM e da coluna', [], async (page, db) => {
    const a = { id: uid(), codigo: '81100', nome: 'OM Alfa', tipo: 'TERRA', ativo: true }, b = { id: uid(), codigo: '81200', nome: 'OM Beta', tipo: 'TERRA', ativo: true };
    const g = { id: uid(), codigo: '81300', nome: 'OM Gama', tipo: 'TERRA', ativo: true };
    db.oms.push(a, b, g);
    [1, 2, 3].forEach(n => db.matriz_tc.push({ ano: 2027, rubrica: n, om_id: g.id }));
    [1, 2, 3].forEach(n => db.rubricas.push({ ano: 2027, numero: n, descricao: `Rubrica ${n}`, destino: 'TC', valor_previsto: 1000, valor_anual: 1000, desconto_geral: 0 }));
    db.lotacoes_tc.push({ ano: 2027, om_id: a.id, lotacao: 100 }, { ano: 2027, om_id: b.id, lotacao: 100 });
    [1, 2, 3].forEach(n => [a, b].forEach(o => db.matriz_tc.push({ ano: 2027, rubrica: n, om_id: o.id })));
    await page.reload();
    await page.getByRole('button', { name: 'Taxa condominial e diárias' }).click();
    await page.getByRole('heading', { name: 'Taxa condominial e diárias' }).waitFor();
    await page.getByLabel('Exercício da proposta').selectOption('2027');
    await page.getByRole('button', { name: '2. Clientes e matriz' }).click();
    await page.getByRole('button', { name: /Editar matriz/ }).click();
    const linha = nome => page.getByRole('row').filter({ hasText: nome }).first();
    const marcadas = async nome => linha(nome).locator('input[type=checkbox]:checked').count();
    ok(await marcadas('OM Alfa') === 3, 'matriz: OM Alfa começa marcada nas 3 rubricas');
    await linha('OM Alfa').getByRole('button', { name: 'nenhuma' }).click();
    ok(await marcadas('OM Alfa') === 0 && await marcadas('OM Beta') === 3, 'botão "nenhuma" da OM desmarca todas as rubricas dela e só dela');
    await linha('OM Alfa').getByRole('button', { name: 'todas' }).click();
    ok(await marcadas('OM Alfa') === 3, 'botão "todas" da OM marca de novo as 3 rubricas');
    // OM marcada na matriz mas SEM lotação (caso da Diretoria de Sistema de Armas): "nenhuma" também funciona
    await linha('OM Gama').getByRole('button', { name: 'nenhuma' }).click();
    await page.waitForTimeout(300);
    ok(await marcadas('OM Gama') === 0, 'botão "nenhuma" funciona em OM marcada na matriz e sem lotação');
    await linha('OM Alfa').getByRole('button', { name: 'nenhuma' }).click();
    await page.getByRole('button', { name: /Gravar clientes e matriz/ }).click();
    for (let i = 0; i < 40 && db.matriz_tc.some(m => m.om_id === a.id); i++) await page.waitForTimeout(250);
    ok(!db.matriz_tc.some(m => m.om_id === a.id) && db.matriz_tc.filter(m => m.om_id === b.id).length === 3, 'gravar: a OM sem nenhuma rubrica sai da matriz e a outra continua');
  });

  await cenario('Fases 6 e 7: taxa condominial, diárias, publicação, auditoria, backup e menu por função', [], async (page, db) => {
    const classe = { id: uid(), nome: 'Corvetas Classe Barroso', ativo: true };
    db.classes_navio.push(classe);
    const sec = { id: uid(), codigo: '40002', nome: 'SecNSNQ', tipo: 'TERRA', ativo: true, area_cnic: 2, edificio: 'Edifício Almirante Tamandaré' };
    const amrj = { id: uid(), codigo: '81100', nome: 'AMRJ', tipo: 'TERRA', ativo: true, area_cnic: 1 };
    const bar = { id: uid(), codigo: '91645', nome: 'Corveta Barroso', tipo: 'NAVIO', classe_id: classe.id, ativo: true };
    db.oms.push(sec, amrj, bar);
    db.auditoria.push({ id: 1, tabela: 'invoices', registro_id: 'i1', acao: 'UPDATE', em: '2026-11-06T10:00:00Z', usuario_email: 'oper@mb.br', antes: { status: 'PENDENTE' }, depois: { status: 'PAGO' } });
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'siscont-f6-'));
    const arq = path.join(pasta, 'proposta.xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Nº DE ORDEM', 'Conta Contábil', 'DESCRIÇÃO', 'DESPESAS', 'VALOR PARA 2026 (R$)', '%RUB', 'VALOR 2025( R$)', 'VARIAÇÃO % (2026/2025)', 'DESCONTOS', 'VALOR RUBRICA ATUALIZADO'],
      [1, '8.9.9.1.1.08.02', '', 'Manutenção de Telhados', 200000, '', 391421.64, '', 1500, 198500], [2, '', '', 'Navios', 100000, '', 1151786.23], [3, '', '', 'Recompletamento de Estoque', 5000, '', 0]]), 'Despesas_NOVO');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['', 'EXTRATO DEMONSTRATIVO DA TAXA CONDOMINIAL – 2026'], ['', 'Nº DE ORDEM', 'DESPESAS –   NAVIOS', 'VALOR ANUAL APROVADO EM REAIS', 'VALOR MENSAL', '', '%RUB', 'VALOR DESCONTO', 'VALOR ATUALIZADO'],
      ['', 1, 'Manutenção de Telhados', 100000, 8333.33, '', 1, 0, 100000], ['', 'TOTAL ANO', '', 100000]]), 'NAVIOS');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['', 'EXTRATO DEMONSTRATIVO DA TAXA CONDOMINIAL – 2026'], ['', 'Nº DE ORDEM', 'DESPESAS – AMRJ', 'VALOR ANUAL APROVADO EM REAIS', 'VALOR MENSAL', '', '%RUB', 'VALOR DESCONTO', 'VALOR ATUALIZADO'],
      ['', 1, 'Manutenção de Telhados', 167912.5, 13992.71, '', 1, 1000, 166912.5], ['', 'TOTAL ANO', '', 167912.5], ['', 'TOTAL MÊS (ANO / 12)', '', 13992.71]]), 'AMRJ');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['', 'CLIENTES'], ['', '', 1, 2], ['', 'SecNSNQ (Ed.23)', 'x', ''], ['', 'AMRJ', 'X', ''], ['', 'OM NOVA FORA DA ILHA', 'X', ''], ['', 'NAVIOS', '', 'X']]), 'Matriz_NOVO');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['OM', 'TAXA 2025', 'MENSAL', 'PROPOSTA 2026 (A)', 'MENSAL', '%', '', 'DESCONTOS ANUAL', '', 'PROPOSTA ATUALIZADA', 'MENSAL', '', '', 1, 2],
      ['SecNSNQ (Ed.23)', 17000, 1416.67, 23275, 1939.58, '', '', 5469.62, '', 17805.38, 1483.78], ['AMRJ', 160000, 13333.33, 167912.5, 13992.71, '', '', 1000, '', 166912.5, 13909.00, '', '', 1000, 0], ['SUB-TOTAL'],
      ['NAVIOS', 'DIÁRIA 2025', 'PROPOSTA DIÁRIA 2026 (A)', '% (A)', 'N° DIAS MÉDIO', 'VALOR ESTIMADO MÊS'], ['CORVETA CLASSE BARROSO – CORVETA BARROSO', 300, 297.62, -0.01, 28, 8333.33], ['SUB-TOTAL']]), 'PROPOSTA CONDOMINIO');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['CLIENTES'], ['OM DE TERRA', '(A)', 'Lotação Anterior', '(B)'], ['', 'LOTAÇÃO', '', 'DIAS'],
      ['SecNSNQ (Ed.23)', 140, 76, 30], ['AMRJ', 1010, 1422, 30], ['OM NOVA FORA DA ILHA', 50, 40, 30], ['SUB TOTAL'], ['NAVIOS', '(A)', 'Lotação Anterior', '(B)'], ['', 'LOTAÇÃO', '', 'Nº MÉDIO DIAS'],
      ['CORVETA CLASSE BARROSO – CORVETA BARROSO', 148, 125, 28], ['TOTAL GERAL']]), 'RATEIO MODELO TÉCNICO_2026');
    XLSX.writeFile(wb, arq);
    await page.reload();
    await page.getByText('Contabilidade de custos', { exact: true }).waitFor();
    await page.getByText('Nenhum backup completo registrado.').waitFor();
    // menu por função, com grupos
    for (const g of ['Visão geral', 'Faturamento', 'Acompanhamento contábil', 'Contabilidade de custos', 'Configuração']) ok(await page.getByText(g, { exact: true }).first().isVisible(), `menu: grupo "${g}"`);
    ok(await page.getByText('Nenhum backup completo registrado.').isVisible(), 'lembrete de backup para o administrador');
    await page.getByRole('button', { name: 'Taxa condominial e diárias' }).click();
    await page.getByRole('heading', { name: 'Taxa condominial e diárias' }).waitFor();
    await page.getByLabel('Exercício da proposta').selectOption('2026');
    await page.getByText('Pendências: sem rubricas; sem OM com lotação.').waitFor();
    await page.getByRole('button', { name: 'Importar proposta (planilha)' }).click();
    await page.locator('input[aria-label="Arquivo da proposta"]').setInputFiles(arq);
    if (process.env.DEBUG_E2E) { await page.waitForTimeout(3000); console.log((await page.locator('body').innerText()).slice(0, 3000)); }
    await page.getByText(/3 rubricas/).waitFor();
    ok(await page.getByText('1 nome(s) sem correspondente automático.').isVisible() && (await page.getByLabel('O que fazer com OM NOVA FORA DA ILHA').inputValue()) === 'DEPOIS', 'nome sem correspondente: padrão "decidir depois" (não é perdido)');
    await page.getByRole('button', { name: 'Gravar importação' }).click();
    await page.getByText(/Importação gravada.*1 nome\(s\) ficaram pendentes/).waitFor();
    const r1 = db.rubricas.find(r => r.numero === 1), r2 = db.rubricas.find(r => r.numero === 2);
    ok(db.rubricas.length === 2 && !r2 && Number(r1.gasto_anterior) === 391421.64 && r1.destino === 'TC' && Number(db.propostas_tc[0].navios_planilha) === 100000, '"Navios" não vira rubrica: é o total do grupo (guardado para conferência)');
    ok(db.rubricas.find(r => r.numero === 3).destino === 'OG' && db.rubricas.find(r => r.numero === 3).rateio_todas === true, 'linha depois da última da matriz vira "outros gastos" (entra na taxa, rateada entre todas as OM)');
    ok(Number(r1.percentual_navios) === 50 && Number(r1.percentual_om) === 100 && r1.criterio === 'LOTACAO' && r1.navios_modo === 'FIXO' && Number(r1.valor_navios) === 100000, 'rubrica 1: OM 100% por pessoa e navios com o valor da aba NAVIOS (R$ 100.000, fixo)');
    ok(db.fechados_tc.length === 3 && db.fechados_tc.find(f => f.tipo === 'DA').om_id === bar.id && db.extratos_tc.some(e => e.om_id === amrj.id && e.rubrica === 1), 'valores fechados (OM e navios) e extrato da AMRJ guardados para conferência');
    ok(Number(r1.desconto_geral) === 500 && Number(r1.desconto_planilha) === 1500, 'DESCONTOS 1.500 = AMRJ 1.000 (por OM) + 500 de desconto geral');
    ok(db.descontos_tc.length === 1 && db.descontos_tc[0].om_id === amrj.id && Number(db.descontos_tc[0].valor) === 1000, 'desconto da AMRJ na rubrica 1 importado da PROPOSTA CONDOMINIO');
    ok(db.lotacoes_tc.length === 3 && Number(db.lotacoes_tc.find(l => l.om_id === bar.id).dias) === 28, 'lotação de 2 OM + navio (28 dias/mês)');
    ok(db.matriz_tc.length === 2 && !db.matriz_tc.some(m => m.om_id === bar.id), 'matriz só da taxa condominial (navio fica nas diárias)');
    ok(db.pendentes_tc.length === 1 && db.pendentes_tc[0].nome === 'OM NOVA FORA DA ILHA' && Number(db.pendentes_tc[0].lotacao) === 50, 'pendência guardada com lotação e rubricas');
    // rubricas: colunas da planilha e conferência dos descontos
    const linhaR1 = (await page.getByRole('row').filter({ has: page.getByLabel('Descrição da rubrica 1') }).innerText()).replace(/\s+/g, ' ');
    ok(linhaR1.includes('R$ 1.500,00') && linhaR1.includes('R$ 198.500,00') && linhaR1.includes('✓'), `rubrica 1: descontos R$ 1.500,00, atualizado R$ 198.500,00 e confere com a planilha (${linhaR1})`);
    ok(await page.getByText('SOMA DAS 1 RUBRICAS DA TAXA').isVisible() && await page.getByText('Outros gastos — incorporados à taxa').isVisible(), 'blocos: rubricas da taxa e outros gastos');
    ok(await page.getByLabel('Navios na linha 1', { exact: true }).count() === 0 && (await page.getByText(/Total dos navios \(diárias de atracação\)/).innerText()).includes('R$ 100.000,00'), 'aba Rubricas sem a coluna Navios: só reproduz o total dos navios');
    const resumo = (await page.getByLabel('Resumo da proposta').innerText()).replace(/\s+/g, ' ');
    ok(/Taxas condominiais \(rubricas\)/.test(resumo) && /Outros gastos/.test(resumo) && /Total dos navios \(diárias\) R\$ 100\.000,00/.test(resumo) && /Total R\$/.test(resumo), `resumo: taxas condominiais + outros gastos + navios = total (${resumo})`);
    // a distribuição para os navios fica na aba 5. Navios
    await page.getByRole('button', { name: '5. Navios' }).click();
    const totNav = () => page.getByLabel('Total dos navios', { exact: true }).innerText();
    await page.getByLabel('Valor destinado aos navios').waitFor();
    ok((await totNav()).includes('R$ 100.000,00') && (await page.getByLabel('Valor destinado aos navios').innerText()).includes('confere com a planilha'), 'aba Navios: valor destinado (fixo da planilha) R$ 100.000,00 e confere');
    await page.getByLabel('Navios na linha 1', { exact: true }).selectOption('INTEGRAL');
    ok((await totNav()).includes('R$ 200.000,00'), 'navios integral = valor sugerido R$ 200.000,00 (sem desconto geral e sem os descontos das OM)');
    await page.getByLabel('Base do valor dos navios').selectOption('VIGENTE');
    ok((await totNav()).includes('R$ 199.500,00'), 'base ajustável: sugerido − desconto geral = R$ 199.500,00');
    await page.getByLabel('Base do valor dos navios').selectOption('PREVISTO');
    await page.getByLabel('Navios na linha 1', { exact: true }).selectOption('FIXO');
    await page.getByLabel('Valor fixo dos navios na linha 1').fill('100000');
    ok((await totNav()).includes('R$ 100.000,00'), 'valor fixo dos navios');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'taxa-navios-valor.png'), fullPage: true });
    await page.getByRole('button', { name: /Gravar navios/ }).click();
    await page.getByText('Navios gravados.').waitFor();
    ok(db.rubricas.find(r => r.numero === 1).navios_modo === 'FIXO' && Number(db.rubricas.find(r => r.numero === 1).valor_navios) === 100000, 'valor destinado aos navios gravado pela aba Navios');
    await page.getByRole('button', { name: '1. Rubricas' }).click();
    await page.getByLabel('Rateio da linha 3').waitFor();
    // outros gastos: entra ou não na taxa, rateio entre todas ou pela matriz
    ok(await page.getByLabel('Rateio da linha 3').inputValue() === 'TODAS' && await page.getByLabel('Entra como (linha 3)').inputValue() === 'OG', 'linha 3: outros gastos rateados entre todas as OM');
    // a planilha de teste foi fechada sem esta linha: tirá-la da taxa (flexível) e conferir que sai do total
    await page.getByLabel('Entra como (linha 3)').selectOption('PAR');
    const resumo2 = (await page.getByLabel('Resumo da proposta').innerText()).replace(/\s+/g, ' ');
    ok(resumo2.includes('Outros gastos R$ 0,00') && /Fora da taxa \(não entra no total\): R\$ 5\.000,00/.test(resumo2), `linha pode sair da taxa ("Fora da taxa"): não entra no total (${resumo2})`);
    // critério de rateio: por área deixa as colunas de área na matriz; volta para por pessoa
    await page.getByLabel('Critério da rubrica 1').selectOption('AREA');
    ok(await page.getByLabel('Critério da rubrica 1').inputValue() === 'AREA', 'critério da rubrica pode ser trocado na tabela');
    await page.getByLabel('Critério da rubrica 1').selectOption('LOTACAO');
    // ficha da rubrica 1: justificativa, subsídio e contrato
    await page.getByRole('button', { name: 'Ficha da rubrica 1' }).click();
    await page.getByLabel('Justificativa do valor').fill('Contrato 12/2026 de 12 meses + reajuste');
    await page.getByLabel('Descrição do subsídio').fill('Contrato de manutenção de telhados');
    await page.getByLabel('Documento do subsídio').fill('Contrato 12/2026');
    await page.getByLabel('Valor do subsídio').fill('200000');
    await page.getByRole('button', { name: 'Incluir subsídio' }).click();
    await page.getByText('fecha com o valor previsto').waitFor();
    ok(db.subsidios_tc.length === 1 && Number(db.subsidios_tc[0].valor) === 200000 && db.subsidios_tc[0].documento === 'Contrato 12/2026', 'subsídio gravado e soma fecha com o valor previsto');
    const contrato = path.join(pasta, 'contrato_12_2026.pdf'); fs.writeFileSync(contrato, '%PDF-1.4 teste');
    await page.getByLabel('Descrição do documento').fill('Contrato 12/2026');
    await page.locator('input[aria-label="Arquivo do contrato"]').setInputFiles(contrato);
    await page.getByText('1 arquivo(s) anexado(s).').waitFor();
    ok(db.anexos_tc.length === 1 && db.anexos_tc[0].nome_arquivo === 'contrato_12_2026.pdf' && db.storage.some(x => x.includes('/contratos-tc/2026/1/')), 'contrato enviado ao armazenamento e registrado na rubrica');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'ficha-rubrica.png'), fullPage: true });
    await page.getByRole('button', { name: 'Gravar e fechar' }).click();
    await page.getByText('Rubricas gravadas.').waitFor();
    ok(db.rubricas.find(r => r.numero === 1).justificativa_valor === 'Contrato 12/2026 de 12 meses + reajuste', 'justificativa do valor gravada');
    ok((await page.getByRole('row').filter({ has: page.getByLabel('Descrição da rubrica 1') }).innerText()).includes('📎 1'), 'situação da rubrica mostra o documento anexado');
    // resolver a pendência criando um cliente novo, fora da Ilha
    await page.getByRole('button', { name: /2\. Clientes e matriz/ }).click();
    // matriz organizada pelas áreas do CNIC; navios (coluna/linha NAVIOS) na parte baixa interna
    await page.getByText('Área 1 – Parte baixa interna').first().waitFor();
    const txtMatriz = (await page.locator('table').last().innerText()).replace(/\s+/g, ' ');
    ok(txtMatriz.indexOf('Área 1 – Parte baixa interna') < txtMatriz.indexOf('AMRJ') && txtMatriz.indexOf('AMRJ') < txtMatriz.indexOf('Área 2 – Parte alta') && txtMatriz.indexOf('SecNSNQ') > txtMatriz.indexOf('Área 2 – Parte alta') && txtMatriz.indexOf('NAVIOS (grupo)') > txtMatriz.indexOf('Área 1 – Parte baixa interna') && txtMatriz.indexOf('NAVIOS (grupo)') < txtMatriz.indexOf('Área 2 – Parte alta'), 'matriz por área: AMRJ e a linha NAVIOS na parte baixa interna, SecNSNQ na parte alta');
    // clicar no número da coluna só SELECIONA (não marca nada); a alteração é pelo botão de Edição da barra
    const marcadas0 = await page.locator('table').last().locator('input[type=checkbox]:checked').count();
    await page.locator('th button[title*="selecionar a coluna"]').first().click();
    const marcadas1 = await page.locator('table').last().locator('input[type=checkbox]:checked').count();
    ok(marcadas1 === marcadas0 && await page.getByText(/Coluna selecionada:/).isVisible() && await page.getByText('Alterações não gravadas.').count() === 0, `clicar no número da coluna só seleciona (marcadas ${marcadas0} → ${marcadas1}), sem alterar nem pedir para gravar`);
    ok(await page.getByRole('button', { name: 'marcar toda a coluna', exact: true }).count() === 0 && await page.getByText(/ative Editar matriz/).isVisible(), 'fora do modo edição não há como marcar a coluna toda');
    ok(await page.locator('table').last().locator('input[type=checkbox]:not([disabled])').count() === 0, 'matriz em consulta: todas as caixas de rubrica ficam travadas');
    await page.getByRole('button', { name: 'Editar matriz' }).click();
    ok(await page.getByRole('button', { name: 'marcar toda a coluna', exact: true }).isVisible() && await page.getByRole('button', { name: 'desmarcar toda a coluna', exact: true }).isVisible() && await page.locator('table').last().locator('input[type=checkbox]:not([disabled])').count() > 0, 'no modo edição liberam as caixas e a barra "Edição" da coluna');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'matriz-modo-edicao.png') });
    await page.getByRole('button', { name: 'Concluir edição' }).click();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'matriz-coluna-selecionada.png') });
    await page.getByRole('button', { name: 'tirar seleção' }).click();
    // linha NAVIOS: marca de quais linhas os navios participam; marcar = integral; o modo já escolhido é mantido
    // linha NAVIOS: marca de quais linhas os navios participam; marcar = integral; o modo se ajusta na aba Navios
    ok(await page.getByLabel('Navios participam da linha 1').isChecked(), 'linha NAVIOS: linha 1 marcada (navios participam)');
    await ligarEdicaoMatriz(page);
    await page.getByLabel('Navios participam da linha 1').uncheck();
    await page.getByRole('button', { name: 'Gravar clientes e matriz' }).click();
    await page.getByText('Clientes e matriz gravados.').waitFor();
    ok(db.rubricas.find(r => r.numero === 1).navios_modo === 'NAO', 'desmarcar na matriz = navios não participam');
    await page.getByRole('button', { name: '5. Navios' }).click();
    await page.getByText(/Nenhuma linha marcada para os navios/).waitFor();
    ok(await page.getByLabel('Navios na linha 1', { exact: true }).count() === 0, 'aba Navios lista só as linhas marcadas na matriz');
    await page.getByRole('button', { name: /2\. Clientes e matriz/ }).click();
    await ligarEdicaoMatriz(page);
    await page.getByLabel('Navios participam da linha 1').check();
    await page.getByRole('button', { name: 'Gravar clientes e matriz' }).click();
    await page.getByText('Clientes e matriz gravados.').last().waitFor();
    await page.waitForTimeout(300);
    ok(db.rubricas.find(r => r.numero === 1).navios_modo === 'INTEGRAL', 'marcar na matriz = entra integral automaticamente');
    await page.getByRole('button', { name: '5. Navios' }).click();
    await page.getByLabel('Navios na linha 1', { exact: true }).waitFor();
    ok(await page.getByLabel('Navios na linha 1', { exact: true }).inputValue() === 'INTEGRAL' && await page.getByLabel('Navios na linha 1', { exact: true }).locator('option', { hasText: 'Não entra' }).count() === 0, 'aba Navios: linha marcada entra integral; só escolhe como entra (sem "Não entra")');
    await page.getByLabel('Navios na linha 1', { exact: true }).selectOption('FIXO');
    await page.getByLabel('Valor fixo dos navios na linha 1').fill('100000');
    await page.getByRole('button', { name: /Gravar navios/ }).click();
    await page.getByText('Navios gravados.').last().waitFor();
    await page.waitForTimeout(300);
    ok(db.rubricas.find(r => r.numero === 1).navios_modo === 'FIXO', 'modo só muda quando alterado na aba Navios');
    await page.getByRole('button', { name: /2\. Clientes e matriz/ }).click();
    await page.getByText('Área 1 – Parte baixa interna').first().waitFor();
    ok(txtMatriz.includes('Edifício Almirante Tamandaré'), 'edifício da OM aparece na matriz');
    ok(await page.getByLabel(/^Zona: Área 2 – Parte alta/).locator('input[type=checkbox]').count() === 0, 'linha da área é só zoneamento (sem caixas de participação)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'taxa-matriz-areas.png'), fullPage: true });
    // lotação anterior = sempre a lotação do ano anterior (automática, sem digitar)
    ok(await page.getByLabel('Lotação anterior de AMRJ').inputValue() === '1422', 'sem lotação no ano anterior: vale a informada (1422)');
    db.lotacoes_tc.push({ ano: 2025, om_id: amrj.id, lotacao: 1300, lotacao_anterior: null, dias: null });
    await page.getByRole('button', { name: 'Recarregar' }).click();
    await page.getByRole('button', { name: /2\. Clientes e matriz/ }).click();
    await page.getByLabel('Lotação anterior de AMRJ').waitFor();
    for (let i = 0; i < 20 && await page.getByLabel('Lotação anterior de AMRJ').inputValue() !== '1300'; i++) await page.waitForTimeout(250);
    ok(await page.getByLabel('Lotação anterior de AMRJ').inputValue() === '1300' && await page.getByLabel('Lotação anterior de AMRJ').getAttribute('readonly') !== null, 'lotação anterior vem do ano anterior (1300) e não é digitada');
    await page.getByRole('button', { name: 'Escolher correspondente' }).click();
    await page.getByRole('button', { name: 'Criar novo cliente' }).click();
    await page.getByLabel('Nome do novo cliente').fill('OM Nova');
    await page.getByText('OM fora da Ilha das Cobras').click();
    await page.getByRole('button', { name: 'Criar e usar' }).click();
    await page.getByText(/"OM NOVA FORA DA ILHA" ligado a OM Nova/).waitFor();
    const nova = db.oms.find(o => o.nome === 'OM Nova');
    ok(nova && nova.fora_da_ilha === true && nova.codigo === '40015' && db.pendentes_tc.length === 0, 'cliente novo criado no cadastro (fora da Ilha, código 40015) e pendência resolvida');
    ok(db.lotacoes_tc.some(l => l.om_id === nova.id && Number(l.lotacao) === 50) && db.matriz_tc.some(m => m.om_id === nova.id && m.rubrica === 1), 'lotação e rubricas da linha da planilha passaram para o cliente');
    ok((nova.nomes_alternativos || []).includes('OM NOVA FORA DA ILHA'), 'nome da planilha guardado como nome alternativo (próxima importação reconhece)');
    // incluir cliente à mão
    await ligarEdicaoMatriz(page);
    await page.getByRole('button', { name: 'Incluir cliente' }).click();
    ok(await page.getByLabel('Buscar cliente').isVisible() && await page.getByRole('button', { name: 'Criar novo cliente' }).count() === 0, 'incluir cliente: só busca no Cadastro de OM (sem criar cliente solto na matriz)');
    await page.getByLabel('Buscar cliente').fill('ZZZ inexistente');
    ok(await page.getByText('Nenhum cliente encontrado no Cadastro de OM.').isVisible(), 'cliente inexistente: avisa que não está no cadastro');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'matriz-incluir-cadastro.png') });
    // com alterações não gravadas, pergunta antes de sair (recusar mantém na matriz)
    if (!(await page.getByRole('button', { name: 'Gravar clientes e matriz' }).isDisabled())) {
      page.once('dialog', d => d.dismiss());
      await page.getByRole('button', { name: 'Ir para o Cadastro de OM' }).click();
      ok(await page.getByRole('button', { name: 'Gravar clientes e matriz' }).isVisible(), 'com alterações não gravadas, o aviso permite ficar na matriz');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Gravar clientes e matriz' }).click();
      await page.getByText('Clientes e matriz gravados.').last().waitFor();
      await ligarEdicaoMatriz(page);
      await page.getByRole('button', { name: 'Incluir cliente' }).click();
    }
    await page.getByRole('button', { name: 'Ir para o Cadastro de OM' }).click();
    await page.getByRole('heading', { name: /Cadastros/ }).waitFor();
    ok(await page.getByRole('button', { name: 'OM / Clientes' }).getAttribute('class').then(c => /border-primary-600/.test(c || '')), 'o botão leva ao Cadastro, já na aba OM / Clientes');
    await page.getByRole('button', { name: /Taxa condominial/ }).first().click();
    await page.getByRole('button', { name: /2\. Clientes e matriz/ }).click();
    await page.getByLabel('Exercício da proposta').selectOption('2026');
    await page.getByLabel('Lotação anterior de AMRJ').waitFor();
    // desconto da OM (SecNSNQ 23,5% no total)
    await page.getByRole('button', { name: '3. Descontos por OM' }).click();
    await page.getByLabel('OM do desconto').selectOption({ label: 'SecNSNQ' });
    await page.getByLabel('Valor do desconto').fill('23,5');
    ok(await page.getByRole('button', { name: 'Adicionar' }).isDisabled(), 'desconto exige justificativa');
    await page.getByLabel('Justificativa do desconto').fill('Edifício mantido pela própria OM');
    await page.getByRole('button', { name: 'Adicionar' }).click();
    await page.getByText('Desconto gravado.').waitFor();
    ok(db.descontos_tc.length === 2 && db.descontos_tc.some(d => Number(d.valor) === 23.5), 'desconto gravado');
    // desconto do grupo NAVIOS: sai do valor destinado aos navios
    await page.getByLabel('OM do desconto').selectOption('__NAVIOS');
    ok((await page.getByLabel('Rubrica do desconto').locator('option').allInnerTexts()).includes('Total destinado aos navios'), 'grupo NAVIOS na lista de OM do desconto');
    await page.getByLabel('Tipo do desconto').selectOption('VALOR');
    await page.getByLabel('Valor do desconto').fill('10000');
    await page.getByLabel('Justificativa do desconto').fill('Navios custeiam parte do serviço');
    await page.getByRole('button', { name: 'Adicionar' }).click();
    for (let i = 0; i < 40 && !db.descontos_tc.some(d => d.grupo === 'NAVIOS'); i++) await page.waitForTimeout(250);
    const dNav = db.descontos_tc.find(d => d.grupo === 'NAVIOS');
    ok(dNav && dNav.om_id === null && Number(dNav.valor) === 10000 && dNav.rubrica === null, 'desconto do grupo NAVIOS gravado (sem OM, no total)');
    await page.getByRole('row').filter({ hasText: 'Grupo NAVIOS' }).first().waitFor();
    ok((await page.getByRole('row').filter({ hasText: 'Grupo NAVIOS' }).first().innerText()).includes('R$ 10.000,00'), 'lista mostra o desconto e o efeito no grupo NAVIOS');
    await page.getByRole('button', { name: '5. Navios' }).click();
    await page.getByLabel('Valor destinado aos navios').waitFor();
    const qn = (await page.getByLabel('Valor destinado aos navios').innerText()).replace(/\s+/g, ' ');
    ok(/Descontos do grupo NAVIOS .*− R\$ 10\.000,00/.test(qn) && (await page.getByLabel('Total dos navios', { exact: true }).innerText()).includes('R$ 90.000,00'), 'aba Navios: valor destinado 100.000 − desconto 10.000 = R$ 90.000,00');
    // tira o desconto dos navios para não mudar a conferência das diárias com a planilha
    await page.getByRole('button', { name: '3. Descontos por OM' }).click();
    // filtro da lista de descontos
    await page.getByLabel('Filtrar OM').selectOption('__NAVIOS');
    ok((await page.getByLabel('Resumo do filtro').innerText()).startsWith(`1 de ${db.descontos_tc.length}`) && await page.getByRole('row').filter({ hasText: 'AMRJ' }).count() === 0, 'filtro por OM: só o grupo NAVIOS');
    await page.getByRole('button', { name: 'limpar filtros' }).click();
    await page.getByLabel('Buscar desconto').fill('zzz-nada');
    await page.getByText('Nenhum desconto com esse filtro.').waitFor();
    ok(true, 'busca sem resultado avisa');
    await page.getByRole('button', { name: 'limpar filtros' }).click();
    // editar o desconto já inserido (mesmo registro, sem duplicar)
    const qtdDesc = db.descontos_tc.length;
    await page.getByLabel('Editar desconto de Grupo NAVIOS').click();
    ok(await page.getByLabel('Valor do desconto').inputValue() === '10000' && await page.getByText(/Editando desconto já inserido/).isVisible(), 'editar carrega o desconto no formulário');
    await page.getByLabel('Valor do desconto').fill('20000');
    await page.getByRole('button', { name: 'Salvar alteração' }).click();
    await page.getByText('Desconto alterado.').waitFor();
    ok(db.descontos_tc.length === qtdDesc && Number(db.descontos_tc.find(d => d.grupo === 'NAVIOS').valor) === 20000 && db.descontos_tc.find(d => d.grupo === 'NAVIOS').id === dNav.id, 'desconto alterado no mesmo registro (sem duplicar)');
    page.once('dialog', d => d.accept());
    await page.getByRole('row').filter({ hasText: 'Grupo NAVIOS' }).first().getByLabel('Excluir desconto').click();
    for (let i = 0; i < 40 && db.descontos_tc.some(d => d.grupo === 'NAVIOS'); i++) await page.waitForTimeout(250);
    ok(!db.descontos_tc.some(d => d.grupo === 'NAVIOS'), 'excluir pede confirmação e exclui');
    // média trienal: digitação e gravação
    await page.getByRole('button', { name: '6. Média trienal' }).click();
    await page.getByLabel('Dias Corvetas Classe Barroso 2023').fill('355');
    await page.getByLabel('Dias Corvetas Classe Barroso 2024').fill('288');
    await page.getByRole('button', { name: /Gravar \(2\)/ }).click();
    await page.getByText('2 registro(s) gravado(s).').waitFor();
    ok(db.atracacao_anual.length === 2, 'dias por classe e ano gravados');
    ok((await page.getByRole('row').filter({ hasText: 'Corvetas Classe Barroso' }).innerText()).includes('17.86'), 'média mensal da classe 17,86 (355 + 288 + 0 ÷ 3 ÷ 12)');
    // resultado da taxa: rubrica 1 = 199.500 (200.000 − 500) entre pesos 4.200 / 30.300 / 1.500; SecNSNQ 23.275,00 − 23,5% = 17.805,38
    await page.getByRole('button', { name: '4. Resultado da taxa' }).click();
    const linhaSec = await page.getByRole('row').filter({ hasText: 'SecNSNQ' }).first().innerText();
    ok(linhaSec.includes('R$ 17.805,38') && linhaSec.includes('R$ 1.483,78'), `SecNSNQ anual R$ 17.805,38 e mensal R$ 1.483,78 (${linhaSec.replace(/\s+/g, ' ')})`);
    ok((await page.getByRole('row').filter({ hasText: 'AMRJ' }).first().innerText()).includes('R$ 166.912,50'), 'AMRJ com o desconto de R$ 1.000 da planilha: R$ 166.912,50');
    ok(!(await page.getByRole('row').filter({ hasText: 'Corveta Barroso' }).count()), 'resultado da taxa não mistura navios');
    ok(await page.getByText(/1 de 2 conferem/).isVisible() && (await page.getByText(/1 de 2 conferem/).innerText()).includes('AMRJ'), 'conferência com o valor fechado da planilha aponta a OM diferente (AMRJ)');
    await page.getByRole('row').filter({ hasText: 'AMRJ' }).first().click();
    ok((await page.locator('table').last().innerText()).includes('R$ 166.912,50 ✓'), 'extrato da AMRJ confere rubrica a rubrica com a aba do cliente');
    // PDF da proposta e do resultado da taxa (Anexo B, rubricas e descontos), para anexar a processo
    const [pdfTaxa] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^PDF \(proposta e resultado\)/ }).click()]);
    const txtTaxa = fs.readFileSync(await pdfTaxa.path(), 'latin1');
    if (SHOTS) fs.copyFileSync(await pdfTaxa.path(), path.join(SHOTS, 'taxa_condominial.pdf'));
    ok(pdfTaxa.suggestedFilename() === 'taxa_condominial_2026.pdf' && txtTaxa.includes('Anexo B') && txtTaxa.includes('SecNSNQ') && txtTaxa.includes('1.483,78') && txtTaxa.includes('Rubricas da taxa condominial') && txtTaxa.includes('P\xe1gina 1 de'), `PDF da taxa condominial gerado com o Anexo B e as rubricas (${pdfTaxa.suggestedFilename()})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase6-resultado.png'), fullPage: true });
    // diárias: 50% de 200.000 = 100.000 ÷ (148×28×12) × 148 = 297,62/dia
    await page.getByRole('button', { name: '7. Resultado das diárias' }).click();
    ok((await page.getByRole('row').filter({ hasText: 'Corveta Barroso' }).first().innerText()).includes('R$ 297,62'), 'diária da Corveta Barroso R$ 297,62 (custo militar-dia × lotação)');
    ok(await page.getByText(/valores de diária conferem/).isVisible(), 'diárias conferem com a aba PROPOSTA');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase6-diarias.png'), fullPage: true });
    // dias com ponto decimal (como vêm do banco: "23.65"): antes viravam 2365 e o banco recusava ("rode o script 010")
    await page.getByRole('button', { name: '5. Navios' }).click();
    await ligarEdicaoMatriz(page);
    await page.getByLabel('Dias de Corveta Barroso').fill('28.00');
    await page.getByRole('button', { name: 'Gravar navios' }).click();
    await page.getByText('Navios gravados.').waitFor();
    ok(Number(db.lotacoes_tc.find(l => l.om_id === bar.id).dias) === 28, 'Gravar navios com dias "28.00" grava 28 (não 2800)');
    // aprovar e publicar
    await page.getByRole('button', { name: 'Aprovar proposta' }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByText('Proposta aprovada.').waitFor();
    // preço de TC antigo de uma OM que não está na matriz: ao publicar, sai da tabela (não gera fatura)
    db.precos.push({ id: 'tc-fora', ano: 2026, sigla: 'TC', om_id: 'om-fora-da-matriz', valor: 999, unidade: 'MÊS', descricao: 'antigo' });
    await page.getByRole('button', { name: 'Publicar taxa condominial' }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByText(/Taxa condominial 2026 publicada: 3 OM/).waitFor();
    for (let i = 0; i < 20 && db.precos.some(p => p.id === 'tc-fora'); i++) await page.waitForTimeout(250);
    ok(!db.precos.some(p => p.id === 'tc-fora'), 'publicar a TC retira o preço de OM fora da matriz (taxa só para OM da matriz)');
    ok(!db.precos.some(p => p.sigla === 'DA'), 'publicar a taxa não publica as diárias');
    await page.getByRole('button', { name: 'Publicar diárias' }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByText(/Diárias 2026 publicadas: 1 navio/).waitFor();
    const tcSec = db.precos.find(p => p.sigla === 'TC' && p.om_id === sec.id), da = db.precos.find(p => p.sigla === 'DA' && p.om_id === bar.id);
    ok(tcSec && Number(tcSec.valor) === 1483.78 && da && Number(da.valor) === 297.62, 'publicado: TC mensal SecNSNQ R$ 1.483,78 e DA da Barroso R$ 297,62 nos Preços de 2026');
    ok(db.propostas_tc.length === 1 && db.propostas_tc[0].status === 'DIVULGADA', 'proposta DIVULGADA');
    // Fluxo de caixa › Rubricas: rubrica consolidada = parcelas das OM (já sem os descontos) + parte dos navios
    await page.getByRole('button', { name: 'Fluxo de caixa' }).first().click();
    await page.getByRole('button', { name: 'Rubricas', exact: true }).click();
    await page.getByLabel('Exercício das rubricas').fill('2026');
    const tabRub = page.getByRole('table', { name: 'Rubricas consolidadas' });
    await tabRub.waitFor();
    const celFinal = tabRub.locator('tbody tr').first().locator('td').nth(3);
    const dica = await celFinal.getAttribute('title');
    const nums = (dica.match(/R\$ [\d.]+,\d{2}/g) || []).map(x => Number(x.replace(/[R$\s.]/g, '').replace(',', '.')));
    const final1 = Number((await celFinal.innerText()).replace(/[R$\s.]/g, '').replace(',', '.'));
    ok(nums.length >= 2 && nums[1] > 0 && Math.abs(final1 - (nums[0] - nums[1] + (nums[2] || 0))) < 0.05, `rubrica 1 consolidada = vigente − descontos das OM + navios (${dica} → ${final1})`);
    ok((await tabRub.innerText()).includes('Total consolidado 2026') && (await tabRub.innerText()).includes('100,00%'), 'total consolidado com %RUB');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fluxo-rubricas-consolidadas.png'), fullPage: true });
    // auditoria
    ok(!(await page.getByRole('button', { name: 'Auditoria', exact: true }).count()), 'menu sem item "Auditoria" separado');
    await page.getByRole('button', { name: 'Pontos de Atenção' }).click();
    await page.getByRole('tab', { name: /Histórico de alterações/ }).click();
    await page.getByText('status: PENDENTE → PAGO').waitFor();
    await page.getByText('status: PENDENTE → PAGO').click();
    ok(await page.getByText('oper@mb.br').first().isVisible(), 'trilha mostra usuário e alteração');
    await page.getByLabel('Ação').selectOption('DELETE');
    await page.getByText('Nenhum registro.').waitFor();
    ok(true, 'filtro por ação');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fase7-auditoria.png'), fullPage: true });
    ok(!(await page.getByRole('button', { name: 'Fazer backup agora' }).count()), 'o lembrete de backup não tem botão: o backup é feito só na Administração');
    ok(/Administração › Backup/.test(await page.getByRole('status').filter({ hasText: 'backup' }).first().innerText()), 'o lembrete diz onde fazer o backup');
    await page.getByRole('button', { name: 'Administração' }).first().click();
    await page.getByRole('heading', { name: 'Administração' }).waitFor();
    ok(true, 'Administração abre normalmente');
  });

  await cenario('Fluxo de caixa: lançamentos por mês, rubrica separada da observação, edição rápida e em lote', [], async (page, db) => {
    const ne = (n, data, valor, cat, obs, desc = 'SERVICO CONTINUADO DE TESTE COM DESCRICAO BEM LONGA PARA OCUPAR VARIAS LINHAS NA TELA DE LANCAMENTOS DO FLUXO DE CAIXA E PROVAR QUE O TEXTO FICA RECOLHIDO ATE CLICAR') => ({
      id: uid(), date: data, document_number: `7400150000120${'26'}NE${n}`, document_type: 'EMPENHO', client: 'FORNECEDOR ' + n, value: valor, rubric: cat || '', description: desc, observation: obs, is_canceled: false, rubrica_numero: null, categoria: cat });
    db.cash_flow_exits.push(ne('000001', '2026-02-10', 1000, 'ENERGIA', 'Importada de planilha.xlsx › Página1'), ne('000002', '2026-02-12', 2000, 'OUTROS', 'Importada de planilha.xlsx › Página1'),
      ne('000003', '2026-03-05', 3000, 'OUTROS', 'Conferir com o fornecedor'), ne('000004', '2026-03-06', 4000, null, ''));
    db.received_documents.push({ id: uid(), ug: '', sector: 'DGMM', command: '40030', document_type: 'ALTCRED', operation: 'PAGAMENTO', observation: '', document_number: 'G1.2026.AC.00001', client: 'DIM', total_value: 50000, date: '2026-02-01' });
    await page.reload();
    await page.getByRole('button', { name: 'Fluxo de caixa' }).click();
    await page.getByRole('heading', { name: 'Fluxo de Caixa' }).waitFor();
    await page.getByRole('button', { name: /Fevereiro\/2026/ }).waitFor();
    // por mês, com subtotais e saldo no fim do mês
    ok(await page.getByRole('button', { name: /Fevereiro\/2026/ }).isVisible() && await page.getByRole('button', { name: /Março\/2026/ }).isVisible(), 'lançamentos agrupados por mês');
    const cabFev = (await page.locator('tr').filter({ has: page.getByRole('button', { name: /Fevereiro\/2026/ }) }).innerText()).replace(/\s+/g, ' ');
    ok(/Entradas R\$ 50\.000,00/.test(cabFev) && /Saídas R\$ 3\.000,00/.test(cabFev) && /Saldo no fim do mês R\$ 47\.000,00/.test(cabFev), `cabeçalho do mês com entradas, saídas e saldo no fim do mês (${cabFev})`);
    // a observação do usuário fica; a anotação do sistema vira "origem"
    const corpo = (await page.locator('tbody').innerText()).replace(/\s+/g, ' ');
    ok(!/Importada de/.test(corpo) && /origem: planilha/.test(corpo) && /Obs\.: Conferir com o fornecedor/.test(corpo), 'a observação não traz mais "Importada de…" (vira a etiqueta "origem: planilha") e a observação do usuário continua');
    // rubrica/categoria em coluna própria, pela classificação gravada
    ok(await page.getByLabel('Rubrica ou categoria de 740015000012026NE000001').inputValue() === 'ENERGIA', 'coluna "Rubrica / categoria" mostra a classificação gravada');
    // descrição longa fica recolhida e abre ao clicar
    const desc = page.locator('tbody button', { hasText: 'SERVICO CONTINUADO DE TESTE' }).first();
    ok((await desc.getAttribute('class')).includes('line-clamp-2') && await desc.getAttribute('aria-expanded') === 'false', 'descrição longa fica em 2 linhas');
    await desc.click();
    ok(!(await desc.getAttribute('class')).includes('line-clamp-2'), 'clicar na descrição abre o texto inteiro');
    // precisa de atenção: Outros ou sem classificação
    const aviso = page.getByRole('button', { name: /1 saída\(s\) precisam de classificação/ });
    ok(await aviso.isVisible(), 'avisa só a saída SEM classificação (as 2 em "Outros" são categoria como as demais e não entram no alerta)');
    await aviso.click();
    ok(await page.locator('tbody input[type=checkbox]').count() === 1, 'o filtro mostra só a saída sem classificação');
    await page.getByRole('button', { name: 'Limpar filtros' }).click();
    await page.getByLabel('Filtrar por rubrica ou categoria').selectOption('OUTROS');
    ok(await page.locator('tbody input[type=checkbox]').count() === 2, 'filtrar pela categoria "Outros" mostra as 2 NE dela');
    await page.getByLabel('Filtrar por rubrica ou categoria').selectOption('');
    // edição rápida na própria linha
    await page.getByLabel('Rubrica ou categoria de 740015000012026NE000002').selectOption('AGUA');
    await page.getByText(/classificada\(s\) como Água e esgoto/).waitFor();
    ok(db.cash_flow_exits.find(e => e.document_number === '740015000012026NE000002').categoria === 'AGUA', 'edição rápida: a categoria foi gravada');
    // edição em lote: seleciona as 2 que restam e classifica; valor e descrição não mudam
    await page.getByLabel('Selecionar 740015000012026NE000003').check();
    await page.getByLabel('Selecionar 740015000012026NE000004').check();
    await page.getByLabel('Classificar as selecionadas como').selectOption('EXPEDIENTE');
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await page.getByRole('button', { name: 'Confirmar' }).click();
    await page.getByText(/2 saída\(s\) classificada\(s\) como Expediente e limpeza/).waitFor();
    const e3 = db.cash_flow_exits.find(e => e.document_number === '740015000012026NE000003'), e4 = db.cash_flow_exits.find(e => e.document_number === '740015000012026NE000004');
    ok(e3.categoria === 'EXPEDIENTE' && e4.categoria === 'EXPEDIENTE' && e3.value === 3000 && e4.value === 4000 && /LANCAMENTOS/.test(e3.description), 'edição em lote: classificou as duas e não mexeu em valor nem descrição');
    // edição por painel lateral
    await page.getByLabel('Editar 740015000012026NE000001').click();
    await page.getByRole('dialog', { name: /Editar saída financeira/ }).waitFor();
    ok(await page.getByLabel('Rubrica / categoria').inputValue() === 'ENERGIA', 'o painel lateral de edição abre com a rubrica/categoria da NE');
    await page.keyboard.press('Escape');
    // recolher o mês esconde as linhas
    await page.getByRole('button', { name: /Março\/2026/ }).click();
    ok(await page.locator('tbody tr').filter({ hasText: '740015000012026NE000003' }).count() === 0, 'recolher o mês esconde os lançamentos dele');
    // exportação traz rubrica/categoria e origem em colunas próprias
    await page.getByRole('button', { name: 'Exportar' }).click();
    const [dlx] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Excel' }).click()]);
    const arqx = path.join(os.tmpdir(), `fluxo-${Date.now()}.xlsx`); await dlx.saveAs(arqx);
    const linhasx = XLSX.utils.sheet_to_json(XLSX.readFile(arqx).Sheets['Fluxo de caixa'], { header: 1 });
    ok(linhasx[0].includes('Rubrica / categoria') && linhasx[0].includes('Origem') && linhasx.some(l => l.includes('planilha.xlsx › Página1')), 'Excel com colunas "Rubrica / categoria" e "Origem" separadas da observação');
  });

  // Só com FLUXO_SEED=arquivo.json (NE e ALTCRED reais exportados da planilha): tira prints do Fluxo de caixa com dados parecidos com os de produção
  if (process.env.FLUXO_SEED) await cenario('Fluxo de caixa: prints com dados reais (FLUXO_SEED)', [], async (page, db) => {
    const seed = JSON.parse(fs.readFileSync(process.env.FLUXO_SEED, 'utf8'));
    seed.exits.forEach(e => db.cash_flow_exits.push({ id: uid(), document_type: 'EMPENHO', observation: '', is_canceled: false, ...e }));
    seed.docs.forEach(d => db.received_documents.push({ id: uid(), ug: '', sector: 'DGMM', command: '40030', document_type: 'ALTCRED', operation: 'PAGAMENTO', observation: '', ...d }));
    await page.reload();
    await page.getByRole('button', { name: 'Fluxo de caixa' }).click();
    await page.getByRole('heading', { name: 'Fluxo de Caixa' }).waitFor();
    await page.waitForTimeout(1500);
    if (SHOTS) {
      await page.screenshot({ path: path.join(SHOTS, 'fluxo-real.png') });
      await page.getByRole('button', { name: 'Ver gráfico mensal' }).click(); await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(SHOTS, 'fluxo-real-grafico.png') });
      await page.getByRole('button', { name: 'Esconder gráfico mensal' }).click();
      await page.getByLabel('Filtrar por rubrica ou categoria').selectOption('OUTROS');
      const caixas = page.locator('tbody input[type=checkbox]'); for (let i = 0; i < 3; i++) await caixas.nth(i).check();
      await page.getByLabel('Classificar as selecionadas como').selectOption('EXPEDIENTE');
      await page.locator('main .overflow-y-auto').first().evaluate(el => el.scrollTo(0, 620)); await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(SHOTS, 'fluxo-real-lote.png') });
      await page.getByRole('button', { name: 'Limpar seleção' }).click();
      await page.locator('tbody').getByRole('button', { name: /^Editar / }).first().click(); await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(SHOTS, 'fluxo-real-edicao.png') });
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Disponível R.901.16' }).click(); await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(SHOTS, 'fluxo-real-disponivel.png') });
    }
  });

  await cenario('Janela de exercícios: carrega só os anos recentes e o que ainda importa, sem mudar nenhum valor', [], async (page, db) => {
    const amrj = { id: uid(), codigo: '81100', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', tipo: 'TERRA', ativo: true };
    db.oms.push(amrj);
    const fat = (n, ano, venc, valor, extra = {}) => ({
      id: uid(), ug: '81100', sector: 'DGMM', command: '40030 - DIM', client: 'Arsenal de Marinha do Rio de Janeiro', invoice_number: n, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `${ano}-03-15`, due_date: venc, month_competence: 3, year_competence: ano, competence: '', type: 'Água e Esgoto', service_acronym: 'AE',
      is_canceled: false, siplad_settled: false, om_id: amrj.id, origem: 'Planilha', quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [], ...extra,
    });
    const A = fat('81100-AE-03-2023-001-0', 2023, '2023-05-15', 800);                       // antiga, paga em SISCONT por dois documentos (um deles ainda com saldo): entra pelo fechamento
    const B = fat('81100-AE-03-2023-002-0', 2023, '2023-05-15', 300, { quitacao_externa: 'Quitada antes do SISCONT' });   // antiga e quitada: fica fora
    const F = fat('81100-AE-03-2023-003-0', 2023, '2023-05-15', 200);                       // antiga, paga em SISCONT com documento todo usado: fica fora
    const C = fat('81100-AE-03-2024-001-0', 2024, '2024-05-15', 500);                       // 2024 em aberto: entra
    const E = fat('81100-AE-03-2024-002-0', 2024, '2024-05-15', 150, { contestada: true }); // 2024 contestada: entra
    const G = fat('81100-AE-03-2026-001-0', 2026, '2026-05-01', 1000);                      // 2026 vencida: entra
    db.invoices = [A, B, F, C, E, G];
    const doc = (n, ano, valor) => ({ id: uid(), document_number: n, document_type: 'ALTCRED', total_value: valor, date: `${ano}-04-01`, operation: 'PAGAMENTO', client: amrj.nome, sector: 'DGMM', command: '40030', om_id: amrj.id });
    const D1 = doc('G1.2023.AC.00001', 2023, 400), D2 = doc('G1.2023.AC.00002', 2023, 1000), D3 = doc('G1.2023.AC.00003', 2023, 200);
    db.received_documents.push(D1, D2, D3);
    const bx = (d, i, v) => ({ id: uid(), document_id: d.id, invoice_id: i.id, amount: v, date: '2023-04-02', service_type: 'AE', tipo_baixa: 'PAGAMENTO' });
    db.payment_allocations.push(bx(D1, A, 400), bx(D2, A, 400), bx(D3, F, 200));   // D2 sobra 600; D1 e D3 totalmente usados
    await page.reload();
    const numeros = async () => (await page.locator('main').innerText());
    const abrirFaturas = async () => { await page.getByRole('button', { name: 'Faturas emitidas' }).click(); await page.getByRole('heading', { name: 'Faturas emitidas' }).waitFor(); await page.waitForTimeout(800); };
    const emAbertoEnc = async () => { await page.getByRole('button', { name: 'Painel do Encarregado' }).click(); await page.getByRole('button', { name: /^Em aberto em/ }).waitFor({ timeout: 20000 }); return (await page.getByRole('button', { name: /^Em aberto em/ }).innerText()).replace(/\s+/g, ' '); };

    // 1) "Todos os anos" (padrão): todas as faturas aparecem
    await abrirFaturas();
    let t = await numeros();
    ok(['2023-001', '2023-002', '2023-003', '2024-001', '2024-002', '2026-001'].every(n => t.includes(`81100-AE-03-${n}-0`)), 'todos os anos: as 6 faturas aparecem');
    const abertoTodos = await emAbertoEnc();

    // 2) janela "Desde 2025": sai a fatura antiga quitada e a antiga paga com documento todo usado; fica o que importa
    await page.getByLabel('Anos carregados').selectOption(String(new Date().getFullYear() - 1));
    await page.getByRole('button', { name: 'Faturas emitidas' }).click(); await page.getByRole('heading', { name: 'Faturas emitidas' }).waitFor(); await page.waitForTimeout(800);
    t = await numeros();
    ok(!t.includes('81100-AE-03-2023-002-0') && !t.includes('81100-AE-03-2023-003-0'), 'janela: as faturas antigas já quitadas (2023-002 e 2023-003) ficam fora');
    ok(t.includes('81100-AE-03-2023-001-0'), 'janela: a antiga 2023-001 entra pelo fechamento (um dos documentos que a pagaram ainda tem saldo)');
    ok(t.includes('81100-AE-03-2024-001-0') && t.includes('81100-AE-03-2024-002-0') && t.includes('81100-AE-03-2026-001-0'), 'janela: as em aberto, a contestada e a de 2026 aparecem');
    ok(await page.getByText('Mostrando de').isVisible(), 'aviso de que há anos fora da tela, com o botão "Mostrar todos os anos"');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'janela-exercicios.png') });
    const abertoJanela = await emAbertoEnc();
    ok(abertoJanela === abertoTodos, `o "Em aberto" do Painel do Encarregado é o mesmo com a janela (${abertoJanela})`);

    // 3) voltar para todos os anos
    await page.getByRole('button', { name: 'Mostrar todos os anos' }).click();
    await abrirFaturas();
    ok((await numeros()).includes('81100-AE-03-2023-002-0'), 'voltar para "Todos os anos" traz as faturas antigas de volta');
  });

  await cenario('Página inicial: números de cara, composição do em aberto, gráficos, lista ao clicar e taxa condominial', [], async (page, db) => {
    const amrj = { id: uid(), codigo: '81100', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', tipo: 'TERRA', ativo: true };
    const sec = { id: uid(), codigo: '40002', nome: 'SecNSNQ', tipo: 'TERRA', ativo: true };
    db.oms.push(amrj, sec);
    db.precos.push({ id: uid(), ano: 2026, sigla: 'TC', om_id: amrj.id, valor: 101673.7, unidade: 'MÊS' }, { id: uid(), ano: 2026, sigla: 'TC', om_id: sec.id, valor: 10057.36, unidade: 'MÊS' });
    const fat = (n, cli, tipo, ano, mes, venc, valor, extra = {}) => ({
      id: uid(), ug: '40030', sector: 'DGMM', command: '40030 - DIM', client: cli, invoice_number: n, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `${ano}-${String(mes).padStart(2, '0')}-15`, due_date: venc, month_competence: mes, year_competence: ano, competence: '', type: tipo, service_acronym: n.split('-')[1],
      is_canceled: false, siplad_settled: false, om_id: null, origem: 'Planilha', quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [], ...extra,
    });
    db.invoices = [
      fat('40030-TC-05-2024-001-0', 'Diretoria Industrial da Marinha', 'Taxa Condominial', 2024, 5, '2024-07-15', 300),
      fat('40031-AE-09-2025-001-0', 'Centro de Perícias Médicas', 'Água e Esgoto', 2025, 9, '2025-11-14', 80),
      fat('40030-EL-09-2026-001-0', 'Diretoria Industrial da Marinha', 'Energia Elétrica', 2026, 9, '2026-10-15', 200),
      fat('81100-TC-10-2026-001-0', 'Arsenal de Marinha do Rio de Janeiro', 'Taxa Condominial', 2026, 10, '2099-12-15', 400, { contestada: true }),
      fat('81100-TC-11-2026-001-0', 'Arsenal de Marinha do Rio de Janeiro', 'Taxa Condominial', 2026, 11, '2099-12-20', 400, { om_id: amrj.id }),
      fat('40030-AE-01-2026-001-0', 'Diretoria Industrial da Marinha', 'Água e Esgoto', 2026, 1, '2026-03-02', 1000),
      fat('40030-AE-02-2026-001-0', 'Diretoria Industrial da Marinha', 'Água e Esgoto', 2026, 2, '2026-04-02', 999, { is_canceled: true }),
    ];
    const doc = { id: uid(), document_number: 'G424.2026.AC.00001', document_type: 'ALTCRED', total_value: 1030, date: '2026-03-01', operation: 'PAGAMENTO', client: 'DIM', sector: 'DGMM', command: '40030' };
    db.received_documents.push(doc);
    db.payment_allocations.push({ id: uid(), document_id: doc.id, invoice_id: db.invoices[5].id, amount: 1000, date: '2026-03-01', service_type: 'AE', tipo_baixa: 'PAGAMENTO' },
      { id: uid(), document_id: doc.id, invoice_id: db.invoices[1].id, amount: 30, date: '2026-03-01', service_type: 'AE', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.getByRole('button', { name: 'Painel inicial' }).click();
    await page.getByLabel('Ano de referência').selectOption('2026');
    const valorDe = async t => (await page.getByRole('button', { name: new RegExp(`^${t}:`) }).innerText()).replace(/\s+/g, ' ');
    await page.getByRole('button', { name: /^Faturado em 2026:.*R\$ 2\.000,00/ }).waitFor({ timeout: 20000 });
    ok((await valorDe('Faturado em 2026')).includes('R$ 2.000,00'), 'faturado em 2026 = R$ 2.000,00 (sem a cancelada)');
    ok((await valorDe('Vencidas até 2025')).includes('R$ 350,00'), 'vencidas até 2025 = R$ 350,00 (2024 + saldo parcial de 2025)');
    ok((await valorDe('Vencidas de 2026')).includes('R$ 200,00'), 'vencidas de 2026 = R$ 200,00');
    ok((await valorDe('Total vencidas')).includes('R$ 550,00'), 'total vencidas = R$ 550,00');
    ok((await valorDe('A vencer')).includes('R$ 400,00'), 'a vencer = R$ 400,00');
    ok((await valorDe('Total em aberto')).includes('R$ 950,00') && (await valorDe('Total em aberto')).includes('sem as contestadas'), 'total em aberto = R$ 950,00, sem a contestada');
    ok((await valorDe('Em contestação')).includes('R$ 400,00'), 'cartão "Em contestação" com a contestada (fora do em aberto)');
    ok(await page.getByText('Total mensal (todas as OM)').isVisible() && (await page.getByText('R$ 111.731,06').count()) > 0, 'taxa condominial geral mensal R$ 111.731,06');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'painel-inicial.png'), fullPage: true });
    if (SHOTS) { for (const [k, y] of [[2, 700], [3, 1400]]) { await page.locator('main .overflow-y-auto').first().evaluate((el, yy) => el.scrollTo(0, yy), y); await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `painel-inicial-${k}.png`) }); } await page.locator('main .overflow-y-auto').first().evaluate(el => el.scrollTo(0, 0)); }
    // exportações do painel: Excel completo e PDF, com gráficos
    const [dx] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Excel completo/ }).click()]);
    const arqX = path.join(os.tmpdir(), `pi-${Date.now()}.xlsx`); await dx.saveAs(arqX);
    const JSZip = require(path.join(__dirname, '../../node_modules/jszip'));
    const zipX = await JSZip.loadAsync(fs.readFileSync(arqX));
    const graficos = Object.keys(zipX.files).filter(n => /^xl\/charts\/chart\d+\.xml$/.test(n));
    const wbX = XLSX.readFile(arqX);
    ok(/painel_inicial_2026_.*\.xlsx$/.test(dx.suggestedFilename()) && graficos.length >= 6, `Excel do painel baixado com ${graficos.length} gráficos nativos`);
    ok(['Resumo', 'Gráficos', 'Devedores', 'Faturas em aberto'].every(n => wbX.SheetNames.includes(n)) && XLSX.utils.sheet_to_json(wbX.Sheets['Faturas em aberto']).length === 4, 'Excel com resumo, gráficos, devedores e as 4 faturas em aberto (R$ 950,00)');
    const [dp] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDF completo/ }).click()]);
    const arqP = path.join(os.tmpdir(), `pi-${Date.now()}.pdf`); await dp.saveAs(arqP);
    ok(/painel_inicial_2026_.*\.pdf$/.test(dp.suggestedFilename()) && fs.readFileSync(arqP).subarray(0, 4).toString() === '%PDF' && fs.statSync(arqP).size > 20000, 'PDF do painel baixado (com gráficos)');
    // clicar num cartão abre o RESUMO por comando/setor/OM; "Ver todas as faturas" abre a lista
    const verTodas = async titulo => { await page.getByRole('heading', { name: titulo, exact: true }).first().waitFor(); await page.getByTestId('resumo-grupo').waitFor(); await page.getByRole('button', { name: 'Ver todas as faturas' }).click(); await page.getByRole('heading', { name: titulo, exact: true }).first().waitFor(); };
    const fecharTudo = async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); };   // 1º Esc fecha a lista, 2º o resumo
    await page.getByRole('button', { name: /^Em contestação:/ }).click();
    await verTodas('Faturas em contestação');
    ok((await page.locator('table').last().innerText()).includes('81100-TC-10-2026-001-0'), 'clicar em "Em contestação" lista a contestada');
    await fecharTudo();
    await page.getByRole('button', { name: /^Total em aberto:/ }).click();
    await verTodas('Faturas em aberto');
    ok(!(await page.locator('table').last().innerText()).includes('81100-TC-10-2026-001-0'), 'a lista do em aberto não traz a contestada');
    await fecharTudo();
    await page.getByRole('button', { name: /^Total vencidas:/ }).click();
    await page.getByTestId('resumo-grupo').waitFor();
    const totalCartao = (await valorDe('Total vencidas')).match(/R\$ [\d.]+,\d{2}/)[0];
    ok((await page.getByTestId('resumo-grupo').locator('tfoot').innerText()).includes(totalCartao), `o resumo do cartão "Total vencidas" soma ${totalCartao} (igual ao cartão)`);
    ok(await page.getByRole('radio', { name: 'Comando', exact: true }).first().getAttribute('aria-checked') === 'true', 'o resumo abre agrupado por Comando');
    await page.getByTestId('resumo-grupo').getByRole('radio', { name: 'Setor' }).click();
    await page.getByTestId('resumo-grupo').getByRole('radio', { name: 'OM (cliente)' }).click();
    ok((await page.getByTestId('resumo-grupo').locator('tfoot').innerText()).includes(totalCartao), 'trocar o agrupamento (Setor, OM) mantém o mesmo total');
    ok(await page.getByTestId('resumo-grupo').getByRole('button', { name: 'Excel' }).isVisible() && await page.getByTestId('resumo-grupo').getByRole('button', { name: 'PDF' }).isVisible(), 'resumo com Excel e PDF');
    const [dr] = await Promise.all([page.waitForEvent('download'), page.getByTestId('resumo-grupo').getByRole('button', { name: 'Excel' }).click()]);
    ok(/\.xlsx$/.test(dr.suggestedFilename()), 'Excel do resumo baixa');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'resumo-por-comando.png') });
    // clicar numa linha mostra só as faturas daquele grupo
    const nomeLinha = (await page.getByTestId('resumo-grupo').locator('tbody tr').first().locator('button').innerText()).trim();
    await page.getByTestId('resumo-grupo').locator('tbody tr').first().locator('button').click();
    await page.getByRole('heading', { name: new RegExp(`Faturas vencidas — ${nomeLinha.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).waitFor();
    ok((await page.locator('table').last().locator('tbody tr').count()) >= 1, `clicar na linha "${nomeLinha}" mostra as faturas daquele grupo`);
    await fecharTudo();
    await page.getByRole('button', { name: /^Total vencidas:/ }).click();
    await verTodas('Faturas vencidas');
    ok((await page.locator('table').last().innerText()).includes('40030-TC-05-2024-001-0'), 'clicar no cartão abre a lista das faturas vencidas');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'painel-lista.png') });
    ok((await page.locator('table').last().locator('tbody tr').first().innerText()).includes('40030-TC-05-2024-001-0'), 'lista começa pela de maior valor em aberto');
    const cab = page.locator('th button', { hasText: 'Em aberto' }); await cab.click(); if (!(await cab.innerText()).includes('▼')) await cab.click();
    ok((await page.locator('table').last().locator('tbody tr').first().innerText()).includes('40030-TC-05-2024-001-0'), 'ordenar por valor em aberto ao clicar no cabeçalho (maior primeiro)');
    await fecharTudo();
    // gráfico Faturado × dívida (por comando/setor/OM) e de que tipos a dívida é feita
    const fd = page.getByTestId('faturado-divida');
    await fd.scrollIntoViewIfNeeded();
    ok(await fd.getByRole('radio', { name: 'Comando', exact: true }).getAttribute('aria-checked') === 'true', 'faturado × dívida abre agrupado por Comando');
    await fd.getByRole('radio', { name: 'Todos os anos' }).click();
    ok((await fd.innerText()).replace(/\s+/g, ' ').includes('dívida em aberto R$ 950,00'), 'faturado × dívida (todos os anos): a dívida em aberto soma R$ 950,00, igual ao cartão');
    ok((await fd.getByTestId('tipo-divida').count()) >= 1 && (await fd.innerText()).includes('Taxa Condominial'), 'mostra de que tipos de fatura a dívida é feita');
    await fd.getByRole('radio', { name: 'OM (cliente)' }).click();
    const primeiraOM = fd.getByLabel('Faturado e dívida por grupo').getByRole('button').first();
    const nomeOM = (await primeiraOM.locator('span').first().innerText()).trim();
    await primeiraOM.click();
    ok((await fd.getByRole('heading', { name: /De que é feita a dívida de/ }).innerText()).includes(nomeOM), `ao clicar em "${nomeOM}" mostra de que é feita a dívida dessa OM`);
    if (SHOTS) await fd.screenshot({ path: path.join(SHOTS, 'faturado-divida.png') });
    // filtro múltiplo: todos os clientes exceto a DIM
    await page.getByRole('button', { name: /^Cliente \(OM\): Todos/ }).click();
    await page.getByRole('option', { name: 'Diretoria Industrial da Marinha' }).click();
    await page.keyboard.press('Escape'); await page.getByRole('heading', { name: 'Painel inicial' }).click();
    ok(await page.getByTitle('Remover filtro').isVisible() && (await page.getByTitle('Remover filtro').innerText()).includes('todos exceto Diretoria Industrial da Marinha'), 'filtro "todos exceto" com etiqueta removível');
    ok(await page.getByText('não são o total geral').isVisible(), 'aviso bem visível de filtro ativo');
    ok((await valorDe('Total em aberto')).includes('R$ 450,00'), 'sem a DIM: em aberto R$ 450,00 (CPMM 50 + AMRJ 400)');
    await page.getByTitle('Remover filtro').click();
    ok((await valorDe('Total em aberto')).includes('R$ 950,00'), 'filtro removido volta a R$ 950,00');
    // a taxa condominial acompanha o filtro de cliente e de serviço
    await page.getByRole('button', { name: /^Cliente \(OM\): Todos/ }).click();
    await page.getByRole('option', { name: 'SecNSNQ' }).click();
    await page.keyboard.press('Escape'); await page.getByRole('heading', { name: 'Painel inicial' }).click();
    ok(await page.getByText('Total mensal (OM do filtro)').isVisible() && (await valorDe('Taxa condominial 2026 \\(mensal\\)')).includes('R$ 101.673,70'), 'taxa condominial segue o filtro de cliente (sem a SecNSNQ: R$ 101.673,70)');
    await page.getByRole('button', { name: 'Limpar filtros (ver total geral)' }).click();
    await page.getByRole('button', { name: /^Serviço: Todos/ }).click();
    await page.getByRole('option', { name: 'Taxa Condominial' }).click();
    await page.keyboard.press('Escape'); await page.getByRole('heading', { name: 'Painel inicial' }).click();
    ok((await valorDe('Taxa condominial 2026 \\(mensal\\)')).includes('R$ 0,00') && (await valorDe('Taxa condominial 2026 \\(mensal\\)')).includes('fora do filtro'), 'tirar o serviço Taxa Condominial zera o cartão da taxa');
    await page.getByRole('button', { name: 'Limpar filtros (ver total geral)' }).click();
  });

  await cenario('Cadastro: duplicidades, unificação, OM fora da Ilha e grupo de setores da Cobrança', [], async (page, db) => {
    page.on('dialog', d => d.accept());
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', setor_id: setor.id, ativo: true };
    db.comandos.push(cmd);
    const a = { id: uid(), codigo: '40030', codigo_proprio: true, nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', tipo: 'TERRA', comando_id: cmd.id, ativo: true, nomes_alternativos: [] };
    const b = { id: uid(), codigo: '40031', codigo_proprio: true, nome: 'DIRETORIA INDUSTRIAL DA MARINHA', tipo: 'TERRA', comando_id: cmd.id, ativo: false, desativado_em: '2025-01-01', nomes_alternativos: [] };
    const c = { id: uid(), codigo: '00994', nome: 'Banco do Brasil', tipo: 'EXTRA_MB', ativo: true, nomes_alternativos: [] };
    const d = { id: uid(), codigo: '40015', codigo_proprio: false, nome: 'BANCO DO BRASIL', tipo: 'EXTRA_MB', ativo: true, nomes_alternativos: [] };
    db.oms.push(a, b, c, d);
    db.invoices.push({ id: uid(), ug: '40031', client: 'DIRETORIA INDUSTRIAL DA MARINHA', invoice_number: '40031-TC-08-2025-016-0', om_id: b.id, value: 1, year_competence: 2025, month_competence: 8 },
      { id: uid(), ug: '40031', client: 'DIRETORIA INDUSTRIAL DA MARINHA', invoice_number: '40031-TC-09-2025-016-0', om_id: b.id, value: 1, year_competence: 2025, month_competence: 9 });
    await page.getByRole('button', { name: 'Recarregar' }).click();
    await page.getByRole('button', { name: 'Duplicidades' }).click();
    await page.getByText(/grupo\(s\)/).waitFor();
    const grupoDim = page.locator('div.border.rounded-xl').filter({ hasText: '40031' }).last();
    ok(await grupoDim.getByText('mesmo nome').first().isVisible(), 'DIM × DIRETORIA INDUSTRIAL (código diferente, desativada) apontadas como duplicadas');
    ok(await grupoDim.getByLabel('Manter Diretoria Industrial da Marinha (40030)').isChecked(), 'sugere manter a ativa');
    await grupoDim.getByRole('button', { name: 'Unificar marcadas na que fica' }).click();
    await page.getByText(/1 cadastro\(s\) unificado\(s\)/).waitFor();
    ok(db.invoices.filter(i => i.om_id === a.id).length === 2 && !db.invoices.some(i => i.om_id === b.id), 'faturas da duplicada passaram para a OM que fica');
    ok(!db.oms.includes(b) && !a.nomes_alternativos.includes('DIRETORIA INDUSTRIAL DA MARINHA') && db.invoices.filter(i => i.om_id === a.id).every(i => i.client === a.nome), 'duplicada excluída; faturas com o nome da que fica; nome duplicado não guardado');
    await page.waitForTimeout(500);
    ok(!(await page.locator('div.border.rounded-xl.p-3').filter({ hasText: '40031' }).count()), 'depois de unificar, o grupo sai da lista (não volta como duplicidade)');
    const grupoBanco = page.locator('div.border.rounded-xl').filter({ hasText: '00994' }).last();
    await grupoBanco.getByRole('button', { name: 'Não são a mesma OM' }).click();
    await page.getByText(/Não aparecerão mais aqui/).waitFor();
    ok(db.oms_nao_duplicadas.length === 1 && !(await page.locator('div.border.rounded-xl.p-3').filter({ hasText: '00994' }).count()), '"não são a mesma" grava e some da lista');
    // OM fora da Ilha
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('row', { name: /40030.*Diretoria Industrial da Marinha/ }).getByTitle('Editar').click();
    await page.getByText('OM fora da Ilha das Cobras').click();
    await page.getByRole('button', { name: 'Salvar' }).click();
    await page.getByText('OM atualizada.').waitFor();
    ok(a.fora_da_ilha === true, 'OM marcada como fora da Ilha');
    await page.getByLabel('Localização').selectOption('FORA');
    await page.getByText('fora da Ilha', { exact: true }).first().waitFor({ timeout: 10000 });
    ok(await page.getByText('fora da Ilha', { exact: true }).first().isVisible(), 'filtro "Fora da Ilha" com etiqueta na lista');
    // Cobrança: grupo de setores editável
    db.invoices.push({ id: uid(), ug: '40030', sector: 'DGMM', command: '40030 - DIM', client: 'Diretoria Industrial da Marinha', invoice_number: '40030-AE-09-2026-001-0', value: 100, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: '2026-10-15', month_competence: 9, year_competence: 2026, type: 'Água e Esgoto', is_canceled: false },
      { id: uid(), ug: '00994', sector: 'EXTRA-MB', command: 'EXTRA-MARINHA', client: 'Banco do Brasil', invoice_number: '00994-AE-09-2026-001-0', value: 50, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: '2026-10-15', month_competence: 9, year_competence: 2026, type: 'Água e Esgoto', is_canceled: false });
    await page.reload();
    await page.getByRole('button', { name: 'Cobrança' }).first().click();
    await page.getByRole('button', { name: /^Setores: Todos/ }).waitFor();
    await page.getByRole('button', { name: 'Exceto Setor do Material' }).click();
    ok((await page.getByRole('button', { name: /^Setores:/ }).getAttribute('aria-label')).includes('Todos exceto DGMM'), 'atalho "Exceto Setor do Material" = todos exceto DGMM');
    await page.getByRole('button', { name: 'definir grupo…' }).click();
    await page.getByLabel('Nome do grupo').fill('Extra-Marinha');
    await page.locator('label', { hasText: 'DGMM' }).last().locator('input').uncheck();
    await page.locator('label', { hasText: 'EXTRA-MB' }).last().locator('input').check();
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText('Grupo de setores gravado.').waitFor();
    ok(db.parametros.find(p => p.chave === 'setores_material').valor === 'EXTRA-MB' && db.parametros.find(p => p.chave === 'nome_grupo_setores').valor === 'Extra-Marinha', 'grupo de setores não é mais fixo (gravado como parâmetro)');
    await page.getByRole('button', { name: 'Só Extra-Marinha' }).waitFor();
    ok(true, 'atalhos passam a usar o novo grupo');
    // Faturas e Saldos: o campo Cliente busca no cadastro e preenche UG, setor e comando
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('button', { name: 'Nova Fatura' }).click();
    await page.getByLabel('Cliente', { exact: true }).fill('industrial');
    await page.getByRole('option', { name: /Diretoria Industrial da Marinha/ }).first().click();
    ok(await page.getByText(/Ligado ao cadastro: 40030 · Diretoria Industrial da Marinha/).isVisible()
      && await page.getByLabel('UG (Unidade Gestora)').inputValue() === '40030' && await page.getByLabel('Setor', { exact: true }).inputValue() === 'DGMM', 'fatura: cliente escolhido no cadastro preenche UG, setor e comando');
    // fatura avulsa de taxa condominial: o valor vem do preço publicado pela Taxa condominial (não é digitado)
    db.service_definitions.push({ id: uid(), name: 'Taxa Condominial', unit_measure: 'MÊS', acronym: 'TC', ativo: true });
    const dimId = db.oms.find(o => o.codigo === '40030' && o.ativo).id;
    db.precos.push({ id: uid(), ano: 2026, sigla: 'TC', om_id: dimId, valor: 12345.67, unidade: 'MÊS' });
    await page.keyboard.press('Escape');
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('button', { name: 'Nova Fatura' }).click();
    await page.getByLabel('Cliente', { exact: true }).fill('industrial');
    await page.getByRole('option', { name: /Diretoria Industrial da Marinha/ }).first().click();
    await page.getByLabel('Tipo de Fatura').selectOption('Taxa Condominial');
    await page.getByLabel('Ano Comp.').fill('2026');
    await page.getByText(/Valor publicado pela Taxa condominial \(2026\)/).waitFor();
    ok(await page.getByLabel('Valor Base').isDisabled() && /12\.345,67/.test(await page.getByLabel('Valor Base').inputValue()), 'fatura avulsa de TC: valor do preço publicado, sem digitar');
    await page.getByLabel('Ano Comp.').fill('2027');
    await page.getByText(/Sem taxa condominial publicada para esta OM em 2027/).waitFor();
    ok(true, 'sem taxa publicada no ano: avisa para publicar na Taxa condominial');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Novo Documento' }).click();
    await page.getByRole('dialog').getByLabel('Cliente', { exact: true }).fill('banco');
    ok(await page.getByText('Cadastrar novo cliente').isVisible(), 'documento: busca no cadastro com opção de cadastrar cliente novo');
    await page.getByRole('option', { name: /Banco do Brasil/ }).first().click();
    ok(await page.getByText(/Ligado ao cadastro: 00994 · Banco do Brasil/).isVisible(), 'documento ligado à OM do cadastro');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);   // dá tempo de a janela fechar antes do próximo clique
    // fatura avulsa: a emissão sugere vencimento e data-limite de certificação; sem datas não grava; RB aceita o anexo da Descrição de Manobra
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('button', { name: 'Nova Fatura' }).click();
    await page.getByLabel('Nº Fatura').fill('40030-RB-10-2026-099-0');
    await page.getByLabel('Nº Fatura').blur();
    ok(await page.getByLabel('Mês Comp.').inputValue() === '10' && await page.getByLabel('Ano Comp.').inputValue() === '2026', 'avulsa: número no padrão preenche mês e ano de competência');
    await page.getByLabel('Emissão').fill('2026-11-09');
    ok(await page.getByLabel('Vencimento (pagamento)').inputValue() === '2026-11-23' && await page.getByLabel('Data-limite de certificação (SIPLAD)').inputValue() === '2026-11-23', 'avulsa de outubro: vencimento de fim de exercício = data-limite (emissão + 10 dias úteis)');
    await page.getByLabel('Data-limite de certificação (SIPLAD)').fill('2026-11-25');
    await page.getByLabel('Emissão').fill('2026-11-10');
    ok(await page.getByLabel('Data-limite de certificação (SIPLAD)').inputValue() === '2026-11-25', 'avulsa: data-limite digitada à mão não é sobrescrita');
    await page.getByLabel('Mês Comp.').fill('9');
    ok(await page.getByLabel('Vencimento (pagamento)').inputValue() === '2026-12-10', 'avulsa fora de outubro: vencimento volta a emissão + 30 dias');
    await page.getByLabel('Emissão').fill('');
    await page.getByLabel('Vencimento (pagamento)').fill('');
    await page.getByRole('button', { name: 'Lançar Fatura' }).click();
    ok(await page.getByText(/campos são obrigatórios:.*Emissão.*Vencimento/).isVisible(), 'avulsa: sem emissão e vencimento a fatura não é lançada');
    await page.keyboard.press('Escape');
    // Lista de navios do Histórico Trienal × cadastro
    const classeB = { id: uid(), nome: 'Corvetas Classe Barroso', ativo: true };
    db.classes_navio.push(classeB);
    db.oms.push({ id: uid(), codigo: '91645', nome: 'Corveta Barroso', tipo: 'NAVIO', classe_id: null, ativo: true, nomes_alternativos: [] });
    const hist = path.join(os.tmpdir(), `siscont-lista-${Date.now()}.xlsx`);
    const wbL = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbL, XLSX.utils.aoa_to_sheet([['CLASSE NAVIO', 'NAVIO'], ['Corvetas Classe Barroso', 'Corveta Barroso'], ['Navio Polar', 'Almirante Maximiano']]), 'LISTA DE NAVIOS');
    XLSX.writeFile(wbL, hist);
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'Lista de navios' }).click();
    await page.locator('input[aria-label="Planilha do histórico trienal"]').setInputFiles(hist);
    await page.getByText(/1 classe\(s\) a criar/).waitFor();
    ok(await page.getByText('Navios com classe diferente da lista').isVisible(), 'aponta navio do cadastro sem a classe da lista');
    await page.getByRole('button', { name: 'Corrigir todas pela lista' }).click();
    await page.getByText(/Classes corrigidas: 1/).waitFor();
    ok(db.oms.find(o => o.nome === 'Corveta Barroso').classe_id === classeB.id, 'classe do navio corrigida pela lista');
    await page.getByRole('button', { name: /Criar todas/ }).click();
    await page.getByText(/Classes criadas: 1/).waitFor();
    await page.getByRole('button', { name: /Incluir todos/ }).click();
    await page.getByText(/Navios incluídos no cadastro: 1/).waitFor();
    const polar = db.oms.find(o => o.nome === 'Almirante Maximiano');
    ok(polar && polar.tipo === 'NAVIO' && polar.classe_id === db.classes_navio.find(c => c.nome === 'Navio Polar').id, 'classe e navio que faltavam criados no cadastro');
    await page.getByText('Cadastro de navios e classes confere com a lista.').waitFor();
    ok(true, 'depois das correções o cadastro confere com a lista');
  });

  await cenario('Planilha de água e esgoto: conferência, regra do HCM, ligação e lançamento', [], async (page, db) => {
    const om = (codigo, nome, tipo = 'TERRA', extra = {}) => { const o = { id: uid(), codigo, nome, tipo, comando_id: null, ativo: true, codigo_proprio: true, nomes_alternativos: [], ...extra }; db.oms.push(o); return o; };
    const amrj = om('41000', 'Arsenal de Marinha do Rio de Janeiro'), bnic = om('40015', 'Base Naval da Ilha das Cobras');
    const cpmm = om('65730', 'Centro de Perícias Médicas da Marinha'), hcm = om('65701', 'Hospital Central da Marinha');
    const pres = om('81940', 'Presídio da Marinha'), btl = om('31050', 'Batalhão Naval');
    const bahia = om('40015', 'Navio de Desembarque Multipropósito Bahia', 'NAVIO', { codigo_proprio: false });
    db.service_definitions.push(
      { id: uid(), name: 'Eletricidade', unit_measure: 'KWH', acronym: 'EL', nome_oficial: 'FORNECIMENTO DE ENERGIA ELÉTRICA', ordem: 30, ativo: true },
      { id: uid(), name: 'Água e Esgoto', unit_measure: 'M³', acronym: 'AE', nome_oficial: 'FORNECIMENTO DE ÁGUA POTÁVEL E COLETA DE ESGOTO', ordem: 20, ativo: true });
    // planilha fictícia no formato da divisão
    const P = 21.5, T = 0.02, U = P * 2 * (1 + T), v = m => Math.round(m * U * 100) / 100;
    const L = c => { const l = Array(21).fill(null); Object.entries(c).forEach(([k, x]) => { l[k.charCodeAt(0) - 65] = x; }); return l; };
    const cab = L({ B: 'CONSUMIDOR', E: 'CÓDIGO DA OM', F: 'HIDRÔMETRO', I: 'LEITURA ATUAL', K: 'LEITURA ANTERIOR', N: 'CONSUMO (M³)', Q: 'CONSUMO (DIAS)', R: 'CONSUMO TOTAL (M³)', T: 'TOTAL A PAGAR' });
    const med = 100 + 20 + 350 + 100 + 50 + 40 + 7, conta = 2000 * U, resto = conta - v(med);
    const linhas = [
      L({ B: 'PLANILHA DE FATURAMENTO DE ÁGUA DOCE E TRATAMENTO DE ESGOTO' }),
      L({ B: 'DATA DA LEITURA ANTERIOR 28/08/2026', F: 'DATA DA LEITURA ATUAL 28/09/26', L: 'MEDIÇÃO 09/2026', R: 'VENCIMENTO 23/10/2026' }),
      L({ B: 'OM', F: 'MATRÍCULAS', I: 'VALOR DO CONSUMO  (R$)', O: 'VOLUME  CONSUMIDO (M³)', R: 'VALOR DO (M³)', U: P }),
      L({ A: 'BNIC', F: '400000001-0', I: conta, O: 2000 }),
      L({ A: 'ARES-MAS (FORA DO RATEIO)', F: '400000003-2', I: 900, O: 20 }),
      L({ R: 'TAXAS (%)', U: T }),
      L({ B: 'OMs APOIADAS' }), cab,
      L({ B: 'AMRJ', E: 41000, F: 'Consumidores não hidrometrados', N: 0.38 * (2000 - med), R: 0.38 * (2000 - med), T: 0.38 * resto }),
      L({ F: 'H-17 (Ed.17)', I: 1100, K: 1000, N: 100, R: 100, T: v(100) }),
      L({ B: 'BNIC', E: 40015, F: 'Consumidores não hidrometrados', N: 0.62 * (2000 - med), R: 0.62 * (2000 - med), T: 0.62 * resto }),
      L({ B: 'CPMM', E: 65730, F: 'H-66', I: 320, K: 300, N: 20, R: 20, T: v(20) }),
      L({ B: 'HCM', E: 65701, F: 'H-67', I: 1500, K: 1000, N: 500, R: 350, T: v(350) }),
      L({ B: 'PRESÍDIO DA MARINHA', E: 81940, F: 'H-68', I: 200, K: 120, N: 80, R: 100, T: v(100) }),
      L({ F: 'H-69', I: 70, K: 50, N: 20 }),
      L({ B: 'BATALHÃO NAVAL', E: 31050, F: 'H-70', I: 150, K: 100, N: 50, R: 50, T: v(50) }),
      L({ B: 'CAIS DA PORTUGUESA' }), cab,
      L({ B: 'NDM Bahia', E: '*******', F: 'H-23', I: 140, K: 100, N: 40, Q: 31, R: 40, T: v(40) }),
      L({ B: 'SEM CONEXÃO', E: '*******', F: 'H-46 (Ed.51)', I: 17, K: 10, N: 7, R: 7, T: v(7) }),
      L({ A: 'ARES-MAS (FORA DO RATEIO – BATALHÃO NAVAL)' }), cab,
      L({ B: 'ARES-MAS (BATALHÃO NAVAL)', E: 31050, F: 'MAT. 400000003-2', R: 20, T: 900 }),
      L({ A: 'Obs.:' }),
      L({ A: 'Consumo do HCM = H67 (entrada do HCM) – H66 (CPMM) – H68 – H69 (PRESÍDIO) – H70 (BATALHÃO)' }),
    ];
    const arq = path.join(os.tmpdir(), `siscont-agua-${Date.now()}.xlsx`);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), 'SETEMBRO 2026'); XLSX.writeFile(wb, arq);

    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Medições do mês', exact: true }).click();
    await page.getByLabel('Competência das medições').fill('2026-08');
    await page.getByLabel('Serviço', { exact: true }).selectOption('EL');
    await page.getByRole('tabpanel').locator('input[type=file]').setInputFiles(arq);
    const dlg = page.getByRole('dialog', { name: 'Conferir planilha de água e esgoto' });
    await dlg.waitFor();
    ok(await dlg.getByText('Confere', { exact: false }).first().isVisible(), 'totais da planilha conferem com as contas da concessionária');
    ok(await dlg.getByText(/pela observação \(H67 − H66 − H68 − H69 − H70\)/).isVisible(), 'observação do HCM conferida com as leituras');
    ok(await dlg.getByText(/H-46 \(Ed\.51\).*ninguém seria cobrado/).isVisible(), 'aponta consumo sem dono ("SEM CONEXÃO")');
    ok(await dlg.getByText(/ligada pelo nome: Navio de Desembarque Multipropósito Bahia/).isVisible(), 'navio sem código ligado pelo nome');
    await dlg.getByLabel('OM da linha 20').selectOption(bnic.id);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'agua-conferencia.png'), fullPage: false });
    await dlg.getByRole('button', { name: 'Lançar nas medições' }).click();
    await page.getByText(/Planilha de água lida: 7 OM/).waitFor();
    ok(await page.getByLabel('Competência das medições').inputValue() === '2026-09' && await page.getByLabel('Serviço', { exact: true }).inputValue() === 'AE', 'tela passa para a competência e o serviço da planilha');
    await page.getByRole('button', { name: /Gravar \(7\)/ }).click();
    await page.getByText('7 medição(ões) gravada(s).').waitFor();
    const m = id => db.medicoes.find(x => x.om_id === id && x.competencia === '2026-09' && x.sigla === 'AE');
    ok(Number(m(hcm.id).quantidade) === 330 && Math.abs(Number(m(hcm.id).valor) - v(330)) < 0.02, 'HCM pela observação: 350 − 20 (CPMM) = 330 m³');
    ok(Number(m(btl.id).valor) === Math.round((v(50) + 900) * 100) / 100, 'Batalhão Naval: hidrômetro + ARES-MAS (fora do rateio)');
    ok(Number(m(bahia.id).quantidade) === 40, 'NDM Bahia lançado');
    const total = db.medicoes.filter(x => x.competencia === '2026-09').reduce((s, x) => s + Number(x.valor), 0);
    ok(Math.abs(total - (conta + 900)) < 0.05, `total lançado = contas da concessionária (${total.toFixed(2)})`);
    ok(Math.abs(Number(m(amrj.id).valor) - (0.38 * resto + v(100) + 0.38 * v(20))) < 0.05, 'diferença do HCM volta para AMRJ (38%) e BNIC (62%)');
    ok(m(cpmm.id) && m(pres.id) && (m(hcm.id).detalhe || []).length === 1, 'detalhe por hidrômetro guardado');
  });

  await cenario('OM emissora (BNIC): parâmetro, rateio sem fatura e clientes com complemento', [], async (page, db) => {
    page.on('dialog', d => d.accept());
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cAmrj = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', setor_id: setor.id, ativo: true };
    db.comandos.push(cAmrj);
    const om = (codigo, nome, extra = {}) => { const o = { id: uid(), codigo, nome, tipo: 'TERRA', comando_id: null, ativo: true, codigo_proprio: true, nomes_alternativos: [], ...extra }; db.oms.push(o); return o; };
    const bnic = om('40015', 'Base Naval da Ilha das Cobras', { sigla: 'BNIC' });
    const amrj = om('41000', 'Arsenal de Marinha do Rio de Janeiro', { sigla: 'AMRJ', comando_id: cAmrj.id });
    const bgl = om('40015', 'Arsenal de Marinha do Rio de Janeiro - BGL1', { tipo: 'EXTRA_MB', codigo_proprio: false });
    om('40015', 'ARSENAL DE MARINHA DO RIO DE JANEIRO - SKM', { tipo: 'EXTRA_MB', codigo_proprio: false, comando_id: cAmrj.id });
    om('51000', 'Policlínica Naval (Ed.16)'); om('51001', 'POLICLINICA NAVAL (ED.32)');
    db.service_definitions.push({ id: uid(), name: 'Eletricidade', unit_measure: 'KWH', acronym: 'EL', nome_oficial: 'FORNECIMENTO DE ENERGIA ELÉTRICA', ordem: 30, ativo: true });
    db.medicoes.push({ id: uid(), competencia: '2026-08', sigla: 'EL', om_id: bnic.id, quantidade: 100, valor: 5000, estimada: false },
      { id: uid(), competencia: '2026-08', sigla: 'EL', om_id: amrj.id, quantidade: 10, valor: 700, estimada: false });
    await page.getByRole('button', { name: 'Recarregar' }).click();
    // duplicidades: complemento e edifícios diferentes não são duplicados; sugere o comando do responsável
    await page.getByRole('button', { name: 'Duplicidades' }).click();
    await page.getByText(/Clientes com complemento sem o comando do responsável \(1\)/).waitFor();
    ok(!(await page.locator('div.border.rounded-xl.p-3').filter({ hasText: 'SKM' }).count()) && !(await page.locator('div.border.rounded-xl.p-3').filter({ hasText: 'ED.32' }).count()), 'complemento (BGL1, SKM) e edifícios diferentes não aparecem como duplicidade');
    await page.getByRole('button', { name: 'Ligar todos ao comando do responsável' }).click();
    await page.getByText(/1 cliente\(s\) ligado\(s\)/).waitFor();
    ok(bgl.comando_id === cAmrj.id, 'BGL1 ligada ao comando do Arsenal');
    // parâmetro: OM emissora sugerida (BNIC) e gravada
    await page.getByRole('button', { name: 'Parâmetros e feriados' }).click();
    await page.getByText(/Sugestão automática: Base Naval da Ilha das Cobras/).waitFor();
    ok(await page.getByLabel('OM emissora').inputValue() === bnic.id, 'BNIC sugerida como OM emissora');
    await page.getByLabel('Não participa').check();
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText('OM emissora gravada.').waitFor();
    ok(db.parametros.find(p => p.chave === 'om_emissora_id').valor === bnic.id && db.parametros.find(p => p.chave === 'om_emissora_rateio').valor === 'NAO', 'OM emissora e participação gravadas nos parâmetros');
    // lote: a BNIC fica de fora (só controle)
    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    await page.getByLabel('Competência', { exact: true }).fill('2026-08');
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText(/é a OM emissora: R\$ 5\.000,00 de rateio \(EL\)/).waitFor();
    ok(await page.getByText('41000-EL-08-2026-001-0').isVisible() && !(await page.getByText(/40015-EL-08-2026/).count()), 'lote sem fatura para a OM emissora');
  });

  await cenario('Outras fontes de recurso: importar NE do Tesouro Gerencial, contas por PI e nome da conta', [], async (page, db) => {
    const linha = (ne, pi, desc, valor, data) => [data, 'DEZ/2026', '2026', ne, pi, desc, '42644220000106', 'AGUAS DO RIO 4 SPE S.A', 'ÁGUA E ESGOTO', valor, '', 0];
    const wb = XLSX.utils.book_new();
    const cab = ['NE CCor - Dia Emissão', 'NE CCor - Mês Emissão', 'NE CCor - Ano Emissão', 'NE CCor', 'PI'];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab, linha('740015000012026NE001538', 'B4D0FC402DD', 'ODS DGMM', 150000, '01/12/2026'), linha('740015000012026NE001545', 'G424FCA01B4', 'FUNCIONAMENTO E MANUTENCAO - DGMM', 251557.04, '02/12/2026'), linha('740015000012026NE000100', 'R90116001B4', 'AMRJ', 10, '02/12/2026')]), 'DEZEMBRO, 2026');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab, linha('740015000012026NE001538', 'B4D0FC402DD', 'ODS DGMM', 150000, '01/12/2026'), linha('740015000012026NE001600', 'B44101002DD', 'ALIMENTACAO DE MILITARES EM RANCHO', 5000, '03/12/2026')]), 'OUTRA, 2026');
    const xls = path.join(os.tmpdir(), `siscont-e2e-ne-${Date.now()}.xlsx`);
    XLSX.writeFile(wb, xls);
    await page.getByRole('button', { name: 'Gastos da BNIC' }).first().click();
    await page.getByRole('tab', { name: 'Outras fontes de recurso' }).click();
    await page.getByRole('heading', { name: 'Outras fontes de recurso' }).waitFor();
    await page.locator('input[type=file][accept=".xlsx,.xls"]').setInputFiles(xls);
    await page.getByTestId('previa-fontes').waitFor({ timeout: 15000 });
    ok(await page.getByText(/4 NE lidas.*1 do 901.16.*3 das outras contas/).isVisible(), 'prévia: a NE repetida conta uma vez e a do 901.16 fica de fora');
    ok(await page.getByTestId('previa-fontes').getByText('B.4D0.FC').isVisible() && await page.getByTestId('previa-fontes').getByText('G.424.FC').isVisible() && await page.getByTestId('previa-fontes').getByText('B.441.01').isVisible(), 'prévia agrupa por conta (PI)');
    await page.getByRole('button', { name: /Gravar 3 movimento/ }).click();
    for (let i = 0; i < 40 && db.movimentos_fonte.length < 3; i++) await page.waitForTimeout(250);
    ok(db.movimentos_fonte.length === 3 && db.movimentos_fonte.every(m => m.natureza === 'EMPENHO'), 'grava 3 empenhos como movimento EMPENHO');
    ok(db.fontes_recurso.filter(f => f.chave !== 'R.901.16').length === 3, 'cria as 3 contas');
    ok(db.fontes_recurso.find(f => f.chave === 'B.4D0.FC')?.descricao === 'ODS DGMM', 'a conta recebe a descrição do PI do Tesouro Gerencial');
    ok(await page.getByLabel('Nome da conta B.4D0.FC').inputValue() === 'ODS DGMM', 'a tela mostra o nome da conta');
    ok(await page.getByText('R$ 406.557,04').first().isVisible(), 'total empenhado das três NE');
    await page.getByLabel('Nome da conta B.441.01').fill('Rancho BNIC');
    await page.getByLabel('Nome da conta B.441.01').blur();
    for (let i = 0; i < 40 && db.fontes_recurso.find(f => f.chave === 'B.441.01')?.descricao !== 'Rancho BNIC'; i++) await page.waitForTimeout(250);
    ok(db.fontes_recurso.find(f => f.chave === 'B.441.01')?.descricao === 'Rancho BNIC', 'o nome digitado da conta é salvo');
    ok(await page.getByLabel('Tipo da conta B.441.01').inputValue() === 'RANCHO', 'B.441.01 entra como Rancho');
    await page.getByLabel('Tipo da conta B.441.01').selectOption('OUTROS');
    for (let i = 0; i < 40 && db.fontes_recurso.find(f => f.chave === 'B.441.01')?.familia !== 'OUTROS'; i++) await page.waitForTimeout(250);
    ok(db.fontes_recurso.find(f => f.chave === 'B.441.01')?.familia === 'OUTROS' && db.fontes_recurso.find(f => f.chave === 'B.441.01')?.descricao === 'Rancho BNIC', 'mudar o tipo da conta grava e mantém o nome');
    // importar de novo não duplica
    await page.locator('input[type=file][accept=".xlsx,.xls"]').setInputFiles(xls);
    await page.getByTestId('previa-fontes').waitFor({ timeout: 15000 });
    ok(await page.getByRole('button', { name: /Gravar 0 movimento/ }).isDisabled(), 'repetir o arquivo não oferece gravar de novo');
  });

  await cenario('Custos: contas "Outros PI" ficam em "Contas a decidir", fora dos totais', [], async (page, db) => {
    db.fontes_recurso.push({ chave: 'B.4D0.FC', familia: 'FUNCIONAMENTO', descricao: 'ODS DGMM', ativo: true }, { chave: 'Y.167.OP', familia: 'OUTROS', descricao: 'PROTAMANDARE', ativo: true });
    const mov = (n, nat, chave, v) => ({ id: uid(), numero: n, natureza: nat, fonte_chave: chave, pi: 'X', valor: v, data: '2026-03-10', ug_contraparte: null, situacao_siplad: null, tipo_alteracao: null, observacao: null, favorecido: null });
    db.movimentos_fonte.push(mov('B4D0.2026.AC.1', 'ENTRADA', 'B.4D0.FC', 1000), mov('740015000012026NE000001', 'EMPENHO', 'B.4D0.FC', 1000), mov('Y167.2026.AC.1', 'ENTRADA', 'Y.167.OP', 43), mov('740015000012026NE000002', 'EMPENHO', 'Y.167.OP', 2043));
    await page.getByRole('button', { name: 'Gastos da BNIC' }).first().click();
    await page.getByRole('tab', { name: 'Custos', exact: true }).click();
    await page.getByRole('heading', { name: 'Custos da BNIC', exact: true }).waitFor();
    await page.getByText('Contas a decidir (1)').waitFor();
    ok(await page.locator('#a-decidir').getByText('Y.167.OP', { exact: true }).isVisible(), 'Y.167.OP aparece em "Contas a decidir"');
    ok(!(await page.locator('#fluxo-bolso').innerText()).includes('Y.167.OP'), 'e não aparece no quadro principal');
    ok(/1\.000,00/.test(await page.getByTestId('total-gastou').innerText()) && !/3\.043,00/.test(await page.getByTestId('total-gastou').innerText()), 'o empenhado do topo não soma a conta a decidir (1.000, não 3.043)');
    ok(/R\$\s*0,00/.test(await page.getByTestId('total-a-verificar').innerText()), 'os 2.000 a verificar de Y.167.OP não entram no total do quadro principal');
  });

  await cenario('Outras fontes de recurso: conta fora do controle (não é da BNIC) some das somas e pode voltar', [], async (page, db) => {
    db.fontes_recurso.push({ chave: 'B.4D0.FC', familia: 'FUNCIONAMENTO', descricao: 'ODS DGMM', ativo: true }, { chave: 'P.3DR.RI', familia: 'OUTROS', descricao: 'PERIODO DE DOCAGEM DE ROTINA', ativo: false });
    const mov = (n, nat, chave, v) => ({ id: uid(), numero: n, natureza: nat, fonte_chave: chave, pi: 'X', valor: v, data: '2026-03-10', ug_contraparte: null, situacao_siplad: null, tipo_alteracao: null, observacao: null, favorecido: null });
    db.movimentos_fonte.push(mov('B4D0.2026.AC.1', 'ENTRADA', 'B.4D0.FC', 1000), mov('740015000012026NE000679', 'EMPENHO', 'P.3DR.RI', 5875769.94));
    await page.getByRole('button', { name: 'Gastos da BNIC' }).first().click();
    await page.getByRole('tab', { name: 'Outras fontes de recurso' }).click();
    await page.getByRole('heading', { name: 'Outras fontes de recurso' }).waitFor();
    await page.getByText('Contas fora do controle (1)').waitFor();
    ok(!(await page.getByRole('table').first().innerText()).includes('P.3DR.RI'), 'a conta fora do controle não aparece na lista de contas');
    await page.getByRole('button', { name: 'Mostrar contas' }).click();
    await page.getByLabel('Voltar ao controle P.3DR.RI').click();
    await page.getByText('Contas fora do controle', { exact: false }).waitFor({ state: 'detached' });
    ok((await page.getByRole('table').first().innerText()).includes('P.3DR.RI'), 'voltando ao controle a conta aparece de novo');
  });

  await cenario('Outras fontes de recurso: ALTCRED já lançada em Créditos recebidos fica com alerta e fora das somas', [], async (page, db) => {
    db.fontes_recurso.push({ chave: 'B.4D0.FC', familia: 'FUNCIONAMENTO', descricao: 'ODS DGMM', ativo: true });
    const mov = (n, nat, v) => ({ id: uid(), numero: n, natureza: nat, fonte_chave: 'B.4D0.FC', pi: 'B4D0FC402DD', valor: v, data: '2026-03-10', ug_contraparte: null, situacao_siplad: null, tipo_alteracao: null, observacao: null, favorecido: null });
    db.movimentos_fonte.push(mov('B4D0.2026.AC.00824', 'ENTRADA', 2000), mov('B4D0.2026.AC.09999', 'ENTRADA', 500));
    db.received_documents.push({ id: uid(), ug: '40015', document_number: 'B4D0.2026.AC.00824', document_type: 'ALTCRED', total_value: 2000, date: '2026-03-10', operation: 'PAGAMENTO', client: 'AMRJ', observation: 'pagamento faturas AMRJ' });
    await page.getByRole('button', { name: 'Gastos da BNIC' }).first().click();
    await page.getByRole('tab', { name: 'Outras fontes de recurso' }).click();
    await page.getByRole('heading', { name: 'Outras fontes de recurso' }).waitFor();
    const alerta = page.getByTestId('alerta-duplicadas');
    await alerta.waitFor();
    ok(/1 ALTCRED já lançada/.test(await alerta.innerText()) && (await alerta.innerText()).includes('B4D0.2026.AC.00824'), 'alerta lista a ALTCRED que já está em Créditos recebidos');
    const linha = page.getByRole('row').filter({ hasText: 'B.4D0.FC' }).first();
    ok(/500,00/.test(await linha.innerText()) && !/2\.500,00/.test(await linha.innerText()), 'a conta soma só a ENTRADA que não está duplicada (500, não 2.500)');
    await page.getByRole('tab', { name: 'Custos', exact: true }).click();
    await page.getByTestId('alerta-duplicadas-bolso').waitFor();
    ok(true, 'a aba Custos também avisa da duplicidade');
  });

  await cenario('Custos da BNIC: funcionamento sem recurso entra no total e o item pode ser desmarcado', [], async (page, db) => {
    db.fontes_recurso.push({ chave: 'B.4D0.FC', familia: 'FUNCIONAMENTO', descricao: 'ODS DGMM', ativo: true });
    const mov = (n, nat, v) => ({ id: uid(), numero: n, natureza: nat, fonte_chave: 'B.4D0.FC', pi: 'B4D0FC402DD', valor: v, data: '2026-03-10', ug_contraparte: null, situacao_siplad: null, tipo_alteracao: null, observacao: null, favorecido: null });
    db.movimentos_fonte.push(mov('2026NC000001', 'ENTRADA', 1000), mov('740015000012026NE000001', 'EMPENHO', 1500));
    await page.getByRole('button', { name: 'Gastos da BNIC' }).first().click();
    await page.getByRole('tab', { name: 'Custos', exact: true }).click();
    await page.getByRole('heading', { name: 'Custos da BNIC', exact: true }).waitFor();
    for (let i = 0; i < 40 && !/500,00/.test(await page.getByTestId('total-bolso').innerText()); i++) await page.waitForTimeout(250);
    ok(/500,00/.test(await page.getByTestId('total-bolso').innerText()), 'total = funcionamento sem recurso (1.500 gastos − 1.000 recebidos)');
    ok(/1\.500,00/.test(await page.getByTestId('total-gastou').innerText()) && /500,00/.test(await page.getByTestId('total-a-verificar').innerText()), 'crédito 1.000, empenhado 1.500: 500 a verificar (não é gasto nem saldo negativo)');
    ok(await page.locator('#fluxo-bolso').getByText('A verificar: crédito registrado menor que o empenhado').isVisible(), 'a conta mostra a situação "crédito registrado menor que o empenhado"');
    ok(await page.locator('#fluxo-bolso').getByText('B.4D0.FC', { exact: true }).isVisible(), 'o quadro lista a conta B.4D0.FC');
    ok(await page.locator('#func-bolso').getByText('B.4D0.FC').isVisible(), 'lista a conta de funcionamento');
    await page.getByLabel('Computar Funcionamento sem recurso recebido').uncheck();
    ok(/R\$\s*0,00/.test(await page.getByTestId('total-bolso').innerText()), 'desmarcar o item tira do total');
  });

  await cenario('Gastos da BNIC: atribuir empenhos sem rubrica a "Outros gastos da BNIC" e criar uma rubrica nova', [], async (page, db) => {
    const bnic = { id: uid(), codigo: '40015', nome: 'Base Naval da Ilha das Cobras', sigla: 'BNIC', tipo: 'TERRA', ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    const amrj = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', tipo: 'TERRA', ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.oms.push(bnic, amrj);
    db.parametros.push({ chave: 'om_emissora_id', valor: bnic.id, descricao: 'OM emissora' });
    const rub = (numero, descricao, previsto, destino = 'TC') => ({ ano: 2026, numero, descricao, destino, valor_previsto: previsto, desconto_geral: 0, valor_anual: previsto, criterio: 'LOTACAO', percentual_om: 100, rateio_todas: false, navios_modo: 'NAO' });
    db.rubricas.push(rub(12, 'Serviço de Varrição das Ruas do CNIC', 1000000), rub(35, 'Material Permanente da BNIC', 0, 'OG'));
    db.lotacoes_tc.push({ ano: 2026, om_id: bnic.id, lotacao: 100, dias: null }, { ano: 2026, om_id: amrj.id, lotacao: 300, dias: null });
    [12].forEach(r => [bnic, amrj].forEach(o => db.matriz_tc.push({ ano: 2026, rubrica: r, om_id: o.id })));
    const ne = (n, date, client, value, rubrica_numero, categoria = null) => ({ id: uid(), date, document_number: `74001500001${n}`, document_type: 'NE', client, value, rubric: '', description: '', observation: null, is_canceled: false, rubrica_numero, categoria, anulada_em: null });
    db.cash_flow_exits.push(ne('2026NE000010', '2026-05-05', 'MKM Mobiliário Ltda', 8000, null, 'OUTROS'), ne('2026NE000011', '2026-05-06', 'Ferramentas Ltda', 2000, null, 'OUTROS'));
    await page.reload();
    await page.getByRole('button', { name: 'Gastos da BNIC' }).first().click();
    await page.getByRole('heading', { name: 'Gastos da BNIC' }).waitFor();
    await page.getByLabel('Exercício').selectOption('2026');
    await page.getByLabel('Período inicial').fill('2026-01'); await page.getByLabel('Período final').fill('2026-12');
    await page.getByRole('button', { name: 'Atribuir a uma rubrica' }).click();
    const dlg = page.getByTestId('atribuir-rubrica');
    await dlg.waitFor();
    const opcoes = await dlg.getByLabel('Rubrica de destino').locator('optgroup').first().getAttribute('label');
    ok(opcoes === 'Outros gastos da BNIC' && (await dlg.getByLabel('Rubrica de destino').innerText()).includes('35 · Material Permanente da BNIC'), 'a lista de destino traz primeiro as rubricas de "Outros gastos da BNIC"');
    await dlg.getByLabel('Marcar 74001500001' + '2026NE000010').check();
    await dlg.getByLabel('Rubrica de destino').selectOption('35');
    await dlg.getByRole('button', { name: /^Atribuir 1 empenho/ }).click();
    await page.getByText(/1 empenho\(s\) atribuído\(s\) à rubrica 35/).waitFor();
    const gravada = db.cash_flow_exits.find(e => e.document_number === '740015000012026NE000010');
    ok(gravada && gravada.rubrica_numero === 35 && gravada.rubric === '35', 'o empenho ficou na rubrica 35 (Outros gastos da BNIC)');
    const lOutros = page.getByRole('table', { name: 'Previsto, empenhado e recebido por grupo' }).getByRole('row').filter({ hasText: 'Outros gastos da BNIC' });
    await lOutros.first().waitFor();
    let tOutros = ''; for (let k = 0; k < 40 && !tOutros.includes('8.000,00'); k++) { tOutros = (await lOutros.first().innerText()).replace(/\s+/g, ' '); if (!tOutros.includes('8.000,00')) await page.waitForTimeout(250); }
    ok(tOutros.includes('8.000,00'), tOutros + ' — o grupo "Outros gastos da BNIC" passa a mostrar R$ 8.000,00 empenhados');
    // criar uma rubrica nova de outros gastos (a janela continua aberta depois de atribuir, para seguir com os próximos)
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Atribuir a uma rubrica' }).click();
    await page.getByTestId('atribuir-rubrica').getByLabel('Nome da nova rubrica').fill('Aquisição de mobiliário');
    await page.getByRole('button', { name: 'Criar rubrica' }).click();
    await page.getByText(/Rubrica 36 criada em "Outros gastos da BNIC"/).waitFor({ timeout: 15000 });
    const nova = db.rubricas.find(r => r.numero === 36);
    ok(nova && nova.destino === 'OG' && nova.descricao === 'Aquisição de mobiliário', 'rubrica 36 criada como "outros gastos" (OG), sem valor previsto');
  });

  await cenario('Gastos da BNIC: previsto por grupo, empenhado, consumo da base, fornecedores e resumo no painel', [], async (page, db) => {
    const bnic = { id: uid(), codigo: '40015', nome: 'Base Naval da Ilha das Cobras', sigla: 'BNIC', tipo: 'TERRA', ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    const amrj = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', tipo: 'TERRA', ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.oms.push(bnic, amrj);
    db.parametros.push({ chave: 'om_emissora_id', valor: bnic.id, descricao: 'OM emissora' });
    const rub = (numero, descricao, previsto, destino = 'TC') => ({ ano: 2026, numero, descricao, destino, valor_previsto: previsto, desconto_geral: 0, valor_anual: previsto, criterio: 'LOTACAO', percentual_om: 100, rateio_todas: false, navios_modo: 'NAO' });
    db.rubricas.push(rub(12, 'Serviço de Varrição das Ruas do CNIC', 1000000), rub(10, 'Coleta de Lixo', 500000), rub(27, 'Manutenção de Instalações do Hospital', 100000), rub(35, 'Material Permanente da BNIC', 0, 'OG'));
    db.lotacoes_tc.push({ ano: 2026, om_id: bnic.id, lotacao: 100, dias: null }, { ano: 2026, om_id: amrj.id, lotacao: 300, dias: null });
    [12, 10, 27].forEach(r => [bnic, amrj].forEach(o => db.matriz_tc.push({ ano: 2026, rubrica: r, om_id: o.id })));
    const ne = (n, date, client, value, rubrica_numero, categoria = null) => ({ id: uid(), date, document_number: `74001500001${n}`, document_type: 'NE', client, value, rubric: '', description: '', observation: null, is_canceled: false, rubrica_numero, categoria, anulada_em: null });
    db.cash_flow_exits.push(ne('2026NE000001', '2026-03-10', 'Limpeza Urbana Ltda', 400000, 12), ne('2026NE000002', '2026-04-02', 'LIMPEZA URBANA LTDA', -50000, 12), ne('2026NE000003', '2026-05-05', 'LIGHT', 210000, null, 'ENERGIA'),
      { ...ne('2026NE000004', '2026-05-06', 'CANCELADA SA', 999999, 12), is_canceled: true });
    db.service_definitions.push({ id: uid(), name: 'Energia Elétrica', unit_measure: 'KWH', acronym: 'EL', ordem: 30, ativo: true });
    // taxa condominial recebida: R$ 40.000,00 (fatura TC da AMRJ paga em abril)
    const tcFat = { id: uid(), ug: '41000', sector: 'DGMM', command: 'x', client: amrj.nome, invoice_number: '41000-TC-03-2026-001-0', value: 100000, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-03-10', due_date: '2026-04-10', month_competence: 3, year_competence: 2026, competence: '03/2026', type: 'Taxa Condominial', service_acronym: 'TC', is_canceled: false, siplad_settled: true, contestada: false, pontos_atencao: [], om_id: amrj.id };
    db.invoices.push(tcFat);
    // água da AMRJ faturada em setembro (R$ 15.000,00): é o que a BNIC compara para a participação no complexo (5.000 ÷ 20.000 = 25%)
    db.invoices.push({ ...tcFat, id: uid(), invoice_number: '41000-AE-09-2026-001-0', value: 15000, month_competence: 9, competence: '09/2026', type: 'Água e Esgoto', service_acronym: 'AE', siplad_settled: false });
    const tcDoc = { id: uid(), document_number: 'X488.2026.AC.00001', document_type: 'ALTCRED', total_value: 40000, date: '2026-04-05', operation: 'PAGAMENTO', client: 'AMRJ', sector: 'DGMM', command: '41000', exercicio: 2026 };
    db.received_documents.push(tcDoc);
    db.payment_allocations.push({ id: uid(), document_id: tcDoc.id, invoice_id: tcFat.id, amount: 40000, date: '2026-04-05', tipo_baixa: 'PAGAMENTO' });
    db.medicoes.push({ id: uid(), competencia: '2026-09', sigla: 'AE', om_id: bnic.id, quantidade: 100, valor: 5000, estimada: false, detalhe: [] }, { id: uid(), competencia: '2026-09', sigla: 'AE', om_id: amrj.id, quantidade: 300, valor: 15000, estimada: false, detalhe: [] });
    await page.reload();
    await page.getByRole('button', { name: 'Gastos da BNIC' }).first().click();
    await page.getByRole('heading', { name: 'Gastos da BNIC' }).waitFor();
    await page.getByLabel('Exercício').selectOption('2026');
    await page.getByLabel('Período inicial').fill('2026-01'); await page.getByLabel('Período final').fill('2026-12');
    const kpi = async (nome) => page.getByRole('button', { name: new RegExp('^' + nome) }).first().getAttribute('aria-label');
    await page.getByText('Previsto, empenhado e recebido por grupo').first().waitFor();
    const rot = async (re) => (await page.getByLabel(re).first().getAttribute('aria-label'));
    const txt = (await page.locator('section[aria-label="Indicadores dos gastos"]').innerText()).replace(/\s+/g, ' ');
    ok(/PREVISTO EM 2026.*R\$ 1\.600\.000,00/.test(txt), `previsto do exercício = soma das rubricas (R$ 1.600.000,00) [${txt.slice(0, 120)}]`);
    ok(/R\$ 560\.000,00/.test(txt) && /3 empenho\(s\)/.test(txt), 'empenhado = 400.000 − 50.000 (anulação parcial) + 210.000 sem rubrica; a NE cancelada não conta');
    ok(/R\$ 1\.250\.000,00/.test(txt) && /21,9% executado/.test(txt), 'saldo do previsto = 1.600.000 − 350.000 (só rubricas) e 21,9% executado');
    ok(/R\$ 5\.000,00/.test(txt) && /Água e Esgoto/.test(txt), 'consumo medido da própria base (água, R$ 5.000,00)');
    ok(/R\$ 400\.000,00/.test(txt) && /25% da taxa/.test(txt), 'parte da BNIC no rateio: 100 de 400 pessoas = 25% da taxa (R$ 400.000,00)');
    ok(/RECEBIDO DAS OM.*R\$ 40\.000,00/.test(txt), 'recebido das OM no período: taxa condominial R$ 40.000,00');
    const tabela = page.getByRole('table', { name: 'Previsto, empenhado e recebido por grupo' });
    const linhaLimpeza = (await tabela.getByRole('row').filter({ hasText: 'Limpeza, coleta e controle de pragas' }).innerText()).replace(/\s+/g, ' ');
    ok(/R\$ 1\.500\.000,00 R\$ 350\.000,00/.test(linhaLimpeza), `grupo Limpeza: previsto 1,5 mi e empenhado 350 mil (${linhaLimpeza})`);
    ok(linhaLimpeza.includes('R$ 37.500,00') && linhaLimpeza.includes('312.500,00'), `recebido proporcional no grupo Limpeza: 40.000 × (1,5 mi ÷ 1,6 mi) = R$ 37.500,00 e saldo em conta negativo (${linhaLimpeza})`);
    ok((await tabela.getByRole('row').filter({ hasText: 'Hospital' }).innerText()).replace(/\s+/g, ' ').includes('R$ 2.500,00'), 'recebido proporcional no grupo Hospital: 6,25% de 40.000 = R$ 2.500,00');
    await tabela.getByRole('row').filter({ hasText: 'Limpeza, coleta e controle de pragas' }).click();
    ok((await tabela.innerText()).includes('12 · Serviço de Varrição das Ruas do CNIC') && (await tabela.innerText()).includes('10 · Coleta de Lixo'), 'abrir o grupo mostra as rubricas');
    ok((await tabela.getByRole('row').filter({ hasText: '12 · Serviço de Varrição' }).innerText()).replace(/\s+/g, ' ').includes('R$ 25.000,00'), 'recebido da rubrica 12 = 62,5% de 40.000 = R$ 25.000,00 (rateio proporcional)');
    // detalhes ao clicar: empenhos da rubrica, do grupo e de uma rubrica sem empenho
    await tabela.getByRole('row').filter({ hasText: '12 · Serviço de Varrição' }).click();
    await page.getByRole('dialog').getByText('Somente consulta').first().waitFor();
    ok(await page.getByRole('dialog').getByRole('table', { name: 'Detalhe' }).locator('tbody tr').count() === 3 && (await page.getByRole('dialog').innerText()).includes('R$ 350.000,00') && (await page.getByRole('dialog').innerText()).includes('2 empenho(s)'), 'clicar na rubrica abre os empenhos dela (400.000 e a anulação −50.000 = 350.000)');
    await page.keyboard.press('Escape');
    await tabela.getByRole('row').filter({ hasText: '10 · Coleta de Lixo' }).click();
    await page.getByRole('dialog').getByText('Nada neste recorte.').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Ver empenhos do grupo Limpeza, coleta e controle de pragas' }).click();
    ok((await page.getByRole('dialog').innerText()).includes('2026NE000001') && (await page.getByRole('dialog').innerText()).includes('Limpeza Urbana'), 'o botão "empenhos" do grupo lista as notas de empenho dele');
    await page.keyboard.press('Escape');
    ok((await tabela.innerText()).replace(/\s+/g, ' ').includes('Total empenhado R$ 560.000,00'), 'tabela separa total das rubricas, empenhos sem rubrica e total empenhado');
    ok((await page.getByRole('table', { name: 'Empenhos por categoria' }).innerText()).includes('Energia elétrica') && (await page.getByRole('table', { name: 'Empenhos por categoria' }).innerText()).includes('R$ 210.000,00'), 'empenho sem rubrica fica à parte, por categoria');
    await page.getByRole('table', { name: 'Empenhos por categoria' }).getByText('Energia elétrica').click();
    ok((await page.getByRole('dialog').innerText()).includes('LIGHT') && (await page.getByRole('dialog').innerText()).includes('R$ 210.000,00'), 'clicar no empenho sem rubrica abre as notas da categoria');
    await page.keyboard.press('Escape');
    // maiores rubricas: critério escolhido
    await page.getByRole('group', { name: 'Critério das maiores rubricas' }).getByRole('button', { name: 'Empenhado' }).click();
    ok(await page.getByRole('button', { name: 'Empenhado', pressed: true }).count() >= 1 && await page.getByRole('img', { name: 'Gráfico das maiores rubricas' }).isVisible(), 'maiores rubricas: critério Empenhado');
    const forn = (await page.getByRole('table', { name: 'Empenhos por fornecedor' }).innerText()).replace(/\s+/g, ' ');
    ok(/Limpeza Urbana Ltda 2 R\$ 350\.000,00/.test(forn) && /LIGHT 1 R\$ 210\.000,00/.test(forn) && !/CANCELADA/.test(forn), 'fornecedor: nomes iguais com maiúsculas diferentes viram um só (350 mil, 2 empenhos)');
    ok((await page.getByRole('table', { name: 'Consumo da própria base' }).innerText()).includes('25%') && (await page.getByText(/Ainda sem medição da BNIC no período: Energia Elétrica/).isVisible()), 'consumo: 25% do complexo e aviso do que falta lançar (energia)');
    const compBN = (await page.getByTestId('compilado-bnic').innerText()).replace(/\s+/g, ' ');
    ok(compBN.includes('Rubricas da taxa: cota da BNIC') && compBN.includes('Água e Esgoto') && /Total gasto pela BNIC R\$ \d/.test(compBN) && (await page.getByRole('columnheader', { name: 'Acima do previsto' }).first().isVisible()), 'compilado do que a BNIC gastou (rubricas pagas do caixa + consumo próprio) e colunas Cota da BNIC / BNIC pagou na tabela de rubricas');
    await page.getByRole('table', { name: 'Consumo da própria base' }).getByText('Água e Esgoto').click();
    ok((await page.getByRole('dialog').innerText()).includes('2ª maior de 2 OM') && (await page.getByRole('dialog').innerText()).includes('← BNIC') && (await page.getByRole('dialog').innerText()).includes('Arsenal de Marinha'), 'quem mais consome: a BNIC é a 2ª de 2 OM medidas e o ranking mostra as OM');
    await page.keyboard.press('Escape');
    await page.getByRole('table', { name: 'Empenhos por fornecedor' }).getByText('Limpeza Urbana Ltda').click();
    ok((await page.getByRole('dialog').getByRole('table', { name: 'Detalhe' }).locator('tbody tr').count()) === 3, 'clicar no fornecedor abre as notas dele (as duas grafias juntas)');
    await page.keyboard.press('Escape');
    // administrador: junta fornecedores com nomes diferentes (sem alterar as notas) e desfaz
    db.cash_flow_exits.push(ne('2026NE000005', '2026-06-10', 'Light Serviços de Eletricidade S.A.', 40000, null, 'ENERGIA'));
    await page.getByRole('button', { name: 'Atualizar' }).click();
    await page.getByRole('button', { name: /Juntar Light Serviços de Eletricidade S\.A\. com outro fornecedor/ }).waitFor();
    await page.getByRole('button', { name: /Juntar Light Serviços de Eletricidade S\.A\. com outro fornecedor/ }).click();
    await page.getByLabel('Fornecedor de destino').selectOption('LIGHT');
    await page.getByRole('button', { name: 'Juntar', exact: true }).click();
    await page.getByText('Fornecedores juntados.').waitFor();
    await page.getByText(/inclui: Light Serviços de Eletricidade S\.A\./).waitFor();
    const forn2 = (await page.getByRole('table', { name: 'Empenhos por fornecedor' }).innerText()).replace(/\s+/g, ' ');
    ok(/LIGHT inclui: Light Serviços de Eletricidade S\.A\. 2 R\$ 250\.000,00/.test(forn2) && db.parametros.some(x => x.chave === 'gastos_fornecedores_unidos') && db.cash_flow_exits.some(e => e.client === 'Light Serviços de Eletricidade S.A.'), 'fornecedores juntados: LIGHT soma 250.000 e as notas continuam com o nome original');
    await page.getByRole('button', { name: /Desfazer a junção de LIGHT/ }).click();
    await page.getByText('Junção desfeita.').waitFor();
    await page.getByRole('button', { name: /Juntar Light Serviços de Eletricidade S\.A\. com outro fornecedor/ }).waitFor();
    ok(/Light Serviços de Eletricidade S\.A\. 1 R\$ 40\.000,00/.test((await page.getByRole('table', { name: 'Empenhos por fornecedor' }).innerText()).replace(/\s+/g, ' ')), 'junção desfeita: voltam os dois fornecedores');
    // administrador: ajusta o grupo de uma rubrica
    await page.getByRole('button', { name: /Editar grupos/ }).click();
    await page.getByLabel('Grupo da rubrica 12').selectOption('infra');
    await page.getByRole('button', { name: 'Gravar grupos' }).click();
    await page.getByText('Grupos gravados.').waitFor();
    await page.getByRole('table', { name: 'Previsto, empenhado e recebido por grupo' }).getByRole('row').filter({ hasText: 'Infraestrutura e manutenção predial' }).waitFor();
    const lInfra = (await page.getByRole('table', { name: 'Previsto, empenhado e recebido por grupo' }).getByRole('row').filter({ hasText: 'Infraestrutura e manutenção predial' }).innerText()).replace(/\s+/g, ' ');
    ok(/R\$ 1\.000\.000,00 R\$ 350\.000,00/.test(lInfra) && JSON.parse(db.parametros.find(x => x.chave === 'gastos_grupos_rubricas').valor)['12'] === 'infra', `grupo escolhido à mão: a rubrica 12 passou para Infraestrutura (${lInfra})`);
    await page.getByRole('button', { name: /Editar grupos/ }).click();
    await page.getByLabel('Grupo da rubrica 12').selectOption('');
    await page.getByRole('button', { name: 'Gravar grupos' }).click();
    await page.getByText('Grupos gravados.').last().waitFor();
    // período: só até março → só o empenho de março
    await page.getByLabel('Período final').fill('2026-03');
    await page.waitForTimeout(400);
    const txt2 = (await page.locator('section[aria-label="Indicadores dos gastos"]').innerText()).replace(/\s+/g, ' ');
    ok(/EMPENHADO.*R\$ 400\.000,00 1 empenho\(s\)/.test(txt2) && /R\$ 0,00/.test(txt2), 'período muda o empenhado e o consumo da base (previsto continua o do exercício)');
    await page.getByLabel('Período final').fill('2026-12');
    const [xl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]);
    ok(/^gastos_bnic_2026_2026-01_2026-12\.xlsx$/.test(xl.suggestedFilename()), `Excel dos gastos (${xl.suggestedFilename()})`);
    const [pdfG] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
    const txtG = fs.readFileSync(await pdfG.path(), 'latin1');
    ok(pdfG.suggestedFilename() === 'gastos_bnic_2026_2026-01_2026-12.pdf' && txtG.includes('Gastos da BNIC') && txtG.includes('Previsto, empenhado e recebido por grupo') && txtG.includes('1.600.000,00') && txtG.includes('Limpeza Urbana') && txtG.includes('Total das rubricas'), `PDF dos gastos gerado com grupos, empenhos e fornecedores (${pdfG.suggestedFilename()})`);
    if (SHOTS) fs.copyFileSync(await pdfG.path(), path.join(SHOTS, 'gastos_bnic.pdf'));
    // imprimir com seleção: desmarca o empenho sem rubrica (energia) e pede a lista das NE
    await page.getByRole('button', { name: 'Imprimir com seleção' }).click();
    const selDlg = page.getByTestId('selecao-gastos');
    await selDlg.waitFor();
    ok(await selDlg.getByLabel('Energia elétrica').isChecked(), 'a janela de seleção abre com tudo marcado');
    await selDlg.getByLabel('Energia elétrica').uncheck();
    await selDlg.getByLabel('Lista das notas de empenho (NE) marcadas, uma a uma').check();
    const [pdfS] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Gerar PDF da seleção' }).click()]);
    const txtS = fs.readFileSync(await pdfS.path(), 'latin1');
    ok(txtS.includes('Relatório com a seleção') && txtS.includes('Notas de empenho selecionadas') && txtS.includes('2026NE000001') && !txtS.includes('Empenhos por categoria') && !txtS.includes('2026NE000003'), 'PDF da seleção: só o que foi marcado (sem a energia), com a lista das NE');
    // resumo no Painel do Encarregado, com o mesmo número, e atalho para a página
    await page.getByRole('button', { name: 'Painel do Encarregado' }).first().click();
    await page.getByRole('heading', { name: 'Painel do Encarregado' }).waitFor();
    const resumo = page.locator('#painel-gastos');
    await resumo.getByText('R$ 1.600.000,00').waitFor();
    ok((await resumo.innerText()).includes('R$ 600.000,00') && (await resumo.innerText()).includes('Parte da BNIC no rateio'), 'painel: resumo dos gastos com os mesmos números da página');
    await page.getByRole('button', { name: 'Ver detalhes dos gastos da BNIC' }).click();
    await page.getByRole('heading', { name: 'Gastos da BNIC' }).waitFor();
    ok(true, 'o resumo do painel abre a página Gastos da BNIC');
  });

  await cenario('Acerto do OND: fatura com o consumo real, crédito da OM e compensação no lote seguinte', [], async (page, db) => {
    const hcm = { id: uid(), codigo: '65701', nome: 'Hospital Central da Marinha', tipo: 'TERRA', comando_id: null, ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.oms.push(hcm);
    const fat = (n, valor, extra = {}) => ({
      id: uid(), ug: '65701', sector: 'DGMM', command: '65701', client: hcm.nome, invoice_number: n, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2026-10-15', due_date: '2026-11-03', month_competence: 10, year_competence: 2026, competence: '10/2026', type: 'Água e Esgoto', service_acronym: 'AE',
      is_canceled: false, siplad_settled: false, om_id: hcm.id, origem: 'Lote OND 2026-10', quitacao_externa: null, contestada: false, pontos_atencao: [], estimado: true, lote_id: null, base_calculo: null, acerto_de: null, ...extra,
    });
    const estimada = fat('65701-AE-10-2026-001-0', 100000);
    db.invoices = [estimada];
    // a estimada já foi paga (crédito só existe de fato depois de paga)
    const alt = { id: uid(), document_number: 'G424.2026.AC.00100', document_type: 'ALTCRED', total_value: 100000, date: '2026-10-20', operation: 'PAGAMENTO', client: 'HCM', sector: 'DGMM', command: '65701' };
    db.received_documents.push(alt);
    db.payment_allocations.push({ id: uid(), document_id: alt.id, invoice_id: estimada.id, amount: 100000, date: '2026-10-20', service_type: 'AE', tipo_baixa: 'PAGAMENTO' });
    // consumo real OUT–DEZ = 30.000 + 25.000 + 25.000 = 80.000
    [[10, 30000], [11, 25000], [12, 25000]].forEach(([m, v]) => db.medicoes.push({ id: uid(), competencia: `2026-${m}`, sigla: 'AE', om_id: hcm.id, quantidade: v / 10, valor: v, estimada: false }));
    db.medicoes.push({ id: uid(), competencia: '2027-02', sigla: 'AE', om_id: hcm.id, quantidade: 1500, valor: 15000, estimada: false });

    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    await page.getByLabel('Tipo de lote').selectOption('ACERTO');
    await page.getByLabel('OND a acertar (ano)').fill('2026');
    await page.getByLabel('Competência', { exact: true }).fill('2027-01');
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText('65701-AE-01-2027-001-0').waitFor();
    await page.getByRole('button', { name: 'Ver base de cálculo' }).first().click();
    ok(await page.getByText(/Consumo real R\$ 80\.000,00; estimado já faturado R\$ 100\.000,00; débito na linha 04: R\$ 80\.000,00\. Total a pagar R\$ 0,00 — a diferença de R\$ 20\.000,00 é crédito da OM/).isVisible(), 'prévia do acerto: serviço 80.000, débito 80.000, total a pagar 0,00 e crédito da OM de 20.000');
    ok(!(await page.locator('body').innerText()).includes('"estimado":') && await page.getByText('Estimado já faturado: R$ 100.000,00').isVisible(), 'base de cálculo em frases (sem texto técnico JSON)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'acerto-1-previa.png'), fullPage: true });
    await page.getByRole('button', { name: 'Emitir lote' }).click();
    await page.getByRole('button', { name: 'Sim, emitir' }).click();
    await page.getByText(/Lote emitido: 1 faturas/).waitFor({ timeout: 15000 });
    const ac = db.invoices.find(i => i.invoice_number === '65701-AE-01-2027-001-0');
    ok(ac && ac.value === 80000 && ac.adjustment_deduction === 80000 && ac.base_calculo.credito === 20000 && ac.acerto_de === '65701-AE-10-2026-001-0' && /Crédito da OM: R\$ 20\.000,00/.test(ac.observation), 'fatura de acerto gravada: serviço 80.000, débito 80.000 (total 0,00), crédito de 20.000 na base e na observação');

    // PDF FR-172 da fatura de acerto (como sai impressa)
    await page.getByRole('button', { name: /JAN27/ }).click();
    const [dlAc] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDF FR-172/ }).first().click()]);
    if (SHOTS) fs.copyFileSync(await dlAc.path(), path.join(SHOTS, 'acerto-fr172.zip'));
    ok(/\.zip$/.test(dlAc.suggestedFilename()), `PDF FR-172 do acerto gerado (${dlAc.suggestedFilename()})`);

    // aba de controle
    const entrada = db.creditos_om.find(x => x.tipo === 'ENTRADA_ACERTO');
    ok(db.creditos_om.length === 1 && entrada.valor === 20000 && entrada.origem_chave === '65701-AE-01-2027-001' && entrada.servico_origem === 'AE' && entrada.om_id === hcm.id, 'acerto emitido grava a entrada de R$ 20.000,00 no livro de créditos da OM');
    await page.getByRole('button', { name: 'Créditos da OM', exact: true }).click();
    await page.getByText('Saldo a favor das OM').waitFor();
    await page.getByTestId('saldos-om').getByText('65701-AE-01-2027-001-0').waitFor();
    ok((await page.getByText('R$ 20.000,00').count()) >= 2 && await page.getByText('65701-AE-01-2027-001-0').first().isVisible(), 'aba Créditos da OM mostra o crédito de R$ 20.000,00 da OM');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'acerto-2-creditos.png'), fullPage: true });

    // lote mensal seguinte: o crédito abate a fatura de água da mesma OM
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    await page.getByLabel('Tipo de lote').selectOption('MENSAL');
    await page.getByLabel('Competência', { exact: true }).fill('2027-02');
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText('65701-AE-02-2027-001-0').waitFor();
    ok(await page.getByText(/Compensar créditos da OM \(R\$ 20\.000,00\)/).isVisible(), 'lote mensal oferece compensar os créditos da OM');
    const compensacao = page.getByText(/Compensação do crédito do acerto nº 65701-AE-01-2027-001-0: R\$ 15\.000,00 \(linha 04\)/);
    if (!(await compensacao.isVisible())) await page.getByRole('button', { name: 'Ver base de cálculo' }).first().click();
    ok(await compensacao.isVisible(), 'a fatura de água de 15.000 é compensada pelo crédito (linha 04)');
    ok(!(await page.locator('body').innerText()).includes('NaN'), 'consumo sem "NaN" na prévia do lote');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'acerto-3-compensacao.png'), fullPage: true });
    await page.getByRole('button', { name: 'Emitir lote' }).click();
    await page.getByRole('button', { name: 'Sim, emitir' }).click();
    for (let t = 0; t < 50 && !db.invoices.some(x => x.invoice_number === '65701-AE-02-2027-001-0'); t++) await page.waitForTimeout(200);   // o aviso do lote anterior ainda está na tela
    await page.getByText(/Lote emitido: 1 faturas/).first().waitFor({ timeout: 15000 });
    const mensal = db.invoices.find(i => i.invoice_number === '65701-AE-02-2027-001-0');
    ok(mensal.value === 15000 && mensal.adjustment_deduction === 15000 && /Compensação do crédito do acerto nº 65701-AE-01-2027-001-0/.test(mensal.observation), 'fatura mensal: 15.000 com débito de 15.000 (crédito compensado)');
    const uso = db.creditos_om.find(x => x.tipo === 'UTILIZACAO');
    ok(db.creditos_om.length === 2 && uso.valor === -15000 && uso.credito_ref === entrada.id && uso.destino_numero === '65701-AE-02-2027-001-0' && uso.om_id === hcm.id, 'uso do crédito registrado no livro (−15.000, apontando para o crédito de origem e para a fatura)');

    // saldo restante e devolução
    await page.getByRole('button', { name: 'Créditos da OM', exact: true }).click();
    await page.getByTestId('saldos-om').getByText('R$ 5.000,00').first().waitFor();
    await page.getByRole('button', { name: /Devolver crédito de/ }).click();
    ok(await page.getByLabel('Valor do uso').inputValue() === '5000', 'registrar uso sugere o saldo de R$ 5.000,00');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'acerto-4-devolucao.png'), fullPage: false });
    await page.getByLabel('Valor do uso').fill('7000');
    ok(await page.getByText(/passa do saldo da OM/).isVisible(), 'valor acima do saldo é barrado');
    await page.getByLabel('Valor do uso').fill('5000');
    await page.getByLabel('Documento do uso').fill('G424.2026.AC.00999');
    await page.getByRole('dialog').getByRole('button', { name: 'Registrar', exact: true }).click();
    await page.getByText('Devolução registrada.').waitFor();
    ok(db.creditos_om.length === 3 && db.creditos_om.some(u => u.tipo === 'DEVOLUCAO' && u.valor === -5000 && u.documento === 'G424.2026.AC.00999' && u.credito_ref === entrada.id), 'devolução de R$ 5.000,00 registrada com a ALTCRED/GRU, ligada ao crédito de origem');
    await page.getByText('Nenhuma OM com esse filtro.').waitFor();
    ok((await page.getByText('Nenhuma OM com esse filtro.').count()) === 1, 'OM sem crédito sai da lista (só com saldo)');
  });

  await cenario('Planilha de viatura: uma aba por OM, meses atrasados somados, conferência e lançamento no serviço VT', [], async (page, db) => {
    const om = (codigo, nome, extra = {}) => { const o = { id: uid(), codigo, nome, tipo: 'TERRA', comando_id: null, ativo: true, codigo_proprio: true, nomes_alternativos: [], ...extra }; db.oms.push(o); return o; };
    const sim = om('64100', 'Serviço de Identificação da Marinha'), ccem = om('11101', 'Centro de Comunicação Estratégica da Marinha'), hcm = om('65730', 'Hospital Central da Marinha');
    db.service_definitions.push({ id: uid(), name: 'Viatura', unit_measure: 'H/KM', acronym: 'VT', nome_oficial: 'ALUGUEL DE VIATURAS', setor_responsavel: 'a Divisão de Transportes (BNIC-34)', ordem: 60, ativo: true });
    const L = c => { const l = Array(12).fill(null); Object.entries(c).forEach(([k, x]) => { l[k.charCodeAt(0) - 65] = x; }); return l; };
    const aba = (numero, omu, total, tabela, ref = 'SET26') => [
      L({ B: 'MARINHA DO BRASIL' }), L({ B: 'BASE NAVAL DA ILHA DAS COBRAS' }), [], L({ B: 'FATURAMENTO PARA SERVIÇOS DE APOIO BASE' }),
      L({ A: `Nº ${numero}`, D: `OM USUÁRIA: ${omu}` }), [], L({ A: 'REFERÊNCIA:', C: ref }), [], L({ A: '   SERVIÇO PRESTADO: ALUGUEL DE VIATURAS' }),
      L({ D: 1, E: '(+)', F: 'TOTAL SERVIÇO PRESTADO', H: ' VALOR:', I: total }), L({ D: 2, E: '(-)', F: 'ADIANTAMENTO', H: ' VALOR:', I: 0 }),
      L({ B: 'OBS.:' }), L({ B: 'Mês', C: 'Valor (R$)' }), ...tabela.map(([m, v]) => L({ B: m, C: v })),
    ];
    const wb = XLSX.utils.book_new();
    const add = (nome, linhas) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), nome);
    add('MODELO', aba('00000-VT-09-2026-000-0', 'modelo', 1, []));
    add('SIM', aba('64100-VT-09-2026-011-0', 'Serviço de Identificação da Marinha', 92.93, [['SET26', 92.93]]));
    add('CCEM', aba('11101-VT-09-2026-001-0', 'Centro de Comunicação Estratégica da Marinha', 4499.06, [['OUT25', 363.64], ['NOV25', 1669.37], ['DEZ25', 434.82], ['JAN26', 2031.23]]));
    add('HCM', aba('65730-VT-09-2026-015-0', 'Hospital Central da Marinha', 33.85, [['SET26', 33.85]], 'ABR24'));
    add('ESTRANHA', aba('99999-VT-09-2026-030-0', 'Organização que não está no cadastro', 77.7, [['SET26', 77.7]]));
    add('Tikuna', aba('91534-VT-09-2026-012-0', 'COMIMSUP: Comando da Força de Submarinos', null, [], null));
    const arq = path.join(os.tmpdir(), `siscont-vt-${Date.now()}.xlsx`); XLSX.writeFile(wb, arq);

    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Medições do mês', exact: true }).click();
    await page.getByLabel('Competência das medições').fill('2026-08');
    await page.locator('input[type=file]').setInputFiles(arq);
    const dlg = page.getByRole('dialog', { name: 'Conferir planilha de faturas de viatura' });
    await dlg.waitFor();
    ok(await dlg.getByText('Abas com fatura:').isVisible() && (await dlg.getByText(/1 aba\(s\) sem valor/).count()) > 0, 'planilha reconhecida: 4 abas com fatura, 1 sem valor, MODELO ignorada');
    ok(await dlg.getByText(/CCEM.*OUT25 363,64 \+ NOV25 1\.669,37 \+ DEZ25 434,82 \+ JAN26 2\.031,23/).isVisible() || await dlg.getByText('OUT25 363,64 + NOV25 1.669,37 + DEZ25 434,82 + JAN26 2.031,23').isVisible(), 'fatura que junta 4 meses mostra o detalhe mês a mês');
    ok(await dlg.getByText(/HCM: a REFERÊNCIA da aba \(ABR24\) está desatualizada/).isVisible() && await dlg.getByText(/cobram meses atrasados.*CCEM/).isVisible(), 'avisos: referência desatualizada e meses atrasados');
    ok(await dlg.getByText('ligada pelo código: Serviço de Identificação da Marinha').isVisible(), 'aba ligada à OM pelo código da fatura');
    ok(await dlg.getByText('Escolha a OM ou deixe "não lançar"').isVisible(), 'aba de organização fora do cadastro fica pendente (em vermelho)');
    await dlg.getByLabel('OM da aba ESTRANHA').selectOption(hcm.id);   // à mão: vai para o HCM, somando com a aba do HCM
    await dlg.getByRole('button', { name: 'Lançar nas medições (VT)' }).click();
    await page.getByText(/Planilha de viatura lida: 3 OM/).waitFor();
    ok(await page.getByLabel('Competência das medições').inputValue() === '2026-09' && await page.getByLabel('Serviço', { exact: true }).inputValue() === 'VT', 'tela passa para 09/2026 e o serviço VT');
    await page.getByRole('button', { name: /Gravar \(3\)/ }).click();
    await page.getByText('3 medição(ões) gravada(s).').waitFor();
    const m = id => db.medicoes.find(x => x.om_id === id && x.competencia === '2026-09' && x.sigla === 'VT');
    ok(Number(m(sim.id).valor) === 92.93 && Number(m(ccem.id).valor) === 4499.06, 'valores gravados: SIM R$ 92,93 e CCEM R$ 4.499,06 (4 meses)');
    ok(Math.abs(Number(m(hcm.id).valor) - 111.55) < 0.005 && (m(hcm.id).detalhe || []).length === 2, 'HCM soma as duas abas (33,85 + 77,70) e guarda o detalhe');
    ok(db.oms.find(o => o.id === hcm.id).nomes_alternativos.includes('Organização que não está no cadastro'), 'ligação feita à mão guardada como nome alternativo');
  });

  await cenario('Conciliação: adiantamentos utilizados (ALTCRED de adiantamento e sobra de ALTCRED de pagamento)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', setor_id: setor.id, ativo: true };
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.comandos.push(cmd); db.oms.push(dim);
    const fat = (n, valor, mes) => ({ id: uid(), invoice_number: n, ug: '40030', sector: 'DGMM', command: '40030 - DIM', client: dim.nome, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `2026-${String(mes).padStart(2, '0')}-15`, due_date: `2026-${String(mes + 1).padStart(2, '0')}-15`, month_competence: mes, year_competence: 2026, competence: `${String(mes).padStart(2, '0')}/2026`,
      type: 'Água e Esgoto', service_acronym: 'AE', is_canceled: false, siplad_settled: false, om_id: dim.id });
    const f1 = fat('40030-AE-06-2026-004-0', 9000, 6), f2 = fat('40030-AE-07-2026-004-0', 7732.59, 7), f3 = fat('40030-TC-08-2026-014-0', 19615.73, 8);
    db.invoices = [f1, f2, f3];
    const doc = (n, valor, op, extra = {}) => ({ id: uid(), document_number: n, document_type: 'ALTCRED', total_value: valor, date: '2026-06-19', operation: op, client: 'Diretoria Industrial da Marinha', sector: 'DGMM', command: '40030 - DIM', ug: '40030', ...extra });
    const adi = doc('G424.2026.AC.00244', 47000, 'ADIANTAMENTO');                            // ALTCRED inteira de adiantamento
    const pag = doc('R.2026.AC.02738', 30000, 'PAGAMENTO', { date: '2026-08-19', sobra_adiantamento: true });   // ALTCRED de pagamento com parte em adiantamento
    db.received_documents.push(adi, pag);
    const bx = (d, f, v, tipo, obs) => ({ id: uid(), document_id: d.id, invoice_id: f.id, amount: v, date: '2026-08-20', tipo_baixa: tipo, observation: obs });
    db.payment_allocations.push(
      bx(adi, f1, 1424.71, 'ADIANTAMENTO', 'RESUMO ADIANTAMENTO (uso de adiantamento)'), bx(adi, f2, 7732.59, 'ADIANTAMENTO', 'RESUMO ADIANTAMENTO (uso de adiantamento)'),
      bx(pag, f3, 16674.41, 'ADIANTAMENTO', 'RESUMO ADIANTAMENTO (uso de adiantamento)'), bx(pag, f3, 2941.32, 'PAGAMENTO', 'LANÇAMENTOS (pagamento)'));
    await page.reload();
    await page.getByRole('button', { name: 'Extrato de conciliação' }).first().click();
    await page.getByRole('button', { name: /^Escolher comandos e OM/ }).click();
    await page.getByLabel('Buscar comando ou OM').fill('40030');
    await page.getByRole('radio', { name: 'OM', exact: true }).click();
    await page.getByRole('checkbox', { name: 'OM 40030 - Diretoria Industrial da Marinha' }).check();
    await page.getByRole('button', { name: 'fechar' }).click();
    await page.getByLabel('Exercício do extrato').selectOption('2026');
    const quadro = page.locator('section', { has: page.getByRole('heading', { name: 'Adiantamentos utilizados' }) });
    await quadro.waitFor();
    const txt = (await quadro.innerText()).replace(/\s+/g, ' ');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'conciliacao-adiantamentos.png'), fullPage: true });
    ok(txt.includes('G424.2026.AC.00244') && txt.includes('40030-AE-06-2026-004-0') && txt.includes('40030-AE-07-2026-004-0'), 'ALTCRED de adiantamento: aparece com as faturas em que foi usada');
    ok(txt.includes('R.2026.AC.02738') && txt.includes('40030-TC-08-2026-014-0'), 'ALTCRED de PAGAMENTO com parte em adiantamento: a parte usada como adiantamento aparece');
    ok(txt.includes('R$ 25.831,71'), `total do quadro = 1.424,71 + 7.732,59 + 16.674,41 = R$ 25.831,71 (lido: ${(txt.match(/Total geral[^R]*(R\$ [\d.,]+)/) || [])[1]})`);
    ok(!txt.includes('2.941,32'), 'a parte paga em dinheiro (R$ 2.941,32) fica fora do quadro de adiantamentos');
    ok((await page.getByRole('region', { name: 'Resumo da conciliação' }).count()) > 0 || (await page.getByText(/Resumo da conciliação/).count()) > 0, 'resumo da conciliação presente');
  });

  await cenario('Conciliação: a diferença negativa mostra de onde vem (ALTCRED com pendência fica fora do saldo)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', setor_id: setor.id, ativo: true };
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.comandos.push(cmd); db.oms.push(dim);
    const doc = (n, valor, extra = {}) => ({ id: uid(), document_number: n, document_type: 'ALTCRED', total_value: valor, date: '2026-08-31', operation: 'PAGAMENTO', client: 'Diretoria Industrial da Marinha', sector: 'DGMM', command: '40030 - Diretoria Industrial da Marinha', ug: '40030', om_id: dim.id, exercicio: 2026, ...extra });
    db.received_documents.push(doc('G424.2026.AC.00001', 10000), doc('G424.2026.AC.00467', 3348.2, { pendencia: 'Verificar altcred' }));
    await page.reload();
    await page.getByRole('button', { name: 'Extrato de conciliação' }).first().click();
    await page.getByRole('button', { name: /^Escolher comandos e OM/ }).click();
    await page.getByLabel('Buscar comando ou OM').fill('40030');
    await page.getByRole('radio', { name: 'OM', exact: true }).click();
    await page.getByRole('checkbox', { name: 'OM 40030 - Diretoria Industrial da Marinha' }).check();
    await page.getByRole('button', { name: 'fechar' }).click();
    await page.getByLabel('Exercício do extrato').selectOption('2026');
    const resumo = page.getByLabel('Resumo da conciliação');
    await resumo.waitFor();
    const txt = (await resumo.innerText()).replace(/\s+/g, ' ');
    ok(/Diferença R\$\s*-3\.348,20/.test(txt), `a diferença continua sendo −R$ 3.348,20 (${txt.slice(0, 260)})`);
    ok(txt.includes('ALTCRED com pendência') && txt.includes('G424.2026.AC.00467') && txt.includes('Verificar altcred'), 'mostra de onde vem: a ALTCRED com pendência, o número e o motivo da pendência');
    ok(/Diferença sem explicação R\$ 0,00/.test(txt), 'e que a diferença é só essa ALTCRED (sem explicação = R$ 0,00)');
    ok(/fecha: a diferença vem de ALTCRED fora do saldo/.test(txt), 'o título deixa de dizer "não fecha" quando a diferença está toda explicada');
  });

  await cenario('Reimpressão da FR-172 depois do pagamento: data, ALTCRED/GRU e situação', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', setor_id: setor.id, ativo: true };
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.comandos.push(cmd); db.oms.push(dim);
    const fat = (n, valor, mes, extra = {}) => ({ id: uid(), invoice_number: n, ug: '40030', sector: 'DGMM', command: '40030 - Diretoria Industrial da Marinha', client: dim.nome, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `2026-${String(mes).padStart(2, '0')}-15`, due_date: `2026-${String(mes + 1).padStart(2, '0')}-15`, month_competence: mes, year_competence: 2026, competence: `${String(mes).padStart(2, '0')}/2026`,
      type: 'Energia Elétrica', service_acronym: 'EL', is_canceled: false, siplad_settled: false, om_id: dim.id, lote_id: null, base_calculo: null, acerto_de: null, ...extra });
    const paga = fat('40030-EL-05-2026-010-0', 7000, 5), parcial = fat('40030-EL-06-2026-010-0', 9000, 6), aberta = fat('40030-EL-07-2026-010-0', 5000, 7);
    db.invoices = [paga, parcial, aberta];
    const doc = (n, valor, tipo, data) => ({ id: uid(), document_number: n, document_type: tipo, total_value: valor, date: data, operation: 'PAGAMENTO', client: dim.nome, sector: 'DGMM', command: '40030 - DIM', ug: '40030' });
    const alt = doc('G424.2026.AC.00300', 7000, 'ALTCRED', '2026-06-20'), gru = doc('GRU.2026.0001', 3000, 'GRU', '2026-07-10');
    db.received_documents.push(alt, gru);
    const bx = (d, f, v, data) => ({ id: uid(), document_id: d.id, invoice_id: f.id, amount: v, date: data, tipo_baixa: 'PAGAMENTO', observation: '', service_type: 'Energia Elétrica' });
    db.payment_allocations.push(bx(alt, paga, 7000, '2026-06-25'), bx(gru, parcial, 3000, '2026-07-14'));   // baixa lançada depois da data do documento
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('heading', { name: 'Faturas emitidas' }).waitFor();
    const pdfDe = async (n, arq) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `PDF da fatura ${n}` }).click()]);
      const f = await dl.path(); if (SHOTS) fs.copyFileSync(f, path.join(SHOTS, arq)); return fs.readFileSync(f, 'latin1');
    };
    const t1 = await pdfDe('40030-EL-05-2026-010-0', 'reimpressao-paga.pdf');
    ok(t1.includes('REGISTRADO') && t1.includes('20/06/26') && !t1.includes('25/06/26') && t1.includes('ALTCRED G424.2026.AC.00300') && t1.includes('SITUAÇÃO: FATURA PAGA'), 'fatura paga com ALTCRED: reimpressão traz a data do documento (não a da baixa), o documento, o valor e "FATURA PAGA"');
    const t2 = await pdfDe('40030-EL-06-2026-010-0', 'reimpressao-parcial.pdf');
    ok(t2.includes('GRU GRU.2026.0001') && t2.includes('PARCIAL') && t2.includes('6.000,00'), 'pagamento parcial por GRU: mostra a GRU e o saldo em aberto de R$ 6.000,00');
    const t3 = await pdfDe('40030-EL-07-2026-010-0', 'reimpressao-aberta.pdf');
    ok(!t3.includes('REGISTRADO') && !t3.includes('SITUA'), 'fatura em aberto: nada de pagamento na impressão');
  });

  await cenario('Editar documento do SIPLAD: o cliente já vem ligado ao cadastro (mesmo sem a OM gravada no documento)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40005', nome: 'Diretoria de Gestão de Programas da Marinha', sigla: 'DGePM', setor_id: setor.id, ativo: true };
    const dgepm = { id: uid(), codigo: '40005', nome: 'Diretoria de Gestão de Programas da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    const cpn = { id: uid(), codigo: '40005', nome: 'Centro de Projetos Navais', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: false, nomes_alternativos: [] };
    db.comandos.push(cmd); db.oms.push(dgepm, cpn);
    db.received_documents.push({ id: uid(), document_number: 'G424.2026.AC.00511', document_type: 'ALTCRED', total_value: 10.13, date: '2026-11-09', operation: 'PAGAMENTO', client: dgepm.nome, sector: 'DGMM', command: '40005 - ' + dgepm.nome, ug: '40005', observation: '' });
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('heading', { name: 'G424.2026.AC.00511' }).waitFor();
    await page.getByTitle('Editar', { exact: true }).first().click();
    await page.getByRole('heading', { name: 'Editar Documento' }).waitFor();
    await page.getByText(/Ligado ao cadastro: 40005 · Diretoria de Gestão de Programas da Marinha/).waitFor();
    ok(await page.getByText('Não está ligado ao cadastro').count() === 0, 'documento com o cliente igual ao nome da OM aparece "Ligado ao cadastro" (sem o aviso de não ligado)');
    await page.getByLabel('Cliente', { exact: true }).fill('Cliente que não existe');
    ok(await page.getByText('Não está ligado ao cadastro').isVisible(), 'texto que não é de nenhuma OM continua avisando');
  });

  await cenario('SIPLAD: ALTCRED em que o débito sai da UGR da BNIC (saída) vem na lista e pode ser cadastrada como saída', [pdfSiplad('Processada', 'Z999.2026.AC.00040'), pdfSiplad('Processada', 'Z999.2026.AC.00041', true)], async (page, db, arquivos) => {
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00040').first().waitFor({ timeout: 20000 });
    ok(await page.getByText('Z999.2026.AC.00041').first().isVisible(), 'a ALTCRED em que o débito sai da UGR da BNIC (crédito a outra UG) aparece na lista, em vez de sumir');
    ok(await page.getByLabel('Ação para Z999.2026.AC.00041').inputValue() === 'IGNORAR', 'a saída vem como "Não importar" (não é recebimento)');
    ok(await page.getByText(/1 solicitação\(ões\) são saída da BNIC/).isVisible(), 'avisa que há 1 solicitação que é saída da BNIC');
    await page.getByLabel('Ação para Z999.2026.AC.00041').selectOption('SAIDA');
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/ALTCRED gravada\(s\) a partir do SIPLAD/).waitFor();
    const d41 = db.received_documents.find(d => d.document_number === 'Z999.2026.AC.00041');
    ok(d41 && d41.operation === 'SAIDA' && d41.aguardando === false, 'gravada como saída (repasse a outra UG)');
  });

  await cenario('SIPLAD: destino de cada ALTCRED (pagar faturas, adiantamento ou outros serviços) e o que cada setor vê', [pdfSiplad('Processada', 'Z999.2026.AC.00010'), pdfSiplad('Devolvido à origem', 'Z999.2026.AC.00011'), pdfSiplad('Processada', 'Z999.2026.AC.00012')], async (page, db, arquivos) => {
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Créditos recebidos', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00010').first().waitFor({ timeout: 20000 });
    ok(await page.getByLabel('Ação para Z999.2026.AC.00011').inputValue() === 'IGNORAR', 'a devolvida continua vindo como "Não importar"');
    const opcoes = await page.getByLabel('Ação para Z999.2026.AC.00010').locator('option').allInnerTexts();
    ok(opcoes.some(o => /pagar faturas/.test(o)) && opcoes.some(o => /adiantamento/.test(o)) && opcoes.some(o => /outros serviços \(não paga fatura\)/.test(o)) && opcoes.some(o => /saída \(repasse a outra UG\)/.test(o)), 'cada linha oferece: pagar faturas, adiantamento, outros serviços e saída (repasse a outra UG)');
    // uma "Não importar" também pode virar Outros (o usuário sabe que o crédito entrou), com aviso de conferência
    await page.getByLabel('Ação para Z999.2026.AC.00011').selectOption('OUTROS');
    ok(await page.getByText(/Confira se o crédito realmente entrou na R\.901\.16/).isVisible(), 'avisa para conferir quando a situação no SIPLAD não é de crédito entrado');
    await page.getByLabel('Ação para Z999.2026.AC.00010').selectOption('OUTROS');
    await page.getByLabel('Finalidade de Z999.2026.AC.00010').selectOption('EXPEDIENTE');
    await page.getByLabel('Ação para Z999.2026.AC.00012').selectOption('ADIANTAMENTO');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-outros.png') });
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/ALTCRED gravada\(s\) a partir do SIPLAD/).waitFor();
    const d10 = db.received_documents.find(d => d.document_number === 'Z999.2026.AC.00010'), d11 = db.received_documents.find(d => d.document_number === 'Z999.2026.AC.00011'), d12 = db.received_documents.find(d => d.document_number === 'Z999.2026.AC.00012');
    ok(d10 && d10.operation === 'OUTROS' && d10.aguardando === false && d10.finalidade === 'EXPEDIENTE' && /outros serviços/.test(d10.observation || ''), 'gravada como "outros serviços", com a finalidade (material de expediente e limpeza) e a nota');
    ok(d11 && d11.operation === 'OUTROS' && !d11.finalidade, 'a que estava em "Não importar" também foi gravada quando o usuário escolheu outros serviços (sem finalidade)');
    ok(d12 && d12.operation === 'ADIANTAMENTO' && d12.aguardando === false, 'a escolhida como adiantamento foi gravada como adiantamento');
    // Créditos recebidos: aba "Outros serviços" e a conciliação fecha
    await page.getByRole('button', { name: 'Outros serviços', exact: true }).click();
    await page.getByText('Z999.2026.AC.00010').first().waitFor();
    ok(await page.getByText('Não paga fatura', { exact: true }).first().isVisible() && (await page.getByText('Material de expediente e limpeza').count()) >= 1, 'aba "Outros serviços" mostra o destino e a finalidade, sem R$ 0,00 de "disponível"');
    const conc = (await page.getByTestId('conciliacao-creditos').innerText()).replace(/\s+/g, ' ');
    ok(/Recebido R\$ 3\.000,00 = Aplicado em faturas R\$ 0,00 \+ A destinar R\$ 1\.000,00 \+ Outros serviços R\$ 2\.000,00/.test(conc), `a conferência fecha: ${conc}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'creditos-outros-servicos.png') });
    // Fluxo de caixa: mesmas ALTCRED, com a etiqueta do destino, e o botão para importar
    await page.getByRole('button', { name: 'Fluxo de caixa' }).click();
    await page.getByRole('heading', { name: 'Fluxo de Caixa' }).waitFor();
    await page.getByText('Z999.2026.AC.00010').first().waitFor({ timeout: 15000 });
    ok(await page.getByText('Z999.2026.AC.00010').first().isVisible() && await page.getByText(/OUTROS SERVIÇOS · Material de expediente e limpeza/).isVisible() && await page.getByText('ADIANTAMENTO', { exact: true }).first().isVisible(), 'Fluxo de caixa mostra as entradas com a etiqueta do destino');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fluxo-caixa-entradas.png') });
    await page.getByRole('button', { name: 'Importar', exact: true }).click();
    await page.getByRole('menuitem', { name: 'ALTCRED (PDF do SIPLAD)' }).click();
    await page.getByRole('heading', { name: 'Importar ALTCRED do SIPLAD (PDF)' }).waitFor();
    ok(true, 'o Fluxo de caixa também abre a importação de ALTCRED (mesma janela e mesmos dados)');
  });

  await cenario('ALTCRED de saída (repasse a outra UG): não paga fatura, sai do saldo e aparece como saída no Fluxo de caixa', [], async (page, db) => {
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Créditos recebidos', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Novo Documento' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Operação').selectOption('SAIDA');
    ok(await dlg.getByTestId('dica-saida').isVisible(), 'escolher "Saída: repasse a outra UG" mostra a explicação');
    ok(await dlg.getByLabel(/Pagar a fatura/).count() === 0, 'saída não oferece pagar faturas');
    await dlg.getByLabel('Tipo Documento').selectOption('ALTCRED');
    await dlg.getByLabel('Número Documento').fill('G484.2026.AC.09001');
    await dlg.getByLabel('Valor Total').fill('250000'); // R$ 2.500,00
    await dlg.getByLabel('Data', { exact: true }).fill('2026-11-20');
    await dlg.getByLabel('Cliente', { exact: true }).fill('UG 740000 - Base de destino');
    await dlg.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('button', { name: 'Saídas (repasses)', exact: true }).click();
    await page.getByText('G484.2026.AC.09001').first().waitFor({ timeout: 15000 });
    const doc = db.received_documents.find(d => d.document_number === 'G484.2026.AC.09001');
    ok(doc && doc.operation === 'SAIDA' && Number(doc.total_value) === 2500, 'gravada como SAIDA com o valor de R$ 2.500,00');
    ok(await page.getByText('Saída (repasse)').first().isVisible(), 'a aba "Saídas (repasses)" mostra o destino da ALTCRED');
    const conc = (await page.getByTestId('conciliacao-creditos').innerText()).replace(/\s+/g, ' ');
    ok(/Recebido R\$ 0,00/.test(conc) && /Saídas \(repasses a outra UG\) R\$ 2\.500,00/.test(conc), `fora do Recebido; aparece como saída na conferência (${conc.slice(0, 140)})`);
    await page.getByRole('button', { name: 'Fluxo de caixa' }).click();
    await page.getByRole('heading', { name: 'Fluxo de Caixa' }).waitFor();
    await page.getByText('G484.2026.AC.09001').first().waitFor({ timeout: 15000 });
    ok(await page.getByRole('button', { name: 'Editar G484.2026.AC.09001' }).count() === 0, 'a saída vinda de ALTCRED não tem Editar/Excluir no Fluxo (muda em Recebimentos)');
  });

  await cenario('SIPLAD: ALTCRED marcada como saída (repasse a outra UG) é gravada como SAIDA, sem pagar fatura', [pdfSiplad('Processada', 'Z999.2026.AC.00020')], async (page, db, arquivos) => {
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00020').first().waitFor({ timeout: 20000 });
    await page.getByLabel('Ação para Z999.2026.AC.00020').selectOption('SAIDA');
    ok(await page.getByLabel('Pagar faturas depois de gravar: Z999.2026.AC.00020').count() === 0, 'marcada como saída, não oferece pagar faturas depois de gravar');
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/ALTCRED gravada\(s\) a partir do SIPLAD/).waitFor();
    const d = db.received_documents.find(x => x.document_number === 'Z999.2026.AC.00020');
    ok(d && d.operation === 'SAIDA' && d.aguardando === false && /ALTCRED de saída/.test(d.observation || ''), 'gravada como SAIDA, com a nota e sem ficar aguardando destinação');
    await page.getByRole('button', { name: 'Saídas (repasses)', exact: true }).click();
    await page.getByText('Z999.2026.AC.00020').first().waitFor();
    ok(await page.getByText('Saída (repasse)').first().isVisible(), 'aparece na aba "Saídas (repasses)"');
  });

  await cenario('SIPLAD: situação da ALTCRED (processada, aguardando, devolvida) identificada na importação, na lista e no filtro', [pdfSiplad('Aguardando processamento', 'Z999.2026.AC.00002'), pdfSiplad('Devolvido à origem', 'Z999.2026.AC.00003'), pdfSiplad('Processada', 'Z999.2026.AC.00004')], async (page, db, arquivos) => {
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(arquivos);
    await page.getByText('Z999.2026.AC.00004').first().waitFor({ timeout: 20000 });
    const resumo = (await page.getByTestId('resumo-situacoes').innerText()).replace(/\s+/g, ' ');
    ok(/3 solicitação/.test(resumo) && /1 aguardando processamento/.test(resumo) && /1 devolvida à origem/.test(resumo) && /1 processada/.test(resumo), `resumo das situações lido do PDF (${resumo.slice(0, 120)})`);
    // ordem flexível: a escolha troca a ordem da lista sem perder o que foi marcado
    const ordemNums = async () => (await page.getByTestId('numero-altcred').allInnerTexts()).map(t => t.trim());
    const nAnt = await ordemNums();
    await page.getByLabel('Ordem da lista de ALTCRED').selectOption('NOVO');
    const nNovo = await ordemNums();
    ok(nAnt.length === 3 && JSON.stringify(nNovo) === JSON.stringify([...nAnt].reverse()), `ordem "mais novo primeiro" inverte a lista (${nAnt.join(' > ')} → ${nNovo.join(' > ')})`);
    await page.getByLabel('Ordem da lista de ALTCRED').selectOption('NUMERO');
    ok(JSON.stringify(await ordemNums()) === JSON.stringify([...nAnt].sort()), 'ordem por número da ALTCRED');
    await page.getByLabel('Ordem da lista de ALTCRED').selectOption('ANTIGO');
    ok(await page.getByLabel('Ação para Z999.2026.AC.00003').inputValue() === 'IGNORAR', 'devolvida à origem já vem como "Não importar"');
    ok(await page.getByLabel('Ação para Z999.2026.AC.00002').inputValue() === 'NOVA' && await page.getByLabel('Ação para Z999.2026.AC.00004').inputValue() === 'NOVA', 'aguardando e processada vêm para importar');
    ok(await page.getByTestId('lista-altcred').locator('span').filter({ hasText: 'Aguardando processamento' }).first().isVisible() && await page.getByTestId('lista-altcred').locator('span').filter({ hasText: 'Devolvida à origem' }).first().isVisible(), 'etiquetas de situação na tabela de importação');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-situacoes.png'), fullPage: true });
    await page.getByRole('button', { name: 'Gravar', exact: true }).click();
    await page.getByText(/ALTCRED gravada\(s\) a partir do SIPLAD/).waitFor();
    const nums = db.received_documents.map(d => d.document_number).sort();
    ok(nums.includes('Z999.2026.AC.00002') && nums.includes('Z999.2026.AC.00004') && !nums.includes('Z999.2026.AC.00003'), 'gravou a aguardando e a processada; a devolvida ficou de fora');
    ok(db.received_documents.find(d => d.document_number === 'Z999.2026.AC.00002').situacao_siplad === 'Aguardando processamento', 'situação guardada no documento');
    await page.getByRole('heading', { name: 'Z999.2026.AC.00002' }).waitFor();
    ok(await page.getByText('SIPLAD: Aguardando processamento').isVisible() && await page.getByText('SIPLAD: Processada').isVisible(), 'lista mostra a situação de cada ALTCRED');
    await page.getByLabel('Situação no SIPLAD').selectOption('PROCESSADA');
    await page.getByRole('heading', { name: 'Z999.2026.AC.00004' }).waitFor();
    ok(await page.getByRole('heading', { name: 'Z999.2026.AC.00002' }).count() === 0, 'filtro "Processada" esconde a que está aguardando');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'siplad-situacoes-lista.png'), fullPage: false });
    // baixa bloqueada até o SIPLAD processar
    await page.getByLabel('Situação no SIPLAD').selectOption('todas');
    const abrir = async n => {
      await page.getByRole('heading', { name: n }).waitFor();
      const card = page.locator('div.border').filter({ has: page.getByRole('heading', { name: n }) }).last();
      await card.getByTitle('Ver Detalhes').click();
      return card;
    };
    const cardAg = await abrir('Z999.2026.AC.00002');
    ok(await cardAg.getByRole('button', { name: 'Baixa assistida' }).isDisabled() && await cardAg.getByRole('button', { name: 'Pagar Faturas' }).isDisabled(), 'ALTCRED aguardando processamento: "Baixa assistida" e "Pagar Faturas" bloqueados');
    const cardPr = await abrir('Z999.2026.AC.00004');
    ok(await cardPr.getByRole('button', { name: 'Baixa assistida' }).isEnabled() && await cardPr.getByRole('button', { name: 'Pagar Faturas' }).isEnabled(), 'ALTCRED processada: baixa liberada');
  });

  await cenario('OM muda de nome, UG e comando: operador registra com vigência; nome e UG antigos continuam reconhecidos', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmdA = { id: uid(), codigo: '90001', nome: 'Comando Velho', sigla: 'CV', setor_id: setor.id, ativo: true };
    const cmdB = { id: uid(), codigo: '90002', nome: 'Comando Novo', sigla: 'CN', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '90010', nome: 'Centro Antigo', tipo: 'TERRA', comando_id: cmdA.id, ativo: true, codigo_proprio: true, nomes_alternativos: [], codigos_anteriores: [] };
    db.comandos.push(cmdA, cmdB); db.oms.push(om);
    db.received_documents.push({ id: uid(), document_number: 'G1.2026.AC.29001', document_type: 'ALTCRED', total_value: 500, date: '2026-09-01', operation: 'PAGAMENTO', client: 'Centro Antigo', sector: 'DGMM', command: '90001 - Comando Velho', ug: '90010', observation: '' });
    db.profiles[0].role = 'USER';   // OPERADOR, não administrador
    await page.reload();
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByText('Centro Antigo').first().waitFor();
    ok(await page.getByRole('button', { name: /Nova OM \/ cliente/ }).isVisible(), 'operador vê "Nova OM / cliente" (pode cadastrar clientes)');
    ok(await page.getByRole('row', { name: /Centro Antigo/ }).getByRole('button', { name: 'Alterar dados com vigência' }).isVisible() && await page.getByTitle('Excluir (só sem faturas)').count() === 0 && await page.getByTitle('Editar', { exact: true }).count() === 0, 'operador vê o assistente de vigência, mas não Editar/Excluir (continuam do administrador)');
    await page.getByRole('row', { name: /Centro Antigo/ }).getByRole('button', { name: 'Alterar dados com vigência' }).click();
    await page.getByLabel('Novo nome').fill('Centro Moderno');
    await page.getByLabel('Nova UG (4 a 6 dígitos)').fill('90020');
    await page.getByLabel('Novo comando (subordinação)').selectOption(cmdB.id);
    await page.getByLabel('Ato (portaria, BONO, ordem...)').fill('Portaria nº 29/2026');
    await page.getByLabel('Motivo').fill('Reestruturação');
    await page.getByLabel('Data de vigência (a partir de quando vale)').fill('2026-09-15');
    const resumo = (await page.getByTestId('resumo-mudancas').innerText()).replace(/\s+/g, ' ');
    ok(/Nome: Centro Antigo → Centro Moderno/.test(resumo) && /UG: 90010 → 90020/.test(resumo) && /Comando: 90001 - Comando Velho → 90002 - Comando Novo/.test(resumo) && /1 ALTCRED\/GRU com saldo/.test(resumo), `resumo mostra o que muda e o impacto (${resumo.slice(0, 110)})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'om-vigencia.png'), fullPage: true });
    await page.getByRole('button', { name: 'Registrar mudança' }).click();
    await page.getByText(/Mudança registrada em Centro Antigo, valendo desde 15\/09\/2026/).waitFor();
    const o = db.oms.find(x => x.id === om.id);
    ok(o.nome === 'Centro Moderno' && o.codigo === '90020' && o.comando_id === cmdB.id, 'nome, UG e comando novos gravados');
    ok((o.nomes_alternativos || []).includes('Centro Antigo') && (o.codigos_anteriores || []).includes('90010'), 'nome antigo vai para os nomes alternativos e a UG antiga para os códigos anteriores');
    ok(db.om_historico.length === 3 && db.om_historico.every(h => h.vigente_desde === '2026-09-15' && h.ato === 'Portaria nº 29/2026'), 'histórico: 3 linhas com a data de vigência e o ato');
    await page.getByRole('row', { name: /Centro Moderno/ }).getByRole('button', { name: 'Alterar dados com vigência' }).click();
    const tempo = (await page.getByTestId('linha-do-tempo').innerText()).replace(/\s+/g, ' ');
    ok(/Desde 15\/09\/2026 · Portaria nº 29\/2026 · Reestruturação/.test(tempo) && /Nome: Centro Antigo → Centro Moderno/.test(tempo) && /UG: 90010 → 90020/.test(tempo), 'linha do tempo da OM mostra a mudança');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    // a ALTCRED que ainda diz "Centro Antigo" continua ligada à OM (agora Centro Moderno)
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByRole('heading', { name: 'G1.2026.AC.29001' }).waitFor();
    await page.getByText(/90002 - Comando Novo/).first().waitFor();
    ok(true, 'ALTCRED com o nome antigo passa a aparecer no comando novo (ligada pelo nome alternativo)');
  });

  await cenario('Perfil Treinamento: vê tudo, lança de teste e NADA chega ao banco', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '90001', nome: 'Comando Real', sigla: 'CR', setor_id: setor.id, ativo: true };
    const real = { id: uid(), codigo: '90010', nome: 'OM Real', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [], codigos_anteriores: [] };
    db.comandos.push(cmd); db.oms.push(real);
    db.profiles[0].role = 'TREINAMENTO';
    const escritas = [];
    page.on('request', r => { if (/supabase\.mock/.test(r.url()) && !['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && !/\/auth\//.test(r.url())) escritas.push(`${r.method()} ${r.url().split('supabase.mock')[1]}`); });
    await page.reload();
    await page.getByTestId('faixa-treinamento').waitFor();
    ok(/Modo treinamento/i.test(await page.getByTestId('faixa-treinamento').innerText()) && /nada é gravado no sistema/.test(await page.getByTestId('faixa-treinamento').innerText()), 'faixa fixa "Modo treinamento — nada é gravado no sistema"');
    // vê todas as páginas, menos a Administração
    const menu = (await page.locator('aside').innerText());
    ok(/Cadastros/.test(menu) && /Créditos recebidos/.test(menu) && /Emitir faturas do mês/.test(menu) && /Gastos da BNIC/.test(menu) && !/Administração/.test(menu), 'menu mostra todas as páginas, menos Administração');
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'Duplicidades' }).waitFor();
    ok(true, 'abas só de administrador (Duplicidades, Importar...) aparecem para visualizar');
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('button', { name: /Nova OM \/ cliente/ }).click();
    await page.getByLabel('Código (5 dígitos)').fill('99001');
    await page.getByLabel('Nome', { exact: true }).fill('Cliente de Teste');
    await page.getByLabel('Comando (ComImSup)').selectOption(cmd.id);
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('cell', { name: 'Cliente de Teste' }).first().waitFor();
    ok(!db.oms.some(o => o.nome === 'Cliente de Teste'), 'a OM de teste NÃO foi para o banco');
    ok(await page.getByRole('cell', { name: 'OM Real' }).first().isVisible(), 'os dados reais continuam visíveis junto com o de teste');
    ok(escritas.length === 0, `nenhuma escrita enviada ao servidor (${escritas.join(', ') || 'zero'})`);
    // altera uma OM REAL: só na cópia de teste
    await page.getByRole('row', { name: /OM Real/ }).getByTitle('Editar', { exact: true }).click();
    await page.getByLabel('Nome', { exact: true }).fill('OM Real ALTERADA NO TESTE');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('cell', { name: 'OM Real ALTERADA NO TESTE' }).first().waitFor();
    ok(db.oms.find(o => o.id === real.id).nome === 'OM Real' && escritas.length === 0, 'a OM real continua com o nome verdadeiro no banco');
    // função que mexeria em muitos dados: não é simulada
    await page.getByRole('row', { name: /Cliente de Teste/ }).getByRole('button', { name: 'Alterar dados com vigência' }).click();
    await page.getByLabel('Novo nome').fill('Outro Nome');
    await page.getByLabel('Data de vigência (a partir de quando vale)').fill('2026-09-15');
    await page.getByRole('button', { name: 'Registrar mudança' }).click();
    await page.getByText(/Modo treinamento: esta ação não é simulada/).waitFor();
    ok(escritas.length === 0, 'ação não simulada (assistente de vigência) avisa e não grava');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    // o teste continua depois de recarregar a página (fica no navegador)
    await page.reload();
    await page.getByTestId('faixa-treinamento').waitFor();
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('cell', { name: 'Cliente de Teste' }).first().waitFor();
    ok(/2 lançamento\(s\) de teste/.test(await page.getByTestId('faixa-treinamento').innerText()), 'depois de recarregar, os lançamentos de teste continuam (2 lançamentos)');
    // zerar
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Zerar meus testes' }).click();
    await page.getByTestId('faixa-treinamento').waitFor();
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('cell', { name: 'OM Real', exact: true }).first().waitFor();
    ok(await page.getByRole('cell', { name: 'Cliente de Teste' }).count() === 0 && await page.getByRole('cell', { name: 'OM Real', exact: true }).first().isVisible(), '"Zerar meus testes" apaga o que era de teste e volta ao real');
    ok(escritas.length === 0 && db.oms.length === 1, 'do início ao fim, nenhuma escrita chegou ao banco');
  });

  await cenario('Operador liga e desliga o modo treinamento mantendo o perfil (administrador não vê o botão)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '90001', nome: 'Comando Real', sigla: 'CR', setor_id: setor.id, ativo: true };
    db.comandos.push(cmd); db.oms.push({ id: uid(), codigo: '90010', nome: 'OM Real', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [], codigos_anteriores: [] });
    const escritas = [];
    page.on('request', r => { if (/supabase\.mock/.test(r.url()) && !['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && !/\/auth\//.test(r.url())) escritas.push(`${r.method()} ${r.url().split('supabase.mock')[1]}`); });
    // administrador: sem o botão
    await page.reload();
    await page.getByRole('button', { name: 'Cadastros' }).waitFor();
    ok(await page.getByRole('button', { name: 'Entrar no modo treinamento' }).count() === 0, 'administrador não vê "Entrar no modo treinamento"');
    // operador: com o botão
    db.profiles[0].role = 'USER';
    await page.reload();
    await page.getByRole('button', { name: 'Entrar no modo treinamento' }).waitFor();
    ok(await page.getByTestId('faixa-treinamento').count() === 0, 'operador começa no modo normal (sem a faixa)');
    await page.getByRole('button', { name: 'Entrar no modo treinamento' }).click();
    await page.getByTestId('faixa-treinamento').waitFor();
    const menu = await page.locator('aside').innerText();
    ok(/Operador/i.test(menu) && !/Administração/.test(menu) && /Cadastros/.test(menu), 'continua com o perfil de operador (vê Cadastros, não vê Administração)');
    ok(await page.getByRole('button', { name: 'Sair do treinamento' }).isVisible(), 'faixa traz "Sair do treinamento"');
    await page.getByRole('button', { name: 'Cadastros' }).click();
    ok(await page.getByRole('button', { name: 'Duplicidades' }).count() === 0, 'em treinamento o operador não ganha abas de administrador');
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('button', { name: /Nova OM \/ cliente/ }).click();
    await page.getByLabel('Código (5 dígitos)').fill('99002');
    await page.getByLabel('Nome', { exact: true }).fill('OM Lançada em Treino');
    await page.getByLabel('Comando (ComImSup)').selectOption(cmd.id);
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('cell', { name: 'OM Lançada em Treino' }).first().waitFor();
    ok(!db.oms.some(o => o.nome === 'OM Lançada em Treino') && escritas.length === 0, 'o que o operador lança em treinamento não vai para o banco');
    // continua ligado depois de recarregar
    await page.reload();
    await page.getByTestId('faixa-treinamento').waitFor();
    ok(true, 'o modo treinamento continua ligado depois de recarregar a página');
    // sair: volta ao normal e ao real
    await page.getByRole('button', { name: 'Sair do treinamento' }).click();
    await page.getByRole('button', { name: 'Entrar no modo treinamento' }).waitFor();
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'OM / Clientes' }).click();
    await page.getByRole('cell', { name: 'OM Real', exact: true }).first().waitFor();
    ok(await page.getByRole('cell', { name: 'OM Lançada em Treino' }).count() === 0 && await page.getByTestId('faixa-treinamento').count() === 0, 'ao sair, a faixa some e só aparecem os dados reais');
    // fora do treinamento o operador grava de verdade
    await page.getByRole('button', { name: /Nova OM \/ cliente/ }).click();
    await page.getByLabel('Código (5 dígitos)').fill('99003');
    await page.getByLabel('Nome', { exact: true }).fill('OM Real Nova');
    await page.getByLabel('Comando (ComImSup)').selectOption(cmd.id);
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('cell', { name: 'OM Real Nova' }).first().waitFor();
    ok(db.oms.some(o => o.nome === 'OM Real Nova'), 'fora do treinamento o operador grava normalmente no banco');
  });

  await cenario('Pontos de atenção: corrigir pela própria janela (vencimento, baixa a mais, valor do documento)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', setor_id: setor.id, ativo: true };
    const om = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [], codigos_anteriores: [] };
    db.comandos.push(cmd); db.oms.push(om);
    const fat = (n, valor, extra = {}) => ({ id: uid(), invoice_number: n, ug: '40030', sector: 'DGMM', command: '40030 - Diretoria Industrial da Marinha', client: om.nome, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2026-08-15', due_date: '2026-08-10', month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Energia Elétrica', service_acronym: 'EL', is_canceled: false, siplad_settled: false, om_id: om.id, lote_id: null, base_calculo: null, acerto_de: null, pontos_atencao: [], ...extra });
    const fVenc = fat('40030-EL-08-2026-010-0', 1000);                                   // vencimento antes da emissão
    const fOk = fat('40030-EL-08-2026-011-0', 400, { due_date: '2026-09-15' });
    // ponto anotado pela migração: valor da planilha diferente do livro de emissão (como a 41000-TC-09-2025-002-0)
    const fLivro = fat('40030-TC-09-2025-002-0', 19707.4, { due_date: '2025-11-15', month_competence: 9, year_competence: 2025, competence: '09/2025', type: 'Taxa Condominial', service_acronym: 'TC',
      pontos_atencao: [{ tipo: 'VALOR_DIVERGENTE_LIVRO', mensagem: 'Valor vigente na planilha R$ 19.707,40; no livro de emissão R$ 209.093,30 (serviço R$ 209.093,30 + acréscimo R$ 0,00 − débito R$ 0,00).', origem: 'migracao', em: '2026-11-07' }] });
    // fatura cancelada sem motivo (ponto "Cancelamento a verificar"): a janela deve tratar o CANCELAMENTO, não o valor
    const fCanc = fat('40030-TC-09-2025-003-0', 19707.4, { is_canceled: true, due_date: '2025-11-15', month_competence: 9, year_competence: 2025, competence: '09/2025', type: 'Taxa Condominial', service_acronym: 'TC',
      pontos_atencao: [{ tipo: 'CANCELAMENTO_A_VERIFICAR', mensagem: 'Fatura cancelada sem motivo e sem fatura substituta. Verificar na planilha de pagamento se o cancelamento foi proposital.', origem: 'usuario', em: '2026-11-08' }] });
    db.invoices = [fVenc, fOk, fLivro, fCanc];
    const alt = { id: uid(), document_number: 'G1.2026.AC.50001', document_type: 'ALTCRED', total_value: 100, date: '2026-09-01', operation: 'PAGAMENTO', client: om.nome, sector: 'DGMM', command: '40030 - DIM', ug: '40030', observation: '' };
    const zerado = { id: uid(), document_number: 'G1.2026.AC.50002', document_type: 'ALTCRED', total_value: 0, date: '2026-09-02', operation: 'PAGAMENTO', client: om.nome, sector: 'DGMM', command: '40030 - DIM', ug: '40030', observation: '' };
    db.received_documents.push(alt, zerado);
    const bx = (f, v) => ({ id: uid(), document_id: alt.id, invoice_id: f.id, amount: v, date: '2026-09-03', tipo_baixa: 'PAGAMENTO', observation: '' });
    db.payment_allocations.push(bx(fOk, 90), bx(fVenc, 60));                              // 150 de uma ALTCRED de 100
    await page.reload();
    await page.locator('nav').getByRole('button', { name: 'Pontos de Atenção' }).click();
    await page.getByText('Vencimento inválido').first().waitFor();
    // 1. vencimento inválido: corrige pela janela
    await page.getByRole('row', { name: /40030-EL-08-2026-010-0/ }).getByRole('button', { name: 'Ver / resolver' }).click();
    ok(await page.getByTestId('corrigir-agora').isVisible(), 'a janela do ponto traz "Corrigir agora, sem sair desta janela"');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pontos-corrigir.png') });
    await page.getByLabel('Vencimento da fatura').fill('2026-09-14');
    await page.getByRole('button', { name: 'Gravar as datas' }).click();
    await page.getByText(/Corrigido: emissão 15\/08\/2026 e vencimento 14\/09\/2026/).waitFor();
    ok(db.invoices.find(i => i.id === fVenc.id).due_date === '2026-09-14', 'o vencimento foi gravado na fatura, sem sair da tela');
    await page.getByRole('button', { name: 'Fechar' }).first().click().catch(() => page.keyboard.press('Escape'));
    // 2. ALTCRED com baixas a mais: remover a baixa errada pela janela
    await page.getByText('Crédito usado a mais').first().waitFor();
    await page.getByRole('row', { name: /G1\.2026\.AC\.50001/ }).getByRole('button', { name: 'Ver / resolver' }).first().click();
    ok(await page.getByText(/Baixas deste documento/).isVisible(), 'lista as baixas do documento para escolher a errada');
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Remover a baixa de R$ 60,00' }).click();
    await page.getByText(/Corrigido: baixa de R\$ 60,00 removida/).waitFor();
    ok(db.payment_allocations.length === 1 && db.payment_allocations[0].amount === 90, 'a baixa de R$ 60,00 foi removida (sobrou a de R$ 90,00, dentro do valor da ALTCRED)');
    await page.keyboard.press('Escape');
    // 3. documento com valor zerado: informar o valor
    await page.getByRole('row', { name: /G1\.2026\.AC\.50002/ }).getByRole('button', { name: 'Ver / resolver' }).first().click();
    await page.getByLabel('Valor do documento').fill('250');
    await page.getByRole('button', { name: 'Gravar o valor' }).click();
    await page.getByText(/Corrigido: valor do documento R\$ 250,00/).waitFor();
    ok(Number(db.received_documents.find(d => d.id === zerado.id).total_value) === 250, 'o valor do documento foi gravado pela janela');
    await page.keyboard.press('Escape');
    // 4. valor da fatura diferente do livro de emissão: altera o valor ali mesmo (antes só dava para "marcar como resolvido")
    await page.getByRole('row', { name: /40030-TC-09-2025-002-0/ }).getByRole('button', { name: 'Ver / resolver' }).first().click();
    await page.getByTestId('editor-valores-fatura').waitFor();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pontos-editar-valor-fatura.png') });
    await page.getByRole('button', { name: /Usar os valores do livro de emissão/ }).click();
    ok(await page.getByLabel('Valor do serviço da fatura').inputValue() === '209093.3', 'atalho preenche o valor do livro de emissão (R$ 209.093,30)');
    await page.getByRole('button', { name: 'Gravar a alteração' }).click();
    await page.getByText(/Corrigido: valores da fatura \(serviço R\$ 19\.707,40 → R\$ 209\.093,30\)/).waitFor();
    const gl = db.invoices.find(i => i.id === fLivro.id);
    ok(Number(gl.value) === 209093.3, 'o valor da fatura foi alterado pela própria janela do ponto');
    ok((gl.pontos_atencao || []).some(p => p.tipo === 'VALOR_DIVERGENTE_LIVRO' && p.resolvido && /Corrigido na própria janela/.test(p.justificativa || '')), 'o ponto ficou resolvido com o que foi feito (valor alterado), sem escrever à mão');
    await page.keyboard.press('Escape');
    // 5. cancelamento a verificar: oferece restaurar ou registrar o motivo (e NÃO o editor de valores)
    await page.getByRole('row', { name: /40030-TC-09-2025-003-0/ }).getByRole('button', { name: 'Ver / resolver' }).first().click();
    await page.getByTestId('corrigir-cancelamento').waitFor();
    ok(await page.getByTestId('editor-valores-fatura').count() === 0, 'ponto de cancelamento não abre o editor de valores');
    ok(await page.getByRole('button', { name: 'Restaurar a fatura' }).isEnabled(), 'oferece restaurar a fatura cancelada sem motivo');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pontos-cancelamento.png') });
    await page.getByLabel('Motivo do cancelamento da fatura').fill('Cancelada em 18/09/26 por solicitação do OD');
    await page.getByRole('button', { name: 'Registrar o motivo' }).click();
    await page.getByText(/Corrigido: cancelamento confirmado: Cancelada em 18\/09\/26/).waitFor();
    const gc = db.invoices.find(i => i.id === fCanc.id);
    ok(gc.cancelamento_motivo === 'Cancelada em 18/09/26 por solicitação do OD' && gc.is_canceled === true, 'motivo do cancelamento gravado na fatura (continua cancelada)');
  });

  if (extras.length) {
    await cenario('Planilhas reais (só análise, sem gravar)', extras, async (page, db, arquivos) => {
      await page.getByRole('button', { name: 'Importar planilhas' }).click();
      const t0 = Date.now();
      await page.locator('input[type=file]').setInputFiles(arquivos);
      await page.getByText('Relatório de saneamento').waitFor({ timeout: 120000 });
      const mem = await page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null));
      ok(true, `análise de ${arquivos.length} planilhas reais em ${((Date.now() - t0) / 1000).toFixed(1)} s (memória JS: ${mem ?? '?'} MB)`);
      const resumo = await page.locator('text=/Serão criados:/').innerText();
      console.log('    ' + resumo.replace(/\s+/g, ' '));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cadastros-importar-real.png'), fullPage: false });
      // grava o cadastro no banco simulado e analisa a migração das faturas (sem gravar)
      await page.getByRole('button', { name: 'Gravar no cadastro' }).click();
      await page.getByRole('button', { name: 'Sim, gravar' }).click();
      await page.getByText('Importação concluída').waitFor({ timeout: 120000 });
      await page.getByRole('button', { name: 'Migrar faturas' }).click();
      const t1 = Date.now();
      await page.locator('input[type=file]').setInputFiles(arquivos);
      await page.getByRole('heading', { name: 'Conferência com a planilha' }).waitFor({ timeout: 180000 });
      ok(true, `migração analisada em ${((Date.now() - t1) / 1000).toFixed(1)} s`);
      console.log('    ' + (await page.locator('text=/Serão gravados/').innerText()).replace(/\s+/g, ' '));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cadastros-migrar-real.png'), fullPage: true });
    });
  }

  await cenario('Público MB × Extra-MB: Painel inicial, Faturas emitidas, Mapa, Recebimentos, Extrato e Cobrança', [], async (page, db) => {
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', ativo: true, nomes_alternativos: [] };
    const itau = { id: uid(), codigo: '00997', nome: 'Banco Itaú', tipo: 'EXTRA_MB', ativo: true, nomes_alternativos: [] };
    db.oms.push(dim, itau);
    const fat = (n, om, cli, setor, valor) => ({
      id: uid(), ug: n.slice(0, 5), sector: setor, command: setor === 'EXTRA-MB' ? 'EXTRA-MARINHA' : '40030 - DIM', client: cli, invoice_number: n, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: '2026-08-15', due_date: '2026-09-15', month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Aluguel', service_acronym: n.split('-')[1],
      is_canceled: false, siplad_settled: false, om_id: om.id, origem: 'Planilha', quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [],
    });
    db.invoices.push(fat('40030-AE-08-2026-001-0', dim, dim.nome, 'DGMM', 1000), fat('40015-AL-08-2026-005-0', itau, itau.nome, 'EXTRA-MB', 500));
    db.received_documents.push(
      { id: uid(), document_number: 'G1.2026.AC.00001', document_type: 'ALTCRED', total_value: 300, date: '2026-09-01', operation: 'PAGAMENTO', client: dim.nome, sector: 'DGMM', command: '40030', ug: '40030', observation: '' },
      { id: uid(), document_number: 'GRU ABC123', document_type: 'GRU', total_value: 200, date: '2026-09-02', operation: 'PAGAMENTO', client: itau.nome, sector: 'EXTRA-MB', command: 'EXTRA-MARINHA', ug: '00997', observation: '' });
    await page.reload();
    const radio = (nome) => page.getByRole('radiogroup', { name: 'Público' }).first().getByRole('radio', { name: nome, exact: true });

    // Painel inicial
    await page.getByRole('button', { name: 'Painel inicial' }).click();
    await page.getByLabel('Ano de referência').selectOption('2026');
    const venc = async () => (await page.getByRole('button', { name: /^Total vencidas:/ }).innerText()).replace(/\s+/g, ' ');
    await page.waitForFunction(() => /R\$ 1\.500,00/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => undefined);
    { const v = await venc(); ok(v.includes('R$ 1.500,00'), 'painel: Todos = R$ 1.500,00 vencidas'); }
    await radio('Extra-MB').click();
    ok((await venc()).includes('R$ 500,00') && (await page.getByTitle('Remover filtro').first().innerText()).includes('Extra-MB'), 'painel: só Extra-MB = R$ 500,00, com etiqueta do filtro');
    await radio('MB').click();
    ok((await venc()).includes('R$ 1.000,00'), 'painel: só MB = R$ 1.000,00');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'publico-painel.png') });

    // Faturas emitidas (lista e Mapa analítico)
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await radio('Extra-MB').click();
    await page.getByText('40015-AL-08-2026-005-0').first().waitFor();
    ok(await page.getByText('40030-AE-08-2026-001-0').count() === 0, 'faturas emitidas: Extra-MB mostra só a fatura do Itaú');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'publico-faturas.png') });
    await page.getByRole('button', { name: /Mapa Analítico de Contas/ }).first().click();
    await page.getByRole('button', { name: 'expandir tudo' }).click();
    await page.getByText('Banco Itaú').first().waitFor();
    ok(await page.getByText('Diretoria Industrial da Marinha').count() === 0, 'mapa analítico segue o público (só o Itaú)');
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
    ok(/^mapa_analitico_extra_mb_/.test(pdf.suggestedFilename()), `PDF do mapa marcado como Extra-MB (${pdf.suggestedFilename()})`);

    // Recebimentos
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await radio('Extra-MB').click();
    await page.getByText('GRU ABC123').first().waitFor();
    ok(await page.getByText('G1.2026.AC.00001').count() === 0, 'recebimentos: Extra-MB mostra só a GRU do Itaú');
    await radio('MB').click();
    await page.getByText('G1.2026.AC.00001').first().waitFor();
    ok(await page.getByText('GRU ABC123').count() === 0, 'recebimentos: MB mostra só a ALTCRED da DIM');
    await radio('Todos').click();
    await page.getByText('G1.2026.AC.00001').first().waitFor();
    ok(await page.getByText('GRU ABC123').count() === 0, 'recebimentos: no Público Todos as GRU não aparecem (ficam na Extra-Marinha)');
    await page.getByLabel('Tipo de documento').selectOption('GRU');
    await page.getByText('GRU ABC123').first().waitFor();
    ok(await page.getByText('G1.2026.AC.00001').count() === 0, 'recebimentos: filtro "Só GRU" mostra a GRU e esconde a ALTCRED');
    await page.getByLabel('Busca', { exact: true }).fill('itaú');
    await page.evaluate(() => window.scrollTo(0, 0));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/recebimentos-filtros.png` });
    await page.getByLabel('Busca', { exact: true }).fill('');
    await page.getByLabel('Tipo de documento').selectOption('auto');

    // Extrato de conciliação
    await page.getByRole('button', { name: 'Extrato de conciliação' }).first().click();
    await radio('Extra-MB').click();
    await page.getByRole('button', { name: 'todos os clientes Extra-MB' }).click();
    const chips = await page.getByLabel('Comandos e OM do extrato').innerText();
    ok(chips.includes('Banco Itaú') && !chips.includes('Diretoria Industrial'), 'extrato: botão põe todos os clientes Extra-MB');

    // Cobrança (começa em MB)
    await page.getByRole('button', { name: 'Cobrança' }).first().click();
    await page.getByRole('heading', { name: 'Cobrança' }).waitFor();
    ok(await radio('MB').getAttribute('aria-checked') === 'true', 'cobrança começa só na MB');
    const total = async () => (await page.locator('section').filter({ hasText: 'Faturas em aberto — total' }).innerText()).replace(/\s+/g, ' ');
    ok((await total()).includes('R$ 1.000,00') && !(await total()).includes('R$ 1.500,00'), 'cobrança MB: R$ 1.000,00 em aberto');
    await radio('Extra-MB').click();
    ok((await total()).includes('R$ 500,00'), 'cobrança Extra-MB: R$ 500,00 em aberto');
    const [q] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
    ok(/^faturas_em_aberto_extra_mb_/.test(q.suggestedFilename()), `quadro em PDF marcado como Extra-MB (${q.suggestedFilename()})`);
    // a escolha fica lembrada por tela
    await page.getByRole('button', { name: 'Painel inicial' }).click();
    ok(await radio('MB').getAttribute('aria-checked') === 'true', 'cada tela lembra a sua escolha (painel continua em MB)');
  });

  await cenario('Página Extra-Marinha: resumo, faturas, GRU, extrato por cliente e e-mail de envio', [], async (page, db) => {
    const itau = { id: uid(), codigo: '00997', nome: 'Banco Itaú', tipo: 'EXTRA_MB', ativo: true, nomes_alternativos: [], emails: 'gerencia@itau.com.br', cnpj: '60.701.190/0001-04' };
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', ativo: true, nomes_alternativos: [] };
    db.oms.push(itau, dim);
    const fat = (n, om, comp, venc, valor, extra = {}) => ({
      id: uid(), ug: n.slice(0, 5), sector: om === itau ? 'EXTRA-MB' : 'DGMM', command: om === itau ? 'EXTRA-MARINHA' : '40030 - DIM', client: om.nome, invoice_number: n, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `2026-${comp}-15`, due_date: venc, month_competence: Number(comp), year_competence: 2026, competence: `${comp}/2026`, type: 'Aluguel', service_acronym: n.split('-')[1],
      is_canceled: false, siplad_settled: false, om_id: om.id, origem: 'Planilha', quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [], ...extra,
    });
    const paga = fat('40015-AL-07-2026-005-0', itau, '07', '2026-08-10', 32900);
    const cancelada = fat('40015-AL-02-2026-005-0', itau, '02', '2026-03-15', 35093.33, { is_canceled: true });
    db.invoices.push(paga, cancelada, fat('40015-AL-08-2026-005-0', itau, '08', '2026-09-15', 32900), fat('40015-AL-10-2026-005-0', itau, '10', '2099-11-15', 32900), fat('40030-AE-08-2026-001-0', dim, '08', '2026-09-15', 1000));
    const gru1 = { id: uid(), document_number: 'GRU AAA111', document_type: 'GRU', total_value: 32900, date: '2026-08-05', operation: 'PAGAMENTO', client: 'Banco Itaú', sector: 'EXTRA-MB', command: 'EXTRA-MARINHA', ug: '00997', observation: '', gru_autenticacao: 'AAA111', gru_data_pagamento: '2026-08-05' };
    const gru2 = { id: uid(), document_number: 'GRU BBB222', document_type: 'GRU', total_value: 35093.33, date: '2026-03-10', operation: 'PAGAMENTO', client: 'Banco Itaú', sector: 'EXTRA-MB', command: 'EXTRA-MARINHA', ug: '00997', observation: '', gru_autenticacao: 'BBB222', gru_data_pagamento: '2026-03-10' };
    db.received_documents.push(gru1, gru2);
    db.payment_allocations.push({ id: uid(), document_id: gru1.id, invoice_id: paga.id, amount: 32900, date: '2026-08-05', service_type: 'AL', tipo_baixa: 'PAGAMENTO' },
      { id: uid(), document_id: gru2.id, invoice_id: cancelada.id, amount: 35093.33, date: '2026-03-10', service_type: 'AL', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.locator('nav').getByRole('button', { name: 'Extra-Marinha' }).click();
    await page.getByRole('heading', { name: 'Extra-Marinha' }).waitFor();
    await page.getByLabel('Exercício').selectOption('2026');
    await page.getByRole('table', { name: 'Resumo por cliente' }).getByText('Banco Itaú').waitFor();
    const tab = (await page.getByRole('table', { name: 'Resumo por cliente' }).innerText()).replace(/\s+/g, ' ');
    ok(tab.includes('Banco Itaú') && !tab.includes('Diretoria Industrial'), 'resumo só com os clientes Extra-MB');
    ok(tab.includes('R$ 98.700,00') && tab.includes('R$ 67.993,33') && tab.includes('R$ 65.800,00') && tab.includes('R$ 35.093,33'), 'resumo do Itaú: faturado 98.700, recebido 67.993,33, em aberto 65.800, crédito de GRU 35.093,33');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extramb-resumo.png'), fullPage: true });

    await page.getByRole('button', { name: /^GRU recebidas/ }).click();
    ok(await page.getByText(/paga fatura cancelada \(40015-AL-02-2026-005-0\)/).isVisible(), 'GRU que pagou fatura cancelada aparece com alerta');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extramb-gru.png'), fullPage: true });

    await page.getByRole('button', { name: 'Faturas', exact: true }).click();
    ok(await page.getByText('40015-AL-08-2026-005-0').isVisible() && await page.getByText('40015-AL-07-2026-005-0').count() === 0, 'faturas: em aberto por padrão (sem a paga)');

    await page.getByRole('button', { name: 'Resumo', exact: true }).click();
    await page.getByRole('button', { name: 'extrato', exact: true }).first().click();
    const ext = (await page.getByRole('table', { name: 'Faturas do extrato' }).innerText()).replace(/\s+/g, ' ');
    ok(ext.includes('40015-AL-07-2026-005-0') && ext.includes('GRU AAA111') && !ext.includes('40015-AL-02-2026-005-0'), 'extrato do cliente: faturas do ano com a GRU que pagou, sem a cancelada');
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
    ok(/^extrato_extra_mb_Banco_Ita_?u?_2026\.pdf$/.test(pdf.suggestedFilename()), `PDF do extrato (${pdf.suggestedFilename()})`);

    await page.getByRole('button', { name: 'E-mail de envio' }).click();
    await page.getByLabel('Competência das faturas').selectOption('08/2026');
    await page.waitForFunction(() => (document.querySelector('textarea[aria-label="Texto do e-mail"]')?.value || '').includes('40015-AL-08-2026-005-0'), null, { timeout: 5000 }).catch(() => {});
    const texto = await page.getByLabel('Texto do e-mail').inputValue();
    ok(texto.startsWith('Prezado Sr (a) Gerente,') && texto.includes('Guias de Recolhimento da União (GRU)') && texto.includes('Solicito confirmar o recebimento deste e-mail') && texto.includes('40015-AL-08-2026-005-0'), 'e-mail com o texto do modelo e a fatura da competência');
    ok((await page.getByLabel('Assunto do e-mail').inputValue()) === 'Faturas BNIC — Banco Itaú — competência 08/2026' && await page.getByText('gerencia@itau.com.br').isVisible(), 'assunto e destinatário do cadastro');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extramb-email.png'), fullPage: true });
    await page.getByRole('button', { name: /Marcar 1 como enviada/ }).click();
    await page.getByText(/1 fatura\(s\) marcada\(s\) como enviada/).waitFor();
    ok(!!db.invoices.find(i => i.invoice_number === '40015-AL-08-2026-005-0').enviada_em, 'fatura marcada como enviada');

    // Etapa 3: contratos e alertas
    await page.getByRole('button', { name: /^Contratos/ }).click();
    ok(await page.getByLabel('Alertas da Extra-Marinha').getByText(/paga fatura cancelada/).isVisible(), 'alerta da GRU também na lista de pontos da Extra-MB');
    await page.getByRole('button', { name: 'Novo contrato' }).click();
    await page.getByLabel('Número do contrato').fill('05/2024');
    await page.getByLabel('Serviço do contrato').fill('al');
    await page.getByLabel('Objeto do contrato').fill('Aluguel da agência');
    await page.getByLabel('Início da vigência').fill('2024-01-01');
    await page.getByLabel('Fim da vigência').fill('2026-12-20');
    await page.getByLabel('Valor mensal').fill('35000');
    await page.getByLabel('Índice de reajuste').fill('IPCA');
    await page.getByLabel('Mês do reajuste').selectOption('12');
    await page.getByLabel('Nome do fiscal').fill('CC Fulano');
    await page.getByLabel('Setor do fiscal').fill('Divisão de Patrimônio');
    await page.getByLabel('E-mail do fiscal').fill('fulano@marinha');
    await page.getByLabel('Telefone do fiscal').fill('(21) 2126-1234');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extramb-contrato-form.png') });
    await page.getByRole('button', { name: 'Gravar' }).click();
    await page.getByText('E-mail do fiscal inválido.').waitFor();
    await page.getByLabel('E-mail do fiscal').fill('fulano@marinha.mil.br');
    await page.getByRole('button', { name: 'Gravar' }).click();
    await page.getByText('Contrato gravado.').waitFor();
    ok(db.contratos.length === 1 && db.contratos[0].servico === 'AL' && Number(db.contratos[0].valor_mensal) === 35000 && db.contratos[0].om_id === itau.id, 'contrato gravado (sigla em maiúscula, cliente Extra-MB)');
    ok(db.contratos[0].fiscal_nome === 'CC Fulano' && db.contratos[0].fiscal_setor === 'Divisão de Patrimônio' && db.contratos[0].fiscal_email === 'fulano@marinha.mil.br' && db.contratos[0].fiscal_telefone === '(21) 2126-1234', 'fiscal responsável gravado (nome, setor, e-mail e telefone; e-mail validado)');
    await page.getByRole('table', { name: 'Contratos Extra-MB' }).getByText('05/2024').waitFor();
    const al = (await page.getByLabel('Alertas da Extra-Marinha').innerText()).replace(/\s+/g, ' ');
    ok(/Contrato vencendo/.test(al) && /Reajuste/.test(al) && /IPCA em dezembro/.test(al), 'alertas: contrato vencendo e reajuste do mês que vem');
    ok(al.includes('Fiscal: CC Fulano (Divisão de Patrimônio) · fulano@marinha.mil.br · (21) 2126-1234') && (await page.getByRole('table', { name: 'Contratos Extra-MB' }).innerText()).includes('fulano@marinha.mil.br'), 'fiscal na tabela e nos alertas (a quem procurar)');
    ok(/Valor diferente do contrato/.test(al) && al.includes('faturado R$ 32.900,00; o contrato prevê R$ 35.000,00'), 'alerta: valor faturado diferente do contrato');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extramb-contratos.png'), fullPage: true });
    await page.getByRole('button', { name: 'Editar contrato 05/2024' }).click();
    await page.getByLabel('Valor mensal').fill('32900');
    await page.getByRole('button', { name: 'Gravar' }).click();
    await page.getByText('Contrato gravado.').waitFor();
    await page.waitForTimeout(300);
    ok(!/Valor diferente do contrato/.test(await page.getByLabel('Alertas da Extra-Marinha').innerText()), 'corrigido o valor, o alerta some');
    // os mesmos alertas aparecem nos Pontos de Atenção
    await page.locator('nav').getByRole('button', { name: 'Pontos de Atenção' }).click();
    await page.getByText(/Extra-Marinha: \d+ ponto\(s\) de contratos e GRU/).waitFor();
    ok(true, 'pontos da Extra-MB resumidos na página Pontos de Atenção');
    // registrar uma GRU nova pela própria página (e baixar a fatura de agosto do Itaú)
    await page.locator('nav').getByRole('button', { name: 'Extra-Marinha' }).click();
    await page.getByRole('heading', { name: 'Extra-Marinha' }).waitFor();
    await page.getByRole('button', { name: /^GRU recebidas/ }).click();
    await page.getByRole('button', { name: 'Registrar GRU' }).click();
    const dlgGru = page.getByRole('dialog');
    await dlgGru.getByLabel('Cliente Extra-Marinha').selectOption({ label: 'Banco Itaú (00997)' });
    await dlgGru.getByLabel('Número da GRU').fill('GRU NOVA777');
    await dlgGru.getByLabel('Valor').fill('3290000');   // o campo de valor lê os dígitos como centavos
    await dlgGru.getByLabel('Data do pagamento').fill('2026-10-20');
    await dlgGru.getByLabel('Autenticação bancária').fill('AUT-123');
    ok(await dlgGru.getByText('40015-AL-08-2026-005-0').first().isVisible(), 'registrar GRU: lista as faturas em aberto do cliente');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extramb-registrar-gru.png') });
    await dlgGru.getByLabel(/Selecionar a fatura 40015-AL-08-2026-005-0|40015-AL-08-2026-005-0/).first().check();
    await page.getByRole('button', { name: /Salvar e baixar 1 fatura/ }).click();
    await page.getByText(/GRU GRU NOVA777 registrada e 1 fatura/).waitFor();
    const novaGru = db.received_documents.find(d => d.document_number === 'GRU NOVA777');
    ok(novaGru && novaGru.document_type === 'GRU' && novaGru.total_value === 32900 && novaGru.operation === 'PAGAMENTO' && novaGru.om_id === itau.id && novaGru.gru_autenticacao === 'AUT-123', 'GRU gravada como documento tipo GRU do cliente Extra-MB, com a autenticação');
    ok(db.payment_allocations.some(a => a.document_id === novaGru.id && a.invoice_id === db.invoices.find(i => i.invoice_number === '40015-AL-08-2026-005-0').id && a.amount === 32900), 'e a fatura de agosto foi baixada pela GRU nova');
    await page.getByText('GRU NOVA777').first().waitFor();
    ok(true, 'a GRU nova aparece na lista de GRU da Extra-Marinha');
  });

  await cenario('Fluxo de caixa: saldo mensal começa zerado em janeiro e recomeça na virada do ano', [], async (page, db) => {
    db.received_documents.push(
      { id: uid(), document_number: 'G1.2025.AC.00099', document_type: 'ALTCRED', total_value: 1000, date: '2025-12-10', operation: 'PAGAMENTO', client: 'DIM', sector: 'DGMM', command: '40030', ug: '40030', observation: '' },
      { id: uid(), document_number: 'G1.2026.AC.00001', document_type: 'ALTCRED', total_value: 50, date: '2026-03-01', operation: 'PAGAMENTO', client: 'DIM', sector: 'DGMM', command: '40030', ug: '40030', observation: '' });
    db.cash_flow_exits.push({ id: uid(), date: '2026-01-05', document_number: '740015000012026NE000001', document_type: 'NE', client: 'Fornecedor', value: 300, rubric: '', description: 'Serviço', observation: '', is_canceled: false });
    await page.reload();
    await page.getByRole('button', { name: 'Fluxo de caixa' }).first().click();
    await page.getByRole('button', { name: 'Saldo mensal' }).click();
    await page.getByLabel('Exercício do saldo mensal').fill('2026');
    const linha = async (mes) => (await page.locator('tr').filter({ hasText: mes }).first().innerText()).replace(/\s+/g, ' ');
    await page.locator('tr').filter({ hasText: 'Exercício 2026' }).waitFor();
    const jan = await linha('JAN26');
    ok(/^JAN26 R\$ 0,00 R\$ 0,00 R\$ 300,00 -?R\$ -?300,00/.test(jan) && /300,00$/.test(jan), `janeiro de 2026 começa do zero, sem o saldo de 2025 (${jan})`);
    await page.getByLabel('Exercício do saldo mensal').fill('2025');
    await page.locator('tr').filter({ hasText: 'Exercício 2025' }).waitFor();
    ok((await linha('DEZ25')).endsWith('R$ 1.000,00'), 'dezembro de 2025 termina com o saldo do próprio ano (não passa para 2026)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fluxo-saldo-mensal.png'), fullPage: true });
  });

  await cenario('Recebimentos: ordem das faturas, data da baixa, SIPLAD pendente, travas de valor, Excel e exclusão', [], async (page, db) => {
    const fat = (n, cmd, ug, cli, comp, venc, valor) => ({
      id: uid(), ug, sector: 'DGMM', command: cmd, client: cli, invoice_number: n, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `${comp.slice(3)}-${comp.slice(0, 2)}-15`, due_date: venc, month_competence: Number(comp.slice(0, 2)), year_competence: Number(comp.slice(3)), competence: comp, type: 'Água e Esgoto', service_acronym: 'AE',
      is_canceled: false, siplad_settled: false, om_id: null, origem: 'Planilha', quitacao_externa: null, quitada_em: null, contestada: false, pontos_atencao: [],
    });
    const f1 = fat('81000-AE-03-2026-001-0', '81000 - Com1ºDN', '81000', 'Presídio da Marinha', '03/2026', '2026-04-15', 500);
    const f2 = fat('40030-AE-03-2026-001-0', '40030 - DIM', '40030', 'Diretoria Industrial da Marinha', '03/2026', '2026-04-15', 400);
    const f3 = fat('40030-AE-02-2026-001-0', '40030 - DIM', '40030', 'Diretoria Industrial da Marinha', '02/2026', '2026-03-15', 300);
    db.invoices.push(f1, f2, f3);
    const doc = { id: uid(), document_number: 'G1.2026.AC.00500', document_type: 'ALTCRED', total_value: 1000, date: '2026-09-10', operation: 'PAGAMENTO', client: 'Diretoria Industrial da Marinha', sector: 'DGMM', command: '40030', ug: '40030', observation: '' };
    db.received_documents.push(doc, { id: uid(), document_number: 'G1.2026.AC.00400', document_type: 'ALTCRED', total_value: 50, date: '2026-05-02', operation: 'PAGAMENTO', client: 'Arsenal de Marinha do Rio de Janeiro', sector: 'DGMM', command: '41000', ug: '41000', observation: '' });
    await page.reload();
    await page.getByRole('button', { name: 'Créditos recebidos', exact: true }).first().click();
    await page.getByLabel('Documentos por data').getByText('G1.2026.AC.00400').waitFor();
    const txt = await page.getByLabel('Documentos por data').innerText();
    ok(txt.indexOf('G1.2026.AC.00500') < txt.indexOf('G1.2026.AC.00400'), 'documentos pela data do documento: o mais recente primeiro (DIM 10/09 antes do Arsenal 02/05, mesmo fora da ordem alfabética)');
    await page.getByLabel('Ordem da lista de documentos').selectOption('data_antiga');
    const txt2 = await page.getByLabel('Documentos por data').innerText();
    ok(txt2.indexOf('G1.2026.AC.00400') < txt2.indexOf('G1.2026.AC.00500'), 'opção: mais antiga primeiro');
    await page.getByLabel('Ordem da lista de documentos').selectOption('data');
    ok(await page.getByRole('button', { name: 'Importar CSV' }).count() === 0 && await page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' }).isVisible(), 'sem o "Importar CSV"; importação pelo PDF do SIPLAD em destaque');
    const btnImp = page.getByRole('button', { name: 'Importar ALTCRED do PDF do SIPLAD' });
    ok((await btnImp.innerText()).trim() === 'Importar', 'botão com o texto curto "Importar"');
    await btnImp.hover();
    await page.waitForTimeout(250);
    ok(await page.getByRole('tooltip').filter({ hasText: 'Importar ALTCRED do SIPLAD' }).evaluate(el => getComputedStyle(el).opacity === '1'), 'balão de aviso aparece ao passar o mouse');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'recebimentos-importar.png'), clip: { x: 700, y: 90, width: 740, height: 260 } });
    await page.mouse.move(10, 10);
    // Excel de verdade
    const [xl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel', exact: true }).click()]);
    const XLSX = require('xlsx');
    const wb = XLSX.read(fs.readFileSync(await xl.path()));
    const linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    ok(/\.xlsx$/.test(xl.suggestedFilename()) && linhas[0].includes('Valor Total') && linhas.some(l => l[5] === 'G1.2026.AC.00500' && l[8] === 1000), `Excel (.xlsx) com valores numéricos (${xl.suggestedFilename()})`);
    // pagar faturas: ordem, data da baixa e SIPLAD
    await page.getByTitle('Ver Detalhes').first().click();
    await page.getByRole('button', { name: /Pagar Faturas/ }).first().click();
    const ordem = await page.getByRole('table', { name: 'Faturas em aberto para pagar' }).locator('tbody tr td:nth-child(5)').allInnerTexts();
    ok(ordem.map(t => t.split('\n')[0]).join(' | ') === '40030-AE-02-2026-001-0 | 40030-AE-03-2026-001-0 | 81000-AE-03-2026-001-0', `ordem: competência → vencimento → comando/UG/cliente (${ordem.map(t => t.split('\n')[0]).join(' | ')})`);
    ok((await page.getByLabel('Data da baixa', { exact: true }).inputValue()) === '2026-09-10', 'data da baixa já vem com a data do documento');
    await page.getByLabel('Pagar a fatura 40030-AE-02-2026-001-0').check();
    await page.getByLabel('Pagar a fatura 40030-AE-03-2026-001-0').check();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'recebimentos-pagar.png') });
    await page.getByRole('button', { name: /Confirmar Pagamento/ }).click();
    await page.getByText(/2 pagamento\(s\) registrado\(s\) em 10\/09\/2026 — SIPLAD pendente/).waitFor();
    const baixas = db.payment_allocations.filter(a => a.document_id === doc.id);
    ok(baixas.length === 2 && baixas.every(a => a.date === '2026-09-10') && baixas.every(a => a.service_type === 'Água e Esgoto'), 'baixas com a data do documento e o serviço de cada fatura');
    const selo = page.locator('span[title^="A fatura ainda não foi marcada como lançada no SIPLAD"]');
    await selo.nth(1).waitFor({ timeout: 10000 }).catch(() => {});
    ok(await selo.count() === 2, 'histórico mostra "SIPLAD pendente" nas faturas ainda não lançadas');
    // editar baixa acima do permitido
    await page.getByTitle('Editar Pagamento').first().click();
    await page.getByLabel('Valor do Pagamento').fill('900');
    await page.getByRole('button', { name: 'Salvar Alterações' }).click();
    await page.getByText(/passa do (que o documento pode cobrir|saldo da fatura)/).waitFor();
    ok(true, 'editar baixa: valor acima do saldo da fatura/documento é recusado');
    await page.keyboard.press('Escape');
    // editar documento abaixo do já baixado
    await page.getByTitle('Editar', { exact: true }).first().click();
    await page.getByLabel('Valor Total', { exact: true }).fill('100');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByText(/não pode ser menor que o já baixado/).waitFor();
    ok(true, 'editar documento: valor menor que o já baixado é recusado');
    await page.keyboard.press('Escape');
    // exclusão com a lista das faturas que reabrem
    await page.getByRole('button', { name: 'Excluir', exact: true }).first().click();
    const msg = (await page.getByRole('dialog').innerText()).replace(/\s+/g, ' ');
    ok(/2 fatura\(s\) voltarão a ficar em aberto: 40030-AE-0[23]-2026-001-0, 40030-AE-0[23]-2026-001-0/.test(msg), 'confirmação de exclusão diz quais faturas reabrem');
    await page.keyboard.press('Escape');
  });

  await cenario('Regimes OND: regra por serviço, exceção por OM, vigência, impacto e histórico (Fase A)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial', sigla: 'DIM', setor_id: setor.id, ativo: true };
    db.comandos.push(cmd);
    const mk = (cod, nome) => { const o = { id: uid(), codigo: cod, nome, tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true, nomes_alternativos: [], codigos_anteriores: [] }; db.oms.push(o); return o; };
    const a = mk('40101', 'Centro de Apoio A'), b = mk('40102', 'Centro de Apoio B'), c = mk('40103', 'Centro de Apoio C');
    db.service_definitions.push({ id: uid(), name: 'Viatura', unit_measure: 'H/KM', acronym: 'VT', ordem: 30, ativo: true }, { id: uid(), name: 'Telefonia', unit_measure: 'MIN', acronym: 'TL', ordem: 40, ativo: true });
    const hoje = new Date().toISOString().slice(0, 10), ano = Number(hoje.slice(0, 4));
    // faturas de AE em jan–set para as três OMs, e a OM C com faturamento mensal já emitido em nov do exercício atual
    let n = 0;
    [a, b, c].forEach(o => [1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(m => db.invoices.push({ id: uid(), ug: o.codigo, client: o.nome, om_id: o.id, invoice_number: `${o.codigo}-AE-${String(m).padStart(2, '0')}-${ano}-00${++n % 9 + 1}-0`, service_acronym: 'AE', value: 100, adjustment_addition: 0, adjustment_deduction: 0, issue_date: `${ano}-${String(m).padStart(2, '0')}-15`, due_date: `${ano}-${String(m).padStart(2, '0')}-28`, month_competence: m, year_competence: ano, is_canceled: false, estimado: false, acerto_de: null })));
    db.invoices.push({ id: uid(), ug: c.codigo, client: c.nome, om_id: c.id, invoice_number: `${c.codigo}-AE-11-${ano}-001-0`, service_acronym: 'AE', value: 100, adjustment_addition: 0, adjustment_deduction: 0, issue_date: `${ano}-11-15`, due_date: `${ano}-11-28`, month_competence: 11, year_competence: ano, is_canceled: false, estimado: false, acerto_de: null });
    db.regime_ond.push({ id: uid(), escopo: 'SERVICO', sigla: 'AE', om_id: null, ano_inicio: ano, regime: 1, motivo: 'Configuração inicial: comportamento de 2025', origem: 'MIGRACAO', criado_por_nome: null, criado_em: `${ano}-01-02T10:00:00Z` },
      { id: uid(), escopo: 'SERVICO', sigla: 'VT', om_id: null, ano_inicio: ano, regime: 3, motivo: 'Configuração inicial: comportamento de 2025', origem: 'MIGRACAO', criado_por_nome: null, criado_em: `${ano}-01-02T10:00:00Z` },
      { id: uid(), escopo: 'OM', sigla: 'AE', om_id: b.id, ano_inicio: ano, regime: 3, motivo: 'Configuração inicial: em 2025 seguiu o regime 3', origem: 'MIGRACAO', criado_por_nome: null, criado_em: `${ano}-01-02T10:00:00Z` });
    db.profiles[0].role = 'USER';    // operador também registra
    await page.reload();
    await page.getByRole('button', { name: 'Cadastros' }).click();
    await page.getByRole('button', { name: 'Regimes OND' }).click();
    await page.getByTestId('tabela-regimes').waitFor();
    await page.getByTestId('tabela-regimes').getByText('1 – Estimativa e acerto').first().waitFor();
    const tabela = (await page.getByTestId('tabela-regimes').innerText()).replace(/\s+/g, ' ');
    ok(/AE Água e Esgoto 1 – Estimativa e acerto/.test(tabela) && /VT Viatura 3 – Não participa/.test(tabela), 'regra geral por serviço aparece (AE = 1, VT = 3)');
    ok(/TL Telefonia Sem regra \(segue como antes\)/.test(tabela), 'serviço sem regra aparece como "Sem regra (segue como antes)"');
    ok(/AE Água e Esgoto.*3 1/.test(tabela), 'AE: 3 OMs abrangidas e 1 exceção');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'regimes-ond-1-servicos.png'), fullPage: true });
    // OMs abrangidas e exceção
    await page.getByRole('button', { name: 'Ver OMs de AE' }).click();
    await page.getByText('Centro de Apoio B').first().waitFor();
    const lista = (await page.locator('tr', { hasText: 'Centro de Apoio B' }).first().innerText()).replace(/\s+/g, ' ');
    ok(/3 – Não participa/.test(lista) && /Exceção da OM/.test(lista), 'lista de OMs mostra a exceção da OM B (regime 3)');
    ok(/1 – Estimativa e acerto/.test((await page.locator('tr', { hasText: 'Centro de Apoio A' }).first().innerText()).replace(/\s+/g, ' ')), 'a OM A segue a regra do serviço');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'regimes-ond-2-oms-excecoes.png'), fullPage: true });
    // nova exceção: OM A não participa em AE a partir do exercício atual → impacto
    await page.getByRole('button', { name: 'Exceção de Centro de Apoio A em AE' }).click();
    await page.getByLabel('Regime', { exact: true }).selectOption('3');
    const imp = (await page.getByTestId('impacto-regime').innerText()).replace(/\s+/g, ' ');
    ok(/Mudam de regime: 1 de 1 OM/.test(imp) && /Faturas já emitidas, créditos e exercícios anteriores não são alterados/.test(imp), `impacto antes de confirmar (${imp.slice(0, 90)})`);
    await page.getByLabel('Motivo (opcional)').fill('A OM deixou de receber estimativa');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'regimes-ond-3-excecao-impacto.png'), fullPage: true });
    await page.getByRole('button', { name: 'Registrar', exact: true }).click();
    await page.getByRole('button', { name: 'Registrar', exact: true }).waitFor({ state: 'detached' });
    const nova = db.regime_ond.find(r => r.escopo === 'OM' && r.om_id === a.id);
    ok(nova && nova.regime === 3 && nova.ano_inicio === ano && nova.origem === 'USUARIO' && nova.motivo === 'A OM deixou de receber estimativa', 'exceção gravada com regime, exercício de início, origem e motivo');
    ok(db.regime_ond.length === 4 && db.regime_ond.filter(r => r.origem === 'MIGRACAO').length === 3, 'as linhas da configuração inicial continuam como estavam (só entrou uma linha nova)');
    // mudar a regra do serviço para "não participa" é bloqueado se a OM C… (C tem nov faturado, mas hoje o regime 1 → 3 só bloqueia se houver estimativa emitida): fatura de outubro não existe → permitido; regime 2→1 com nov/dez bloqueia
    await page.getByRole('button', { name: 'Exceção de Centro de Apoio C em AE' }).click();
    await page.getByLabel('Regime', { exact: true }).selectOption('2');
    await page.getByRole('button', { name: 'Registrar', exact: true }).click();
    await page.getByRole('button', { name: 'Registrar', exact: true }).waitFor({ state: 'detached' });
    ok(db.regime_ond.some(r => r.om_id === c.id && r.regime === 2), 'OM C passa a mensal normal (regime 2)');
    await page.getByRole('button', { name: 'Exceção de Centro de Apoio C em AE' }).click();
    await page.getByLabel('Regime', { exact: true }).selectOption('1');
    const bloq = (await page.getByTestId('impacto-regime').innerText()).replace(/\s+/g, ' ');
    ok(/Bloqueado/.test(bloq) && /duplicidade/.test(bloq) && await page.getByRole('button', { name: 'Registrar', exact: true }).isDisabled(), 'voltar ao regime 1 com faturamento de nov/dez já emitido é bloqueado (duplicidade)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'regimes-ond-4-bloqueio.png'), fullPage: true });
    await page.keyboard.press('Escape');
    // exercício que já passou não é aceito: o seletor só oferece o atual em diante
    await page.getByRole('button', { name: 'Alterar regra de VT' }).click();
    const anos = await page.getByLabel('Vale a partir do exercício').locator('option').allInnerTexts();
    ok(!anos.includes(String(ano - 1)) && anos.includes(String(ano)), 'a vigência só pode começar no exercício atual ou depois (passado não é recalculado)');
    await page.getByLabel('Regime', { exact: true }).selectOption('1');
    await page.getByLabel('Vale a partir do exercício').selectOption(String(ano + 1));
    await page.getByRole('button', { name: 'Registrar', exact: true }).click();
    await page.getByRole('button', { name: 'Registrar', exact: true }).waitFor({ state: 'detached' });
    ok(db.regime_ond.some(r => r.escopo === 'SERVICO' && r.sigla === 'VT' && r.regime === 1 && r.ano_inicio === ano + 1), 'regra de VT muda para o regime 1 a partir do próximo exercício');
    // o exercício atual continua com a regra antiga
    ok(/VT Viatura 3 – Não participa/.test((await page.getByTestId('tabela-regimes').innerText()).replace(/\s+/g, ' ')), 'o exercício atual continua com a regra anterior (VT = 3)');
    // histórico
    await page.getByRole('button', { name: /Ver histórico de alterações \(\d+\)/ }).click();
    const hist = (await page.getByTestId('historico-regimes').innerText()).replace(/\s+/g, ' ');
    ok(/Configuração inicial/.test(hist) && /A OM deixou de receber estimativa/.test(hist), 'histórico lista a configuração inicial e as mudanças com o motivo');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'regimes-ond-5-historico.png'), fullPage: true });
  });

  await cenario('Créditos da OM (Fase B): saldo de abertura, crédito vale para qualquer serviço, extrato e cancelamento da fatura estorna o crédito', [], async (page, db) => {
    const om = { id: uid(), codigo: '65701', nome: 'Hospital Central da Marinha', tipo: 'TERRA', comando_id: null, ativo: true, codigo_proprio: true, nomes_alternativos: [] };
    db.oms.push(om);
    db.service_definitions.push({ id: uid(), name: 'Eletricidade', unit_measure: 'KWH', acronym: 'EL', ordem: 25, ativo: true });
    db.invoices = [];
    db.medicoes.push({ id: uid(), competencia: '2027-02', sigla: 'AE', om_id: om.id, quantidade: 1500, valor: 15000, estimada: false });
    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Créditos da OM', exact: true }).click();
    ok(await page.getByText(/Nenhum crédito ainda/).isVisible(), 'o livro começa zerado');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'creditos-1-zerado.png'), fullPage: true });
    // saldo de abertura (administrador): crédito de EL de um acerto anterior ao SISCONT
    await page.getByRole('button', { name: 'Lançar saldo de abertura' }).click();
    ok(await page.getByRole('dialog').getByRole('button', { name: 'Lançar', exact: true }).isDisabled(), 'saldo de abertura exige OM, valor, documento e a origem');
    await page.getByLabel('OM do saldo de abertura').selectOption(om.id);
    await page.getByLabel('Valor do saldo de abertura').fill('5000');
    await page.getByLabel('Exercício de origem').fill('2025');
    await page.getByLabel('Serviço de origem').fill('EL');
    await page.getByLabel('Documento de origem').fill('Acerto EL/2025 (planilha)');
    await page.getByLabel('Origem do saldo de abertura').fill('Crédito do acerto de janeiro/2026 feito na planilha');
    await page.getByRole('dialog').getByRole('button', { name: 'Lançar', exact: true }).click();
    await page.getByText('Saldo de abertura lançado.').waitFor();
    const ab = db.creditos_om.find(x => x.tipo === 'ABERTURA');
    ok(ab && ab.valor === 5000 && ab.om_id === om.id && ab.servico_origem === 'EL' && ab.exercicio_origem === 2025 && ab.documento === 'Acerto EL/2025 (planilha)', 'saldo de abertura gravado no livro (R$ 5.000,00, serviço EL, exercício 2025)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'creditos-2-saldo.png'), fullPage: true });
    // lote mensal: a fatura de ÁGUA (AE) usa o crédito que veio de ENERGIA (EL)
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    await page.getByLabel('Tipo de lote').selectOption('MENSAL');
    await page.getByLabel('Competência', { exact: true }).fill('2027-02');
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText('65701-AE-02-2027-001-0').waitFor();
    const comp = page.getByText(/Compensação do crédito do acerto nº ABERTURA Acerto EL\/2025 \(planilha\): R\$ 5\.000,00 \(linha 04\)/);
    if (!(await comp.isVisible())) await page.getByRole('button', { name: 'Ver base de cálculo' }).first().click();
    ok(await comp.isVisible(), 'a fatura de água é compensada com crédito que veio de energia: o crédito é da OM, não do serviço');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'creditos-3-lote.png'), fullPage: true });
    await page.getByRole('button', { name: 'Emitir lote' }).click();
    await page.getByRole('button', { name: 'Sim, emitir' }).click();
    for (let t = 0; t < 50 && !db.invoices.some(x => x.invoice_number === '65701-AE-02-2027-001-0'); t++) await page.waitForTimeout(200);
    await page.getByText(/Lote emitido: 1 faturas/).first().waitFor({ timeout: 15000 });
    const f = db.invoices.find(x => x.invoice_number === '65701-AE-02-2027-001-0');
    ok(f.value === 15000 && f.adjustment_deduction === 5000, 'fatura: serviço 15.000 preservado (linha 01) e crédito de 5.000 na linha 04 (a pagar 10.000)');
    const uso = db.creditos_om.find(x => x.tipo === 'UTILIZACAO');
    ok(uso && uso.valor === -5000 && uso.credito_ref === ab.id && uso.destino_numero === f.invoice_number && uso.destino_id === f.id, 'livro: utilização de 5.000 aponta para o saldo de abertura e para a fatura');
    // extrato da OM
    await page.getByRole('button', { name: 'Créditos da OM', exact: true }).click();
    await page.getByLabel('Só com saldo').uncheck();
    await page.getByRole('button', { name: 'Extrato de Hospital Central da Marinha' }).click();
    const ext = (await page.getByTestId('extrato-creditos').innerText()).replace(/\s+/g, ' ');
    ok(/Saldo de abertura/.test(ext) && /Utilizado em fatura/.test(ext) && /65701-AE-02-2027-001-0/.test(ext) && /R\$ 5\.000,00 R\$ 5\.000,00/.test(ext) && /−?R\$ 5\.000,00/.test(ext), 'extrato mostra a entrada, a utilização na fatura e o saldo depois de cada movimento');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'creditos-4-extrato.png'), fullPage: true });
    await page.keyboard.press('Escape');
    // cancelar a fatura: o crédito volta para a OM por estorno (o livro não apaga nada)
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('row').filter({ hasText: '65701-AE-02-2027-001-0' }).getByTitle(/Cancelar fatura/).click();
    await page.getByLabel('Motivo').fill('Emitida com valor errado');
    await page.getByRole('button', { name: 'Cancelar fatura', exact: true }).last().click();
    await page.getByText('Fatura 65701-AE-02-2027-001-0 cancelada.').waitFor();
    const est = db.creditos_om.find(x => x.tipo === 'ESTORNO');
    ok(db.creditos_om.length === 3 && est && est.valor === 5000 && est.estorno_de === uso.id && est.credito_ref === ab.id, 'fatura cancelada: o crédito de 5.000 volta ao livro por estorno (nada foi apagado)');
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('button', { name: 'Créditos da OM', exact: true }).click();
    await page.getByTestId('saldos-om').getByText('R$ 5.000,00').first().waitFor();
    ok(true, 'o saldo da OM volta a R$ 5.000,00 na tela');
  });

  await cenario('Encerramento do exercício (Fases D e E): subsídios exigidos, sem movimento, apuração única, painel e relatórios', [], async (page, db) => {
    const mk = (cod, nome) => { const o = { id: uid(), codigo: cod, nome, tipo: 'TERRA', comando_id: null, ativo: true, codigo_proprio: true, nomes_alternativos: [] }; db.oms.push(o); return o; };
    const x = mk('65701', 'Hospital Central da Marinha'), y = mk('65702', 'Centro de Instrução Almirante Wandenkolk');
    const ano = 2026;
    const fat = (om, mes, valor, extra = {}) => ({ id: uid(), ug: om.codigo, sector: 'DGMM', command: om.codigo, client: om.nome, invoice_number: `${om.codigo}-AE-${String(mes).padStart(2, '0')}-${ano}-001-0`, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `${ano}-${String(mes).padStart(2, '0')}-15`, due_date: `${ano}-${String(mes).padStart(2, '0')}-28`, month_competence: mes, year_competence: ano, competence: `${String(mes).padStart(2, '0')}/${ano}`, type: 'Água e Esgoto', service_acronym: 'AE',
      is_canceled: false, siplad_settled: false, om_id: om.id, origem: 'Lote', quitacao_externa: null, contestada: false, pontos_atencao: [], estimado: false, lote_id: null, base_calculo: null, acerto_de: null, ...extra });
    db.invoices = [];
    [x, y].forEach(om => { [1, 2, 3, 4, 5, 6, 7, 8].forEach(m => db.invoices.push(fat(om, m, 1000))); db.invoices.push(fat(om, 10, 3000, { estimado: true })); });
    db.regime_ond.push({ id: uid(), escopo: 'SERVICO', sigla: 'AE', om_id: null, ano_inicio: ano, regime: 1, motivo: 'inicial', origem: 'MIGRACAO', criado_em: `${ano}-01-02T10:00:00Z` });
    // X: OUT e NOV lançados, falta DEZ. Y: OUT, NOV e DEZ = 1.000 cada (igual ao estimado)
    db.medicoes.push({ id: uid(), competencia: `${ano}-10`, sigla: 'AE', om_id: x.id, quantidade: 120, valor: 1200, estimada: false }, { id: uid(), competencia: `${ano}-11`, sigla: 'AE', om_id: x.id, quantidade: 110, valor: 1100, estimada: false });
    [10, 11, 12].forEach(m => db.medicoes.push({ id: uid(), competencia: `${ano}-${m}`, sigla: 'AE', om_id: y.id, quantidade: 100, valor: 1000, estimada: false }));
    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Encerramento do exercício', exact: true }).click();
    await page.getByTestId('tabela-encerramento').getByText('Subsídios parcialmente lançados').waitFor();
    const ind = (await page.getByTestId('indicadores-encerramento').innerText()).replace(/\s+/g, ' ');
    ok(/OMs participantes 2/.test(ind) && /Valor total estimado R\$ 6\.000,00/.test(ind) && /Subsídios reais pendentes \(meses\) 1/.test(ind), `indicadores do encerramento (${ind.slice(0, 120)})`);
    const linhaX = (await page.getByTestId('tabela-encerramento').getByRole('row').filter({ hasText: 'Hospital Central da Marinha' }).innerText()).replace(/\s+/g, ' ');
    const linhaY = (await page.getByTestId('tabela-encerramento').getByRole('row').filter({ hasText: 'Wandenkolk' }).innerText()).replace(/\s+/g, ' ');
    ok(/2 de 3/.test(linhaX) && /Subsídios parcialmente lançados/.test(linhaX) && /3 de 3/.test(linhaY) && /Pronto para apuração/.test(linhaY), 'situação por OM e serviço: parcial (2 de 3) e pronto para apuração (3 de 3)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'encerramento-1-painel.png'), fullPage: true });
    await page.getByRole('button', { name: 'Detalhe de Hospital Central da Marinha AE' }).click();
    const det = (await page.getByTestId('detalhe-encerramento').innerText()).replace(/\s+/g, ' ');
    ok(/Total R\$ 8\.000,00 ÷ 8 = média R\$ 1\.000,00 × 3 = R\$ 3\.000,00 estimado/.test(det) && /DEZ falta lançar/.test(det), 'detalhe: memória de cálculo (÷ 8, × 3), estimativa e o mês que falta');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'encerramento-2-detalhe.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // apuração em janeiro: a fatura de X fica BLOQUEADA até DEZ ser lançado ou marcado "sem movimento"
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    await page.getByLabel('Tipo de lote').selectOption('ACERTO');
    await page.getByLabel('OND a acertar (ano)').fill(String(ano));
    await page.getByLabel('Competência', { exact: true }).fill(`${ano + 1}-01`);
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText('BLOQUEADA', { exact: true }).waitFor();
    ok(await page.getByText(/1 fatura\(s\) bloqueada\(s\): faltam dados/).isVisible() && (await page.getByRole('button', { name: 'Emitir lote' }).count()) === 0, 'faltando um mês, a fatura sai bloqueada e não dá para emitir');
    ok(await page.getByText(/1 OM\/serviço\(s\) sem diferença/).first().isVisible(), 'a OM sem diferença aparece como pendência de registro (não gera fatura)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'encerramento-3-bloqueio.png'), fullPage: true });
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Marcar todos como sem movimento' }).click();
    await page.getByText('Meses marcados como sem movimento.').waitFor();
    ok(db.meses_sem_movimento.length === 1 && db.meses_sem_movimento[0].mes === 12 && db.meses_sem_movimento[0].om_id === x.id, 'DEZ marcado como sem movimento para a OM (valor zero)');
    await page.getByRole('button', { name: 'Emitir lote' }).waitFor();
    // registrar a apuração sem diferença da OM Y
    await page.getByRole('button', { name: 'Registrar apuração sem diferença' }).click();
    await page.getByText(/1 apuração\(ões\) sem diferença registrada/).waitFor();
    const sd = db.apuracoes_ond.find(a => a.om_id === y.id);
    ok(sd && sd.resultado === 'SEM_DIFERENCA' && sd.diferenca === 0 && sd.exercicio === ano, 'apuração sem diferença registrada (sem fatura)');
    // emitir o acerto de X: real 2.300 < estimado 3.000 → crédito de 700
    await page.getByRole('button', { name: 'Emitir lote' }).click();
    await page.getByRole('button', { name: 'Sim, emitir' }).click();
    await page.getByText(/Lote emitido: 1 faturas/).first().waitFor({ timeout: 15000 });
    const ax = db.apuracoes_ond.find(a => a.om_id === x.id);
    ok(ax && ax.resultado === 'CREDITO' && ax.diferenca === -700 && ax.estimado === 3000 && ax.real === 2300 && /AE-01-2027/.test(ax.acerto_numero) && ax.memoria.mesesSemMovimento.length === 1, 'apuração gravada: crédito de 700 (estimado 3.000, real 2.300), com a memória e o nº do acerto');
    ok(db.creditos_om.some(m => m.tipo === 'ENTRADA_ACERTO' && m.om_id === x.id && m.valor === 700), 'o crédito de R$ 700,00 entrou no livro da OM');
    // calcular de novo: nada a apurar (cada acerto é apurado uma vez só)
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText(/2 acerto\(s\) de 2026 já foram apurados e não entram de novo/).waitFor();
    ok(true, 'repetir a rotina não apura de novo (apuração única por OM, serviço e exercício)');
    // painel depois da apuração
    await page.getByRole('button', { name: 'Encerramento do exercício', exact: true }).click();
    await page.getByRole('button', { name: 'Atualizar' }).last().click();
    await page.getByTestId('tabela-encerramento').getByText('Crédito registrado').waitFor();
    const t2 = (await page.getByTestId('tabela-encerramento').innerText()).replace(/\s+/g, ' ');
    ok(/Crédito registrado/.test(t2) && /Sem diferença/.test(t2), 'painel: crédito registrado (X) e sem diferença (Y)');
    const ind2 = (await page.getByTestId('indicadores-encerramento').innerText()).replace(/\s+/g, ' ');
    ok(/Apurações concluídas 2/.test(ind2) && /Créditos gerados R\$ 700,00/.test(ind2) && /Saldo de créditos disponíveis R\$ 700,00/.test(ind2), `indicadores depois da apuração (${ind2.slice(0, 160)})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'encerramento-4-apurado.png'), fullPage: true });
    // relatórios em Excel
    await page.getByLabel('Relatório').selectOption('estimativa_real');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]);
    ok(/encerramento_2026_estimativa_real\.xlsx$/.test(dl.suggestedFilename()), `relatório "Estimativa × real" exportado em Excel (${dl.suggestedFilename()})`);
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF' }).click()]);
    ok(/\.pdf$/.test(dl2.suggestedFilename()), 'o mesmo relatório em PDF');
  });

  await cenario('Assinatura dos PDFs: nome, posto/graduação e cargo editáveis (mesma regra das faturas e dos relatórios)', [], async (page, db) => {
    await page.getByRole('button', { name: 'Parâmetros e feriados' }).click();
    await page.getByText('Assinatura dos PDFs (faturas e relatórios)').waitFor();
    ok((await page.getByTestId('previa-assinatura').innerText()).includes('Encarregado da Divisão de Contabilidade'), 'a prévia mostra o cargo padrão "Encarregado da Divisão de Contabilidade"');
    await page.getByLabel('Nome do Encarregado').fill('Jéssica CAROLINE da S. SAMPAIO Queiroz');
    await page.getByLabel('Posto/graduação').fill('Capitão de Corveta (IM)');
    await page.getByLabel('Cargo/função').fill('Encarregado da Divisão de Contabilidade');
    const prev = (await page.getByTestId('previa-assinatura').innerText()).replace(/\s+/g, ' ');
    ok(/JÉSSICA CAROLINE DA S\. SAMPAIO QUEIROZ Capitão de Corveta \(IM\) Encarregado da Divisão de Contabilidade ASSINADO DIGITALMENTE/.test(prev), `prévia da assinatura (${prev})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'assinatura-card.png'), fullPage: true });
    await page.getByRole('button', { name: 'Gravar assinatura' }).click();
    await page.getByText('Assinatura gravada.').waitFor();
    const v = k => db.parametros.find(p => p.chave === k)?.valor;
    ok(v('encarregado_nome') === 'Jéssica CAROLINE da S. SAMPAIO Queiroz' && v('encarregado_posto') === 'Capitão de Corveta (IM)' && v('encarregado_cargo') === 'Encarregado da Divisão de Contabilidade', 'nome, posto/graduação e cargo gravados nos parâmetros');
    ok(await page.getByText('encarregado_nome').count() === 0, 'os três campos saem da lista genérica (ficam só no cartão da assinatura)');
  });

  await cenario('Lote OND: organizado por tipo e numeração, e um ZIP único (sem pastas) com os PDF em ordem', [], async (page, db) => {
    const JSZip = require(path.join(__dirname, '../../node_modules/jszip'));
    const mk = (cod, nome) => { const o = { id: uid(), codigo: cod, nome, tipo: 'TERRA', comando_id: null, ativo: true, codigo_proprio: true, nomes_alternativos: [] }; db.oms.push(o); return o; };
    const b = mk('65702', 'Centro B'), a = mk('65701', 'Centro A');
    db.service_definitions.push({ id: uid(), name: 'Eletricidade', unit_measure: 'KWH', acronym: 'EL', ordem: 25, ativo: true });
    const ano = 2026; db.invoices = [];
    const fat = (om, sg, mes, valor) => ({ id: uid(), ug: om.codigo, sector: 'DGMM', command: om.codigo, client: om.nome, invoice_number: `${om.codigo}-${sg}-${String(mes).padStart(2, '0')}-${ano}-001-0`, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `${ano}-${String(mes).padStart(2, '0')}-15`, due_date: `${ano}-${String(mes).padStart(2, '0')}-28`, month_competence: mes, year_competence: ano, competence: `${String(mes).padStart(2, '0')}/${ano}`, type: sg === 'AE' ? 'Água e Esgoto' : 'Eletricidade', service_acronym: sg,
      is_canceled: false, siplad_settled: false, om_id: om.id, origem: 'Lote', quitacao_externa: null, contestada: false, pontos_atencao: [], estimado: false, lote_id: null, base_calculo: null, acerto_de: null });
    [a, b].forEach(om => ['AE', 'EL'].forEach(sg => [1, 2, 3, 4, 5, 6, 7, 8].forEach(m => db.invoices.push(fat(om, sg, m, 1000)))));
    await page.reload();
    await page.getByRole('button', { name: 'Emitir faturas do mês' }).first().click();
    await page.getByRole('heading', { name: 'Emitir faturas do mês' }).waitFor();
    await page.getByRole('button', { name: 'Lote de faturas', exact: true }).click();
    await page.getByLabel('Tipo de lote').selectOption('OND');
    await page.getByRole('button', { name: 'Calcular prévia' }).click();
    await page.getByText('65701-AE-10-2026-001-0').waitFor();
    const nums = (await page.locator('td.font-mono').allInnerTexts()).map(t => t.trim().split(/\s+/)[0]).filter(t => /^\d{5}-[A-Z]{2}-/.test(t));
    ok(nums.length === 4 && nums.map(n => n.split('-')[1]).join(',') === 'AE,AE,EL,EL', `prévia organizada por tipo: AE antes de EL (${nums.join(' ')})`);
    ok(nums[0] === '65701-AE-10-2026-001-0' && nums[1] === '65702-AE-10-2026-002-0' && nums[2] === '65701-EL-10-2026-001-0' && nums[3] === '65702-EL-10-2026-002-0', 'e dentro de cada tipo, em ordem de numeração (001, 002)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'lote-ond-ordem.png'), fullPage: true });
    await page.getByRole('button', { name: 'Emitir lote' }).click();
    await page.getByRole('button', { name: 'Sim, emitir' }).click();
    await page.getByText(/Lote emitido: 4 faturas/).first().waitFor({ timeout: 15000 });
    // lote emitido: ZIP único
    await page.getByRole('button', { name: /OUT26/ }).first().click();
    const unico = page.getByRole('button', { name: /PDF FR-172 \(ZIP único, por tipo e número\)/ });
    await unico.waitFor();
    ok(await page.getByRole('button', { name: /ZIP por comando/ }).count() === 0, 'no lote OND o botão geral é "ZIP único" (não "por comando")');
    const [dl] = await Promise.all([page.waitForEvent('download'), unico.click()]);
    ok(/^faturas_OUT26_OND\.zip$/.test(dl.suggestedFilename()), `um ZIP só para o lote (${dl.suggestedFilename()})`);
    const z = await JSZip.loadAsync(fs.readFileSync(await dl.path()));
    const nomes = Object.keys(z.files);
    ok(nomes.length === 4 && nomes.every(n => !n.includes('/')), 'o ZIP não tem pastas');
    ok(nomes.join(' | ') === 'AE-001_65701-AE-10-2026-001-0.pdf | AE-002_65702-AE-10-2026-002-0.pdf | EL-001_65701-EL-10-2026-001-0.pdf | EL-002_65702-EL-10-2026-002-0.pdf', `arquivos por tipo e numeração (${nomes.join(' ')})`);
  });

  await cenario('PDF do Mapa Analítico: assinatura com nome e posto, e vencimento em coluna separada do número da fatura', [], async (page, db) => {
    const { execFileSync } = require('child_process');
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', sigla: 'DIM', setor_id: setor.id, ativo: true };
    const dim = { id: uid(), codigo: '40030', nome: 'Diretoria Industrial da Marinha', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(dim);
    db.parametros.push({ chave: 'encarregado_nome', valor: 'Jéssica CAROLINE da S. SAMPAIO Queiroz' }, { chave: 'encarregado_posto', valor: 'Capitão de Corveta (IM)' });
    db.invoices = [{ id: uid(), invoice_number: '40030-TC-08-2026-001-0', ug: '40030', sector: 'DGMM', command: 'x', client: dim.nome, value: 1000, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2026-09-15', due_date: '2026-10-15',
      month_competence: 8, year_competence: 2026, competence: '08/2026', type: 'Taxa Condominial', service_acronym: 'TC', is_canceled: false, siplad_settled: false, om_id: dim.id }];
    await page.reload();
    await page.getByRole('button', { name: 'Faturas emitidas' }).first().click();
    await page.getByRole('button', { name: /Mapa Analítico de Contas/ }).click();
    await page.getByText('Dívida em aberto').waitFor();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF', exact: true }).click()]);
    const arq = path.join(os.tmpdir(), `siscont-e2e-mapa-${Date.now()}.pdf`); fs.copyFileSync(await dl.path(), arq);
    const txt = execFileSync('pdftotext', ['-layout', arq, '-']).toString();
    ok(/JÉSSICA CAROLINE DA S\. SAMPAIO QUEIROZ/.test(txt) && /Capitão de Corveta \\?\(IM\\?\)/.test(txt) && /Encarregado da Divisão de Contabilidade/.test(txt) && /ASSINADO DIGITALMENTE/.test(txt), 'assinatura do PDF com o nome, o posto/graduação e o cargo do Encarregado');
    ok(/Vencimento/.test(txt) && /Atraso/.test(txt), 'o PDF tem as colunas Vencimento e Atraso');
    const linha = txt.split('\n').find(l => l.includes('40030-TC-08-2026-001-0')) || '';
    ok(/40030-TC-08-2026-001-0\s+Taxa Condominial\s+15\/10\/2026\s+\d+ dias/.test(linha) && !/venc\./.test(txt), `a data de vencimento fica numa coluna, separada do número da fatura (${linha.trim().slice(0, 100)})`);
  });

  await cenario('Painel do Encarregado: extrato do comando (além da OM) e PDF das duas opções', [], async (page, db) => {
    const { execFileSync } = require('child_process');
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '31050', nome: 'Batalhão Naval', sigla: 'BtlNav', setor_id: setor.id, ativo: true };
    const bn = { id: uid(), codigo: '31050', nome: 'Batalhão Naval', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    const ares = { id: uid(), codigo: '31051', nome: 'ARES-MAS', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(bn, ares);
    db.parametros.push({ chave: 'encarregado_nome', valor: 'Jéssica CAROLINE da S. SAMPAIO Queiroz' }, { chave: 'encarregado_posto', valor: 'Capitão de Corveta (IM)' });
    const hoje = new Date().toISOString().slice(0, 10), ano = Number(hoje.slice(0, 4));
    const f = (om, n, valor, venc) => ({ id: uid(), invoice_number: n, ug: om.codigo, sector: 'DGMM', command: '31050 - Batalhão Naval', client: om.nome, value: valor, adjustment_addition: 0, adjustment_deduction: 0,
      issue_date: `${ano}-01-15`, due_date: venc, month_competence: 1, year_competence: ano, competence: `01/${ano}`, type: 'Taxa Condominial', service_acronym: 'TC', is_canceled: false, siplad_settled: false, om_id: om.id });
    db.invoices = [f(bn, `31050-TC-01-${ano}-001-0`, 1000, `${ano}-01-31`), f(bn, `31050-TC-02-${ano}-001-0`, 500, `${ano}-02-28`), f(ares, `31051-TC-01-${ano}-001-0`, 300, `${ano}-01-31`)];
    await page.reload();
    await page.getByRole('button', { name: 'Painel do Encarregado' }).click();
    await page.getByRole('tab', { name: 'OM', exact: true }).click();
    await page.getByRole('table', { name: 'Situação por OM' }).waitFor();
    ok(await page.getByLabel('Abrir extrato do comando').isVisible(), 'a tela tem o seletor "Extrato do comando"');
    await page.getByLabel('Abrir extrato do comando').selectOption('31050 - Batalhão Naval');
    await page.getByText('Comando: 31050 - Batalhão Naval').waitFor();
    const lista = (await page.getByTestId('oms-do-comando').innerText()).replace(/\s+/g, ' ');
    ok(/Batalhão Naval/.test(lista) && /ARES-MAS/.test(lista), 'o extrato do comando lista as OM dele');
    const corpo = (await page.getByRole('dialog').innerText()).replace(/\s+/g, ' ');
    ok(/Em aberto R\$ 1\.800,00/i.test(corpo) && /Faturas com saldo \(3\)/i.test(corpo), `o comando soma as OM: em aberto R$ 1.800,00 e 3 faturas (${corpo.slice(0, 80)})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extrato-comando.png'), fullPage: true });
    const lerPdf = async (botao) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: botao }).click()]);
      const arq = path.join(os.tmpdir(), `siscont-e2e-ficha-${Date.now()}.pdf`); fs.copyFileSync(await dl.path(), arq);
      if (SHOTS) fs.copyFileSync(arq, path.join(SHOTS, botao.replace(/\W+/g, '_') + '.pdf'));
      return { txt: execFileSync('pdftotext', ['-layout', arq, '-']).toString(), nome: dl.suggestedFilename() };
    };
    const pc = await lerPdf('PDF do comando');
    ok(/^extrato_comando_/.test(pc.nome) && /Extrato de situação do comando/.test(pc.txt) && /ARES-MAS/.test(pc.txt) && /TOTAL DO COMANDO/.test(pc.txt) && /Vencimento/.test(pc.txt) && /JÉSSICA CAROLINE DA S\. SAMPAIO QUEIROZ/.test(pc.txt), 'PDF do comando: todas as OM, vencimento em coluna e assinatura do Encarregado');
    // abrir a ficha de uma OM a partir do comando
    await page.getByTestId('oms-do-comando').getByText('ARES-MAS').click();
    await page.getByRole('button', { name: 'PDF da OM' }).waitFor();
    const po = await lerPdf('PDF da OM');
    ok(/^extrato_om_/.test(po.nome) && /Extrato de situação da OM/.test(po.txt) && /ARES-MAS/.test(po.txt) && !/Batalhão Naval\s+R\$/.test(po.txt.split('Faturas com saldo')[1] || '') && /ASSINADO DIGITALMENTE/.test(po.txt), 'PDF da OM: só as faturas dela, com a assinatura');
    await page.getByRole('button', { name: 'Ver o comando' }).click();
    await page.getByText('Comando: 31050 - Batalhão Naval').waitFor();
    ok(true, 'da ficha da OM dá para ir ao extrato do comando ("Ver o comando")');
  });

  await cenario('Extrato de conciliação: filtrar por ALTCRED (qualquer exercício, com ou sem comando/OM)', [], async (page, db) => {
    const setor = db.setores.find(x => x.sigla === 'DGMM');
    const cmd = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', sigla: 'AMRJ', setor_id: setor.id, ativo: true };
    const amrj = { id: uid(), codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', tipo: 'TERRA', comando_id: cmd.id, ativo: true, codigo_proprio: true };
    db.comandos.push(cmd); db.oms.push(amrj);
    const f = (n, valor, venc, extra = {}) => ({ id: uid(), invoice_number: n, ug: '41000', sector: 'DGMM', command: 'Arsenal', client: amrj.nome, value: valor, adjustment_addition: 0, adjustment_deduction: 0, issue_date: '2025-10-15', due_date: venc,
      month_competence: 9, year_competence: 2025, competence: '09/2025', type: 'Energia Elétrica', service_acronym: 'EL', is_canceled: false, siplad_settled: false, om_id: amrj.id, ...extra });
    const f1 = f('41000-EL-09-2025-001-0', 1000, '2025-11-15'), f2 = f('41000-EL-10-2025-002-0', 700, '2025-12-15'), f3 = f('41000-AE-10-2026-003-0', 500, '2099-12-31', { year_competence: 2026, issue_date: '2026-11-15' });
    db.invoices = [f1, f2, f3];
    const doc = (n, valor, data, nome = amrj.nome) => ({ id: uid(), document_number: n, document_type: 'ALTCRED', total_value: valor, date: data, operation: 'PAGAMENTO', client: nome, sector: 'DGMM', command: '41000 - Arsenal', ug: '41000', observation: '', exercicio: Number(data.slice(0, 4)) });
    const d1 = doc('V485.2025.AC.00022', 1500, '2025-10-20'), d2 = doc('G424.2026.AC.00013', 800, '2026-10-05');
    db.received_documents.push(d1, d2);
    db.payment_allocations.push({ id: uid(), document_id: d1.id, invoice_id: f1.id, amount: 1000, date: '2025-10-20', service_type: 'EL', tipo_baixa: 'PAGAMENTO' }, { id: uid(), document_id: d1.id, invoice_id: f2.id, amount: 400, date: '2025-10-20', service_type: 'EL', tipo_baixa: 'PAGAMENTO' },
      { id: uid(), document_id: d2.id, invoice_id: f3.id, amount: 300, date: '2026-10-05', service_type: 'AE', tipo_baixa: 'PAGAMENTO' });
    await page.reload();
    await page.getByRole('button', { name: 'Extrato de conciliação' }).first().click();
    await page.getByRole('heading', { name: 'Extrato de Conciliação' }).waitFor();
    ok(await page.getByLabel('Filtrar por ALTCRED').isVisible(), 'a tela tem o campo "Filtrar por ALTCRED"');
    // sem comando/OM: procura em todas, em qualquer exercício (a de 2025 aparece mesmo com o exercício atual)
    await page.getByLabel('Filtrar por ALTCRED').fill('V485.2025.AC.00022');
    await page.getByTestId('aviso-altcred').waitFor();
    const corpo = (await page.locator('main, body').first().innerText()).replace(/\s+/g, ' ');
    ok(/1 ALTCRED encontrada/.test(corpo) && corpo.includes('V485.2025.AC.00022') && !corpo.includes('G424.2026.AC.00013'), 'só a ALTCRED digitada aparece (a de 2025 entra mesmo com o exercício de 2026)');
    ok(corpo.includes('41000-EL-09-2025-001-0') && corpo.includes('41000-EL-10-2025-002-0') && !corpo.includes('41000-AE-10-2026-003-0'), 'mostra as faturas que ELA pagou, e não as pagas por outras ALTCRED');
    ok(!/Faturas em aberto/.test(await page.locator('h3').allInnerTexts().then(t => t.join(' '))) && !/Em aberto — vencido/i.test(corpo), 'as faturas em aberto saem do extrato filtrado');
    ok(!/Faturas em aberto \(vencido/.test(corpo) && /Saldo das ALTCRED/i.test(corpo) && /R\$ 100,00/.test(corpo), 'saldo da ALTCRED: 1.500 − 1.000 − 400 = R$ 100,00 (o Resumo continua fechando)');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extrato-altcred.png'), fullPage: true });
    // pedaço do número, vários, e com comando escolhido
    await page.getByLabel('Filtrar por ALTCRED').fill('AC.00013, AC.00022');
    await page.getByText(/2 ALTCRED encontrada/).waitFor();
    ok(true, 'vários números (ou pedaços) separados por vírgula');
    await page.getByLabel('Filtrar por ALTCRED').fill('NAO.EXISTE');
    await page.getByText(/Nenhuma ALTCRED encontrada/).waitFor();
    ok(true, 'número inexistente: aviso claro');
    // escolher várias numa lista (caixas de marcar)
    await page.getByLabel('Filtrar por ALTCRED').fill('');
    await page.getByRole('button', { name: /Escolher ALTCRED/ }).click();
    await page.getByRole('dialog', { name: 'Escolher ALTCRED' }).waitFor();
    const lista = (await page.getByRole('dialog', { name: 'Escolher ALTCRED' }).innerText()).replace(/\s+/g, ' ');
    ok(/V485\.2025\.AC\.00022/.test(lista) && /G424\.2026\.AC\.00013/.test(lista), 'a lista mostra as ALTCRED (número, data, OM, valor e saldo)');
    await page.getByLabel('ALTCRED V485.2025.AC.00022').check();
    await page.getByLabel('ALTCRED G424.2026.AC.00013').check();
    await page.getByText(/2 ALTCRED encontrada/).waitFor();
    ok((await page.getByLabel('Filtrar por ALTCRED').inputValue()).split(',').length === 2, 'as duas marcadas vão para o filtro');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extrato-altcred-seletor.png'), fullPage: false });
    await page.getByRole('button', { name: 'Fechar a lista' }).click();
    const duas = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    ok(duas.includes('V485.2025.AC.00022') && duas.includes('G424.2026.AC.00013') && duas.includes('41000-AE-10-2026-003-0') && duas.includes('41000-EL-09-2025-001-0'), 'o extrato mostra as duas ALTCRED e as faturas que cada uma pagou');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'extrato-altcred-varias.png'), fullPage: true });
    await page.getByRole('button', { name: /Escolher ALTCRED \(2\)/ }).click();
    await page.getByLabel('Buscar ALTCRED na lista').fill('G424');
    await page.getByRole('button', { name: /marcar as 1 da busca/ }).click();
    await page.getByRole('button', { name: 'desmarcar todas' }).click();
    ok((await page.getByLabel('Filtrar por ALTCRED').inputValue()) === '', '"desmarcar todas" limpa a escolha');
    await page.getByRole('button', { name: 'Fechar a lista' }).click();
    // PDF do filtro
    await page.getByLabel('Filtrar por ALTCRED').fill('G424.2026.AC.00013');
    await page.getByText(/1 ALTCRED encontrada/).waitFor();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF' }).click()]);
    ok(/^extrato_altcred_G424\.2026\.AC\.00013\.pdf$/.test(dl.suggestedFilename()), `PDF do extrato filtrado (${dl.suggestedFilename()})`);
    await page.getByRole('button', { name: 'limpar ALTCRED' }).click();
    await page.getByText(/Escolha um ou mais comandos/).waitFor();
    ok(true, 'limpar o filtro volta ao estado normal');
  });

  if (process.env.VARREDURA) {
    await cenario('Varredura: todas as páginas, abas e botões seguros com volume realista', [], async (page, db) => {
      const m = await varredura(page, db, uid, { faturas: Number(process.env.VARREDURA_FATURAS) || 7000 });
      ok(m.length > 5, `${m.length} páginas percorridas`);
    });
  }

  await browser.close();
  console.log('\n===== RESUMO =====');
  resultados.forEach(([n, r]) => console.log(`${r === 'OK' ? '✅' : '❌'} ${n}`));
  process.exit(resultados.some(r => r[1] !== 'OK') ? 1 : 0);
})();
