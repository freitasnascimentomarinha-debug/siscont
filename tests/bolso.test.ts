import { describe, expect, it } from 'vitest';
import { calcularBolso, caixa901, quadroContas, totaisPorFamilia } from '../utils/bolso';

const base = {
  cotaBNIC: 1000, inadimplencia: 200, consumoBase: 300, estouro: 50,
  contasFuncionamento: [{ chave: 'B.4D0.FC', entrou: 6275000, repassado: 0, empenhado: 6290000 }, { chave: 'G.424.FC', entrou: 500, repassado: 100, empenhado: 200 }],
  caixa: { entrou: 10000, empenhado: 7000, repassado: 1000 }, aReceber: { total: 5000, vencido: 3000 },
};

describe('o que sai do bolso', () => {
  it('funcionamento sem recurso: só o que passou do que entrou, por conta', () => {
    const r = calcularBolso(base);
    expect(r.funcionamento).toEqual([{ chave: 'B.4D0.FC', entrou: 6275000, gasto: 6290000, semRecurso: 15000 }, { chave: 'G.424.FC', entrou: 500, gasto: 300, semRecurso: 0 }]);
    expect(r.itens.find(i => i.id === 'funcionamento')!.valor).toBe(15000);
  });
  it('total soma só os itens marcados', () => {
    expect(calcularBolso(base).totalBolso).toBe(1000 + 200 + 300 + 50 + 15000);
    expect(calcularBolso(base, new Set(['cota', 'inadimplencia'] as const)).totalBolso).toBe(1200);
    expect(calcularBolso(base, new Set()).totalBolso).toBe(0);
  });
  it('caixa do 901.16 e a receber', () => {
    const r = calcularBolso(base);
    expect(r.caixa.resultado).toBe(2000);
    expect(r.aReceber).toEqual({ total: 5000, vencido: 3000 });
  });
});

describe('caixa do 901.16 pelos documentos', () => {
  const rec = (s?: string | null) => !s || /^processada$/i.test(s);
  const d = (o: any) => ({ documentType: 'ALTCRED', operation: 'PAGAMENTO', totalValue: 100, date: '2026-03-10', situacaoSiplad: 'Processada', pendencia: null, ...o });
  it('abre o que as OM mandaram; ignora GRU, pendência e não processada', () => {
    const r = caixa901([
      d({}), d({ operation: 'ADIANTAMENTO', totalValue: 50 }), d({ operation: 'OUTROS', totalValue: 25 }), d({ operation: 'SAIDA', totalValue: 40 }),
      d({ documentType: 'GRU' }), d({ pendencia: 'conferir' }), d({ situacaoSiplad: 'Não processada' }), d({ date: '2026-05-01' }),
    ], { de: '2026-01', ate: '2026-03' }, rec);
    expect(r).toEqual({ faturas: 100, adiantamentos: 50, outros: 25, passagem: 0, entrou: 175, repassado: 40 });
  });
  it('dinheiro que entra como OUTROS e sai na mesma quantia é de passagem: sai das duas pontas', () => {
    const r = caixa901([d({ operation: 'OUTROS', totalValue: 700 }), d({ operation: 'SAIDA', totalValue: 700 }), d({ operation: 'SAIDA', totalValue: 30 }), d({ operation: 'OUTROS', totalValue: 5 })], { de: '2026-01', ate: '2026-03' }, rec);
    expect(r).toMatchObject({ passagem: 700, outros: 5, entrou: 5, repassado: 30 });
  });
});

describe('ALTCRED que entrou em outra conta', () => {
  const rec = () => true;
  const d = (o: any) => ({ documentType: 'ALTCRED', operation: 'PAGAMENTO', totalValue: 100, date: '2026-03-10', situacaoSiplad: 'Processada', pendencia: null, documentNumber: 'X1', ...o });
  it('não conta no 901.16 o documento cujo crédito entrou em outra conta', () => {
    const r = caixa901([d({}), d({ documentNumber: 'X2', totalValue: 40 })], { de: '2026-01', ate: '2026-03' }, rec, new Set(['X1']));
    expect(r).toMatchObject({ faturas: 40, entrou: 40 });
  });
});

describe('contas por tipo', () => {
  it('soma entrou, gasto e saldo por tipo', () => {
    const r = totaisPorFamilia([
      { familia: 'RANCHO', entrou: 100, repassado: 0, empenhado: 30 }, { familia: 'RANCHO', entrou: 50, repassado: 10, empenhado: 20 },
      { familia: 'SOBRAS', entrou: 0, repassado: 0, empenhado: 5 },
    ], ['RANCHO', 'SOBRAS', 'FUNCIONAMENTO']);
    expect(r).toEqual([{ familia: 'RANCHO', contas: 2, entrou: 150, empenhado: 50, repassado: 10, gasto: 60, saldo: 90 }, { familia: 'SOBRAS', contas: 1, entrou: 0, empenhado: 5, repassado: 0, gasto: 5, saldo: -5 }, { familia: 'FUNCIONAMENTO', contas: 0, entrou: 0, empenhado: 0, repassado: 0, gasto: 0, saldo: 0 }]);
  });
});

describe('crédito por conta', () => {
  const c = (chave: string, familia: string, entrou: number, empenhado: number, repassado = 0) => ({ chave, familia, entrou, empenhado, repassado });
  it('saldo de crédito por conta; sem crédito e crédito menor aparecem como crédito não registrado, nunca como gasto', () => {
    const q = quadroContas({ entrou: 1000, repassado: 100, empenhado: 600 }, [c('B.4D0.FC', 'FUNCIONAMENTO', 100, 150), c('G.471.FC', 'FUNCIONAMENTO', 0, 40), c('B.441.01', 'RANCHO', 500, 500), c('Z', 'SOBRAS', 10, 4), c('X', 'R90116', 9, 9), c('Y.167.OP', 'OUTROS', 43, 2043)]);
    expect(q.linhas.map(l => [l.chave, l.saldo, l.aVerificar, l.situacao])).toEqual([
      ['901.16', 300, 0, 'SOBRA'], ['B.441.01', 0, 0, 'FECHADA'], ['B.4D0.FC', 0, 50, 'CREDITO_MENOR'], ['G.471.FC', 0, 40, 'SEM_CREDITO'], ['Z', 6, 0, 'SOBRA']]);
    expect(q).toMatchObject({ entrou: 1610, repassado: 100, empenhado: 1294, saldoCredito: 306, aVerificar: 90 });
    // contas "Outros PI" ficam à parte, fora dos totais
    expect(q.aDecidir.linhas.map(l => [l.chave, l.aVerificar])).toEqual([['Y.167.OP', 2000]]);
    expect(q.aDecidir).toMatchObject({ entrou: 43, empenhado: 2043, aVerificar: 2000 });
  });
});
