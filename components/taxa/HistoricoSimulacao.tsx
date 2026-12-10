import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Download, Undo2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { ConfirmModal } from '../ui/Modal';
import { Aviso, brl, entrada } from '../faturamento/comum';
import { Parametro } from '../../types';
import { CenarioSimulacao, DadosProposta, desfazerAplicacao, guardarOriginal } from '../../services/taxaCondominialService';
import { simularTaxa } from '../../utils/simulacaoTaxa';
import { notify } from '../../utils/notify';
import { baixarRelatorio } from '../../utils/pdfRelatorio';
import { hojeISO } from '../../utils/datas';

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`);
const cor = (d: number) => (d > 0.004 ? 'text-red-700' : d < -0.004 ? 'text-emerald-700' : 'text-slate-500');
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const ATUAL = 'ATUAL';
/** valor atual do ano anterior: o consolidado de cada rubrica (depois dos descontos) e, por OM, a taxa mensal que ela paga (publicada nos Preços) */
const ANT = 'ANT_ANO_ANTERIOR';

/** Histórico das simulações: o original da proposta, cada cenário (simulado ou aplicado, por quem e quando) e comparativo livre entre dois deles. */
export const HistoricoSimulacao: React.FC<{
  ano: number; dados: DadosProposta; parametros: Parametro[]; cenarios: CenarioSimulacao[]; anterior: Map<string, number>; podeEditar: boolean; usuario: string;
  recarregar?: () => void; recarregarCenarios: () => Promise<unknown>;
}> = ({ ano, dados, parametros, cenarios, anterior, podeEditar, usuario, recarregar, recarregarCenarios }) => {
  const original = cenarios.find(c => c.tipo === 'ORIGINAL');
  const ordem = useMemo(() => [...cenarios].sort((a, b) => (a.tipo === 'ORIGINAL' ? -1 : b.tipo === 'ORIGINAL' ? 1 : a.criadoEm.localeCompare(b.criadoEm))), [cenarios]);
  const [ladoA, setLadoA] = useState('');
  const [ladoB, setLadoB] = useState(ATUAL);
  const [ladoAManual, setLadoAManual] = useState(false);
  const [soDiferem, setSoDiferem] = useState(true);
  const [desfazer, setDesfazer] = useState<CenarioSimulacao | null>(null);
  const [guardando, setGuardando] = useState(false);
  // o lado A acompanha o original (quando existe) até a pessoa escolher outro; os lados nunca apontam para um cenário excluído
  useEffect(() => { setLadoA(a => (ladoAManual && (a === ATUAL || a === ANT || cenarios.some(c => c.id === a)) ? a : original?.id || ATUAL)); setLadoB(b => (b === ATUAL || b === ANT || cenarios.some(c => c.id === b) ? b : ATUAL)); }, [cenarios, original?.id, ladoAManual]);

  const fonte = (id: string) => {
    if (id === ANT) return { nome: `Valor atual ${ano - 1} (consolidado)`, valores: {} as Record<number, number>, lotacoes: {} as Record<string, number>, ant: true };
    const c = cenarios.find(x => x.id === id);
    return { nome: id === ATUAL || !c ? 'Proposta atual (lançada hoje)' : c.nome, valores: id === ATUAL ? {} : c?.valores || {}, lotacoes: id === ATUAL ? {} : c?.lotacoes || {}, ant: false };
  };
  const A = fonte(ladoA || ATUAL), B = fonte(ladoB || ATUAL);
  const rubricas = useMemo(() => dados.rubricas.filter(r => r.destino === 'TC' || r.destino === 'OG'), [dados]);
  const valor = (f: typeof A, r: { numero: number; valorPrevisto: number; gastoAnterior?: number | null }) => (f.ant ? r.gastoAnterior ?? 0 : r.numero in f.valores ? Number(f.valores[r.numero]) : r.valorPrevisto);
  const linhasRub = rubricas.map(r => { const a = valor(A, r), b = valor(B, r); return { r, a, b, dif: r2(b - a), pct: a ? Math.round(((b - a) / a) * 10000) / 100 : null }; })
    .filter(l => !soDiferem || Math.abs(l.dif) >= 0.005);
  const totA = r2(rubricas.reduce((s, r) => s + valor(A, r), 0)), totB = r2(rubricas.reduce((s, r) => s + valor(B, r), 0));
  // por OM: valor de cada lado. "Valor atual do ano anterior" = a taxa mensal que a OM paga (publicada); quem não tem (ex.: OM emissora) fica sem valor.
  const resA = useMemo(() => simularTaxa(dados, ano, parametros, A.valores, A.lotacoes).resultado, [dados, ano, parametros, ladoA, cenarios]);
  const resB = useMemo(() => simularTaxa(dados, ano, parametros, B.valores, B.lotacoes).resultado, [dados, ano, parametros, ladoB, cenarios]);
  const mapA = new Map(resA.oms.map(o => [o.omId, o.mensal])), mapB = new Map(resB.oms.map(o => [o.omId, o.mensal]));
  const valOM = (f: typeof A, m: Map<string, number>, id: string): number | null => (f.ant ? anterior.get(id) ?? null : m.get(id) ?? 0);
  const linhasOM = resB.oms.map(o => {
    const a = valOM(A, mapA, o.omId), b = valOM(B, mapB, o.omId); const dif = a === null || b === null ? null : r2(b - a);
    return { nome: o.nome, a, b, dif, pct: a && dif !== null ? Math.round((dif / a) * 10000) / 100 : null };
  });
  const somaA = r2(linhasOM.reduce((s, l) => s + (l.a ?? 0), 0)), somaB = r2(linhasOM.reduce((s, l) => s + (l.b ?? 0), 0)), somaDif = r2(linhasOM.reduce((s, l) => s + (l.dif ?? 0), 0));

  const guardar = async () => {
    if (original && !window.confirm('Já existe um original guardado. Substituir pela situação atual da proposta?')) return;
    setGuardando(true);
    try { await guardarOriginal(ano, dados, usuario); notify.success('Situação atual guardada como original.'); await recarregarCenarios(); } catch (e) { notify.fail('Erro', e); } finally { setGuardando(false); }
  };
  const executarDesfazer = async () => {
    const c = desfazer; if (!c) return;
    try { const r = await desfazerAplicacao(ano, dados, c); notify.success(`Aplicação de "${c.nome}" desfeita: ${r.rubricas} rubrica(s) e ${r.lotacoes} lotação(ões) voltaram ao que eram.`); await recarregarCenarios(); recarregar?.(); } catch (e) { notify.fail('Erro ao desfazer', e); }
  };
  const exportarPdf = () => baixarRelatorio({
    titulo: `Comparativo da taxa condominial ${ano}`, arquivo: `comparativo_taxa_condominial_${ano}.pdf`, orientacao: 'l',
    linhas: [`${A.nome} × ${B.nome} · gerado em ${hojeISO().split('-').reverse().join('/')}.`, 'Documento de estudo: compara a taxa mensal das OM e o valor das rubricas entre duas situações da proposta.'],
    cartoes: [['Rubricas (A)', brl(totA)], ['Rubricas (B)', brl(totB)], ['Taxa mensal das OM (A)', brl(somaA)], ['Taxa mensal das OM (B)', brl(somaB)]],
    tabelas: [
      { titulo: `Taxa mensal de cada OM — A: ${A.nome} · B: ${B.nome}`, head: ['OM', 'A', 'B', 'Diferença', '%'], body: linhasOM.map(l => [l.nome, l.a === null ? '-' : fmt(l.a), l.b === null ? '-' : fmt(l.b), l.dif === null ? '-' : fmt(l.dif), pct(l.pct)]), total: ['Total', fmt(somaA), fmt(somaB), fmt(somaDif), ''], direita: [1, 2, 3, 4], fonte: 8, inteira: true },
      { titulo: soDiferem ? 'Rubricas que diferem' : 'Rubricas', head: ['Nº', 'Despesa', 'A', 'B', 'Diferença', '%'], body: linhasRub.map(l => [l.r.numero, l.r.descricao, fmt(l.a), fmt(l.b), fmt(l.dif), pct(l.pct)]), direita: [2, 3, 4, 5], larguras: [12, 120, 36, 36, 36, 24], compacta: true, inteira: true },
    ],
  });

  const opcoes = <>
    <option value={ATUAL}>Proposta atual (lançada hoje)</option>
    <option value={ANT}>Valor atual {ano - 1} (consolidado)</option>
    {ordem.map(c => <option key={c.id} value={c.id}>{c.tipo === 'ORIGINAL' ? c.nome : `Cenário: ${c.nome}`}{c.aplicadoEm ? ' (aplicado)' : ''}</option>)}
  </>;

  return (
    <div className="space-y-4 border-t border-slate-200 pt-4" data-testid="historico-simulacao">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-bold text-slate-800">Histórico e comparativo</h3>
        <div className="flex-1" />
        {podeEditar && <Button size="sm" variant="secondary" onClick={guardar} isLoading={guardando}><Camera size={14} className="mr-1" />Guardar situação atual como original</Button>}
      </div>
      {!original && <Aviso tom="slate">Ainda não há original guardado. Ele é guardado sozinho na primeira vez que um cenário for aplicado; se preferir, guarde agora a situação atual da proposta.</Aviso>}

      <div className="overflow-x-auto border border-slate-200 rounded-lg">
        <table className="w-full text-xs"><thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-2 py-1">Registro</th><th className="text-left px-2">Situação</th><th className="text-left px-2">Criado</th><th className="text-right px-2">Mudanças</th><th className="px-2" /></tr></thead>
          <tbody>{ordem.map(c => (
            <tr key={c.id} className="border-t">
              <td className="px-2 py-1 font-medium">{c.tipo === 'ORIGINAL' ? c.nome : `Cenário: ${c.nome}`}</td>
              <td className="px-2">{c.tipo === 'ORIGINAL' ? 'Foto da proposta' : c.aplicadoEm ? <span className="text-emerald-700 font-semibold">Aplicado em {quando(c.aplicadoEm)}{c.aplicadoPor ? ` por ${c.aplicadoPor}` : ''}</span> : <span className="text-amber-700">Simulado, não aplicado</span>}</td>
              <td className="px-2 text-slate-500">{quando(c.criadoEm)}{c.criadoPor ? ` · ${c.criadoPor}` : ''}</td>
              <td className="px-2 text-right text-slate-500">{c.tipo === 'ORIGINAL' ? `${Object.keys(c.valores).length} rubricas` : `${Object.keys(c.valores).length} rubrica(s), ${Object.keys(c.lotacoes).length} lotação(ões)`}</td>
              <td className="px-2 text-right">{podeEditar && c.tipo === 'CENARIO' && c.aplicadoEm && c.antesValores && <Button size="sm" variant="ghost" onClick={() => setDesfazer(c)} disabled={dados.proposta.status !== 'PROPOSTA'} title={dados.proposta.status !== 'PROPOSTA' ? 'Reabra a proposta para desfazer' : 'Volta a proposta ao que era antes desta aplicação'}><Undo2 size={14} className="mr-1" />Desfazer aplicação</Button>}</td>
            </tr>
          ))}
          {!ordem.length && <tr><td colSpan={5} className="px-2 py-3 text-center text-slate-400">Nenhum cenário salvo neste exercício.</td></tr>}</tbody></table>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-600">Comparar
          <select className={`${entrada} ml-2`} value={ladoA} onChange={e => { setLadoAManual(true); setLadoA(e.target.value); }} aria-label="Comparativo, lado A">{opcoes}</select>
        </label>
        <label className="text-xs text-slate-600">com
          <select className={`${entrada} ml-2`} value={ladoB} onChange={e => setLadoB(e.target.value)} aria-label="Comparativo, lado B">{opcoes}</select>
        </label>
        <label className="text-xs text-slate-600 flex items-center gap-1"><input type="checkbox" checked={soDiferem} onChange={e => setSoDiferem(e.target.checked)} />só as rubricas que diferem</label>
        <div className="flex-1" />
        <Button size="sm" variant="secondary" onClick={exportarPdf}><Download size={14} className="mr-1" />PDF do comparativo</Button>
      </div>

      <div className="grid gap-4">
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <div className="px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 border-b">Rubricas: A × B</div>
          <table className="w-full text-[11px] sm:text-xs" data-testid="comparativo-rubricas"><thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-1 sm:px-2 py-1">Nº</th><th className="text-left px-1 sm:px-2">Despesa</th><th className="text-right px-1 sm:px-2">A</th><th className="text-right px-1 sm:px-2">B</th><th className="text-right px-1 sm:px-2">Diferença</th><th className="text-right px-1 sm:px-2">%</th></tr></thead>
            <tbody>{linhasRub.map(l => (
              <tr key={l.r.numero} className="border-t"><td className="px-1 sm:px-2 py-1 text-slate-500">{l.r.numero}</td><td className="px-1 sm:px-2">{l.r.descricao}</td><td className="px-1 sm:px-2 text-right whitespace-nowrap">{fmt(l.a)}</td><td className="px-1 sm:px-2 text-right whitespace-nowrap">{fmt(l.b)}</td><td className={`px-1 sm:px-2 text-right whitespace-nowrap ${cor(l.dif)}`}>{fmt(l.dif)}</td><td className={`px-1 sm:px-2 text-right ${cor(l.dif)}`}>{pct(l.pct)}</td></tr>
            ))}
            {!linhasRub.length && <tr><td colSpan={6} className="px-1 sm:px-2 py-3 text-center text-slate-400">Nenhuma rubrica diferente entre os dois lados.</td></tr>}</tbody>
            <tfoot className="bg-slate-100 font-bold"><tr><td colSpan={2} className="px-1 sm:px-2 py-1">Total das rubricas da taxa</td><td className="px-1 sm:px-2 text-right">{fmt(totA)}</td><td className="px-1 sm:px-2 text-right">{fmt(totB)}</td><td className={`px-1 sm:px-2 text-right ${cor(totB - totA)}`}>{fmt(r2(totB - totA))}</td><td /></tr></tfoot></table>
        </div>
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <div className="px-3 py-2 text-xs font-bold text-slate-600 bg-slate-50 border-b">Taxa mensal de cada OM: A × B</div>
          <table className="w-full text-[11px] sm:text-xs" data-testid="comparativo-om"><thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-1 sm:px-2 py-1">OM</th><th className="text-right px-1 sm:px-2">A</th><th className="text-right px-1 sm:px-2">B</th><th className="text-right px-1 sm:px-2">Diferença</th><th className="text-right px-1 sm:px-2">%</th></tr></thead>
            <tbody>{linhasOM.map(l => (
              <tr key={l.nome} className="border-t"><td className="px-1 sm:px-2 py-1">{l.nome}</td><td className="px-1 sm:px-2 text-right whitespace-nowrap">{l.a === null ? '—' : fmt(l.a)}</td><td className="px-1 sm:px-2 text-right whitespace-nowrap">{l.b === null ? '—' : fmt(l.b)}</td><td className={`px-1 sm:px-2 text-right whitespace-nowrap ${cor(l.dif ?? 0)}`}>{l.dif === null ? '—' : fmt(l.dif)}</td><td className={`px-1 sm:px-2 text-right ${cor(l.dif ?? 0)}`}>{pct(l.pct)}</td></tr>
            ))}</tbody>
            {!!linhasOM.length && <tfoot className="bg-slate-100 font-bold"><tr><td className="px-1 sm:px-2 py-1">Total</td><td className="px-1 sm:px-2 text-right">{fmt(somaA)}</td><td className="px-1 sm:px-2 text-right">{fmt(somaB)}</td><td className={`px-1 sm:px-2 text-right ${cor(somaDif)}`}>{fmt(somaDif)}</td><td /></tr></tfoot>}</table>
        </div>
      </div>

      <ConfirmModal isOpen={!!desfazer} onClose={() => setDesfazer(null)} onConfirm={executarDesfazer}
        title={`Desfazer a aplicação de "${desfazer?.nome || ''}"`}
        message={`Devolve à proposta de ${ano} o valor de ${Object.keys(desfazer?.antesValores || {}).length} rubrica(s)${Object.keys(desfazer?.antesLotacoes || {}).length ? ` e a lotação de ${Object.keys(desfazer?.antesLotacoes || {}).length} OM` : ''} ao que eram antes de aplicar o cenário. Alterações feitas à mão nessas rubricas depois da aplicação serão perdidas.`} />
    </div>
  );
};
