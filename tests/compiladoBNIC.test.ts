import { describe, expect, it } from 'vitest';
import { RubricaGasto, SaidaGasto, montarGastos, utilidadesDaBase } from '../utils/gastosBNIC';
import { compiladoBNIC, inadimplenciaPorRubrica } from '../utils/compiladoBNIC';

const R = (numero: number, vigente: number, omLiquido: number, cotaBNIC: number, inadimplencia = 0): RubricaGasto => ({ numero, descricao: `Rubrica ${numero}`, tipo: 'TC', vigente, omLiquido, cotaBNIC, inadimplencia });
const S = (id: number, rub: number, valor: number): SaidaGasto => ({ id: `s${id}`, date: '2026-03-10', value: valor, client: 'F', documentNumber: `NE${id}`, rubricaNumero: rub, categoria: null });
const ANO = { de: '2026-01', ate: '2026-12' };

describe('o que a BNIC gasta nas rubricas: cota + acima do previsto + taxa das OM não paga', () => {
  it('rubrica 10: a cota é fixa; o que passa do previsto é estouro (só quando empenha mais que o orçado)', () => {
    const rubricas = [R(10, 1000, 1000, 150)];
    const g = montarGastos(rubricas, [S(1, 10, 1300)], ANO, { tcRecebida: 600 });
    const l = g.grupos[0].linhas[0];
    expect(l).toMatchObject({ previsto: 1000, empenhado: 1300, recebido: 600, cotaBNIC: 150, estouro: 300 });
    expect(g.totais).toMatchObject({ cotaBNIC: 150, estouro: 300 });
    expect(compiladoBNIC(g, []).rubricas).toBe(450);   // cota 150 + estouro 300 (sem taxa não paga)
  });
  it('empenhado abaixo do previsto: não há estouro (nunca negativo)', () => {
    const rubricas = [R(10, 1000, 1000, 150)];
    const g = montarGastos(rubricas, [S(1, 10, 300)], ANO, { tcRecebida: 600 });
    expect(g.grupos[0].linhas[0].estouro).toBe(0);
  });
  it('o compilado soma cota + estouro + taxa das OM vencida e não paga + o consumo próprio da base', () => {
    const rubricas = [R(10, 1000, 1000, 150, 150), R(11, 500, 500, 50, 0)];   // a taxa vencida e não paga já vem dividida por rubrica: 150 na rubrica 10
    const g = montarGastos(rubricas, [S(1, 10, 1300), S(2, 11, 400)], ANO, { tcRecebida: 600 });
    const u = utilidadesDaBase([{ competencia: '2026-03', sigla: 'AE', omId: 'bnic', quantidade: 100, valor: 5000 }, { competencia: '2026-03', sigla: 'EL', omId: 'bnic', quantidade: 10, valor: 2000 }], 'bnic', ANO, [{ sigla: 'AE', nome: 'Água e Esgoto' }, { sigla: 'EL', nome: 'Energia Elétrica' }]);
    const c = compiladoBNIC(g, u, 100);    // + 100 de OM sem parcela no rateio (só no total)
    expect(c.cotaFixa).toBe(200);         // 150 + 50
    expect(c.estouro).toBe(300);          // só a rubrica 10 passou do previsto (1.300 − 1.000)
    expect(c.inadimplencia).toBe(250);
    expect(c.rubricas).toBe(750);         // 200 + 300 + 250
    expect(c.linhas.map(x => [x.rotulo, x.valor])).toEqual([
      ['Rubricas da taxa: cota da BNIC', 200], ['Rubricas da taxa: empenhado acima do previsto', 300], ['Rubricas da taxa: taxa das OM vencida e não paga', 250], ['Água e Esgoto', 5000], ['Energia Elétrica', 2000]]);
    expect(c.total).toBe(7750);           // 750 nas rubricas + 7.000 de consumo
  });
  it('sem inadimplência informada, o compilado fecha só com cota + estouro', () => {
    const g = montarGastos([R(1, 100, 100, 20)], [S(1, 1, 60)], ANO, { tcRecebida: 48 });
    const c = compiladoBNIC(g, []);
    expect(c.inadimplencia).toBe(0); expect(c.rubricas).toBe(20); expect(c.total).toBe(20);
  });
});

describe('taxa vencida e não paga, dividida por rubrica pelo proporcional de cada OM', () => {
  it('a fatura de uma OM se divide na proporção das parcelas dela; OM sem parcela vai só para o total', () => {
    const parcelas = { amrj: { 10: 600, 12: 400 }, dim: { 10: 100, 12: 100, 7: 200 } };
    const r = inadimplenciaPorRubrica([{ omId: 'amrj', saldo: 1000 }, { omId: 'dim', saldo: 400 }, { omId: 'outra', saldo: 50 }, { omId: null, saldo: 10 }], parcelas);
    expect(r.porRubrica[10]).toBe(700);   // 60% de 1.000 + 25% de 400
    expect(r.porRubrica[12]).toBe(500);   // 40% de 1.000 + 25% de 400
    expect(r.porRubrica[7]).toBe(200);    // 50% de 400
    expect(r.semRateio).toBe(60);
    expect(Object.values(r.porRubrica).reduce((s, v) => s + v, 0) + r.semRateio).toBe(1460);   // tudo foi distribuído
  });
});
