/**
 * Relatório de Movimentação: tudo o que foi lançado no sistema, numa lista só (view vw_movimentacoes).
 * Aqui ficam as regras puras: tipos, períodos rápidos, filtros e os totais dos cards.
 */
export type TipoMov = 'FATURA_CADASTRADA' | 'FATURA_EMITIDA' | 'RECEBIMENTO' | 'ALTCRED' | 'ABATIMENTO' | 'DEVOLUCAO' | 'CONTESTACAO' | 'CADASTRO';

export interface Movimento {
  dataHora: string; dataRef: string | null; tipo: TipoMov; natureza: string | null; om: string; comando: string; descricao: string;
  valor: number | null; aplicado: number | null; sobra: number | null; usuario: string | null; idOrigem: string; tabelaOrigem: string;
}

export const TIPOS: { id: TipoMov; rotulo: string; card: string; pagina: string }[] = [
  { id: 'FATURA_CADASTRADA', rotulo: 'Faturas cadastradas', card: 'Faturas cadastradas', pagina: 'invoices' },
  { id: 'FATURA_EMITIDA', rotulo: 'Faturas emitidas', card: 'Faturas emitidas', pagina: 'invoices' },
  { id: 'RECEBIMENTO', rotulo: 'Recebimentos de faturas', card: 'Recebimentos de faturas', pagina: 'received' },
  { id: 'ALTCRED', rotulo: 'ALTCRED lançadas', card: 'ALTCRED lançadas', pagina: 'received' },
  { id: 'ABATIMENTO', rotulo: 'Abatimentos de adiantamento', card: 'Abatimentos', pagina: 'received' },
  { id: 'DEVOLUCAO', rotulo: 'Devoluções de adiantamento', card: 'Devoluções', pagina: 'received' },
  { id: 'CONTESTACAO', rotulo: 'Contestações', card: 'Contestações', pagina: 'contestacoes' },
  { id: 'CADASTRO', rotulo: 'Cadastros (OM, comando)', card: 'Cadastros', pagina: 'cadastros' },
];
export const rotuloTipo = (t: TipoMov) => TIPOS.find(x => x.id === t)?.rotulo ?? t;
export const paginaDoTipo = (t: TipoMov) => TIPOS.find(x => x.id === t)?.pagina ?? 'dashboard';
export const NATUREZAS_ALTCRED = ['Pagamento', 'Pagamento + sobra', 'Adiantamento', 'Outros', 'Saída (repasse)'] as const;

const r2 = (n: number) => Math.round(n * 100) / 100;
const somaDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export type PeriodoRapido = 'hoje' | 'ontem' | '7dias' | 'mes' | 'personalizado';
export const PERIODOS_RAPIDOS: { id: PeriodoRapido; rotulo: string }[] = [
  { id: 'hoje', rotulo: 'Hoje' }, { id: 'ontem', rotulo: 'Ontem' }, { id: '7dias', rotulo: '7 dias' }, { id: 'mes', rotulo: 'Este mês' }, { id: 'personalizado', rotulo: 'Personalizado' },
];
/** Datas (AAAA-MM-DD, inclusive) de cada atalho de período. */
export function periodoDe(id: Exclude<PeriodoRapido, 'personalizado'>, hoje: string): { de: string; ate: string } {
  if (id === 'hoje') return { de: hoje, ate: hoje };
  if (id === 'ontem') { const o = somaDias(hoje, -1); return { de: o, ate: o }; }
  if (id === '7dias') return { de: somaDias(hoje, -6), ate: hoje };
  return { de: `${hoje.slice(0, 7)}-01`, ate: hoje };
}

const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export interface FiltroMov { tipo: TipoMov | 'TODOS'; natureza: string; busca: string; usuario: string }
export const FILTRO_VAZIO: FiltroMov = { tipo: 'TODOS', natureza: '', busca: '', usuario: '' };

/** A busca vale para OM, comando e descrição (número da fatura, da ALTCRED...). Usuário: parte do e-mail ou "sem usuário". */
export function filtrarMov(ms: Movimento[], f: FiltroMov): Movimento[] {
  const b = sem(f.busca.trim()), u = sem(f.usuario.trim());
  return ms.filter(m => {
    if (f.tipo !== 'TODOS' && m.tipo !== f.tipo) return false;
    if (f.natureza && (m.natureza || '') !== f.natureza) return false;
    if (b && !sem(`${m.om} ${m.comando} ${m.descricao}`).includes(b)) return false;
    if (u) { const nome = sem(m.usuario || 'sem usuario'); if (!nome.includes(u)) return false; }
    return true;
  });
}

export interface CardMov { id: string; rotulo: string; qtd: number; valor: number; sobra?: number }
/** Totais dos cards: um por tipo (ALTCRED aberta por natureza, para pagamento e adiantamento nunca se misturarem). */
export function cardsMov(ms: Movimento[]): CardMov[] {
  const cards: CardMov[] = [];
  const soma = (l: Movimento[]) => ({ qtd: l.length, valor: r2(l.reduce((s, m) => s + (m.valor || 0), 0)) });
  for (const t of TIPOS) {
    const doTipo = ms.filter(m => m.tipo === t.id);
    if (t.id === 'ALTCRED') {
      for (const n of NATUREZAS_ALTCRED) {
        const l = doTipo.filter(m => m.natureza === n);
        if (l.length) cards.push({ id: `ALTCRED:${n}`, rotulo: `ALTCRED · ${n}`, ...soma(l), sobra: r2(l.reduce((s, m) => s + Math.max(0, m.sobra || 0), 0)) });
      }
      continue;
    }
    cards.push({ id: t.id, rotulo: t.card, ...soma(doTipo) });
  }
  return cards;
}

/** Usuários que aparecem na lista (para sugerir no filtro). */
export const usuariosMov = (ms: Movimento[]) => [...new Set(ms.map(m => m.usuario).filter((u): u is string => !!u))].sort();

/** Linhas do PDF/Excel: mesma ordem das colunas da tela. */
export const CABECALHO_EXPORT = ['Data/hora', 'Tipo', 'Natureza', 'OM', 'Comando', 'Descrição', 'Valor (R$)', 'Aplicado (R$)', 'Sobra (R$)', 'Usuário'];

/** Resumo de "hoje" para o painel: quantidade de lançamentos e valor lançado (faturas e ALTCRED; as baixas já estão dentro das ALTCRED). */
export function resumoDoDia(ms: Movimento[]): { lancamentos: number; valor: number } {
  const valor = r2(ms.filter(m => m.tipo === 'FATURA_CADASTRADA' || m.tipo === 'FATURA_EMITIDA' || m.tipo === 'ALTCRED').reduce((s, m) => s + (m.valor || 0), 0));
  return { lancamentos: ms.length, valor };
}
