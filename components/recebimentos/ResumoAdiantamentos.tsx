import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileSpreadsheet, Undo2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { DevolucaoAdiantamento, Invoice, PaymentAllocation, ReceivedDocument } from '../../types';
import { LinhaAdiantamento, listaAdiantamentos, resumoPorCliente } from '../../utils/adiantamentos';
import { diasParado } from '../../utils/devolucaoAdiantamento';
import { hojeISO } from '../../utils/datas';
import { cancelarDevolucao, marcarDevolvida, solicitarDevolucao } from '../../services/devolucaoService';
import { notify } from '../../utils/notify';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const brl = (n: number) => `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const br = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const ROTULO_STATUS = { SOLICITADA: 'Solicitada', DEVOLVIDA: 'Devolvida', CANCELADA: 'Cancelada' } as const;
const COR_STATUS = { SOLICITADA: 'bg-amber-100 text-amber-800', DEVOLVIDA: 'bg-emerald-100 text-emerald-800', CANCELADA: 'bg-slate-100 text-slate-500' } as const;

/**
 * Resumo de adiantamentos por cliente (saldo disponível, dias sem movimento) e faturas que usaram cada adiantamento.
 * A sobra só é devolvida à OM se ela solicitar: a devolução passa por Solicitada → Devolvida e o saldo só diminui quando Devolvida.
 */
export const ResumoAdiantamentos: React.FC<{
  documentos: ReceivedDocument[]; baixas: PaymentAllocation[]; faturas: Invoice[];
  devolucoes?: DevolucaoAdiantamento[]; podeEditar?: boolean; usuario?: string; onAlterado?: () => void | Promise<void>;
}> = ({ documentos, baixas, faturas, devolucoes = [], podeEditar = false, usuario = '', onAlterado }) => {
  const hoje = hojeISO();
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [alvo, setAlvo] = useState<LinhaAdiantamento | null>(null);        // solicitar devolução deste adiantamento
  const [dados, setDados] = useState({ valor: '', solicitadaEm: hoje, documento: '', autorizadaPor: '' });
  const [gravando, setGravando] = useState(false);
  const [baixando, setBaixando] = useState<{ dev: DevolucaoAdiantamento; data: string } | null>(null);
  const alternar = (k: string) => setAbertos(prev => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const linhas = useMemo(() => listaAdiantamentos(documentos, baixas, faturas, devolucoes), [documentos, baixas, faturas, devolucoes]);
  // sem busca nem filtro próprios: segue os filtros da página (os documentos já chegam filtrados)
  const grupos = useMemo(() => resumoPorCliente(linhas), [linhas]);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const tot = grupos.reduce((t, g) => ({ enviado: r2(t.enviado + g.enviado), utilizado: r2(t.utilizado + g.utilizado), devolvido: r2(t.devolvido + g.devolvido), pendente: r2(t.pendente + g.pendente), saldo: r2(t.saldo + g.saldo) }), { enviado: 0, utilizado: 0, devolvido: 0, pendente: 0, saldo: 0 });
  const negativos = linhas.filter(l => l.saldo < -0.005);
  const diasDoGrupo = (ls: LinhaAdiantamento[]) => { const com = ls.filter(l => l.saldo > 0.005); return com.length ? Math.min(...com.map(l => diasParado(l.ultimaMov, hoje))) : null; };

  const exportar = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Data de situação', 'Comando', 'Cliente', 'Nº ALTCRED', 'Origem', 'Valor ALTCRED', 'Enviado p/ adiantamento', 'Valor utilizado', 'Devolvido à OM', 'Devolução solicitada (pendente)', 'Saldo', 'Dias sem movimento'],
      ...linhas.map(l => [br(l.data), l.comando, l.cliente, l.numero, l.origem === 'SOBRA' ? 'Sobra de pagamento' : 'Adiantamento', l.valorAltcred, l.enviado, l.utilizado, l.devolvido, l.pendente, l.saldo, l.saldo > 0.005 ? diasParado(l.ultimaMov, hoje) : '']),
    ]), 'ADIANTAMENTOS');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Comando', 'Cliente', 'Enviado', 'Utilizado', 'Devolvido', 'Devolução pendente', 'Saldo disponível', 'Dias sem movimento'],
      ...resumoPorCliente(linhas).map(g => [g.comando, g.cliente, g.enviado, g.utilizado, g.devolvido, g.pendente, g.saldo, diasDoGrupo(g.linhas) ?? '']),
      [], ['Data', 'Comando', 'Cliente', 'ALTCRED', 'Fatura', 'Valor', 'Tipo'],
      ...linhas.flatMap(l => l.usos.map(u => [br(u.data), l.comando, l.cliente, l.numero, u.fatura, u.valor, u.tipo || ''])),
    ]), 'RESUMO ADIANTAMENTO');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['ALTCRED', 'Cliente', 'Valor', 'Solicitada em', 'Documento/ofício', 'Autorizada por', 'Status', 'Devolvida em'],
      ...linhas.flatMap(l => l.devolucoes.map(d => [l.numero, l.cliente, d.valor, br(d.solicitadaEm), d.documento || '', d.autorizadaPor || '', ROTULO_STATUS[d.status], br(d.devolvidaEm)])),
    ]), 'DEVOLUÇÕES');
    XLSX.writeFile(wb, `adiantamentos_${hoje}.xlsx`);
  };

  const abrirSolicitacao = (l: LinhaAdiantamento) => { setAlvo(l); setDados({ valor: String(r2(l.saldo - l.pendente)).replace('.', ','), solicitadaEm: hoje, documento: '', autorizadaPor: '' }); };
  const gravarSolicitacao = async () => {
    if (!alvo) return;
    setGravando(true);
    try {
      await solicitarDevolucao(alvo.docId, { valor: Number(dados.valor.replace(/\./g, '').replace(',', '.')), solicitadaEm: dados.solicitadaEm, documento: dados.documento, autorizadaPor: dados.autorizadaPor }, usuario);
      notify.success('Devolução solicitada. O saldo só diminui quando ela for marcada como devolvida.');
      setAlvo(null); await onAlterado?.();
    } catch (e) { notify.fail('Não foi possível registrar a devolução', e); } finally { setGravando(false); }
  };
  const confirmarDevolvida = async () => {
    if (!baixando) return;
    setGravando(true);
    try { await marcarDevolvida(baixando.dev, baixando.data); notify.success('Devolução registrada: o saldo do adiantamento diminuiu.'); setBaixando(null); await onAlterado?.(); }
    catch (e) { notify.fail('Não foi possível marcar como devolvida', e); } finally { setGravando(false); }
  };
  const cancelar = async (d: DevolucaoAdiantamento) => {
    try { await cancelarDevolucao(d); notify.success('Solicitação de devolução cancelada.'); await onAlterado?.(); } catch (e) { notify.fail('Não foi possível cancelar', e); }
  };

  return (
    <section className="bg-white rounded-lg border border-slate-200 overflow-hidden" data-testid="resumo-adiantamentos">
      <div className="p-4 border-b border-slate-200 flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h3 className="font-bold text-slate-800">Sobras de adiantamento por cliente</h3>
          <p className="text-xs text-slate-500">ALTCRED encaminhadas para adiantamento (inteiras ou a sobra de um pagamento), quanto já foi usado, devolvido à OM e o saldo disponível, com os dias sem movimento. A devolução só acontece se a OM solicitar. Segue os filtros da página. Clique no cliente para ver as ALTCRED e as faturas.</p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <Button size="sm" variant="secondary" onClick={exportar} disabled={!linhas.length}><FileSpreadsheet size={14} className="mr-1" /> Excel</Button>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-slate-200 border-b border-slate-200 text-center">
        {([['Enviado para adiantamento', tot.enviado], ['Utilizado em faturas', tot.utilizado], ['Devolvido à OM', tot.devolvido], ['Devolução solicitada', tot.pendente], ['Saldo disponível', tot.saldo]] as [string, number][]).map(([r, v]) => (
          <div key={r} className="p-3"><div className="text-[11px] uppercase text-slate-500 font-semibold">{r}</div><div className="text-lg font-bold tabular-nums text-slate-900 whitespace-nowrap">{brl(v)}</div></div>
        ))}
      </div>
      {negativos.length > 0 && (
        <p className="px-4 py-2 text-sm text-red-700 bg-red-50 border-b border-red-100">
          {negativos.length} adiantamento(s) usado(s) além do valor enviado: {negativos.map(n => n.numero).join(', ')}. Veja em Pontos de Atenção.
        </p>
      )}
      <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500 sticky top-0 z-10">
            <tr><th className="px-3 py-2 text-left w-8"></th><th className="px-3 py-2 text-left">Comando</th><th className="px-3 py-2 text-left">Cliente / ALTCRED</th><th className="px-3 py-2 text-right">Enviado</th><th className="px-3 py-2 text-right">Utilizado</th><th className="px-3 py-2 text-right">Devolvido</th><th className="px-3 py-2 text-right">Saldo</th><th className="px-3 py-2 text-right">Sem movimento</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {grupos.map(g => {
              const kg = `${g.comando}|${g.cliente}`;
              const ag = abertos.has(kg);
              const dias = diasDoGrupo(g.linhas);
              return (
                <React.Fragment key={kg}>
                  <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => alternar(kg)}>
                    <td className="px-3 py-2 text-slate-400">{ag ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</td>
                    <td className="px-3 py-2 text-xs font-semibold text-slate-600">{g.comando}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">{g.cliente} <span className="text-xs text-slate-500">({g.linhas.length})</span>
                      {g.pendente > 0.005 && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">devolução solicitada {brl(g.pendente)}</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{brl(g.enviado)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{brl(g.utilizado)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{g.devolvido > 0.005 ? brl(g.devolvido) : ''}</td>
                    <td className={`px-3 py-2 text-right tabular-nums font-bold ${g.saldo > 0.005 ? 'text-emerald-700' : g.saldo < -0.005 ? 'text-red-600' : 'text-slate-400'}`}>{brl(g.saldo)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums text-xs ${dias !== null && dias > 90 ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>{dias === null ? '' : `${dias} dia(s)`}</td>
                  </tr>
                  {ag && g.linhas.map(l => {
                    const ka = `alt|${l.docId}`;
                    const aa = abertos.has(ka);
                    return (
                      <React.Fragment key={ka}>
                        <tr className="bg-slate-50/70 hover:bg-slate-100 cursor-pointer" onClick={() => alternar(ka)}>
                          <td></td>
                          <td className="px-3 py-1.5 text-xs text-slate-500">{br(l.data)}</td>
                          <td className="px-3 py-1.5 pl-6">
                            <span className="font-mono text-xs">{l.numero}</span>
                            <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded ${l.origem === 'SOBRA' ? 'bg-yellow-100 text-yellow-800' : 'bg-blue-100 text-blue-800'}`}>{l.origem === 'SOBRA' ? `sobra de pagamento (ALTCRED ${brl(l.valorAltcred)})` : 'adiantamento'}</span>
                            <span className="ml-2 text-xs text-primary-700">{aa ? 'ocultar detalhes' : `${l.usos.length} fatura(s)${l.devolucoes.length ? ` · ${l.devolucoes.length} devolução(ões)` : ''}`}</span>
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-xs">{brl(l.enviado)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-xs">{brl(l.utilizado)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-xs">{l.devolvido > 0.005 ? brl(l.devolvido) : ''}</td>
                          <td className={`px-3 py-1.5 text-right tabular-nums text-xs font-semibold ${l.saldo < -0.005 ? 'text-red-600' : ''}`}>{brl(l.saldo)}</td>
                          <td className="px-3 py-1.5 text-right text-xs">
                            {podeEditar && l.saldo - l.pendente > 0.005 && (
                              <button type="button" onClick={e => { e.stopPropagation(); abrirSolicitacao(l); }} className="inline-flex items-center gap-1 text-primary-700 font-semibold hover:underline" aria-label={`Registrar devolução solicitada pela OM da ${l.numero}`}><Undo2 size={12} />Devolução</button>
                            )}
                          </td>
                        </tr>
                        {aa && (l.usos.length ? l.usos.map(u => (
                          <tr key={u.baixaId} className="text-xs text-slate-600">
                            <td></td><td className="px-3 py-1">{br(u.data)}</td>
                            <td className="px-3 py-1 pl-12"><span className="font-mono">{u.fatura}</span> <span className="text-slate-400">{u.cliente}{u.tipo ? ` · ${u.tipo}` : ''}</span></td>
                            <td></td><td className="px-3 py-1 text-right tabular-nums">{brl(u.valor)}</td><td colSpan={3}></td>
                          </tr>
                        )) : <tr className="text-xs text-slate-400"><td></td><td></td><td className="px-3 py-1 pl-12 italic" colSpan={6}>Nenhuma fatura usou este adiantamento ainda.</td></tr>)}
                        {aa && l.devolucoes.map(d => (
                          <tr key={d.id} className="text-xs text-slate-600 bg-amber-50/40" data-testid="linha-devolucao">
                            <td></td><td className="px-3 py-1">{br(d.solicitadaEm)}</td>
                            <td className="px-3 py-1 pl-12">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${COR_STATUS[d.status]}`}>{ROTULO_STATUS[d.status]}</span>
                              <span className="ml-2">Devolução à OM · {d.documento || 'sem documento'} · autorizada por {d.autorizadaPor || '—'}{d.devolvidaEm ? ` · devolvida em ${br(d.devolvidaEm)}` : ''}</span>
                            </td>
                            <td></td><td></td><td className="px-3 py-1 text-right tabular-nums">{d.status === 'DEVOLVIDA' ? brl(d.valor) : <span className="text-slate-400">{brl(d.valor)}</span>}</td>
                            <td></td>
                            <td className="px-3 py-1 text-right whitespace-nowrap">
                              {podeEditar && d.status === 'SOLICITADA' && (<>
                                <button type="button" className="text-emerald-700 font-semibold hover:underline mr-2" onClick={() => setBaixando({ dev: d, data: hoje })}>Marcar devolvida</button>
                                <button type="button" className="text-slate-500 hover:underline" onClick={() => cancelar(d)}>Cancelar</button>
                              </>)}
                            </td>
                          </tr>
                        ))}
                      </React.Fragment>
                    );
                  })}
                </React.Fragment>
              );
            })}
            {!grupos.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">Nenhum adiantamento com esses filtros.</td></tr>}
          </tbody>
        </table>
      </div>

      <Modal isOpen={!!alvo} onClose={() => setAlvo(null)} title="Devolução de sobra de adiantamento">
        {alvo && (
          <div className="space-y-3 text-sm">
            <p className="text-slate-600">{alvo.cliente} · ALTCRED <span className="font-mono">{alvo.numero}</span> · saldo {brl(alvo.saldo)}. A devolução só é feita se a OM pedir; o saldo só diminui quando você marcar como devolvida.</p>
            <label className="block">Valor a devolver (R$)<input aria-label="Valor da devolução" className="mt-1 w-full border border-slate-300 rounded px-2 py-1.5" value={dados.valor} onChange={e => setDados({ ...dados, valor: e.target.value })} /></label>
            <label className="block">Data em que a OM solicitou<input type="date" aria-label="Data da solicitação" className="mt-1 w-full border border-slate-300 rounded px-2 py-1.5" value={dados.solicitadaEm} max={hoje} onChange={e => setDados({ ...dados, solicitadaEm: e.target.value })} /></label>
            <label className="block">Documento / ofício da solicitação<input aria-label="Documento da solicitação" className="mt-1 w-full border border-slate-300 rounded px-2 py-1.5" value={dados.documento} placeholder="Ex.: Ofício nº 123/2026 da OM" onChange={e => setDados({ ...dados, documento: e.target.value })} /></label>
            <label className="block">Quem autorizou<input aria-label="Quem autorizou a devolução" className="mt-1 w-full border border-slate-300 rounded px-2 py-1.5" value={dados.autorizadaPor} onChange={e => setDados({ ...dados, autorizadaPor: e.target.value })} /></label>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" size="sm" onClick={() => setAlvo(null)}>Cancelar</Button>
              <Button size="sm" onClick={gravarSolicitacao} isLoading={gravando}>Registrar solicitação</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={!!baixando} onClose={() => setBaixando(null)} title="Marcar devolução como devolvida">
        {baixando && (
          <div className="space-y-3 text-sm">
            <p className="text-slate-600">Valor {brl(baixando.dev.valor)} · {baixando.dev.documento}. Ao confirmar, o saldo do adiantamento diminui e o valor não pode mais ser usado em faturas.</p>
            <label className="block">Data em que o valor foi devolvido<input type="date" aria-label="Data da devolução" className="mt-1 w-full border border-slate-300 rounded px-2 py-1.5" value={baixando.data} max={hoje} min={baixando.dev.solicitadaEm} onChange={e => setBaixando({ ...baixando, data: e.target.value })} /></label>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" size="sm" onClick={() => setBaixando(null)}>Voltar</Button>
              <Button size="sm" onClick={confirmarDevolvida} isLoading={gravando}>Confirmar devolução</Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
};
