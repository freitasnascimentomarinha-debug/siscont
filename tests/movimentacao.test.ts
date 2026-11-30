import { describe, expect, it } from 'vitest';
import { FILTRO_VAZIO, Movimento, cardsMov, filtrarMov, periodoDe, resumoDoDia, usuariosMov } from '../utils/movimentacao';

const m = (o: Partial<Movimento>): Movimento => ({ dataHora: '2026-11-30T12:00:00Z', dataRef: null, tipo: 'FATURA_CADASTRADA', natureza: null, om: 'Corveta Barroso', comando: 'COMFORSUP', descricao: '91645-EL-10-2026-032-0', valor: 100, aplicado: null, sobra: null, usuario: null, idOrigem: 'x', tabelaOrigem: 'invoices', ...o });
const ms = [
  m({}), m({ tipo: 'RECEBIMENTO', natureza: 'Pagamento', valor: 40 }),
  m({ tipo: 'ALTCRED', natureza: 'Pagamento', valor: 1000, aplicado: 800, sobra: 200, usuario: 'ana@mb.br' }),
  m({ tipo: 'ALTCRED', natureza: 'Adiantamento', om: 'Fragata Liberal', valor: 3000, aplicado: 0, sobra: 3000 }),
  m({ tipo: 'ALTCRED', natureza: 'Pagamento + sobra', valor: 500, aplicado: 300, sobra: 200 }),
  m({ tipo: 'CADASTRO', natureza: 'OM', valor: null }),
];

describe('Relatório de Movimentação', () => {
  it('períodos rápidos', () => {
    expect(periodoDe('hoje', '2026-11-30')).toEqual({ de: '2026-11-30', ate: '2026-11-30' });
    expect(periodoDe('ontem', '2026-11-01')).toEqual({ de: '2026-10-31', ate: '2026-10-31' });
    expect(periodoDe('7dias', '2026-11-30')).toEqual({ de: '2026-11-24', ate: '2026-11-30' });
    expect(periodoDe('mes', '2026-11-30')).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
  });
  it('cards: pagamento e adiantamento nunca se misturam', () => {
    const c = cardsMov(ms);
    const por = Object.fromEntries(c.map(x => [x.id, x]));
    expect(por['ALTCRED:Pagamento']).toMatchObject({ qtd: 1, valor: 1000, sobra: 200 });
    expect(por['ALTCRED:Adiantamento']).toMatchObject({ qtd: 1, valor: 3000, sobra: 3000 });
    expect(por['ALTCRED:Pagamento + sobra']).toMatchObject({ qtd: 1, valor: 500 });
    expect(por['RECEBIMENTO']).toMatchObject({ qtd: 1, valor: 40 });
    expect(por['CADASTRO']).toMatchObject({ qtd: 1, valor: 0 });
  });
  it('filtros: tipo, natureza, busca sem acento e usuário', () => {
    expect(filtrarMov(ms, { ...FILTRO_VAZIO, tipo: 'ALTCRED' })).toHaveLength(3);
    expect(filtrarMov(ms, { ...FILTRO_VAZIO, tipo: 'ALTCRED', natureza: 'Adiantamento' })).toHaveLength(1);
    expect(filtrarMov(ms, { ...FILTRO_VAZIO, busca: 'LIBERAL' })).toHaveLength(1);
    expect(filtrarMov(ms, { ...FILTRO_VAZIO, busca: 'forca' })).toHaveLength(0);
    expect(filtrarMov(ms, { ...FILTRO_VAZIO, usuario: 'ana' })).toHaveLength(1);
    expect(filtrarMov(ms, { ...FILTRO_VAZIO, usuario: 'sem usuário' })).toHaveLength(5);
    expect(usuariosMov(ms)).toEqual(['ana@mb.br']);
  });
  it('resumo do dia (painel): conta tudo, soma só faturas e ALTCRED', () => {
    expect(resumoDoDia(ms)).toEqual({ lancamentos: 6, valor: 4600 });
  });
});
