import { describe, expect, it } from 'vitest';
import { calcularBolso, caixaDosDocumentos, fluxoBNIC, totaisPorFamilia } from '../utils/bolso';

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
  it('conta entradas e repasses do período; ignora GRU, pendência e não processada', () => {
    const r = caixaDosDocumentos([
      d({}), d({ operation: 'ADIANTAMENTO', totalValue: 50 }), d({ operation: 'OUTROS', totalValue: 25 }), d({ operation: 'SAIDA', totalValue: 40 }),
      d({ documentType: 'GRU' }), d({ pendencia: 'conferir' }), d({ situacaoSiplad: 'Não processada' }), d({ date: '2026-05-01' }),
    ], { de: '2026-01', ate: '2026-03' }, rec);
    expect(r).toEqual({ entrou: 175, repassado: 40 });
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

describe('fluxo da BNIC', () => {
  it('recebeu × gastou por origem e no total', () => {
    const f = fluxoBNIC({ entrou: 1000, empenhado: 600, repassado: 100 }, [{ familia: 'RANCHO', entrou: 500, empenhado: 450, repassado: 0 }, { familia: 'OUTROS', entrou: 0, empenhado: 20, repassado: 5 }], x => x);
    expect(f.linhas.map(l => [l.origem, l.recebeu, l.gastou, l.saldo])).toEqual([['901.16 (recursos das OM)', 1000, 700, 300], ['RANCHO', 500, 450, 50], ['OUTROS', 0, 25, -25]]);
    expect(f.total).toEqual({ origem: 'Total', recebeu: 1500, empenhado: 1070, repassado: 105, gastou: 1175, saldo: 325 });
  });
});
