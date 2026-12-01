import { describe, expect, it } from 'vitest';
import { RubricaGasto, SaidaGasto, montarGastos } from '../utils/gastosBNIC';
import { contasPagas } from '../utils/quemPagou';

const rub = (numero: number, vigente: number, omLiquido: number): RubricaGasto => ({ numero, descricao: `Rubrica ${numero}`, tipo: 'TC', vigente, omLiquido });
const emp = (n: number, valor: number, r: number): SaidaGasto => ({ id: `s${n}`, date: '2026-03-10', value: valor, client: 'F', documentNumber: `NE${n}`, rubricaNumero: r, categoria: null });

describe('quem pagou a conta da taxa condominial', () => {
  it('separa a parte da BNIC, o devido pelas OM, o que as OM pagaram e o que a BNIC cobriu', () => {
    // rubrica 1: previsto 1.000, as OM pagam 800 e a BNIC 200; empenhado 500; as OM transferiram 300 no período (rateado entre as rubricas)
    const rubricas = [rub(1, 1000, 800)];
    const g = montarGastos(rubricas, [emp(1, 500, 1)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 300 });
    const c = contasPagas(rubricas, g);
    const l = c.linhas[0];
    expect(l).toMatchObject({ previsto: 1000, cobradoOM: 800, parteBNIC: 200, empenhado: 500, parteBNICEmpenhada: 100, devidoOMEmpenhado: 400, recebido: 300 });
    expect(l.faltouOM).toBe(100);      // as OM deviam 400 do empenhado e pagaram 300
    expect(l.bnicPagou).toBe(200);     // 500 empenhados − 300 recebidos = 100 (parte) + 100 (inadimplência das OM)
    expect(l.bnicPagou).toBe(l.parteBNICEmpenhada + l.faltouOM);
  });
  it('se as OM pagaram mais do que o devido no empenhado, não sobra falta e a BNIC só paga a sua parte', () => {
    const rubricas = [rub(1, 1000, 800)];
    const g = montarGastos(rubricas, [emp(1, 500, 1)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 400 });
    const l = contasPagas(rubricas, g).linhas[0];
    expect(l.faltouOM).toBe(0);
    expect(l.bnicPagou).toBe(100);
  });
  it('total soma as rubricas', () => {
    const rubricas = [rub(1, 1000, 800), rub(2, 500, 500)];
    const g = montarGastos(rubricas, [emp(1, 500, 1), emp(2, 100, 2)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 0 });
    const c = contasPagas(rubricas, g);
    expect(c.total.empenhado).toBe(600);
    expect(c.total.bnicPagou).toBe(600);   // as OM não pagaram nada
    expect(c.total.faltouOM).toBe(500);    // 400 (rubrica 1) + 100 (rubrica 2)
  });
});
