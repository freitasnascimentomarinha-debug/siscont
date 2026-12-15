/**
 * Empenhado × pago pelas OM, por serviço.
 * X = empenhado (NE) do serviço no período; Y = o que as OM pagaram (baixas) em faturas daquele serviço no período.
 * Resto = X − Y: positivo, a BNIC cobriu; negativo, as OM pagaram mais que o empenhado no período (empenho de outro mês/ano ou crédito a empenhar).
 */
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface LinhaServico { id: string; rotulo: string; empenhado: number; pago: number; resto: number }
export interface QuadroServicos { linhas: LinhaServico[]; empenhado: number; pago: number; resto: number }

/** categoria do empenho sem rubrica → serviço faturado às OM */
const CATEGORIA_SERVICO: [string, string, string][] = [['ENERGIA', 'EL', 'Energia elétrica'], ['AGUA', 'AE', 'Água e esgoto'], ['TELEFONIA', 'TL', 'Telefonia'], ['REBOCADORES', 'RB', 'Rebocadores']];

export function quadroServicos(
  g: { totais: { empenhado: number; empenhadoRubricas: number }; semRubrica: { categoria: string; empenhado: number }[] },
  pagoPorSigla: Record<string, number>,
): QuadroServicos {
  const emp = (c: string) => g.semRubrica.find(x => x.categoria === c)?.empenhado ?? 0;
  const usadas = new Set<string>();
  const linhas: LinhaServico[] = [];
  const add = (id: string, rotulo: string, empenhado: number, pago: number) => { if (Math.abs(empenhado) > 0.005 || Math.abs(pago) > 0.005) linhas.push({ id, rotulo, empenhado: r2(empenhado), pago: r2(pago), resto: r2(empenhado - pago) }); };
  for (const [cat, sg, rot] of CATEGORIA_SERVICO) { usadas.add(cat); add(sg, rot, emp(cat), pagoPorSigla[sg] || 0); }
  add('TC', 'Taxa condominial (rubricas)', g.totais.empenhadoRubricas, pagoPorSigla.TC || 0);
  const outrosEmp = g.semRubrica.filter(x => !usadas.has(x.categoria)).reduce((s, x) => s + x.empenhado, 0);
  const servicosComLinha = new Set([...CATEGORIA_SERVICO.map(c => c[1]), 'TC']);
  const outrosPago = Object.entries(pagoPorSigla).filter(([sg]) => !servicosComLinha.has(sg)).reduce((s, [, v]) => s + v, 0);
  add('OUTROS', 'Outros empenhos e outros serviços faturados', outrosEmp, outrosPago);
  const empenhado = r2(linhas.reduce((s, l) => s + l.empenhado, 0)), pago = r2(linhas.reduce((s, l) => s + l.pago, 0));
  return { linhas, empenhado, pago, resto: r2(empenhado - pago) };
}
