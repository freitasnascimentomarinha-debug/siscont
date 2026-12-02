/**
 * Seleção do que entra no relatório impresso de Gastos da BNIC.
 * O recebido de cada rubrica continua sendo o do cálculo completo (rateio pelo peso de TODAS as rubricas); a seleção só escolhe o que aparece.
 */
import { CATEGORIAS_SEM_RUBRICA, GrupoGasto, ResultadoGastos, SaidaGasto, Utilidade, categoriaDe } from './gastosBNIC';

const r2 = (n: number) => Math.round(n * 100) / 100;
const exec = (emp: number, prev: number) => (prev > 0 ? Math.round((emp / prev) * 1000) / 10 : null);

export interface SelecaoGastos {
  /** números das rubricas que entram */
  rubricas: Set<number>;
  /** categorias de empenho sem rubrica que entram (ENERGIA, AGUA...) */
  categorias: Set<string>;
  /** siglas dos serviços do consumo da base que entram */
  servicos: Set<string>;
  /** incluir a tabela dos maiores fornecedores */
  fornecedores: boolean;
  /** incluir a lista de notas de empenho (NE) selecionadas */
  empenhos: boolean;
}

/** Tudo marcado. */
export const selecaoCompleta = (g: ResultadoGastos, u: Utilidade[]): SelecaoGastos => ({
  rubricas: new Set(g.grupos.flatMap(x => x.linhas.map(l => l.numero))),
  categorias: new Set(g.semRubrica.map(x => x.categoria)),
  servicos: new Set(u.map(x => x.sigla)),
  fornecedores: true, empenhos: false,
});

/** Empenhos do período que entram na seleção: os das rubricas marcadas e os sem rubrica das categorias marcadas. */
export function empenhosDaSelecao(saidas: SaidaGasto[], rubricasExistentes: Set<number>, sel: SelecaoGastos): SaidaGasto[] {
  return saidas.filter(s => (s.rubricaNumero && rubricasExistentes.has(s.rubricaNumero) ? sel.rubricas.has(s.rubricaNumero) : sel.categorias.has(s.rubricaNumero ? 'SEM_INDICACAO' : categoriaDe(s))));
}

/** O resultado completo, só com o que foi marcado (totais refeitos). `fornecedores` e `qtdEmpenhos` vêm dos empenhos selecionados. */
export function filtrarGastos(g: ResultadoGastos, sel: SelecaoGastos, fornecedoresDaSelecao: ResultadoGastos['fornecedores'], qtdEmpenhos: number): ResultadoGastos {
  const grupos: GrupoGasto[] = g.grupos.map(gr => {
    const linhas = gr.linhas.filter(l => sel.rubricas.has(l.numero));
    const previsto = r2(linhas.reduce((s, l) => s + l.previsto, 0)), empenhado = r2(linhas.reduce((s, l) => s + l.empenhado, 0)), recebido = r2(linhas.reduce((s, l) => s + l.recebido, 0));
    return { ...gr, linhas, previsto, empenhado, saldo: r2(previsto - empenhado), execucao: exec(empenhado, previsto), recebido, saldoEmConta: r2(recebido - empenhado), cotaBNIC: r2(linhas.reduce((s, l) => s + l.cotaBNIC, 0)), estouro: r2(linhas.reduce((s, l) => s + l.estouro, 0)), inadimplencia: r2(linhas.reduce((s, l) => s + l.inadimplencia, 0)) };
  }).filter(gr => gr.linhas.length > 0);
  const totalPrevisto = r2(grupos.reduce((s, x) => s + x.previsto, 0));
  grupos.forEach(gr => { gr.pctDoPrevisto = totalPrevisto > 0 ? Math.round((gr.previsto / totalPrevisto) * 1000) / 10 : 0; });
  const semRubrica = g.semRubrica.filter(x => sel.categorias.has(x.categoria));
  const empRub = r2(grupos.reduce((s, x) => s + x.empenhado, 0)), empSem = r2(semRubrica.reduce((s, x) => s + x.empenhado, 0));
  const recebido = r2(grupos.reduce((s, x) => s + x.recebido, 0));
  return {
    ...g, grupos, semRubrica, fornecedores: fornecedoresDaSelecao,
    totais: { ...g.totais, previsto: totalPrevisto, empenhado: r2(empRub + empSem), empenhadoRubricas: empRub, empenhadoSemRubrica: empSem, saldo: r2(totalPrevisto - empRub), execucao: exec(empRub, totalPrevisto), qtdEmpenhos, recebido, saldoEmConta: r2(recebido - empRub), cotaBNIC: r2(grupos.reduce((s, x) => s + x.cotaBNIC, 0)), estouro: r2(grupos.reduce((s, x) => s + x.estouro, 0)), inadimplencia: r2(grupos.reduce((s, x) => s + x.inadimplencia, 0)) },
  };
}

/** Resumo em palavras do que foi escolhido (vai no cabeçalho do PDF). */
export function descricaoDaSelecao(g: ResultadoGastos, u: Utilidade[], sel: SelecaoGastos): string {
  const totalRub = g.grupos.reduce((s, x) => s + x.linhas.length, 0);
  const partes = [`${sel.rubricas.size} de ${totalRub} rubricas`];
  if (g.semRubrica.length) partes.push(`${sel.categorias.size} de ${g.semRubrica.length} categorias sem rubrica (${g.semRubrica.filter(x => sel.categorias.has(x.categoria)).map(x => CATEGORIAS_SEM_RUBRICA[x.categoria] || x.categoria).join(', ') || 'nenhuma'})`);
  if (u.length) partes.push(`${sel.servicos.size} de ${u.length} serviços de consumo`);
  return `Relatório com a seleção: ${partes.join(' · ')}`;
}
