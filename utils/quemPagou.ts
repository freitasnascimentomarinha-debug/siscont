/**
 * "Quem pagou a conta" da taxa condominial, por rubrica.
 *
 *  Previsto           valor vigente da rubrica no exercício
 *  Parte da BNIC      o que a base paga do próprio bolso na rubrica: previsto − o que foi cobrado das OM
 *  Devido pelas OM    o que as OM deviam pagar (cobrado das OM)
 *  Empenhado          notas de empenho da rubrica no período
 *  Parte da BNIC (empenhado) / Devido pelas OM (empenhado): o empenhado dividido na mesma proporção
 *  Recebido das OM    taxa condominial recebida no período, rateada pela rubrica
 *  Faltou das OM      o que as OM deviam cobrir do empenhado e não pagaram
 *  BNIC pagou         empenhado − recebido das OM (dinheiro da base que cobriu a despesa)
 *                       = parte da BNIC + o que faltou das OM
 */
import { RubricaGasto, ResultadoGastos } from './gastosBNIC';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface LinhaConta {
  numero: number; descricao: string; previsto: number; cobradoOM: number; parteBNIC: number; empenhado: number;
  parteBNICEmpenhada: number; devidoOMEmpenhado: number; recebido: number; faltouOM: number; bnicPagou: number;
}
export interface ContasPagas { linhas: LinhaConta[]; total: LinhaConta }

export function contasPagas(rubricas: RubricaGasto[], g: ResultadoGastos): ContasPagas {
  const rub = new Map(rubricas.map(r => [r.numero, r]));
  const linhas = g.grupos.flatMap(gr => gr.linhas).sort((a, b) => a.numero - b.numero).map(l => {
    const r = rub.get(l.numero);
    const previsto = r2(l.previsto), cobradoOM = r2(Math.min(r?.omLiquido ?? 0, previsto)), parteBNIC = r2(previsto - cobradoOM);
    const fracBNIC = previsto > 0 ? parteBNIC / previsto : 0;
    const parteBNICEmpenhada = r2(l.empenhado * fracBNIC), devidoOMEmpenhado = r2(l.empenhado - parteBNICEmpenhada);
    return {
      numero: l.numero, descricao: l.descricao, previsto, cobradoOM, parteBNIC, empenhado: l.empenhado, parteBNICEmpenhada, devidoOMEmpenhado,
      recebido: l.recebido, faltouOM: r2(Math.max(0, devidoOMEmpenhado - l.recebido)), bnicPagou: r2(Math.max(0, l.empenhado - l.recebido)),
    };
  });
  const soma = (k: keyof LinhaConta) => r2(linhas.reduce((s, l) => s + (l[k] as number), 0));
  const total: LinhaConta = { numero: 0, descricao: 'TOTAL', previsto: soma('previsto'), cobradoOM: soma('cobradoOM'), parteBNIC: soma('parteBNIC'), empenhado: soma('empenhado'),
    parteBNICEmpenhada: soma('parteBNICEmpenhada'), devidoOMEmpenhado: soma('devidoOMEmpenhado'), recebido: soma('recebido'), faltouOM: soma('faltouOM'), bnicPagou: soma('bnicPagou') };
  return { linhas, total };
}

export const CABECALHO_CONTAS = ['Rubrica', 'Previsto', 'Cobrado das OM', 'Parte da BNIC', 'Empenhado', 'Parte da BNIC no empenhado', 'Devido pelas OM no empenhado', 'Recebido das OM', 'Faltou das OM', 'BNIC pagou (recurso próprio)'];
