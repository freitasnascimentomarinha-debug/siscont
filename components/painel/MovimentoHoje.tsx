import React, { useEffect, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { Button } from '../ui/Button';
import { brl } from './comum';
import { listarMovimentos } from '../../services/movimentacaoService';
import { resumoDoDia } from '../../utils/movimentacao';

/** Atalho do painel para o Relatório de Movimentação já no dia de hoje, com o resumo "Hoje: X lançamentos · R$ Y". */
export const MovimentoHoje: React.FC<{ hoje: string }> = ({ hoje }) => {
  const [r, setR] = useState<{ lancamentos: number; valor: number } | null | undefined>(undefined);
  useEffect(() => {
    let vivo = true;
    listarMovimentos(hoje, hoje).then(ms => { if (vivo) setR(ms ? resumoDoDia(ms) : null); }).catch(() => { if (vivo) setR(null); });
    return () => { vivo = false; };
  }, [hoje]);
  return (
    <section aria-label="Movimento de hoje" className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-center gap-3">
      <ClipboardList size={18} className="text-primary-600" />
      <div className="flex-1 min-w-[180px]">
        <p className="text-sm font-semibold text-slate-800">
          {r === undefined ? 'Hoje: carregando…' : r === null ? 'Hoje' : `Hoje: ${r.lancamentos.toLocaleString('pt-BR')} lançamento(s) · ${brl(r.valor)}`}
        </p>
        <p className="text-xs text-slate-500">Faturas e ALTCRED lançadas no dia; o relatório traz também recebimentos, abatimentos, contestações e cadastros.</p>
      </div>
      <Button size="sm" variant="secondary" onClick={() => window.dispatchEvent(new CustomEvent('siscont:ir', { detail: 'movimentacao' }))}>Movimento de hoje</Button>
    </section>
  );
};
