import { describe, expect, it } from 'vitest';
import { RubricaGasto, SaidaGasto, montarGastos } from '../utils/gastosBNIC';
import { descricaoDaSelecao, empenhosDaSelecao, filtrarGastos, selecaoCompleta } from '../utils/selecaoGastos';

const R = (numero: number, descricao: string, vigente: number): RubricaGasto => ({ numero, descricao, tipo: 'TC', vigente, omLiquido: vigente });
const S = (id: number, rub: number | null, valor: number, categoria: string | null = null): SaidaGasto => ({ id: `s${id}`, date: '2026-03-10', value: valor, client: `F${id}`, documentNumber: `NE${id}`, rubricaNumero: rub, categoria });

describe('seleção do relatório de Gastos da BNIC', () => {
  const rubricas = [R(12, 'Limpeza e conservação', 1000), R(20, 'Elevadores', 500), R(7, 'Extintores', 200)];
  const saidas = [S(1, 12, 400), S(2, 20, 100), S(3, 7, 50), S(4, null, 700, 'ENERGIA'), S(5, null, 300, 'AGUA')];
  const g = montarGastos(rubricas, saidas, { de: '2026-01', ate: '2026-12' }, { tcRecebida: 170 });

  it('com tudo marcado, os totais são os do relatório completo', () => {
    const sel = selecaoCompleta(g, []);
    const esc = empenhosDaSelecao(saidas, new Set([12, 20, 7]), sel);
    expect(esc).toHaveLength(5);
    const f = filtrarGastos(g, sel, [], esc.length);
    expect(f.totais.previsto).toBe(g.totais.previsto); expect(f.totais.empenhado).toBe(g.totais.empenhado); expect(f.totais.recebido).toBe(g.totais.recebido);
  });
  it('desmarcar rubricas e categorias refaz os totais só com o que ficou', () => {
    const sel = selecaoCompleta(g, []);
    sel.rubricas.delete(20); sel.rubricas.delete(7); sel.categorias.delete('AGUA');
    const esc = empenhosDaSelecao(saidas, new Set([12, 20, 7]), sel);
    expect(esc.map(s => s.documentNumber).sort()).toEqual(['NE1', 'NE4']);          // rubrica 12 + energia sem rubrica
    const f = filtrarGastos(g, sel, [], esc.length);
    expect(f.grupos.flatMap(x => x.linhas.map(l => l.numero))).toEqual([12]);
    expect(f.totais).toMatchObject({ previsto: 1000, empenhadoRubricas: 400, empenhadoSemRubrica: 700, empenhado: 1100, saldo: 600, qtdEmpenhos: 2 });
    expect(f.semRubrica.map(x => x.categoria)).toEqual(['ENERGIA']);
    // o recebido da rubrica continua o do cálculo completo (peso entre TODAS as rubricas): 170 × 1000/1700
    expect(f.totais.recebido).toBe(100);
  });
  it('descreve a seleção em palavras', () => {
    const sel = selecaoCompleta(g, []); sel.rubricas.delete(20);
    expect(descricaoDaSelecao(g, [], sel)).toMatch(/2 de 3 rubricas · 2 de 2 categorias sem rubrica/);
  });
});
