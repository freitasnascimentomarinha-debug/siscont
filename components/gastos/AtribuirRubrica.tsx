import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { CATEGORIAS_SEM_RUBRICA, RubricaGasto, SaidaGasto, categoriaDe } from '../../utils/gastosBNIC';

const brl = (n: number) => `R$ ${(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const br = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

/**
 * Atribui empenhos (saídas) sem rubrica a uma rubrica da taxa — em especial às de "Outros gastos da BNIC" (OG) —
 * e permite criar uma nova rubrica de outros gastos quando nenhuma serve.
 */
export const AtribuirRubrica: React.FC<{
  aberto: boolean; onClose: () => void; semRubrica: SaidaGasto[]; rubricas: RubricaGasto[];
  onAtribuir: (ids: string[], numero: number) => Promise<void>; onNova: (descricao: string) => Promise<number>;
}> = ({ aberto, onClose, semRubrica, rubricas, onAtribuir, onNova }) => {
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [categoria, setCategoria] = useState('');
  const [busca, setBusca] = useState('');
  const [destino, setDestino] = useState<number | ''>('');
  const [novaDescr, setNovaDescr] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const categorias = useMemo(() => [...new Set(semRubrica.map(s => categoriaDe(s)))], [semRubrica]);
  const q = busca.trim().toLowerCase();
  const lista = useMemo(() => semRubrica
    .filter(s => (!categoria || categoriaDe(s) === categoria) && (!q || `${s.client} ${s.documentNumber}`.toLowerCase().includes(q)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.documentNumber.localeCompare(b.documentNumber)), [semRubrica, categoria, q]);
  const outros = rubricas.filter(r => r.tipo === 'OG').sort((a, b) => a.numero - b.numero);
  const demais = rubricas.filter(r => r.tipo !== 'OG').sort((a, b) => a.numero - b.numero);
  const total = lista.filter(s => marcadas.has(s.id)).reduce((t, s) => t + s.value, 0);
  const todasMarcadas = lista.length > 0 && lista.every(s => marcadas.has(s.id));
  const alternar = (id: string) => setMarcadas(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const rodar = async (fn: () => Promise<void>) => { setOcupado(true); setErro(''); try { await fn(); } catch (e: any) { setErro(e?.message || 'Não foi possível concluir.'); } finally { setOcupado(false); } };
  const atribuir = () => rodar(async () => { if (destino === '') return; await onAtribuir([...marcadas], destino); setMarcadas(new Set()); });
  const criar = () => rodar(async () => { const n = await onNova(novaDescr); setDestino(n); setNovaDescr(''); });
  return (
    <Modal isOpen={aberto} onClose={onClose} title="Atribuir empenhos a uma rubrica" maxWidth="max-w-4xl">
      <div className="space-y-3" data-testid="atribuir-rubrica">
        <p className="text-xs text-slate-500">Escolha os empenhos que estão sem rubrica e a rubrica de destino. As rubricas de <b>Outros gastos da BNIC</b> aparecem primeiro; se nenhuma servir, crie uma nova abaixo.</p>
        {erro && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2" role="alert">{erro}</p>}
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-slate-600">Categoria
            <select aria-label="Categoria dos empenhos" className="mt-1 block text-sm font-normal border border-slate-300 rounded-md px-2 py-1.5 bg-white" value={categoria} onChange={e => setCategoria(e.target.value)}>
              <option value="">Todas</option>{categorias.map(c => <option key={c} value={c}>{CATEGORIAS_SEM_RUBRICA[c] || c}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Buscar
            <input aria-label="Buscar empenho" className="mt-1 block text-sm font-normal border border-slate-300 rounded-md px-2 py-1.5 w-56" placeholder="fornecedor ou NE" value={busca} onChange={e => setBusca(e.target.value)} /></label>
          <span className="text-xs text-slate-500 pb-2">{lista.length} empenho(s) · {marcadas.size} marcado(s) · {brl(total)}</span>
        </div>
        <div className="max-h-[38vh] overflow-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs" aria-label="Empenhos sem rubrica">
            <thead className="bg-slate-50 text-slate-600 sticky top-0"><tr>
              <th className="px-2 py-2 w-8"><input type="checkbox" aria-label="Marcar todos os empenhos da lista" checked={todasMarcadas} onChange={() => setMarcadas(p => { const n = new Set(p); lista.forEach(s => (todasMarcadas ? n.delete(s.id) : n.add(s.id))); return n; })} /></th>
              <th className="px-2 py-2 text-left">Data</th><th className="px-2 py-2 text-left">Nota de empenho</th><th className="px-2 py-2 text-left">Fornecedor</th><th className="px-2 py-2 text-left">Categoria</th><th className="px-2 py-2 text-right">Valor</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {lista.map(s => (
                <tr key={s.id} className={marcadas.has(s.id) ? 'bg-primary-50/50' : ''}>
                  <td className="px-2 py-1.5"><input type="checkbox" aria-label={`Marcar ${s.documentNumber}`} checked={marcadas.has(s.id)} onChange={() => alternar(s.id)} /></td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{br(s.date)}</td><td className="px-2 py-1.5 font-mono">{s.documentNumber}</td><td className="px-2 py-1.5">{s.client || '—'}</td>
                  <td className="px-2 py-1.5">{CATEGORIAS_SEM_RUBRICA[categoriaDe(s)] || '—'}</td><td className="px-2 py-1.5 text-right tabular-nums">{brl(s.value)}</td>
                </tr>))}
              {!lista.length && <tr><td colSpan={6} className="px-2 py-6 text-center text-slate-400">Nenhum empenho sem rubrica neste recorte.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3">
          <label className="text-xs font-semibold text-slate-600 flex-1 min-w-[260px]">Atribuir à rubrica
            <select aria-label="Rubrica de destino" className="mt-1 block w-full text-sm font-normal border border-slate-300 rounded-md px-2 py-1.5 bg-white" value={destino} onChange={e => setDestino(e.target.value === '' ? '' : Number(e.target.value))}>
              <option value="">Escolha a rubrica…</option>
              {outros.length > 0 && <optgroup label="Outros gastos da BNIC">{outros.map(r => <option key={r.numero} value={r.numero}>{r.numero} · {r.descricao}</option>)}</optgroup>}
              <optgroup label="Demais rubricas">{demais.map(r => <option key={r.numero} value={r.numero}>{r.numero} · {r.descricao}</option>)}</optgroup>
            </select></label>
          <Button size="sm" onClick={atribuir} disabled={ocupado || !marcadas.size || destino === ''} isLoading={ocupado}>Atribuir {marcadas.size ? `${marcadas.size} empenho(s)` : ''}</Button>
        </div>
        <div className="flex flex-wrap items-end gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
          <label className="text-xs font-semibold text-slate-600 flex-1 min-w-[260px]">Nova rubrica de outros gastos da BNIC
            <input aria-label="Nome da nova rubrica" className="mt-1 block w-full text-sm font-normal border border-slate-300 rounded-md px-2 py-1.5 bg-white" placeholder="Ex.: Aquisição de mobiliário" value={novaDescr} onChange={e => setNovaDescr(e.target.value)} /></label>
          <Button size="sm" variant="secondary" onClick={criar} disabled={ocupado || !novaDescr.trim()}><Plus size={14} className="mr-1" />Criar rubrica</Button>
          <p className="basis-full text-[11px] text-slate-500">A nova rubrica entra no grupo "Outros gastos da BNIC", sem valor previsto (não muda o rateio entre as OM).</p>
        </div>
      </div>
    </Modal>
  );
};
