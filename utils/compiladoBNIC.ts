/**
 * Compilado do que a BNIC gastou, como OM da base:
 *  - nas rubricas da taxa: o que saiu do caixa dela = empenhado − o que as OM transferiram (a cota fixa dela está dentro disso;
 *    o que passa da cota é estouro do previsto ou OM que não pagou);
 *  - no consumo da própria base: água, energia, telefonia, viaturas, rebocador... (o que as medições lançaram para a BNIC).
 */
import { ResultadoGastos, Utilidade } from './gastosBNIC';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface LinhaCompilado { rotulo: string; valor: number; detalhe?: string }
export interface CompiladoBNIC { linhas: LinhaCompilado[]; total: number; cotaFixa: number; acimaDaCota: number }

export function compiladoBNIC(g: ResultadoGastos, u: Utilidade[]): CompiladoBNIC {
  const rub = g.totais.bnicPagou, cota = g.totais.cotaBNIC;
  const linhas: LinhaCompilado[] = [
    { rotulo: 'Rubricas da taxa (pago do caixa da BNIC)', valor: rub, detalhe: 'empenhado − recebido das OM' },
    ...u.map(x => ({ rotulo: x.nome, valor: x.valor, detalhe: 'consumo próprio' })),
  ];
  return { linhas, total: r2(linhas.reduce((s, l) => s + l.valor, 0)), cotaFixa: cota, acimaDaCota: r2(Math.max(0, rub - cota)) };
}
