/**
 * "O que custo suportado da BNIC" (funções puras).
 *
 * O dinheiro é um só (conta 901.16) e a fatura é só o controle de quem pagou e quem deve. Por isso o quadro tem quatro blocos,
 * cada um com a sua pergunta, e o total "custo suportado" soma só os itens que o usuário deixa marcados (podem se sobrepor):
 *  1. CAIXA 901.16        entrou (ALTCRED processadas) − NE − repasses = resultado de caixa no período
 *  2. DEVIDO ÀS OM        adiantamentos e créditos de acerto ainda não abatidos: dinheiro que já foi gasto, mas é das OM
 *  3. A RECEBER           faturas em aberto (e a parte vencida)
 *  4. CUSTO DA BNIC       cota no rateio + inadimplência + consumo da base + estouro de rubricas + funcionamento sem recurso
 */
import { ResumoConta } from './fontesRecurso';

const r2 = (n: number) => Math.round(n * 100) / 100;

export type IdItemBolso = 'cota' | 'inadimplencia' | 'consumo' | 'estouro' | 'funcionamento';
export const ITENS_BOLSO: { id: IdItemBolso; rotulo: string; explicacao: string }[] = [
  { id: 'cota', rotulo: 'Cota da BNIC no rateio da taxa', explicacao: 'Parte da BNIC em cada rubrica da taxa condominial (a BNIC não é cliente de si mesma: a parte dela fica com ela).' },
  { id: 'inadimplencia', rotulo: 'Inadimplência das OM', explicacao: 'Taxa condominial vencida e não paga: a despesa já foi empenhada e a base cobre até a OM pagar.' },
  { id: 'consumo', rotulo: 'Consumo da própria base', explicacao: 'Água, energia, telefonia e demais serviços medidos para a própria BNIC no período.' },
  { id: 'estouro', rotulo: 'Estouro de rubricas', explicacao: 'Empenhado acima do previsto na rubrica (nunca negativo): o que passou do orçado.' },
  { id: 'funcionamento', rotulo: 'Funcionamento sem recurso recebido', explicacao: 'Nas contas de funcionamento (PI com FC): empenhado e repassado acima do que entrou por ALTCRED.' },
];

export interface EntradaBolso {
  cotaBNIC: number; inadimplencia: number; consumoBase: number; estouro: number;
  /** contas de funcionamento (já filtradas pelo período) */
  contasFuncionamento: Pick<ResumoConta, 'chave' | 'entrou' | 'repassado' | 'empenhado'>[];
  caixa: { entrou: number; empenhado: number; repassado: number };
  aReceber: { total: number; vencido: number };
}

export interface ResultadoBolso {
  itens: { id: IdItemBolso; rotulo: string; explicacao: string; valor: number }[];
  funcionamento: { chave: string; entrou: number; gasto: number; semRecurso: number }[];
  caixa: { entrou: number; empenhado: number; repassado: number; resultado: number };
  aReceber: { total: number; vencido: number };
  /** soma dos itens marcados */
  totalBolso: number;
}

export function calcularBolso(e: EntradaBolso, marcados: Set<IdItemBolso> = new Set(ITENS_BOLSO.map(i => i.id))): ResultadoBolso {
  const funcionamento = e.contasFuncionamento.map(c => {
    const gasto = r2(c.empenhado + c.repassado);
    return { chave: c.chave, entrou: r2(c.entrou), gasto, semRecurso: r2(Math.max(0, gasto - c.entrou)) };
  }).sort((a, b) => b.semRecurso - a.semRecurso);
  const valores: Record<IdItemBolso, number> = {
    cota: r2(e.cotaBNIC), inadimplencia: r2(e.inadimplencia), consumo: r2(e.consumoBase), estouro: r2(e.estouro),
    funcionamento: r2(funcionamento.reduce((s, f) => s + f.semRecurso, 0)),
  };
  const itens = ITENS_BOLSO.map(i => ({ ...i, valor: valores[i.id] }));
  const resultado = r2(e.caixa.entrou - e.caixa.empenhado - e.caixa.repassado);
  return {
    itens, funcionamento,
    caixa: { entrou: r2(e.caixa.entrou), empenhado: r2(e.caixa.empenhado), repassado: r2(e.caixa.repassado), resultado },
    aReceber: { total: r2(e.aReceber.total), vencido: r2(e.aReceber.vencido) },
    totalBolso: r2(itens.filter(i => marcados.has(i.id)).reduce((s, i) => s + i.valor, 0)),
  };
}

/** Entradas e repasses do 901.16 no período, a partir dos documentos (ALTCRED) de Créditos recebidos. GRU não é recurso que entra no caixa. */
export function caixaDosDocumentos(
  docs: { documentType: string; operation: string; totalValue: number; date: string; situacaoSiplad?: string | null; pendencia?: string | null }[],
  periodo: { de: string; ate: string }, recebida: (situacao?: string | null) => boolean,
) {
  let entrou = 0, repassado = 0;
  for (const d of docs) {
    if (d.documentType === 'GRU' || d.pendencia?.trim() || !recebida(d.situacaoSiplad)) continue;
    const mes = String(d.date || '').slice(0, 7);
    if (mes < periodo.de || mes > periodo.ate) continue;
    if (d.operation === 'SAIDA') repassado += d.totalValue; else entrou += d.totalValue;
  }
  return { entrou: r2(entrou), repassado: r2(repassado) };
}

/** Contas controladas à parte do 901.16 (funcionamento, rancho e sobras lícitas): total por tipo, para acompanhar entrou × gasto × saldo. */
export function totaisPorFamilia(contas: Pick<ResumoConta, 'familia' | 'entrou' | 'repassado' | 'empenhado'>[], familias: string[]) {
  return familias.map(f => {
    const cs = contas.filter(c => c.familia === f);
    const entrou = r2(cs.reduce((s, c) => s + c.entrou, 0)), gasto = r2(cs.reduce((s, c) => s + c.repassado + c.empenhado, 0));
    const empenhado = r2(cs.reduce((s, c) => s + c.empenhado, 0)), repassado = r2(cs.reduce((s, c) => s + c.repassado, 0));
    return { familia: f, contas: cs.length, entrou, empenhado, repassado, gasto, saldo: r2(entrou - gasto) };
  });
}

export interface LinhaFluxo { origem: string; recebeu: number; empenhado: number; repassado: number; gastou: number; saldo: number }
/**
 * O fluxo da BNIC: quanto recebeu e quanto gastou, por origem do recurso (901.16 e cada tipo de conta).
 * Recebeu = ALTCRED de entrada processadas; gastou = NE (empenhado) + repasses a outras UG. Saldo = recebeu − gastou.
 */
export function fluxoBNIC(
  c901: { entrou: number; empenhado: number; repassado: number },
  porTipo: { familia: string; entrou: number; empenhado: number; repassado: number }[],
  rotulo: (familia: string) => string,
) {
  const linha = (origem: string, recebeu: number, empenhado: number, repassado: number): LinhaFluxo =>
    ({ origem, recebeu: r2(recebeu), empenhado: r2(empenhado), repassado: r2(repassado), gastou: r2(empenhado + repassado), saldo: r2(recebeu - empenhado - repassado) });
  const linhas = [linha('901.16 (recursos das OM)', c901.entrou, c901.empenhado, c901.repassado), ...porTipo.map(t => linha(rotulo(t.familia), t.entrou, t.empenhado, t.repassado))];
  const soma = (k: 'recebeu' | 'empenhado' | 'repassado') => linhas.reduce((s, l) => s + l[k], 0);
  return { linhas, total: linha('Total', soma('recebeu'), soma('empenhado'), soma('repassado')) };
}
