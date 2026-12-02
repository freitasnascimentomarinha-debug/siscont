/**
 * Compilado do que a BNIC gastou, como OM da base.
 *
 * Nas rubricas da taxa condominial a BNIC paga do próprio caixa:
 *   1) a COTA dela, que é fixa (definida no rateio da proposta, a mesma regra de qualquer OM);
 *   2) o que o empenho passou do PREVISTO da rubrica (estouro);
 *   3) a taxa das OM que venceu e não foi paga (quem não paga, a base cobre).
 * No consumo da própria base entram as medições lançadas para a BNIC (água, energia, telefonia, viaturas, rebocador...).
 */
import { ResultadoGastos, Utilidade } from './gastosBNIC';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface LinhaCompilado { rotulo: string; valor: number; detalhe?: string }
export interface CompiladoBNIC {
  linhas: LinhaCompilado[]; total: number;
  cotaFixa: number; estouro: number; inadimplencia: number;
  /** cota + estouro + taxa das OM não paga: o que a BNIC paga nas rubricas */
  rubricas: number;
}

/** `inadimplenciaSemRubrica`: taxa vencida e não paga de OM que não tem parcela no rateio (não dá para dividir por rubrica): entra só no total. */
export function compiladoBNIC(g: ResultadoGastos, u: Utilidade[], inadimplenciaSemRubrica = 0): CompiladoBNIC {
  const cota = g.totais.cotaBNIC, estouro = g.totais.estouro, inad = r2(g.totais.inadimplencia + Math.max(0, inadimplenciaSemRubrica));
  const rubricas = r2(cota + estouro + inad);
  const linhas: LinhaCompilado[] = [
    { rotulo: 'Rubricas da taxa: cota da BNIC', valor: cota, detalhe: 'fixa no ano (parte dela no rateio)' },
    { rotulo: 'Rubricas da taxa: empenhado acima do previsto', valor: estouro, detalhe: 'passou do orçado' },
    { rotulo: 'Rubricas da taxa: taxa das OM vencida e não paga', valor: inad, detalhe: 'a base cobre' },
    ...u.map(x => ({ rotulo: x.nome, valor: x.valor, detalhe: 'consumo próprio' })),
  ];
  return { linhas, total: r2(rubricas + u.reduce((s, x) => s + x.valor, 0)), cotaFixa: cota, estouro, inadimplencia: inad, rubricas };
}

/**
 * Divide a taxa condominial vencida e não paga de cada OM entre as rubricas, pelo proporcional que a OM paga em cada uma
 * (a parcela líquida dela no rateio). OM sem parcela no rateio fica em `semRateio` (só entra no total).
 */
export function inadimplenciaPorRubrica(faturas: { omId: string | null | undefined; saldo: number }[], parcelasPorOM: Record<string, Record<number, number>> | undefined): { porRubrica: Record<number, number>; semRateio: number } {
  const porRubrica: Record<number, number> = {}; let semRateio = 0;
  faturas.forEach(f => {
    const partes = (f.omId && parcelasPorOM?.[f.omId]) || null;
    const soma = partes ? Object.values(partes).reduce((s, v) => s + v, 0) : 0;
    if (!partes || soma <= 0) { semRateio += f.saldo; return; }
    Object.entries(partes).forEach(([rub, v]) => { porRubrica[Number(rub)] = (porRubrica[Number(rub)] || 0) + (f.saldo * v) / soma; });
  });
  Object.keys(porRubrica).forEach(k => { porRubrica[Number(k)] = r2(porRubrica[Number(k)]); });
  return { porRubrica, semRateio: r2(semRateio) };
}
