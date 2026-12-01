import { describe, expect, it } from 'vitest';
import { listaAdiantamentos, resumoPorCliente } from '../utils/adiantamentos';
import { diasParado, sugestaoSobra, validarDevolucao, validarSolicitacao } from '../utils/devolucaoAdiantamento';
import { conferirNovasBaixas } from '../utils/travaBaixa';

const doc = { id: 'd1', documentNumber: 'G471.2026.AC.1', client: 'Navio X', sector: 'COMOPNAV', command: 'C', date: '2026-10-01', totalValue: 1000, operation: 'ADIANTAMENTO' };
const baixa = { id: 'b1', documentId: 'd1', invoiceId: 'f1', amount: 300, date: '2026-10-20', tipoBaixa: 'ADIANTAMENTO' as const };
const fat = { id: 'f1', invoiceNumber: 'F-1', client: 'Navio X' };
const dev = (o: object) => ({ id: 'v1', documentId: 'd1', valor: 200, solicitadaEm: '2026-11-01', documento: 'Ofício 1', autorizadaPor: 'CC Fulano', status: 'SOLICITADA' as const, ...o });

describe('Sobras de adiantamento: devolução à OM', () => {
  it('o saldo só diminui quando a devolução está DEVOLVIDA', () => {
    const solicitada = listaAdiantamentos([doc], [baixa], [fat], [dev({})])[0];
    expect(solicitada).toMatchObject({ enviado: 1000, utilizado: 300, devolvido: 0, pendente: 200, saldo: 700 });
    const devolvida = listaAdiantamentos([doc], [baixa], [fat], [dev({ status: 'DEVOLVIDA', devolvidaEm: '2026-11-05' })])[0];
    expect(devolvida).toMatchObject({ devolvido: 200, pendente: 0, saldo: 500, ultimaMov: '2026-11-05' });
    expect(listaAdiantamentos([doc], [baixa], [fat], [dev({ status: 'CANCELADA' })])[0]).toMatchObject({ devolvido: 0, pendente: 0, saldo: 700 });
  });
  it('resumo por cliente soma devolvido e pendente', () => {
    const g = resumoPorCliente(listaAdiantamentos([doc], [baixa], [fat], [dev({}), dev({ id: 'v2', status: 'DEVOLVIDA', valor: 100, devolvidaEm: '2026-11-03' })]))[0];
    expect(g).toMatchObject({ devolvido: 100, pendente: 200, saldo: 600 });
  });
  it('sobra de pagamento também recebe devolução', () => {
    const pg = { ...doc, operation: 'PAGAMENTO', sobraAdiantamento: true, totalValue: 1000 };
    const pago = { id: 'b0', documentId: 'd1', invoiceId: 'f0', amount: 800, date: '2026-10-02', tipoBaixa: 'PAGAMENTO' as const };
    const l = listaAdiantamentos([pg], [pago], [{ id: 'f0', invoiceNumber: 'F-0', client: 'Navio X' }], [dev({ valor: 150, status: 'DEVOLVIDA', devolvidaEm: '2026-11-02' })])[0];
    expect(l).toMatchObject({ origem: 'SOBRA', enviado: 200, devolvido: 150, saldo: 50 });
  });
  it('a solicitação precisa de valor dentro do saldo livre, data, documento e quem autorizou', () => {
    const ok = { valor: 100, solicitadaEm: '2026-11-01', documento: 'Ofício 1', autorizadaPor: 'CC Fulano' };
    expect(validarSolicitacao(ok, 700, 0, '2026-11-30')).toEqual([]);
    expect(validarSolicitacao({ ...ok, valor: 800 }, 700, 0, '2026-11-30')[0]).toContain('passa do saldo livre');
    expect(validarSolicitacao({ ...ok, valor: 600 }, 700, 200, '2026-11-30')[0]).toContain('R$ 500,00');   // 200 já solicitados
    expect(validarSolicitacao({ ...ok, documento: ' ' }, 700, 0, '2026-11-30')[0]).toContain('documento');
    expect(validarSolicitacao({ ...ok, autorizadaPor: '' }, 700, 0, '2026-11-30')[0]).toContain('autorizou');
    expect(validarSolicitacao({ ...ok, solicitadaEm: '2026-12-01' }, 700, 0, '2026-11-30')[0]).toContain('futura');
  });
  it('a devolução não pode ser anterior à solicitação nem passar do saldo de agora', () => {
    expect(validarDevolucao('2026-11-01', '2026-11-05', 200, 700, '2026-11-30')).toEqual([]);
    expect(validarDevolucao('2026-11-10', '2026-11-05', 200, 700, '2026-11-30')[0]).toContain('anterior');
    expect(validarDevolucao('2026-11-01', '2026-11-05', 800, 700, '2026-11-30')[0]).toContain('R$ 700,00');
  });
  it('sugestão da sobra: sem faturas em aberto vira adiantamento; com faturas, aplicar nelas', () => {
    expect(sugestaoSobra(500, [])).toEqual({ enviarSugerido: true, emAberto: 0, valorEmAberto: 0 });
    expect(sugestaoSobra(500, [{ saldo: 0 }, { saldo: 0.001 }]).enviarSugerido).toBe(true);
    expect(sugestaoSobra(500, [{ saldo: 120.5 }, { saldo: 80 }])).toEqual({ enviarSugerido: false, emAberto: 2, valorEmAberto: 200.5 });
    expect(sugestaoSobra(0, []).enviarSugerido).toBe(false);
  });
  it('dias sem movimento', () => { expect(diasParado('2026-11-01', '2026-11-30')).toBe(29); });
  it('o valor já devolvido à OM não pode mais ser usado em fatura (trava de baixa)', () => {
    const base = { documentNumber: 'G471', operation: 'ADIANTAMENTO', totalValue: 1000, id: 'd1' };
    const f = [{ id: 'f9', invoiceNumber: 'F-9', value: 900 }];
    expect(conferirNovasBaixas({ doc: { ...base, devolvido: 0 }, itens: [{ faturaId: 'f9', valor: 900 }], faturas: f, baixasAtuais: [] })).toEqual([]);
    expect(conferirNovasBaixas({ doc: { ...base, devolvido: 300 }, itens: [{ faturaId: 'f9', valor: 900 }], faturas: f, baixasAtuais: [] })[0]).toContain('R$ 700,00');
  });
});

import { baixasParaVirarPagamento } from '../utils/baixas';
describe('ALTCRED que deixa de ser adiantamento', () => {
  const bs = [{ id: 'a', tipoBaixa: 'ADIANTAMENTO' as const }, { id: 'b', tipoBaixa: 'PAGAMENTO' as const }];
  it('as baixas de adiantamento viram pagamento', () => {
    expect(baixasParaVirarPagamento('ADIANTAMENTO', { operation: 'PAGAMENTO' }, bs).map(b => b.id)).toEqual(['a']);
  });
  it('não mexe quando continua adiantamento, quando já era pagamento ou quando tem sobra enviada para adiantamento', () => {
    expect(baixasParaVirarPagamento('ADIANTAMENTO', { operation: 'ADIANTAMENTO' }, bs)).toEqual([]);
    expect(baixasParaVirarPagamento('PAGAMENTO', { operation: 'PAGAMENTO' }, bs)).toEqual([]);
    expect(baixasParaVirarPagamento('ADIANTAMENTO', { operation: 'PAGAMENTO', sobraAdiantamento: true }, bs)).toEqual([]);
  });
});
