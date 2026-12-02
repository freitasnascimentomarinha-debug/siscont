/**
 * Compilado do que a BNIC gastou, como OM da base:
 *  - nas rubricas da taxa: o que saiu do caixa dela = empenhado − o que as OM transferiram (a cota fixa dela está dentro disso;
 *    o que passa da cota é estouro do previsto ou OM que não pagou);
 *  - no consumo da própria base: água, energia, telefonia, viaturas, rebocador... (o que as medições lançaram para a BNIC).
 */
import { ResultadoGastos, Utilidade } from './gastosBNIC';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface LinhaCompilado { rotulo: string; valor: number; detalhe?: string }
export interface CompiladoBNIC {
  linhas: LinhaCompilado[]; total: number; cotaFixa: number; acimaDaCota: number;
  /** parte da BNIC no que já foi empenhado: cota × (empenhado ÷ previsto), rubrica a rubrica */
  suaParteNoEmpenhado: number;
  /** o que a BNIC pagou além da sua parte no empenhado = o que cobriu das OM que não pagaram ou do estouro do previsto */
  alemDaSuaParte: number;
}

export function compiladoBNIC(g: ResultadoGastos, u: Utilidade[]): CompiladoBNIC {
  const rub = g.totais.bnicPagou, cota = g.totais.cotaBNIC;
  const linhas: LinhaCompilado[] = [
    { rotulo: 'Rubricas da taxa (pago do caixa da BNIC)', valor: rub, detalhe: 'empenhado − recebido das OM' },
    ...u.map(x => ({ rotulo: x.nome, valor: x.valor, detalhe: 'consumo próprio' })),
  ];
  // rubrica a rubrica: a BNIC deve a cota dela proporcional ao que já foi gasto; o que pagou além disso cobriu os outros
  const lin = g.grupos.flatMap(x => x.linhas);
  const suaParte = r2(lin.reduce((s, l) => s + (l.previsto > 0 ? (l.cotaBNIC * l.empenhado) / l.previsto : 0), 0));
  const alem = r2(lin.reduce((s, l) => s + Math.max(0, l.bnicPagou - (l.previsto > 0 ? (l.cotaBNIC * l.empenhado) / l.previsto : 0)), 0));
  return { linhas, total: r2(linhas.reduce((s, l) => s + l.valor, 0)), cotaFixa: cota, acimaDaCota: r2(Math.max(0, rub - cota)), suaParteNoEmpenhado: suaParte, alemDaSuaParte: alem };
}
