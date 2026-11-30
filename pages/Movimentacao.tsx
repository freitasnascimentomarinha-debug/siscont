import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Download, FileText, RefreshCw, Search, X } from 'lucide-react';
// @ts-ignore - pacote xlsx sem tipos completos no build
import * as XLSX from 'xlsx';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { brl } from '../components/painel/comum';
import { listarMovimentos } from '../services/movimentacaoService';
import { hojeISO } from '../utils/datas';
import {
  CABECALHO_EXPORT, FILTRO_VAZIO, FiltroMov, Movimento, NATUREZAS_ALTCRED, PERIODOS_RAPIDOS, PeriodoRapido, TIPOS, cardsMov, filtrarMov, paginaDoTipo, periodoDe, rotuloTipo, usuariosMov,
} from '../utils/movimentacao';
import { notify } from '../utils/notify';
import { baixarRelatorio } from '../utils/pdfRelatorio';

const POR_PAGINA = 100;
const dataHoraBR = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const dataBR = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const COR_TIPO: Record<string, string> = {
  FATURA_CADASTRADA: 'bg-slate-100 text-slate-700', FATURA_EMITIDA: 'bg-blue-100 text-blue-800', RECEBIMENTO: 'bg-emerald-100 text-emerald-800', ALTCRED: 'bg-teal-100 text-teal-800',
  ABATIMENTO: 'bg-amber-100 text-amber-800', DEVOLUCAO: 'bg-orange-100 text-orange-800', CONTESTACAO: 'bg-rose-100 text-rose-800', CADASTRO: 'bg-violet-100 text-violet-800',
};

/**
 * Relatório de Movimentação: lista única de tudo o que foi lançado no sistema, com filtros simples,
 * cards por tipo e saída em PDF/Excel. Só consulta (lê a view vw_movimentacoes).
 */
export const Movimentacao: React.FC = () => {
  const hoje = hojeISO();
  const [rapido, setRapido] = useState<PeriodoRapido>('hoje');
  const [de, setDe] = useState(hoje);
  const [ate, setAte] = useState(hoje);
  const [filtro, setFiltro] = useState<FiltroMov>(FILTRO_VAZIO);
  const [movs, setMovs] = useState<Movimento[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [semView, setSemView] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [aberto, setAberto] = useState<Movimento | null>(null);

  const carregar = async () => {
    setCarregando(true);
    try {
      const r = await listarMovimentos(de <= ate ? de : ate, de <= ate ? ate : de);
      setSemView(r === null); setMovs(r || []);
    } catch (e) { notify.fail('Erro ao carregar a movimentação', e); } finally { setCarregando(false); }
  };
  useEffect(() => { carregar(); }, [de, ate]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPagina(1); }, [filtro, de, ate]);

  const escolherPeriodo = (id: PeriodoRapido) => {
    setRapido(id);
    if (id !== 'personalizado') { const p = periodoDe(id, hoje); setDe(p.de); setAte(p.ate); }
  };
  const mudarFiltro = (p: Partial<FiltroMov>) => setFiltro(f => ({ ...f, ...p }));

  const filtradas = useMemo(() => filtrarMov(movs, filtro), [movs, filtro]);
  const cards = useMemo(() => cardsMov(filtradas), [filtradas]);
  const usuarios = useMemo(() => usuariosMov(movs), [movs]);
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const visiveis = filtradas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const rotuloPeriodo = de === ate ? dataBR(de) : `${dataBR(de <= ate ? de : ate)} a ${dataBR(de <= ate ? ate : de)}`;
  const algumFiltro = filtro.tipo !== 'TODOS' || !!filtro.busca || !!filtro.usuario || !!filtro.natureza;

  const linhaExport = (m: Movimento): (string | number)[] => [dataHoraBR(m.dataHora), rotuloTipo(m.tipo), m.natureza || '', m.om, m.comando, m.descricao, m.valor ?? '', m.aplicado ?? '', m.sobra ?? '', m.usuario || 'sem usuário'];
  const filtrosTexto = () => [`Período: ${rotuloPeriodo}`, `Tipo: ${filtro.tipo === 'TODOS' ? 'todos' : rotuloTipo(filtro.tipo)}${filtro.natureza ? ` · ${filtro.natureza}` : ''}`, ...(filtro.busca ? [`OM/Comando/descrição: ${filtro.busca}`] : []), ...(filtro.usuario ? [`Usuário: ${filtro.usuario}`] : [])];

  const exportarExcel = () => {
    const wb = XLSX.utils.book_new();
    const resumo = [['Relatório de Movimentação'], filtrosTexto(), [`Gerado em ${new Date().toLocaleString('pt-BR')} · ${filtradas.length} lançamento(s)`], [], ['Resumo', 'Quantidade', 'Valor (R$)', 'Sobra (R$)'],
      ...cards.map(c => [c.rotulo, c.qtd, c.valor, c.sobra ?? ''])];
    const wsR = XLSX.utils.aoa_to_sheet(resumo); wsR['!cols'] = [{ wch: 34 }, { wch: 12 }, { wch: 18 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsR, 'Resumo');
    const ws = XLSX.utils.aoa_to_sheet([CABECALHO_EXPORT, ...filtradas.map(linhaExport)]);
    ws['!cols'] = [{ wch: 17 }, { wch: 26 }, { wch: 16 }, { wch: 40 }, { wch: 34 }, { wch: 52 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 28 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Movimentação');
    XLSX.writeFile(wb, `movimentacao_${de}_${ate}.xlsx`);
  };
  const exportarPdf = () => {
    try {
      baixarRelatorio({
        titulo: 'Relatório de Movimentação', orientacao: 'l', arquivo: `movimentacao_${de}_${ate}.pdf`,
        linhas: [...filtrosTexto(), `Gerado em ${new Date().toLocaleString('pt-BR')} · ${filtradas.length} lançamento(s)${filtradas.length > 1500 ? ' (PDF limitado às 1.500 primeiras linhas; use o Excel para a lista completa)' : ''}`],
        cartoes: cards.map(c => [`${c.rotulo} (${c.qtd})`, brl(c.valor)] as [string, string]),
        tabelas: [{
          titulo: 'Lançamentos', head: ['Data/hora', 'Tipo', 'OM', 'Descrição', 'Valor', 'Sobra', 'Usuário'],
          body: filtradas.slice(0, 1500).map(m => [dataHoraBR(m.dataHora), `${rotuloTipo(m.tipo)}${m.natureza ? ` · ${m.natureza}` : ''}`, m.om, m.descricao, m.valor === null ? '' : brl(m.valor), m.sobra !== null && m.tipo === 'ALTCRED' ? brl(m.sobra) : '', m.usuario || 'sem usuário']),
          direita: [4, 5], larguras: [28, 44, 62, 70, 26, 22, 36], fonte: 7,
        }],
      });
    } catch (e) { notify.fail('Não foi possível gerar o PDF', e); }
  };

  const irParaTela = (m: Movimento) => { setAberto(null); window.dispatchEvent(new CustomEvent('siscont:ir', { detail: paginaDoTipo(m.tipo) })); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2"><ClipboardList className="text-primary-600" size={24} />Relatório de Movimentação</h2>
          <p className="text-slate-500 text-sm">Tudo o que foi lançado no sistema, numa lista só. Quem lançou vem da trilha de auditoria (lançamentos de importação ficam sem usuário).</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button size="sm" variant="secondary" onClick={exportarPdf} disabled={!filtradas.length}><FileText size={14} className="mr-1" />PDF</Button>
          <Button size="sm" variant="secondary" onClick={exportarExcel} disabled={!filtradas.length}><Download size={14} className="mr-1" />Excel</Button>
          <Button size="sm" variant="ghost" onClick={carregar} isLoading={carregando}>{!carregando && <RefreshCw size={14} className="mr-1" />}Atualizar</Button>
        </div>
      </div>

      <section aria-label="Filtros" className="bg-white rounded-xl border border-slate-200 p-3 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div role="group" aria-label="Período" className="flex flex-wrap gap-1">
            {PERIODOS_RAPIDOS.map(p => (
              <button key={p.id} type="button" onClick={() => escolherPeriodo(p.id)} aria-pressed={rapido === p.id}
                className={`px-3 py-1.5 rounded-full text-sm border ${rapido === p.id ? 'bg-primary-600 border-primary-600 text-white font-semibold' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}>{p.rotulo}</button>
            ))}
          </div>
          {rapido === 'personalizado' && (
            <div className="flex items-end gap-2">
              <label className="text-xs text-slate-600">De<input type="date" value={de} max={ate} onChange={e => e.target.value && setDe(e.target.value)} className="block border border-slate-300 rounded px-2 py-1 text-sm" aria-label="Data inicial" /></label>
              <label className="text-xs text-slate-600">Até<input type="date" value={ate} min={de} onChange={e => e.target.value && setAte(e.target.value)} className="block border border-slate-300 rounded px-2 py-1 text-sm" aria-label="Data final" /></label>
            </div>
          )}
          <label className="text-xs text-slate-600 flex-1 min-w-[200px]">OM / Comando / descrição
            <span className="relative block"><Search size={14} className="absolute left-2 top-2.5 text-slate-400" />
              <input value={filtro.busca} onChange={e => mudarFiltro({ busca: e.target.value })} placeholder="Ex.: Corveta Barroso, 91645, G471.2026..." aria-label="Buscar OM, comando ou descrição" className="block w-full border border-slate-300 rounded pl-7 pr-2 py-1.5 text-sm" /></span>
          </label>
          <label className="text-xs text-slate-600 min-w-[180px]">Usuário
            <input value={filtro.usuario} onChange={e => mudarFiltro({ usuario: e.target.value })} list="mov-usuarios" placeholder="e-mail ou 'sem usuário'" aria-label="Usuário que lançou" className="block w-full border border-slate-300 rounded px-2 py-1.5 text-sm" />
            <datalist id="mov-usuarios">{usuarios.map(u => <option key={u} value={u} />)}<option value="sem usuário" /></datalist>
          </label>
        </div>
        <div role="group" aria-label="Tipo de lançamento" className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-slate-500 mr-1">Tipo:</span>
          {[{ id: 'TODOS', rotulo: 'Todos' }, ...TIPOS].map(t => (
            <button key={t.id} type="button" onClick={() => mudarFiltro({ tipo: t.id as FiltroMov['tipo'], natureza: t.id === 'ALTCRED' ? filtro.natureza : '' })} aria-pressed={filtro.tipo === t.id}
              className={`px-2.5 py-1 rounded-full text-xs border ${filtro.tipo === t.id ? 'bg-slate-800 border-slate-800 text-white font-semibold' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}>{t.rotulo}</button>
          ))}
          {filtro.tipo === 'ALTCRED' && (
            <label className="text-xs text-slate-600 ml-2">Natureza
              <select value={filtro.natureza} onChange={e => mudarFiltro({ natureza: e.target.value })} aria-label="Natureza da ALTCRED" className="ml-1 border border-slate-300 rounded px-2 py-1 text-xs">
                <option value="">Todas</option>{NATUREZAS_ALTCRED.map(n => <option key={n}>{n}</option>)}
              </select>
            </label>
          )}
          {algumFiltro && <button type="button" onClick={() => setFiltro(FILTRO_VAZIO)} className="ml-2 text-xs text-primary-700 font-semibold inline-flex items-center gap-1"><X size={12} />Limpar filtros</button>}
        </div>
      </section>

      {semView && (
        <div role="alert" className="bg-amber-50 border border-amber-300 text-amber-900 rounded-xl p-3 text-sm">
          A consulta de movimentação ainda não existe no banco. Peça à administração para executar o script <b>048_vw_movimentacoes.sql</b> (Supabase › SQL Editor).
        </div>
      )}

      <section aria-label="Resumo por tipo" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
        {cards.map(c => (
          <button key={c.id} type="button" onClick={() => { const [t, n] = c.id.split(':'); mudarFiltro({ tipo: t as FiltroMov['tipo'], natureza: n || '' }); }}
            className="text-left bg-white rounded-xl border border-slate-200 p-3 hover:border-primary-300 hover:shadow-sm" aria-label={`${c.rotulo}: ${c.qtd} lançamento(s), ${brl(c.valor)}`}>
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">{c.rotulo}</p>
            <p className="text-xl font-bold text-slate-800 tabular-nums whitespace-nowrap">{c.qtd.toLocaleString('pt-BR')}</p>
            <p className="text-xs text-slate-600 tabular-nums whitespace-nowrap">{c.id === 'CADASTRO' ? 'cadastros novos' : brl(c.valor)}</p>
            {c.sobra !== undefined && c.sobra > 0 && <p className="text-[11px] text-amber-700 tabular-nums">sobra {brl(c.sobra)}</p>}
          </button>
        ))}
      </section>

      <section aria-label="Lançamentos" className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100 text-sm text-slate-600 flex flex-wrap justify-between gap-2">
          <span><b>{filtradas.length.toLocaleString('pt-BR')}</b> lançamento(s) em {rotuloPeriodo}</span>
          {paginas > 1 && (
            <span className="inline-flex items-center gap-2">
              <button type="button" disabled={pagina <= 1} onClick={() => setPagina(p => p - 1)} className="px-2 py-0.5 border border-slate-300 rounded disabled:opacity-40">‹</button>
              página {pagina} de {paginas}
              <button type="button" disabled={pagina >= paginas} onClick={() => setPagina(p => p + 1)} className="px-2 py-0.5 border border-slate-300 rounded disabled:opacity-40">›</button>
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs uppercase">
              <tr><th className="text-left px-3 py-2">Data/hora</th><th className="text-left px-3 py-2">Tipo</th><th className="text-left px-3 py-2">OM</th><th className="text-left px-3 py-2">Descrição</th>
                <th className="text-right px-3 py-2">Valor</th><th className="text-right px-3 py-2">Sobra</th><th className="text-left px-3 py-2">Usuário</th></tr>
            </thead>
            <tbody>
              {visiveis.map(m => (
                <tr key={`${m.tabelaOrigem}:${m.idOrigem}`} tabIndex={0} onClick={() => setAberto(m)} onKeyDown={e => { if (e.key === 'Enter') setAberto(m); }} className="border-t border-slate-100 hover:bg-slate-50 cursor-pointer" aria-label={`${rotuloTipo(m.tipo)}: ${m.descricao}`}>
                  <td className="px-3 py-1.5 whitespace-nowrap text-slate-600">{dataHoraBR(m.dataHora)}</td>
                  <td className="px-3 py-1.5 whitespace-nowrap"><span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR_TIPO[m.tipo]}`}>{rotuloTipo(m.tipo)}</span>{m.natureza && <span className="ml-1 text-[11px] text-slate-500">{m.natureza}</span>}</td>
                  <td className="px-3 py-1.5">{m.om}</td>
                  <td className="px-3 py-1.5 font-mono text-xs">{m.descricao}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{m.valor === null ? '' : brl(m.valor)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap text-amber-700">{m.tipo === 'ALTCRED' && m.sobra !== null && m.sobra > 0.005 ? brl(m.sobra) : ''}</td>
                  <td className="px-3 py-1.5 text-slate-600 whitespace-nowrap">{m.usuario || <span className="text-slate-400">sem usuário</span>}</td>
                </tr>
              ))}
              {!visiveis.length && <tr><td colSpan={7} className="text-center text-slate-500 py-10">{carregando ? 'Carregando…' : 'Nenhum lançamento neste período e filtro.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <Modal isOpen={!!aberto} onClose={() => setAberto(null)} title={aberto ? `${rotuloTipo(aberto.tipo)}${aberto.natureza ? ` · ${aberto.natureza}` : ''}` : ''}>
        {aberto && (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-3 gap-y-1.5 gap-x-3">
              <dt className="text-slate-500">Lançado em</dt><dd className="col-span-2">{dataHoraBR(aberto.dataHora)}</dd>
              {aberto.dataRef && <><dt className="text-slate-500">Data do documento</dt><dd className="col-span-2">{dataBR(aberto.dataRef)}</dd></>}
              <dt className="text-slate-500">OM</dt><dd className="col-span-2">{aberto.om || '—'}</dd>
              <dt className="text-slate-500">Comando</dt><dd className="col-span-2">{aberto.comando || '—'}</dd>
              <dt className="text-slate-500">Descrição</dt><dd className="col-span-2 font-mono text-xs break-all">{aberto.descricao}</dd>
              {aberto.valor !== null && <><dt className="text-slate-500">Valor</dt><dd className="col-span-2 font-semibold tabular-nums">{brl(aberto.valor)}</dd></>}
              {aberto.tipo === 'ALTCRED' && aberto.aplicado !== null && <><dt className="text-slate-500">Aplicado em faturas</dt><dd className="col-span-2 tabular-nums">{brl(aberto.aplicado)}</dd></>}
              {aberto.tipo === 'ALTCRED' && aberto.sobra !== null && <><dt className="text-slate-500">Sobra</dt><dd className="col-span-2 tabular-nums">{brl(aberto.sobra)}</dd></>}
              <dt className="text-slate-500">Quem lançou</dt><dd className="col-span-2">{aberto.usuario || 'sem usuário (importação ou script)'}</dd>
            </dl>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setAberto(null)}>Fechar</Button>
              <Button size="sm" onClick={() => irParaTela(aberto)}>Abrir a tela de origem</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
