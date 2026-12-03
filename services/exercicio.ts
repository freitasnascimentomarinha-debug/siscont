/**
 * Janela de exercícios: quantos anos de faturas as telas carregam.
 *  - null  = "Todos os anos" (só quando o usuário escolhe; fica guardado como "todos")
 *  - número = carrega as faturas de competência >= esse ano, MAIS as que ainda têm saldo em aberto ou estão em contestação,
 *    MAIS os documentos e baixas ligados a elas (função dados_janela, script 039). Nada que vale dinheiro some.
 * PADRÃO: quem ainda não escolheu nada abre com o ano anterior e o atual (menos dados, tela mais rápida). A escolha de cada usuário
 * (um ano ou "todos") fica guardada no navegador dele e não muda nada para os demais.
 */
import { useSyncExternalStore } from 'react';

const CHAVE = 'siscont.exercicio.desde';
const ouvintes = new Set<() => void>();

/** Valor guardado no navegador → janela: sem escolha (ou valor inválido) = padrão; "todos" = todos os anos; um ano = desde esse ano. */
export function janelaGuardada(v: string | null | undefined, padrao: number | null): number | null {
  if (v === 'todos') return null;
  const n = v ? Number(v) : NaN;
  return Number.isInteger(n) && n > 2000 && n < 2100 ? n : padrao;
}
function lerGuardado(): number | null {
  try { return janelaGuardada(window.localStorage.getItem(CHAVE), desdePadrao()); } catch { return desdePadrao(); }
}
export const anoCorrente = () => new Date().getFullYear();
/** Janela padrão: ano anterior e ano atual. */
export const desdePadrao = () => anoCorrente() - 1;
let desde: number | null = typeof window !== 'undefined' ? lerGuardado() : null;

export const exercicio = {
  get: () => desde,
  /** Muda a janela (null = todos os anos). Quem está ouvindo (o App) recarrega as telas. */
  set(novo: number | null) {
    const v = novo === null ? null : Math.min(novo, anoCorrente());
    if (v === desde) return;
    desde = v;
    try { window.localStorage.setItem(CHAVE, v === null ? 'todos' : String(v)); } catch { /* sem storage */ }
    ouvintes.forEach(f => f());
  },
  /** Garante que um ano antigo esteja dentro da janela (ex.: o usuário escolheu 2023 num filtro). */
  incluirAno(ano: number) { if (desde !== null && ano < desde) exercicio.set(ano); },
  subscribe(f: () => void) { ouvintes.add(f); return () => { ouvintes.delete(f); }; },
};

export const useExercicio = () => useSyncExternalStore(exercicio.subscribe, exercicio.get, exercicio.get);
