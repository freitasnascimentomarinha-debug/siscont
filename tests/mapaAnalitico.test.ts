import { describe, it, expect } from 'vitest';
import { CAB_MAPA, CAB_PDF_ARVORE, CreditoMapa, FaturaMapa, OMRef, linhasArvorePdf, clientesDoMapa, creditosDoMapa, creditosDoMapaLista, faturasDaFaixaMapa, faturasDoMapa, idadeDaDivida, idsDoMapa, linhasMapa, maioresOMs, montarMapa } from '../utils/mapaAnalitico';

const oms: OMRef[] = [
  { omId: 'a', nome: 'Diretoria Industrial da Marinha', setor: 'DGMM', comando: '40030 - Diretoria Industrial da Marinha' },
  { omId: 'b', nome: 'Arsenal de Marinha do Rio de Janeiro', setor: 'DGMM', comando: '41000 - Arsenal de Marinha do Rio de Janeiro' },
  { omId: 'c', nome: 'Comando Alfa', setor: 'COMOPNAV', comando: '81000 - Comando Alfa' },
];
const f = (id: string, omId: string | null, client: string, saldo: number, venc: string, extra: Partial<FaturaMapa> = {}): FaturaMapa =>
  ({ id, omId, client, sector: 'DGMM', command: 'texto livre da fatura', numero: `N-${id}`, tipo: 'TC', vencimento: venc, saldo, ...extra });
const cr = (id: string, client: string, valor: number, extra: Partial<CreditoMapa> = {}): CreditoMapa =>
  ({ id, client, sector: 'DGMM', command: 'outro texto do documento', numero: `AC-${id}`, valor, ...extra });
const hoje = '2026-11-10';

describe('mapa analítico', () => {
  it('o crédito encontra a dívida da mesma OM mesmo com setor/comando diferentes no texto', () => {
    const m = montarMapa([f('1', 'a', 'Diretoria Industrial da Marinha', 1000, '2026-10-01')], [cr('1', 'Diretoria Industrial da Marinha', 400)], oms, { hoje });
    const cli = m.setores[0].filhos[0].filhos[0];
    expect(m.setores).toHaveLength(1);                          // um só ramo (não separa crédito em outro comando)
    expect(m.setores[0].filhos[0].nome).toBe('40030 - Diretoria Industrial da Marinha'); // comando do cadastro
    expect(cli).toMatchObject({ divida: 1000, credito: 400, liquido: 600, sobra: 0 });
  });
  it('"só dívida" (cartão Dívida em aberto) tira as OM que só têm crédito, e os totais acompanham', () => {
    const fs = [f('1', 'a', 'Diretoria Industrial da Marinha', 1000, '2026-10-01')];
    const cs = [cr('1', 'Arsenal de Marinha do Rio de Janeiro', 5000), cr('2', 'Diretoria Industrial da Marinha', 300)];
    const todas = montarMapa(fs, cs, oms, { hoje });
    expect(clientesDoMapa(todas).map(c => c.nome).sort()).toEqual(['Arsenal de Marinha do Rio de Janeiro', 'Diretoria Industrial da Marinha']);
    const soDivida = montarMapa(fs, cs, oms, { hoje, soDivida: true });
    expect(clientesDoMapa(soDivida).map(c => c.nome)).toEqual(['Diretoria Industrial da Marinha']);
    expect(soDivida.total).toMatchObject({ divida: 1000, credito: 300, sobra: 0 });   // o crédito do Arsenal saiu do total
  });
  it('sem créditos: só faturas (vencidas/a vencer), sem OM de só crédito e sem colunas de crédito no Excel', () => {
    const fs = [f('1', 'a', 'Diretoria Industrial da Marinha', 1000, '2026-10-01'), f('2', 'a', 'Diretoria Industrial da Marinha', 300, '2099-12-31')];
    const cs = [cr('1', 'Arsenal de Marinha do Rio de Janeiro', 5000), cr('2', 'Diretoria Industrial da Marinha', 300)];
    const m = montarMapa(fs, [], oms, { hoje, faturas: 'vencidas' });
    expect(clientesDoMapa(m).map(c => c.nome)).toEqual(['Diretoria Industrial da Marinha']);
    expect(m.total).toMatchObject({ divida: 1000, vencido: 1000, credito: 0, liquido: 1000 });
    expect(linhasMapa(m, true).every(l => l.length === 8)).toBe(true);
    expect(montarMapa(fs, cs, oms, { hoje, faturas: 'vencidas' }).total.credito).toBeGreaterThan(0);
  });
  it('escolher várias OM à mão: o mapa e os totais mostram só elas (vazio = todas)', () => {
    const fs = [f('1', 'a', 'Diretoria Industrial da Marinha', 1000, '2026-10-01'), f('2', 'b', 'Arsenal de Marinha do Rio de Janeiro', 500, '2026-10-01'), f('3', 'c', 'Comando Alfa', 200, '2026-12-01')];
    const todas = montarMapa(fs, [], oms, { hoje });
    expect(todas.total.divida).toBe(1700);
    const duas = montarMapa(fs, [], oms, { hoje, oms: ['Diretoria Industrial da Marinha', 'Comando Alfa'] });
    expect(duas.total.divida).toBe(1200);
    expect(clientesDoMapa(duas).map(c => c.nome).sort()).toEqual(['Comando Alfa', 'Diretoria Industrial da Marinha']);
    expect(montarMapa(fs, [], oms, { hoje, oms: [] }).total.divida).toBe(1700);
  });
  it('crédito de uma OM não abate a dívida de outra; o que sobra é informado', () => {
    const m = montarMapa([f('1', 'a', 'Diretoria Industrial da Marinha', 1000, '2026-10-01')], [cr('1', 'Arsenal de Marinha do Rio de Janeiro', 5000)], oms, { hoje });
    expect(m.total).toMatchObject({ divida: 1000, credito: 5000, liquido: 1000, sobra: 5000 });
  });
  it('cada nível é a soma dos filhos e o total é a soma do que cada OM deve', () => {
    const m = montarMapa([f('1', 'a', 'x', 1000, '2026-10-01'), f('2', 'b', 'x', 300, '2026-12-01'), f('3', 'c', 'x', 50, '2026-10-02')],
      [cr('1', 'Diretoria Industrial da Marinha', 400), cr('2', 'Arsenal de Marinha do Rio de Janeiro', 1000)], oms, { hoje });
    const dgmm = m.setores.find(s => s.nome === 'DGMM')!;
    expect(dgmm.liquido).toBe(dgmm.filhos.reduce((s, c) => s + c.liquido, 0));
    expect(m.total.liquido).toBe(m.setores.reduce((s, x) => s + x.liquido, 0));
    expect(m.total).toMatchObject({ divida: 1350, credito: 1400, liquido: 650, sobra: 700 }); // DIM 600 + Arsenal 0 (sobra 700) + Alfa 50
  });
  it('separa vencido de a vencer e calcula o atraso', () => {
    const m = montarMapa([f('1', 'a', 'x', 100, '2026-11-01'), f('2', 'a', 'x', 40, '2026-11-30')], [], oms, { hoje });
    const cli = m.setores[0].filhos[0].filhos[0];
    expect(cli).toMatchObject({ vencido: 100, aVencer: 40, qtd: 2 });
    expect(cli.faturas!.map(x => x.atraso)).toEqual([9, 0]);
  });
  it('crédito de nome desconhecido fica em nó próprio, marcado como sem cadastro', () => {
    const m = montarMapa([], [cr('1', '40001 - RT DGMM', 5210.74)], oms, { hoje });
    expect(m.setores[0].filhos[0].filhos[0]).toMatchObject({ semCadastro: true, sobra: 5210.74, liquido: 0 });
  });
  it('fatura sem vínculo é ligada pelo nome do cliente à OM do cadastro', () => {
    const m = montarMapa([f('1', null, 'Arsenal de Marinha do Rio de Janeiro', 10, '2026-12-01')], [], oms, { hoje });
    expect(m.setores[0].filhos[0].nome).toBe('41000 - Arsenal de Marinha do Rio de Janeiro');
  });
  it('ordena por valor a pagar (padrão), dívida ou nome; busca e só com valor', () => {
    const fs = [f('1', 'a', 'x', 100, '2026-12-01'), f('2', 'b', 'x', 900, '2026-12-01'), f('3', 'c', 'x', 500, '2026-12-01')];
    const nomes = (m: ReturnType<typeof montarMapa>) => m.setores.flatMap(s => s.filhos.flatMap(c => c.filhos.map(x => x.nome)));
    expect(nomes(montarMapa(fs, [], oms, { hoje }))).toEqual(['Arsenal de Marinha do Rio de Janeiro', 'Diretoria Industrial da Marinha', 'Comando Alfa']);
    expect(nomes(montarMapa(fs, [], oms, { hoje, ordem: 'nome' }))).toEqual(['Comando Alfa', 'Diretoria Industrial da Marinha', 'Arsenal de Marinha do Rio de Janeiro']); // comandos em ordem de nome (com o código: 40030 antes de 41000)
    expect(nomes(montarMapa(fs, [], oms, { hoje, busca: 'alfa' }))).toEqual(['Comando Alfa']);
    expect(nomes(montarMapa(fs, [], oms, { hoje, busca: 'n-2' }))).toEqual(['Arsenal de Marinha do Rio de Janeiro']);
    expect(nomes(montarMapa(fs, [cr('1', 'Comando Alfa', 500)], oms, { hoje, soComValor: true }))).not.toContain('Comando Alfa');
  });
  it('linhas para o Excel e ids para expandir tudo', () => {
    const m = montarMapa([f('1', 'a', 'x', 100, '2026-12-01')], [], oms, { hoje });
    const l = linhasMapa(m);
    expect(l[0][0]).toBe('Setor'); expect(l[l.length - 1][0]).toBe('TOTAL'); expect(l[1][6]).toBe(100);
    expect(idsDoMapa(m, 'cliente')).toHaveLength(3); expect(idsDoMapa(m, 'setor')).toHaveLength(1);
  });
});

describe('crédito devolvido por fatura cancelada pertence à OM da fatura', () => {
  const doc = (id: string, client: string, available: number) => ({ id, client, sector: 'DGMM', command: client, numero: `AC-${id}`, availableValue: available });
  const fat = [{ id: 'f1', invoiceNumber: '41000-TC-09-2025-002-0', omId: 'b', client: 'Arsenal de Marinha do Rio de Janeiro', isCanceled: true }, { id: 'f2', omId: 'a', client: 'Diretoria Industrial da Marinha', isCanceled: false }];
  it('RT DGMM (sem OM) paga fatura do Arsenal que foi cancelada: o crédito é do Arsenal', () => {
    const c = creditosDoMapa([doc('d1', '40001 - RT DGMM', 5210.74)], [{ documentId: 'd1', invoiceId: 'f1', amount: 5210.74 }], fat, oms);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ client: 'Arsenal de Marinha do Rio de Janeiro', valor: 5210.74 });
    expect(c[0].origem).toContain('41000-TC-09-2025-002-0');
    const m = montarMapa([], c, oms, { hoje });
    expect(m.setores[0].filhos[0].filhos[0]).toMatchObject({ nome: 'Arsenal de Marinha do Rio de Janeiro', sobra: 5210.74, semCadastro: false });
  });
  it('parte devolvida vai para a OM da fatura e o resto continua com o cliente do documento', () => {
    const c = creditosDoMapa([doc('d1', 'Comando Alfa', 100)], [{ documentId: 'd1', invoiceId: 'f1', amount: 60 }, { documentId: 'd1', invoiceId: 'f2', amount: 500 }], fat, oms);
    expect(c.map(x => [x.client, x.valor])).toEqual([['Arsenal de Marinha do Rio de Janeiro', 60], ['Comando Alfa', 40]]);
  });
  it('sem baixa em fatura cancelada o crédito fica todo com o cliente do documento; nunca passa do saldo', () => {
    expect(creditosDoMapa([doc('d1', 'Comando Alfa', 70)], [{ documentId: 'd1', invoiceId: 'f2', amount: 10 }], fat, oms).map(x => [x.client, x.valor])).toEqual([['Comando Alfa', 70]]);
    const c = creditosDoMapa([doc('d1', 'Comando Alfa', 30)], [{ documentId: 'd1', invoiceId: 'f1', amount: 60 }], fat, oms);
    expect(c.map(x => [x.client, x.valor])).toEqual([['Arsenal de Marinha do Rio de Janeiro', 30]]);
  });
});

describe('mapa interativo: listas, foco e gráficos', () => {
  const fs = [f('1', 'a', 'x', 1000, '2026-10-01'), f('2', 'a', 'x', 300, '2026-12-01'), f('3', 'b', 'x', 700, '2026-05-01'), f('4', 'c', 'x', 50, '2026-12-31')];
  const crs = [cr('1', 'Diretoria Industrial da Marinha', 400)];
  const m = montarMapa(fs, crs, oms, { hoje });

  it('lista todas as faturas e só as vencidas, com OM, setor e atraso', () => {
    expect(faturasDoMapa(m)).toHaveLength(4);
    const venc = faturasDoMapa(m, x => x.vencimento < hoje);
    expect(venc.map(x => x.numero).sort()).toEqual(['N-1', 'N-3']);
    expect(venc.find(x => x.numero === 'N-3')).toMatchObject({ om: 'Arsenal de Marinha do Rio de Janeiro', setor: 'DGMM', atraso: 193 });
  });
  it('lista os créditos com a OM dona', () => {
    expect(creditosDoMapaLista(m)).toEqual([expect.objectContaining({ om: 'Diretoria Industrial da Marinha', numero: 'AC-1', valor: 400 })]);
  });
  it('idade da dívida soma por faixa e fecha com a dívida total', () => {
    const idade = idadeDaDivida(m);
    expect(idade.reduce((s, x) => s + x.valor, 0)).toBe(m.total.divida);
    expect(idade.find(x => x.faixa === 'A vencer')).toMatchObject({ valor: 350, qtd: 2 });
    expect(idade.find(x => x.faixa === '31–90 dias')).toMatchObject({ valor: 1000, qtd: 1 });
    expect(idade.find(x => x.faixa === '181–365 dias')).toMatchObject({ valor: 700, qtd: 1 });
    expect(faturasDaFaixaMapa(m, '181–365 dias').map(x => x.numero)).toEqual(['N-3']);
  });
  it('maiores OM por valor a pagar', () => {
    expect(maioresOMs(m, 2).map(x => [x.nome, x.liquido])).toEqual([['Arsenal de Marinha do Rio de Janeiro', 700], ['Diretoria Industrial da Marinha', 900]].sort((a: any, b: any) => b[1] - a[1]));
    expect(maioresOMs(m, 10)).toHaveLength(3);
  });
  it('foco por setor ou por OM, e só com vencido', () => {
    expect(clientesDoMapa(montarMapa(fs, crs, oms, { hoje, setor: 'COMOPNAV' })).map(x => x.nome)).toEqual(['Comando Alfa']);
    expect(clientesDoMapa(montarMapa(fs, crs, oms, { hoje, om: 'Arsenal de Marinha do Rio de Janeiro' })).map(x => x.nome)).toEqual(['Arsenal de Marinha do Rio de Janeiro']);
    expect(clientesDoMapa(montarMapa(fs, crs, oms, { hoje, soVencido: true })).map(x => x.nome).sort()).toEqual(['Arsenal de Marinha do Rio de Janeiro', 'Diretoria Industrial da Marinha']);
    expect(montarMapa(fs, crs, oms, { hoje, setor: 'COMOPNAV' }).total.divida).toBe(50);
  });
});

describe('cartões como filtros da árvore', () => {
  const fs = [f('1', 'a', 'x', 1000, '2026-10-01'), f('2', 'a', 'x', 300, '2026-12-01'), f('3', 'b', 'x', 700, '2026-05-01', { contestada: true }), f('4', 'c', 'x', 50, '2026-12-31')];
  const crs = [cr('1', 'Diretoria Industrial da Marinha', 400), cr('2', 'Arsenal de Marinha do Rio de Janeiro', 5000)];
  const nomes = (m: ReturnType<typeof montarMapa>) => clientesDoMapa(m).map(x => x.nome).sort();
  it('"vencidas" deixa na árvore só as faturas vencidas e sem as contestadas', () => {
    const m = montarMapa(fs, crs, oms, { hoje, faturas: 'vencidas', semContestadas: true });
    expect(faturasDoMapa(m).map(x => x.numero)).toEqual(['N-1']);
    expect(nomes(m)).toEqual(['Diretoria Industrial da Marinha']); // Arsenal (só contestada + crédito) e Alfa (a vencer) saem
    expect(m.total).toMatchObject({ divida: 1000, vencido: 1000, aVencer: 0, credito: 400, liquido: 600 });
  });
  it('com as contestadas, a vencida contestada volta', () => {
    const m = montarMapa(fs, crs, oms, { hoje, faturas: 'vencidas' });
    expect(faturasDoMapa(m).map(x => x.numero).sort()).toEqual(['N-1', 'N-3']);
  });
  it('"a vencer" e uma faixa de atraso', () => {
    expect(faturasDoMapa(montarMapa(fs, crs, oms, { hoje, faturas: 'aVencer' })).map(x => x.numero).sort()).toEqual(['N-2', 'N-4']);
    expect(faturasDoMapa(montarMapa(fs, crs, oms, { hoje, faturas: '31–90 dias' })).map(x => x.numero)).toEqual(['N-1']);
  });
  it('sem contestadas sem filtro de faturas: a OM com só crédito continua (mostra a sobra)', () => {
    const m = montarMapa(fs, crs, oms, { hoje, semContestadas: true });
    expect(nomes(m)).toContain('Arsenal de Marinha do Rio de Janeiro');
    expect(m.total.divida).toBe(1350);
  });
  it('só com crédito / só com sobra', () => {
    expect(nomes(montarMapa(fs, crs, oms, { hoje, soComCredito: true }))).toEqual(['Arsenal de Marinha do Rio de Janeiro', 'Diretoria Industrial da Marinha']);
    expect(nomes(montarMapa(fs, crs, oms, { hoje, semContestadas: true, soSobra: true }))).toEqual(['Arsenal de Marinha do Rio de Janeiro']);
  });
});

describe('PDF no formato da árvore, só com o que está filtrado', () => {
  const fs = [f('1', 'a', 'x', 1000, '2026-10-01'), f('2', 'a', 'x', 300, '2026-12-01'), f('3', 'b', 'x', 700, '2026-05-01', { contestada: true })];
  const crs = [cr('1', 'Diretoria Industrial da Marinha', 400)];
  const moeda = (n: number) => `R$ ${n.toFixed(2)}`; const data = (iso: string) => iso.split('-').reverse().join('/');
  it('setor › comando › OM › faturas e créditos, na ordem da árvore', () => {
    const l = linhasArvorePdf(montarMapa(fs, crs, oms, { hoje, semContestadas: true }), moeda, data);
    expect(l.map(x => x.nivel)).toEqual(['setor', 'comando', 'cliente', 'fatura', 'fatura', 'credito']);
    expect(l[2].celulas).toEqual(['Diretoria Industrial da Marinha', '', '', '', '2', 'R$ 1000.00', 'R$ 300.00', 'R$ 1300.00', '—', 'R$ 400.00', 'R$ 900.00']);   // 8ª coluna: Contestado
    expect(l[3].celulas[0]).toBe('N-1');                                      // só o número da fatura
    expect(l[3].celulas[1]).toBe('TC');                                         // tipo em coluna própria
    expect(l[3].celulas.slice(2, 4)).toEqual(['01/10/2026', '40 dias']);            // vencimento e atraso em colunas próprias
    expect(l[3].celulas.slice(5, 8)).toEqual(['R$ 1000.00', '', 'R$ 1000.00']);     // vencida: vai na coluna Vencido
    expect(l[4].celulas.slice(0, 4)).toEqual(['N-2', 'TC', '01/12/2026', '—']);
    expect(l[4].celulas.slice(5, 8)).toEqual(['', 'R$ 300.00', 'R$ 300.00']);       // a vencer
    expect(l[5].celulas[0]).toBe('ALTCRED/GRU AC-1');
  });
  it('só o filtro: com "vencidas" e sem contestadas, não imprime a fatura a vencer nem a contestada', () => {
    const l = linhasArvorePdf(montarMapa(fs, crs, oms, { hoje, faturas: 'vencidas', semContestadas: true }), moeda, data);
    const texto = l.map(x => x.celulas[0]).join(' | ');
    expect(texto).toContain('N-1'); expect(texto).not.toContain('N-2'); expect(texto).not.toContain('N-3');
    expect(texto).not.toContain('Arsenal');
  });
  it('OM só com crédito mostra a sobra na coluna A pagar', () => {
    const l = linhasArvorePdf(montarMapa([], [cr('2', 'Arsenal de Marinha do Rio de Janeiro', 5000)], oms, { hoje }), moeda, data);
    expect(l.find(x => x.nivel === 'cliente')!.celulas[10]).toBe('— (sobra R$ 5000.00)');
  });
});

describe('contestadas no mapa: coluna à parte, fora da dívida', () => {
  const om = [{ omId: 'a', nome: 'OM A', setor: 'S', comando: 'C' }, { omId: 'b', nome: 'OM B', setor: 'S', comando: 'C' }];
  const f = (id: string, omId: string, saldo: number, contestada: boolean, venc = '2026-01-10') => ({ id, omId, client: omId === 'a' ? 'OM A' : 'OM B', sector: 'S', command: 'C', numero: id, tipo: 'TC', vencimento: venc, saldo, contestada });
  const fs = [f('F1', 'a', 100, false), f('F2', 'a', 40, true), f('F3', 'b', 25, true, '2026-12-10')];
  const hoje = '2026-06-01';
  const m = () => montarMapa(fs as any, [], om as any, { hoje, ordem: 'nome', contestadas: 'separar' });
  it('a contestada sai da dívida e do a pagar e vai para a coluna Contestado, em todos os níveis', () => {
    const t = m().total;
    expect(t.divida).toBe(100); expect(t.liquido).toBe(100); expect(t.qtd).toBe(1);
    expect(t.contestado).toBe(65); expect(t.qtdContestadas).toBe(2);
    const [a, b] = m().setores[0].filhos[0].filhos;
    expect([a.nome, a.divida, a.contestado, a.qtdContestadas]).toEqual(['OM A', 100, 40, 1]);
    expect([b.nome, b.divida, b.liquido, b.contestado]).toEqual(['OM B', 0, 0, 25]);           // OM só com contestada aparece, com dívida zero
    expect(m().setores[0].contestado).toBe(65);                                                  // soma do setor
    expect(a.contestadas!.map(x => x.numero)).toEqual(['F2']);
  });
  it('"só as contestadas" deixa só as OM que têm fatura contestada; o filtro de vencidas também vale para elas', () => {
    expect(montarMapa(fs as any, [], om as any, { hoje, ordem: 'nome', contestadas: 'separar', soContestadas: true }).total.contestado).toBe(65);
    const so = montarMapa([f('F1', 'a', 100, false), f('F9', 'b', 30, false)] as any, [], om as any, { hoje, ordem: 'nome', contestadas: 'separar', soContestadas: true });
    expect(so.setores.length).toBe(0);                                                           // ninguém tem contestada
    const venc = montarMapa(fs as any, [], om as any, { hoje, ordem: 'nome', contestadas: 'separar', faturas: 'vencidas' });
    expect(venc.total.contestado).toBe(40);                                                      // a contestada a vencer (F3) não entra no "só vencidas"
  });
  it('Excel e PDF trazem a coluna Contestado', () => {
    expect(CAB_MAPA).toContain('Contestado (fora da dívida)');
    const l = linhasMapa(m());
    expect(l[1][CAB_MAPA.indexOf('Contestado (fora da dívida)')]).toBe(40);
    expect(l[l.length - 1][CAB_MAPA.indexOf('Contestado (fora da dívida)')]).toBe(65);
    const moeda = (n: number) => `R$ ${n.toFixed(2)}`;
    const pdf = linhasArvorePdf(m(), moeda, d => d);
    expect(CAB_PDF_ARVORE[8]).toBe('Contestado');
    const linhaOM = pdf.find(x => x.nivel === 'cliente' && x.celulas[0] === 'OM A')!;
    expect(linhaOM.celulas[8]).toBe('R$ 40.00');
    const contest = pdf.find(x => x.celulas[0].includes('F2'))!;
    expect(contest.celulas[0]).toContain('CONTESTADA'); expect(contest.celulas[8]).toBe('R$ 40.00'); expect(contest.celulas[7]).toBe('');
  });
});
