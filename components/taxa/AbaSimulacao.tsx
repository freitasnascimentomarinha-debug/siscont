import React, { useEffect, useMemo, useState } from 'react';
import { Download, RotateCcw, Save, Trash2 } from 'lucide-react';
// @ts-ignore - pacote xlsx sem tipos completos no build
import * as XLSX from 'xlsx';
import { Button } from '../ui/Button';
import { Aviso, brl, entrada } from '../faturamento/comum';
import { Parametro } from '../../types';
import { ConfirmModal } from '../ui/Modal';
import { HistoricoSimulacao } from './HistoricoSimulacao';
import { CenarioSimulacao, DadosProposta, aplicarCenario, carregarProposta, excluirCenario, listarCenarios, salvarCenario } from '../../services/taxaCondominialService';
import { notify } from '../../utils/notify';
import { baixarRelatorio } from '../../utils/pdfRelatorio';
import { hojeISO } from '../../utils/datas';
import { calcularTaxaAno } from '../../utils/taxaConsolidada';

const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`);
const num = (s: string) => { const t = s.replace(/[^\d,.-]/g, ''); const v = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(v) ? v : 0; };
const fmt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cor = (d: number) => (d > 0.004 ? 'text-red-700' : d < -0.004 ? 'text-emerald-700' : 'text-slate-500');

/**
 * Simulação da taxa condominial: muda valores das rubricas e a lotação das OM só na memória desta tela e mostra como a taxa
 * de cada OM ficaria. Nada é gravado (não altera a proposta, não aprova e não publica); sair da tela ou "Recarregar" descarta tudo.
 */
export const AbaSimulacao: React.FC<{ ano: number; dados: DadosProposta; parametros: Parametro[]; anterior: Map<string, number>; podeEditar?: boolean; usuario?: string; recarregar?: () => void }> = ({ ano, dados, parametros, anterior, podeEditar = false, usuario = '', recarregar }) => {
  const [valores, setValores] = useState<Record<number, number>>({});
  const [lots, setLots] = useState<Record<string, number>>({});
  const [reajuste, setReajuste] = useState('0');
  // cenários salvos (guardam só o que foi mudado; não alteram a proposta)
  const [cenarios, setCenarios] = useState<CenarioSimulacao[]>([]);
  const [cenarioId, setCenarioId] = useState('');
  const [nome, setNome] = useState('');
  const [comparar, setComparar] = useState('');
  const [aplicando, setAplicando] = useState(false);
  const [confirmaAplicar, setConfirmaAplicar] = useState(false);
  // OM sem taxa publicada no ano anterior (a emissora, que não entra nos Preços): usa o valor calculado pela proposta do ano anterior
  const [calcAnt, setCalcAnt] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    let vivo = true;
    carregarProposta(ano - 1).then(d => (d.rubricas.length && d.lotacoes.length ? new Map(calcularTaxaAno(d, ano - 1, parametros as any).resultado.oms.map(o => [o.omId, o.mensal] as [string, number])) : new Map<string, number>()))
      .catch(() => new Map<string, number>()).then(m => { if (vivo) setCalcAnt(m); });
    return () => { vivo = false; };
  }, [ano, parametros]);
  const anteriorCompleto = useMemo(() => new Map<string, number>([...calcAnt, ...anterior]), [calcAnt, anterior]);
  const recarregarCenarios = () => listarCenarios(ano).then(setCenarios).catch(e => notify.fail('Erro ao carregar cenários', e));
  useEffect(() => { setCenarioId(''); setComparar(''); setNome(''); recarregarCenarios(); }, [ano]);
  const rubricas = useMemo(() => dados.rubricas.filter(r => r.destino === 'TC' || r.destino === 'OG'), [dados]);
  const nomeOM = useMemo(() => new Map(dados.oms.map(o => [o.id, o.nome])), [dados]);

  const base = useMemo(() => calcularTaxaAno(dados, ano, parametros as any), [dados, ano, parametros]);
  const sim = useMemo(() => calcularTaxaAno({
    ...dados,
    rubricas: dados.rubricas.map(r => (r.numero in valores ? { ...r, valorPrevisto: valores[r.numero] } : r)),
    lotacoes: dados.lotacoes.map(l => (l.omId in lots ? { ...l, lotacao: lots[l.omId] } : l)),
  }, ano, parametros as any), [dados, ano, parametros, valores, lots]);

  const simDe = (v: Record<number, number>, l: Record<string, number>) => calcularTaxaAno({
    ...dados,
    rubricas: dados.rubricas.map(r => (r.numero in v ? { ...r, valorPrevisto: v[r.numero] } : r)),
    lotacoes: dados.lotacoes.map(x => (x.omId in l ? { ...x, lotacao: l[x.omId] } : x)),
  }, ano, parametros as any).resultado;
  const outro = cenarios.find(c => c.id === comparar);
  const outroPorOM = useMemo(() => new Map(outro ? simDe(outro.valores, outro.lotacoes).oms.map(o => [o.omId, o.mensal]) : []), [outro, dados, ano, parametros]);
  const abrir = (id: string) => {
    setCenarioId(id); const c = soCenarios.find(x => x.id === id);
    if (!c) { setNome(''); return; }
    setValores({ ...c.valores }); setLots({ ...c.lotacoes }); setReajuste(c.reajuste || '0'); setNome(c.nome);
  };
  const gravar = async (novo: boolean) => {
    if (!nome.trim()) { notify.error('Dê um nome ao cenário.'); return; }
    try {
      await salvarCenario({ ano, nome, valores, lotacoes: lots, reajuste }, usuario, novo ? undefined : cenarioId || undefined);
      notify.success(`Cenário "${nome.trim()}" salvo. A proposta não foi alterada.`);
      await recarregarCenarios();
      if (novo || !cenarioId) { const l = await listarCenarios(ano); setCenarios(l); const c = l.filter(x => x.nome === nome.trim()).pop(); if (c) setCenarioId(c.id); }
    } catch (e) { notify.fail('Erro', e); }
  };
  const apagar = async () => {
    const c = cenarios.find(x => x.id === cenarioId); if (!c || !window.confirm(`Excluir o cenário "${c.nome}"? A proposta não é afetada.`)) return;
    try { await excluirCenario(c.id); setCenarioId(''); setNome(''); notify.success('Cenário excluído.'); await recarregarCenarios(); } catch (e) { notify.fail('Erro', e); }
  };

  const soCenarios = cenarios.filter(c => c.tipo === 'CENARIO');
  const cenario = soCenarios.find(c => c.id === cenarioId);
  const igualAoSalvo = !!cenario && JSON.stringify(Object.entries(valores).sort()) === JSON.stringify(Object.entries(cenario.valores).sort()) && JSON.stringify(Object.entries(lots).sort()) === JSON.stringify(Object.entries(cenario.lotacoes).sort());
  const status = dados.proposta.status;
  const efeito = cenario ? {
    rub: dados.rubricas.filter(r => r.numero in cenario.valores && Math.abs(cenario.valores[r.numero] - r.valorPrevisto) >= 0.005),
    lot: dados.lotacoes.filter(l => l.omId in cenario.lotacoes && Math.round(cenario.lotacoes[l.omId]) !== l.lotacao),
  } : { rub: [], lot: [] };
  const aplicar = async () => {
    if (!cenario) return;
    setAplicando(true);
    try {
      const r = await aplicarCenario(ano, dados, cenario, usuario, cenarios.some(c => c.tipo === 'ORIGINAL'));
      notify.success(`Cenário "${cenario.nome}" aplicado na proposta de ${ano}: ${r.rubricas} rubrica(s) e ${r.lotacoes} lotação(ões) alteradas. Revise e aprove a proposta quando decidir.`);
      limpar(); setCenarioId(''); setNome(''); await recarregarCenarios(); recarregar?.();
    } catch (e) { notify.fail('Erro ao aplicar o cenário', e); } finally { setAplicando(false); setConfirmaAplicar(false); }
  };
  const mudou = Object.keys(valores).length > 0 || Object.keys(lots).length > 0;
  const limpar = () => { setValores({}); setLots({}); setReajuste('0'); setSel(new Set()); };
  // rubricas marcadas: o percentual vale só para elas (cada aplicação substitui o reajuste anterior da rubrica, não soma)
  const [sel, setSel] = useState<Set<number>>(new Set());
  useEffect(() => { setSel(new Set()); }, [ano]);
  const responsaveis = useMemo(() => [...new Set(rubricas.map(r => (r.responsavel || '').trim()).filter(Boolean))].sort(), [rubricas]);
  const alternar = (n: number) => setSel(x => { const y = new Set(x); if (y.has(n)) y.delete(n); else y.add(n); return y; });
  const marcar = (acao: string) => {
    if (!acao) return;
    const por = (f: (r: typeof rubricas[number]) => boolean) => setSel(new Set(rubricas.filter(f).map(r => r.numero)));
    if (acao === 'todas') por(() => true);
    else if (acao === 'nenhuma') setSel(new Set());
    else if (acao === 'valor') por(r => r.valorPrevisto > 0);
    else if (acao === 'inverter') por(r => !sel.has(r.numero));
    else if (acao.startsWith('dest:')) por(r => r.destino === acao.slice(5));
    else if (acao.startsWith('resp:')) por(r => (r.responsavel || '').trim() === acao.slice(5));
  };
  // o percentual incide sobre o VALOR ATUAL de 2026 (o consolidado, depois dos descontos): é a base de comparação do ano seguinte.
  // O valor real proposto pelos donos das rubricas (2027) fica como está na proposta e não entra na conta.
  const aplicarReajuste = () => {
    if (!sel.size) { notify.error('Marque ao menos uma rubrica na tabela para aplicar o percentual.'); return; }
    const p = num(reajuste);
    const semBase = rubricas.filter(r => sel.has(r.numero) && !(r.gastoAnterior && r.gastoAnterior > 0));
    setValores(v => {
      const novo = { ...v };
      rubricas.forEach(r => {
        if (!sel.has(r.numero)) return;
        if (p === 0) delete novo[r.numero];
        else if (r.gastoAnterior && r.gastoAnterior > 0) novo[r.numero] = r2(r.gastoAnterior * (1 + p / 100));
      });
      return novo;
    });
    if (p !== 0 && semBase.length) notify.error(`${semBase.length} rubrica(s) marcada(s) sem valor atual de ${ano - 1} (${semBase.map(r => r.numero).join(', ')}): ficaram como estão na proposta.`);
  };
  const setValor = (numero: number, atual: number, texto: string) => setValores(v => {
    const novo = num(texto); const { [numero]: _, ...resto } = v;
    return Math.abs(novo - atual) < 0.005 ? resto : { ...resto, [numero]: novo };
  });
  const setLot = (omId: string, atual: number, texto: string) => setLots(v => {
    const novo = Math.max(0, Math.round(num(texto))); const { [omId]: _, ...resto } = v;
    return novo === atual ? resto : { ...resto, [omId]: novo };
  });

  // A comparação é com o que cada OM PAGA HOJE (a taxa mensal publicada nos Preços de ano-1, depois dos descontos) × a taxa simulada.
  // O proposto do ano (donos das rubricas) é só referência: vale nas rubricas que não foram ajustadas.
  const propostoOM = new Map(base.resultado.oms.map(o => [o.omId, o.mensal]));
  const linhas = sim.resultado.oms.map(o => {
    const pago = anteriorCompleto.get(o.omId) ?? null; const calculado = pago !== null && !anterior.has(o.omId); const prop = propostoOM.get(o.omId) ?? 0;
    return { o, antes: pago, calculado, prop, dif: pago === null ? null : r2(o.mensal - pago), difPct: pago ? Math.round(((o.mensal - pago) / pago) * 10000) / 100 : null };
  });
  const tot = (f: (l: typeof linhas[number]) => number) => r2(linhas.reduce((s, l) => s + f(l), 0));
  const totRubAtual = r2(rubricas.reduce((s, r) => s + r.valorPrevisto, 0));
  const totRubAnt = r2(rubricas.reduce((s, r) => s + (r.gastoAnterior ?? 0), 0));
  const totRubSim = r2(rubricas.reduce((s, r) => s + (valores[r.numero] ?? r.valorPrevisto), 0));
  const lotTerra = dados.lotacoes.filter(l => dados.oms.find(o => o.id === l.omId)?.tipo === 'TERRA' || base.resultado.oms.some(o => o.omId === l.omId));

  const exportar = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      [`SIMULAÇÃO DA TAXA CONDOMINIAL ${ano} (não aprovada, não publicada)`],
      ['OM', `PAGA EM ${ano - 1} (mensal)`, 'MENSAL SIMULADA', 'DIFERENÇA', '%', `MENSAL PROPOSTO ${ano}`],
      ...linhas.map(l => [l.o.nome + (l.calculado ? ` (* ${ano - 1} calculado, sem taxa publicada)` : ''), l.antes ?? '', l.o.mensal, l.dif ?? '', l.difPct ?? '', l.prop]),
      ['TOTAL', tot(l => l.antes ?? 0), tot(l => l.o.mensal), tot(l => l.dif ?? 0), '', tot(l => l.prop)],
    ]), 'SIMULACAO');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Nº', 'DESPESA', `PROPOSTO ${ano}`, `ATUAL ${ano - 1}`, 'VALOR SIMULADO'],
      ...rubricas.map(r => [r.numero, r.descricao, r.valorPrevisto, r.gastoAnterior ?? '', valores[r.numero] ?? r.valorPrevisto]),
    ]), 'RUBRICAS');
    XLSX.writeFile(wb, `simulacao_taxa_condominial_${ano}.xlsx`);
  };

  const exportarPdf = () => {
    const nomeCen = cenarios.find(c => c.id === cenarioId)?.nome;
    const alteradas = rubricas.filter(r => r.numero in valores);
    const lotAlt = lotTerra.filter(l => l.omId in lots);
    baixarRelatorio({
      titulo: `Simulação da taxa condominial ${ano}`, arquivo: `simulacao_taxa_condominial_${ano}.pdf`, orientacao: 'p',
      linhas: [`Simulação${nomeCen ? ` "${nomeCen}"` : ''} · gerado em ${hojeISO().split('-').reverse().join('/')}. Documento de estudo: não é a proposta aprovada nem a tabela publicada.`,
        'Valores simulados só para comparação; a proposta, as faturas e os Preços do exercício não foram alterados.'],
      cartoes: [['Rubricas da taxa (proposto ' + ano + ')', brl(totRubAtual)], ['Rubricas da taxa (simulado)', brl(totRubSim)], [`Taxa mensal paga em ${ano - 1}`, brl(tot(l => l.antes ?? 0))], ['Taxa mensal das OM (simulada)', brl(tot(l => l.o.mensal))]],
      tabelas: [
        { titulo: 'Taxa mensal de cada OM', head: ['OM', `Paga em ${ano - 1}`, 'Simulada', 'Diferença', '%', `Proposto ${ano}`, ...(outro ? [outro.nome] : [])],
          body: linhas.map(l => [l.o.nome, l.antes === null ? '-' : fmt(l.antes) + (l.calculado ? ' *' : ''), fmt(l.o.mensal), l.dif === null ? '-' : fmt(l.dif), pct(l.difPct), fmt(l.prop), ...(outro ? [fmt(outroPorOM.get(l.o.omId) ?? 0)] : [])]),
          total: ['Total', fmt(tot(l => l.antes ?? 0)), fmt(tot(l => l.o.mensal)), fmt(tot(l => l.dif ?? 0)), '', fmt(tot(l => l.prop)), ...(outro ? [fmt(r2([...outroPorOM.values()].reduce((a, b) => a + b, 0)))] : [])],
          direita: [1, 2, 3, 4, 5, ...(outro ? [6] : [])], compacta: true, inteira: true },
        { titulo: `Rubricas da simulação (todas; as ajustadas estão em destaque) — ajustadas: ${alteradas.length} de ${rubricas.length}`, head: ['Nº', 'Despesa', `Proposto ${ano}`, `Atual ${ano - 1}`, 'Simulado', `× ${ano - 1}`, 'Situação'],
          body: rubricas.map(r => { const aj = r.numero in valores; const sim = aj ? valores[r.numero] : r.valorPrevisto;
            return [r.numero, r.descricao, fmt(r.valorPrevisto), r.gastoAnterior ? fmt(r.gastoAnterior) : '-', fmt(sim), r.gastoAnterior ? pct(Math.round(((sim - r.gastoAnterior) / r.gastoAnterior) * 10000) / 100) : '-', aj ? 'AJUSTADO' : `proposto ${ano}`]; }),
          destaque: rubricas.map((r, k) => (r.numero in valores ? k : -1)).filter(k => k >= 0),
          total: ['', 'Total das rubricas da taxa', fmt(totRubAtual), fmt(totRubAnt), fmt(totRubSim), totRubAnt ? pct(Math.round(((totRubSim - totRubAnt) / totRubAnt) * 10000) / 100) : '-', ''],
          direita: [2, 3, 4, 5], larguras: [10, 105, 32, 32, 32, 20, 30], compacta: true, inteira: true },
        ...(lotAlt.length ? [{ titulo: 'Lotação alterada na simulação', head: ['OM', 'Lotação real', 'Simulada'], body: lotAlt.map(l => [nomeOM.get(l.omId) || l.omId, l.lotacao, lots[l.omId]]), direita: [1, 2], inteira: true }] : []),
      ],
    });
  };

  return (
    <div className="space-y-4">
      <Aviso tom="amber"><b>Simulação — nada é gravado.</b> O percentual de reajuste incide sobre o valor "Atual {ano - 1}" de cada rubrica (consolidado, depois dos descontos); as rubricas que você não ajustar ficam no "Proposto {ano}" (valor dos responsáveis). A tabela por OM compara o que cada OM paga em {ano - 1} com a taxa simulada. Mude valores ou a lotação das OM para ver como a taxa fica. A proposta de {ano} (valores, status, aprovação, publicação e faturas) não é alterada; ao sair da tela ou recarregar, a simulação some.</Aviso>

      <div className="flex flex-wrap items-end gap-2 p-3 rounded-lg border border-slate-200 bg-white" data-testid="cenarios">
        <label className="text-xs text-slate-600">Cenário
          <select className={`${entrada} ml-2`} value={cenarioId} onChange={e => abrir(e.target.value)} aria-label="Cenário salvo">
            <option value="">(simulação nova)</option>
            {soCenarios.map(c => <option key={c.id} value={c.id}>{c.nome}{c.aplicadoEm ? ' (aplicado)' : ''}</option>)}
          </select>
        </label>
        {podeEditar && <>
          <input className={`${entrada} w-48`} placeholder="Nome do cenário" value={nome} onChange={e => setNome(e.target.value)} aria-label="Nome do cenário" />
          <Button size="sm" onClick={() => gravar(!cenarioId)}><Save size={14} className="mr-1" />{cenarioId ? 'Atualizar cenário' : 'Salvar cenário'}</Button>
          {cenarioId && <Button size="sm" variant="secondary" onClick={() => gravar(true)}>Salvar como novo</Button>}
          {cenarioId && <Button size="sm" variant="primary" onClick={() => setConfirmaAplicar(true)} disabled={!igualAoSalvo || status !== 'PROPOSTA' || !(efeito.rub.length || efeito.lot.length)} isLoading={aplicando} title={status !== 'PROPOSTA' ? 'A proposta já está aprovada/divulgada: reabra para aplicar' : !igualAoSalvo ? 'Atualize o cenário com as mudanças da tela antes de aplicar' : !(efeito.rub.length || efeito.lot.length) ? 'O cenário não muda nada em relação à proposta' : 'Grava este cenário na proposta'}>Aplicar na proposta</Button>}
          {cenarioId && <Button size="sm" variant="ghost" onClick={apagar}><Trash2 size={14} className="mr-1" />Excluir</Button>}
        </>}
        <label className="text-xs text-slate-600 ml-auto">Comparar com
          <select className={`${entrada} ml-2`} value={comparar} onChange={e => setComparar(e.target.value)} aria-label="Comparar com o cenário">
            <option value="">(nenhum)</option>
            {cenarios.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-600">Marcar rubricas
          <select className={`${entrada} ml-2`} value="" onChange={e => marcar(e.target.value)} aria-label="Marcar rubricas">
            <option value="">escolha…</option>
            <option value="todas">Todas</option><option value="valor">Só as com valor maior que zero</option>
            <option value="dest:TC">Só rubricas (TC)</option><option value="dest:OG">Só outros gastos (OG)</option>
            {responsaveis.map(x => <option key={x} value={`resp:${x}`}>Responsável: {x}</option>)}
            <option value="inverter">Inverter a marcação</option><option value="nenhuma">Desmarcar todas</option>
          </select>
        </label>
        <label className="text-xs text-slate-600">Reajuste sobre o valor atual de {ano - 1} (%)
          <input className={`${entrada} w-24 ml-2 text-right`} inputMode="decimal" value={reajuste} onChange={e => setReajuste(e.target.value)} aria-label="Reajuste percentual das rubricas" />
        </label>
        <Button size="sm" variant="secondary" onClick={aplicarReajuste}>Aplicar nas marcadas ({sel.size})</Button>
        <Button size="sm" variant="ghost" onClick={limpar} disabled={!mudou}><RotateCcw size={14} className="mr-1" />Voltar ao proposto</Button>
        <div className="flex-1" />
        <Button size="sm" variant="secondary" onClick={exportarPdf}><Download size={14} className="mr-1" />Exportar PDF</Button>
        <Button size="sm" variant="secondary" onClick={exportar}><Download size={14} className="mr-1" />Exportar Excel</Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 rounded-lg border border-slate-200 bg-slate-50"><div className="text-xs text-slate-500">Rubricas da taxa (atual {ano - 1})</div><div className="font-bold">{brl(totRubAnt)}</div></div>
        <div className="p-3 rounded-lg border border-slate-200 bg-slate-50"><div className="text-xs text-slate-500">Rubricas da taxa (proposto {ano})</div><div className="font-bold">{brl(totRubAtual)}</div></div>
        <div className="p-3 rounded-lg border border-slate-200 bg-slate-50"><div className="text-xs text-slate-500">Rubricas da taxa (simulado)</div><div className="font-bold">{brl(totRubSim)} <span className={`text-xs ${cor(totRubSim - totRubAnt)}`}>{totRubSim !== totRubAnt ? `(${totRubSim > totRubAnt ? '+' : ''}${fmt(totRubSim - totRubAnt)} s/ ${ano - 1})` : ''}</span></div></div>
        <div className="p-3 rounded-lg border border-slate-200 bg-slate-50"><div className="text-xs text-slate-500">Taxa mensal total das OM (simulada)</div><div className="font-bold">{brl(tot(l => l.o.mensal))} <span className={`text-xs ${cor(tot(l => l.dif ?? 0))}`}>{Math.abs(tot(l => l.dif ?? 0)) >= 0.005 ? `(${tot(l => l.dif ?? 0) > 0 ? '+' : ''}${fmt(tot(l => l.dif ?? 0))} s/ pago em ${ano - 1})` : ''}</span></div></div>
      </div>

      <div className="grid gap-4">
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <div className="px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 border-b">1. Rubricas — digite o valor a simular</div>
          <table className="w-full text-[11px] sm:text-xs"><thead className="bg-slate-50 text-slate-600"><tr><th className="px-1 sm:px-2 py-1"><input type="checkbox" checked={sel.size > 0 && sel.size === rubricas.length} onChange={e => marcar(e.target.checked ? 'todas' : 'nenhuma')} aria-label="Marcar todas as rubricas" /></th><th className="text-left px-1 sm:px-2 py-1">Nº</th><th className="text-left px-1 sm:px-2">Despesa</th><th className="hidden sm:table-cell text-right px-1 sm:px-2" title={`Valor ${ano} proposto pelos responsáveis das rubricas (o que está na proposta)`}>Proposto {ano}</th><th className="text-right px-1 sm:px-2" title={`Valor atual de ${ano - 1}: consolidado, depois dos descontos`}>Atual {ano - 1}</th><th className="text-right px-1 sm:px-2">Simulado</th><th className="text-right px-1 sm:px-2" title={`Simulado sobre o valor atual de ${ano - 1}`}>× {ano - 1}</th><th className="hidden sm:table-cell text-right px-1 sm:px-2" title={`Simulado sobre o proposto ${ano}`}>× proposto</th></tr></thead>
            <tbody>{rubricas.map(r => {
              const v = valores[r.numero]; const mudada = v !== undefined;
              return (
                <tr key={r.numero} className={`border-t ${mudada ? 'bg-amber-50' : ''}`}>
                  <td className="px-1 sm:px-2 py-1"><input type="checkbox" checked={sel.has(r.numero)} onChange={() => alternar(r.numero)} aria-label={`Marcar a rubrica ${r.numero}`} /></td>
                  <td className="px-1 sm:px-2 py-1 text-slate-500">{r.numero}</td><td className="px-1 sm:px-2">{r.descricao}<div className="sm:hidden text-[10px] text-slate-500">Proposto {ano}: {fmt(r.valorPrevisto)}</div></td>
                  <td className="hidden sm:table-cell px-1 sm:px-2 text-right whitespace-nowrap">{fmt(r.valorPrevisto)}</td>
                  <td className="px-1 sm:px-2 text-right whitespace-nowrap text-slate-600">{r.gastoAnterior ? fmt(r.gastoAnterior) : '—'}</td>
                  <td className="px-1"><input className={`${entrada} w-24 sm:w-28 text-xs text-right`} inputMode="decimal" key={`${r.numero}-${mudada ? v : 'x'}`} defaultValue={fmt(v ?? r.valorPrevisto)} onBlur={e => setValor(r.numero, r.valorPrevisto, e.target.value)} aria-label={`Valor simulado da rubrica ${r.numero}`} /></td>
                  <td className="px-1 sm:px-2 text-right whitespace-nowrap">{(r.gastoAnterior ? pct(Math.round((((v ?? r.valorPrevisto) - r.gastoAnterior) / r.gastoAnterior) * 10000) / 100) : '—')}</td>
                  <td className={`hidden sm:table-cell px-1 sm:px-2 text-right whitespace-nowrap ${mudada && r.valorPrevisto ? cor(v - r.valorPrevisto) : 'text-slate-300'}`}>{mudada && r.valorPrevisto ? pct(Math.round(((v - r.valorPrevisto) / r.valorPrevisto) * 10000) / 100) : '—'}</td>
                </tr>
              );
            })}</tbody></table>
        </div>

        <div className="space-y-4">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <div className="px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 border-b">2. Como fica a taxa mensal de cada OM</div>
            <table className="w-full text-[11px] sm:text-xs"><thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-1 sm:px-2 py-1">OM</th><th className="text-right px-1 sm:px-2" title={`Taxa mensal que a OM paga hoje: a publicada nos Preços de ${ano - 1}, depois dos descontos`}>Paga em {ano - 1}</th><th className="text-right px-1 sm:px-2" title="Taxa mensal com os valores da simulação (rubricas ajustadas) e o proposto nas demais">Simulada</th><th className="text-right px-1 sm:px-2" title={`Simulada menos o que a OM paga em ${ano - 1}`}>Diferença</th><th className="text-right px-1 sm:px-2" title={`Simulada sobre o que a OM paga em ${ano - 1}`}>%</th><th className="hidden sm:table-cell text-right px-1 sm:px-2" title={`Taxa mensal com todos os valores propostos para ${ano} (referência)`}>Proposto {ano}</th>{outro && <th className="text-right px-1 sm:px-2" title="Taxa mensal no cenário escolhido para comparar">{outro.nome}</th>}</tr></thead>
              <tbody>{linhas.map(l => (
                <tr key={l.o.omId} className="border-t"><td className="px-1 sm:px-2 py-1">{l.o.nome}</td>
                  <td className="px-1 sm:px-2 text-right whitespace-nowrap">{l.antes === null ? '—' : fmt(l.antes)}{l.calculado && <span title={`OM sem taxa publicada em ${ano - 1} (emissora): valor calculado pela proposta de ${ano - 1}`}> *</span>}</td><td className="px-1 sm:px-2 text-right whitespace-nowrap font-semibold">{fmt(l.o.mensal)}</td>
                  <td className={`px-1 sm:px-2 text-right whitespace-nowrap ${cor(l.dif ?? 0)}`}>{l.dif === null ? '—' : fmt(l.dif)}</td><td className={`px-1 sm:px-2 text-right ${cor(l.dif ?? 0)}`}>{pct(l.difPct)}</td>
                  <td className="hidden sm:table-cell px-1 sm:px-2 text-right whitespace-nowrap text-slate-500">{fmt(l.prop)}</td></tr>
              ))}
              {!linhas.length && <tr><td colSpan={6} className="px-1 sm:px-2 py-3 text-center text-slate-400">Sem OM com lotação neste exercício.</td></tr>}
              </tbody>
              {!!linhas.length && <tfoot className="bg-slate-100 font-bold"><tr><td className="px-1 sm:px-2 py-1">Total</td><td className="px-1 sm:px-2 text-right">{fmt(tot(l => l.antes ?? 0))}</td><td className="px-1 sm:px-2 text-right">{fmt(tot(l => l.o.mensal))}</td><td className={`px-1 sm:px-2 text-right ${cor(tot(l => l.dif ?? 0))}`}>{fmt(tot(l => l.dif ?? 0))}</td><td /><td className="hidden sm:table-cell px-1 sm:px-2 text-right">{fmt(tot(l => l.prop))}</td>{outro && <td className="px-1 sm:px-2 text-right">{fmt(r2([...outroPorOM.values()].reduce((a, b) => a + b, 0)))}</td>}</tr></tfoot>}
            </table>
            {linhas.some(l => l.calculado) && <div className="px-3 py-1.5 text-[11px] text-slate-500 border-t">* OM sem taxa publicada em {ano - 1} (a emissora não entra nos Preços): valor calculado pela proposta de {ano - 1}.</div>}
          </div>

          <details className="border border-slate-200 rounded-lg">
            <summary className="px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 cursor-pointer">3. Lotação das OM (opcional) — simule mais ou menos militares</summary>
            <table className="w-full text-[11px] sm:text-xs"><thead className="text-slate-600"><tr><th className="text-left px-2 py-1">OM</th><th className="text-right px-2">Lotação real</th><th className="text-right px-2">Simulada</th></tr></thead>
              <tbody>{lotTerra.map(l => (
                <tr key={l.omId} className={`border-t ${l.omId in lots ? 'bg-amber-50' : ''}`}><td className="px-2 py-1">{nomeOM.get(l.omId) || l.omId}</td><td className="px-2 text-right">{l.lotacao}</td>
                  <td className="px-1"><input className={`${entrada} w-20 text-xs text-right`} inputMode="numeric" key={`${l.omId}-${lots[l.omId] ?? 'x'}`} defaultValue={lots[l.omId] ?? l.lotacao} onBlur={e => setLot(l.omId, l.lotacao, e.target.value)} aria-label={`Lotação simulada de ${nomeOM.get(l.omId) || l.omId}`} /></td></tr>
              ))}</tbody></table>
          </details>
        </div>
      </div>
      <HistoricoSimulacao ano={ano} dados={dados} parametros={parametros} cenarios={cenarios} anterior={anteriorCompleto} podeEditar={podeEditar} usuario={usuario} recarregar={recarregar} recarregarCenarios={recarregarCenarios} />

      <ConfirmModal isOpen={confirmaAplicar} onClose={() => setConfirmaAplicar(false)} onConfirm={aplicar}
        title={`Aplicar o cenário "${cenario?.nome || ''}" na proposta de ${ano}`}
        message={`Vai gravar na proposta de ${ano} o valor de ${efeito.rub.length} rubrica(s)${efeito.lot.length ? ` e a lotação de ${efeito.lot.length} OM` : ''}, substituindo os valores atuais (as rubricas hoje pela soma dos subsídios passam a valor digitado). A proposta continua em elaboração: nada é aprovado nem publicado. Para desfazer, volte os valores à mão ou aplique outro cenário.`} />
    </div>
  );
};
