import React from 'react';
import { Printer } from 'lucide-react';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { CATEGORIAS_SEM_RUBRICA, ResultadoGastos, Utilidade } from '../../utils/gastosBNIC';
import { SelecaoGastos, selecaoCompleta } from '../../utils/selecaoGastos';

const brl = (n: number) => `R$ ${(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Janela "Imprimir com seleção": o usuário marca os gastos que entram no relatório (rubricas, empenhos sem rubrica, consumo da base). */
export const ImprimirSelecao: React.FC<{
  aberto: boolean; onClose: () => void; gastos: ResultadoGastos; utilidades: Utilidade[];
  sel: SelecaoGastos; onMudar: (s: SelecaoGastos) => void; onImprimir: () => void; rotuloPeriodo: string;
}> = ({ aberto, onClose, gastos, utilidades, sel, onMudar, onImprimir, rotuloPeriodo }) => {
  const alternar = <T,>(conj: Set<T>, v: T) => { const n = new Set(conj); n.has(v) ? n.delete(v) : n.add(v); return n; };
  const todasRub = gastos.grupos.flatMap(g => g.linhas.map(l => l.numero));
  const marcarGrupo = (nums: number[], marcar: boolean) => { const n = new Set(sel.rubricas); nums.forEach(x => (marcar ? n.add(x) : n.delete(x))); onMudar({ ...sel, rubricas: n }); };
  const nada = sel.rubricas.size === 0 && sel.categorias.size === 0 && sel.servicos.size === 0;
  const Caixa: React.FC<{ marcado: boolean; onChange: () => void; rotulo: string; detalhe?: string; negrito?: boolean }> = ({ marcado, onChange, rotulo, detalhe, negrito }) => (
    <label className={`flex items-start gap-2 py-0.5 text-sm cursor-pointer ${negrito ? 'font-semibold text-slate-800' : 'text-slate-700'}`}>
      <input type="checkbox" className="mt-1 h-4 w-4 accent-primary-600" checked={marcado} onChange={onChange} aria-label={rotulo} />
      <span className="min-w-0 flex-1 break-words">{rotulo}</span>
      {detalhe && <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">{detalhe}</span>}
    </label>
  );
  return (
    <Modal isOpen={aberto} onClose={onClose} title={`Imprimir Gastos da BNIC — ${rotuloPeriodo}`} maxWidth="max-w-3xl"
      footer={<div className="flex justify-between gap-2 w-full flex-wrap">
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => onMudar(selecaoCompleta(gastos, utilidades))}>Marcar tudo</Button>
          <Button size="sm" variant="ghost" onClick={() => onMudar({ rubricas: new Set(), categorias: new Set(), servicos: new Set(), fornecedores: false, empenhos: false })}>Limpar</Button>
        </div>
        <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={onClose}>Fechar</Button>
          <Button size="sm" onClick={onImprimir} disabled={nada}><Printer size={14} className="mr-1" />Gerar PDF da seleção</Button></div>
      </div>}>
      <div className="space-y-4" data-testid="selecao-gastos">
        <p className="text-xs text-slate-500">Marque o que deve aparecer no relatório. Os totais do PDF somam só o que estiver marcado.</p>
        <section aria-label="Rubricas">
          <h4 className="text-xs uppercase font-semibold text-slate-500 mb-1">Rubricas ({sel.rubricas.size} de {todasRub.length})</h4>
          <div className="space-y-2 max-h-64 overflow-y-auto border border-slate-200 rounded-lg p-2">
            {gastos.grupos.map(g => {
              const nums = g.linhas.map(l => l.numero), todas = nums.every(n => sel.rubricas.has(n)), algumas = nums.some(n => sel.rubricas.has(n));
              return (
                <div key={g.id}>
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                    <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={todas} ref={el => { if (el) el.indeterminate = !todas && algumas; }} onChange={() => marcarGrupo(nums, !todas)} aria-label={`Grupo ${g.rotulo}`} />
                    {g.rotulo}<span className="text-xs font-normal text-slate-500 ml-auto tabular-nums">{brl(g.empenhado)} empenhado</span>
                  </label>
                  <div className="pl-6">{g.linhas.map(l => <Caixa key={l.numero} marcado={sel.rubricas.has(l.numero)} onChange={() => onMudar({ ...sel, rubricas: alternar(sel.rubricas, l.numero) })} rotulo={`${l.numero} · ${l.descricao}`} detalhe={l.empenhado ? brl(l.empenhado) : '—'} />)}</div>
                </div>
              );
            })}
          </div>
        </section>
        {gastos.semRubrica.length > 0 && (
          <section aria-label="Empenhos por categoria">
            <h4 className="text-xs uppercase font-semibold text-slate-500 mb-1">Empenhos por categoria</h4>
            {gastos.semRubrica.map(x => <Caixa key={x.categoria} marcado={sel.categorias.has(x.categoria)} onChange={() => onMudar({ ...sel, categorias: alternar(sel.categorias, x.categoria) })} rotulo={CATEGORIAS_SEM_RUBRICA[x.categoria] || x.categoria} detalhe={`${x.qtd} NE · ${brl(x.empenhado)}`} />)}
          </section>
        )}
        {utilidades.length > 0 && (
          <section aria-label="Consumo da própria base">
            <h4 className="text-xs uppercase font-semibold text-slate-500 mb-1">Consumo da própria base</h4>
            {utilidades.map(u => <Caixa key={u.sigla} marcado={sel.servicos.has(u.sigla)} onChange={() => onMudar({ ...sel, servicos: alternar(sel.servicos, u.sigla) })} rotulo={u.nome} detalhe={brl(u.valor)} />)}
          </section>
        )}
        <section aria-label="Outras tabelas">
          <h4 className="text-xs uppercase font-semibold text-slate-500 mb-1">Outras tabelas</h4>
          <Caixa marcado={sel.fornecedores} onChange={() => onMudar({ ...sel, fornecedores: !sel.fornecedores })} rotulo="Maiores fornecedores (só dos empenhos marcados)" />
          <Caixa marcado={sel.empenhos} onChange={() => onMudar({ ...sel, empenhos: !sel.empenhos })} rotulo="Lista das notas de empenho (NE) marcadas, uma a uma" />
        </section>
      </div>
    </Modal>
  );
};
