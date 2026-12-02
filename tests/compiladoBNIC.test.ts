import { describe, expect, it } from 'vitest';
import { RubricaGasto, SaidaGasto, montarGastos, utilidadesDaBase } from '../utils/gastosBNIC';
import { compiladoBNIC } from '../utils/compiladoBNIC';

const R = (numero: number, vigente: number, omLiquido: number, cotaBNIC: number): RubricaGasto => ({ numero, descricao: `Rubrica ${numero}`, tipo: 'TC', vigente, omLiquido, cotaBNIC });
const S = (id: number, rub: number, valor: number): SaidaGasto => ({ id: `s${id}`, date: '2026-03-10', value: valor, client: 'F', documentNumber: `NE${id}`, rubricaNumero: rub, categoria: null });

describe('o que a BNIC gastou (parte da própria base)', () => {
  it('rubrica 10: previsto, empenhado, recebido das OM, cota fixa da BNIC e o que a BNIC pagou do caixa', () => {
    // previsto 1.000 (as OM, com a cota da BNIC, já estão dentro disso); empenhado 1.300 (estouro de 300); as OM transferiram 600
    const rubricas = [R(10, 1000, 1000, 150)];
    const g = montarGastos(rubricas, [S(1, 10, 1300)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 600 });
    const l = g.grupos[0].linhas[0];
    expect(l).toMatchObject({ previsto: 1000, empenhado: 1300, recebido: 600, cotaBNIC: 150, bnicPagou: 700 });   // 1.300 − 600
    expect(g.totais).toMatchObject({ cotaBNIC: 150, bnicPagou: 700 });
  });
  it('se as OM pagaram mais que o empenhado, a BNIC não pagou nada do caixa (nunca negativo)', () => {
    const rubricas = [R(10, 1000, 1000, 150)];
    const g = montarGastos(rubricas, [S(1, 10, 300)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 600 });
    expect(g.grupos[0].linhas[0].bnicPagou).toBe(0);
  });
  it('o compilado soma o que a BNIC pagou nas rubricas ao consumo próprio da base', () => {
    const rubricas = [R(10, 1000, 1000, 150)];
    const g = montarGastos(rubricas, [S(1, 10, 1300)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 600 });
    const u = utilidadesDaBase([{ competencia: '2026-03', sigla: 'AE', omId: 'bnic', quantidade: 100, valor: 5000 }, { competencia: '2026-03', sigla: 'EL', omId: 'bnic', quantidade: 10, valor: 2000 }], 'bnic', { de: '2026-01', ate: '2026-12' }, [{ sigla: 'AE', nome: 'Água e Esgoto' }, { sigla: 'EL', nome: 'Energia Elétrica' }]);
    const c = compiladoBNIC(g, u);
    expect(c.linhas.map(x => [x.rotulo, x.valor])).toEqual([['Rubricas da taxa (pago do caixa da BNIC)', 700], ['Água e Esgoto', 5000], ['Energia Elétrica', 2000]]);
    expect(c.total).toBe(7700);
    expect(c.cotaFixa).toBe(150); expect(c.acimaDaCota).toBe(550);   // pagou 700, cota 150: 550 a mais (estouro e OM que não pagaram)
    expect(c.suaParteNoEmpenhado).toBe(195);                       // 150 × 1.300 ÷ 1.000: a parte da BNIC no que foi empenhado
    expect(c.alemDaSuaParte).toBe(505);                            // pagou 700, a parte dela era 195: cobriu 505 dos outros
  });
});

describe('a parte da BNIC no que já foi empenhado (exemplo simples)', () => {
  it('prevê 100 (BNIC 20), empenhou 60: a parte da BNIC é 12; se as OM pagaram 48, a BNIC pagou 12 do caixa e só a parte dela', () => {
    const rubricas = [R(1, 100, 100, 20)];
    const g = montarGastos(rubricas, [S(1, 1, 60)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 48 });
    const c = compiladoBNIC(g, []);
    expect(c.suaParteNoEmpenhado).toBe(12); expect(g.totais.bnicPagou).toBe(12); expect(c.alemDaSuaParte).toBe(0);
  });
  it('se as OM pagaram só 30 dos 48 que deviam, a BNIC pagou 30 do caixa: 18 além da parte dela', () => {
    const rubricas = [R(1, 100, 100, 20)];
    const g = montarGastos(rubricas, [S(1, 1, 60)], { de: '2026-01', ate: '2026-12' }, { tcRecebida: 30 });
    const c = compiladoBNIC(g, []);
    expect(g.totais.bnicPagou).toBe(30); expect(c.alemDaSuaParte).toBe(18);
  });
});
