import { describe, expect, it } from 'vitest';
import { chaveFonte, classificarAltcred, codigoUG, familiaDoPi, piCompacto } from '../utils/fontesRecurso';

const bnic = { ugr: '40015 - BNIC', uge: '40015 - BNIC' };
const cel = (tipo: 'DEBITO' | 'CREDITO', pi: string, ug: { ugr: string; uge: string }, valor = 100) => ({ tipo, pi, ...ug, valor, ptres: '174672', fr: '1050000144', nd: '33903900' });

describe('fontes de recurso: PI', () => {
  it('famílias', () => {
    expect(familiaDoPi('R.901.16.0.0.1.B4')).toBe('R90116');
    expect(familiaDoPi('R.901.51.0.0.1.B4')).toBe('OUTROS');
    expect(familiaDoPi('B.4D0.FC.4.0.2.DD')).toBe('FUNCIONAMENTO');
    expect(familiaDoPi('G471FC101L0')).toBe('FUNCIONAMENTO');
    expect(familiaDoPi('G424FCA01B4')).toBe('FUNCIONAMENTO');
    expect(familiaDoPi('B.441.01.0.0.2.DD')).toBe('RANCHO');
    expect(familiaDoPi('Y.167.MT.4.0.1.PZ')).toBe('OUTROS');
    expect(familiaDoPi(null)).toBe('OUTROS');
  });
  it('chave da conta e PI compacto', () => {
    expect(chaveFonte('B.4D0.FC.4.0.2.DD')).toBe('B.4D0.FC');
    expect(chaveFonte('R.901.16.0.0.1.B4')).toBe('R.901.16');
    expect(chaveFonte('B4D0FC402DD')).toBe('B.4D0.FC');
    expect(piCompacto('G.424.FC.N.0.1.B4')).toBe('G424FCN01B4');
  });
  it('código da UG', () => { expect(codigoUG('40015 - BNIC')).toBe('40015'); expect(codigoUG('--')).toBeNull(); expect(codigoUG(undefined)).toBeNull(); });
});

describe('fontes de recurso: classificação pelas células', () => {
  it('recurso de OM: débito no PI de funcionamento da OM, crédito no 901.16 da BNIC → ENTRADA 901.16', () => {
    const r = classificarAltcred([cel('DEBITO', 'G.424.FC.C.0.1.B4', { ugr: '40005 - DGePM', uge: '40014 - CLogMat' }, 20589.55), cel('CREDITO', 'R.901.16.0.0.1.B4', bnic, 20589.55)]);
    expect(r).toMatchObject({ natureza: 'ENTRADA', familia: 'R90116', chave: 'R.901.16', valor: 20589.55, ugContraparte: '40005' });
  });
  it('funcionamento recebido → ENTRADA FUNCIONAMENTO', () => {
    const r = classificarAltcred([cel('DEBITO', 'B.4D0.FC.4.0.2.DD', { ugr: '40001 - X', uge: '40001 - X' }, 1600000), cel('CREDITO', 'B.4D0.FC.4.0.2.DD', bnic, 1600000)]);
    expect(r).toMatchObject({ natureza: 'ENTRADA', familia: 'FUNCIONAMENTO', chave: 'B.4D0.FC', valor: 1600000 });
  });
  it('outro PI → ENTRADA RANCHO, conta B.441.01', () => {
    const r = classificarAltcred([cel('DEBITO', 'B.441.01.0.0.2.DD', { ugr: '40001 - X', uge: '40001 - X' }), cel('CREDITO', 'B.441.01.0.0.2.DD', bnic)]);
    expect(r).toMatchObject({ natureza: 'ENTRADA', familia: 'RANCHO', chave: 'B.441.01' });
  });
  it('repasse: débito no 901.16 da BNIC e crédito em outra UG (R.2026.AC.04168) → SAIDA', () => {
    const r = classificarAltcred([cel('DEBITO', 'R.901.16.0.0.1.B4', bnic, 3396.92), cel('CREDITO', 'R.901.51.0.0.1.B4', { ugr: '81000 - Com1ºDN', uge: '81000 - Com1ºDN' }, 3396.92)]);
    expect(r).toMatchObject({ natureza: 'SAIDA', familia: 'R90116', chave: 'R.901.16', valor: 3396.92, ugContraparte: '81000' });
  });
  it('troca de ND dentro da BNIC → INTERNO', () => {
    const r = classificarAltcred([cel('DEBITO', 'G.424.FC.N.0.1.B4', bnic, 63378.68), cel('CREDITO', 'G.424.FC.N.0.1.B4', bnic, 63378.68)]);
    expect(r.natureza).toBe('INTERNO');
  });
  it('só a UGR da BNIC (UGE outra) não é da BNIC', () => {
    const r = classificarAltcred([cel('DEBITO', 'X.1', { ugr: '40001 - X', uge: '40001 - X' }), cel('CREDITO', 'R.901.16.0.0.1.B4', { ugr: '40015 - BNIC', uge: '40014 - CLogMat' })]);
    expect(r.natureza).toBe('FORA');
  });
  it('nenhuma célula da BNIC → FORA; sem células → INDEFINIDO', () => {
    expect(classificarAltcred([cel('DEBITO', 'A.1', { ugr: '1 - a', uge: '1 - a' }), cel('CREDITO', 'A.1', { ugr: '2 - b', uge: '2 - b' })]).natureza).toBe('FORA');
    expect(classificarAltcred([]).natureza).toBe('INDEFINIDO');
    expect(classificarAltcred(undefined).natureza).toBe('INDEFINIDO');
  });
  it('várias células de crédito somam o valor', () => {
    const r = classificarAltcred([cel('DEBITO', 'B.441.01.0.0.2.DD', { ugr: '40001 - X', uge: '40001 - X' }, 300), cel('CREDITO', 'B.441.01.0.0.2.DD', bnic, 100), cel('CREDITO', 'B.441.01.0.0.2.DD', bnic, 200)]);
    expect(r.valor).toBe(300);
  });
});

import { movimentosDasAltcred, movimentosDasNE, piComPontos, resumirContas } from '../utils/fontesRecurso';
const proc = (t: string) => /processad/i.test(t) && !/n[aã]o/i.test(t);
const sol = (numero: string, situacao: string, celulas: any[]) => ({ numero, dataCriacao: '2026-03-01', dataSituacao: '2026-03-02', tipoAlteracao: 'x', situacao, observacao: '', celulas });
const outraUG = { ugr: '40001 - X', uge: '40001 - X' };

describe('fontes de recurso: movimentos das ALTCRED', () => {
  const movs = movimentosDasAltcred([
    sol('A1', 'Processada', [cel('DEBITO', 'B.4D0.FC.4.0.2.DD', outraUG, 500), cel('CREDITO', 'B.4D0.FC.4.0.2.DD', bnic, 500)]),
    sol('A2', 'Não processada', [cel('DEBITO', 'B.4D0.FC.4.0.2.DD', outraUG, 700), cel('CREDITO', 'B.4D0.FC.4.0.2.DD', bnic, 700)]),
    sol('A3', 'Processada', [cel('DEBITO', 'G.424.FC.A.0.1.B4', outraUG, 90), cel('CREDITO', 'R.901.16.0.0.1.B4', bnic, 90)]),
    sol('A4', 'Processada', [cel('DEBITO', 'Y.167.MT.4.0.1.PZ', bnic, 40), cel('CREDITO', 'Y.167.MT.4.0.1.PZ', { ugr: '49000 - Z', uge: '49000 - Z' }, 40)]),
    sol('A5', 'Processada', [cel('DEBITO', 'G.424.FC.N.0.1.B4', bnic, 60), cel('CREDITO', 'G.424.FC.N.0.1.B4', bnic, 60)]),
    sol('A6', 'Processada', []),
  ], proc);
  it('só entra o processado que não é 901.16 nem interno', () => {
    expect(movs.movs.map(m => [m.numero, m.natureza, m.fonteChave, m.valor])).toEqual([['A1', 'ENTRADA', 'B.4D0.FC', 500], ['A4', 'SAIDA', 'Y.167.MT', 40]]);
  });
  it('conta o resto', () => { expect(movs.resumo).toMatchObject({ total: 6, r90116: 1, internos: 1, naoProcessadas: 1, semCelulas: 1 }); });
});

describe('fontes de recurso: NE do Tesouro Gerencial', () => {
  const linha = (ne: string, pi: string, valor: any, data = '01/12/2026') => [data, 'DEZ/2026', '2026', ne, pi, 'DESC DO PI', '4264', 'AGUAS DO RIO', 'descrição da NE', valor, '', 0];
  const r = movimentosDasNE([
    [['cabeçalho'], linha('740015000012026NE001538', 'B4D0FC402DD', 150000)],
    [linha('740015000012026NE001538', 'B4D0FC402DD', 150000), linha('740015000012026NE000100', 'R90116001B4', 10), linha('740015000012026NE001545', 'G424FCA01B4', '251.557,04', '02/12/2026')],
  ]);
  it('a NE repetida entra uma vez; 901.16 fica de fora; valor em texto brasileiro', () => {
    expect(r.movs.map(m => [m.numero, m.fonteChave, m.valor, m.data])).toEqual([['740015000012026NE001538', 'B.4D0.FC', 150000, '2026-12-01'], ['740015000012026NE001545', 'G.424.FC', 251557.04, '2026-12-02']]);
    expect(r.resumo).toMatchObject({ lidas: 3, r90116: 1, valor901: 10 });
    expect(r.movs[0]).toMatchObject({ natureza: 'EMPENHO', familia: 'FUNCIONAMENTO', pi: 'B.4D0.FC.4.0.2.DD', descricaoPi: 'DESC DO PI', favorecido: 'AGUAS DO RIO' });
  });
  it('PI com pontos', () => { expect(piComPontos('G471FC101L0')).toBe('G.471.FC.1.0.1.L0'); });
});

describe('fontes de recurso: resumo por conta', () => {
  it('entrou − repassado − empenhado', () => {
    const base = { familia: 'FUNCIONAMENTO' as const, fonteChave: 'B.4D0.FC' };
    const r = resumirContas([{ ...base, natureza: 'ENTRADA', valor: 1000, data: '2026-03-01' }, { ...base, natureza: 'EMPENHO', valor: 300, data: '2026-03-10' }, { ...base, natureza: 'SAIDA', valor: 50, data: '2026-04-01' }]);
    expect(r[0]).toMatchObject({ entrou: 1000, empenhado: 300, repassado: 50, saldo: 650, qtd: 3 });
    expect(r[0].porMes['2026-03']).toEqual({ entrou: 1000, saiu: 300 });
  });
});

import { ehDeOutraConta } from '../utils/fontesRecurso';
describe('fontes de recurso: ehDeOutraConta', () => {
  it('desvia só PI de 11 posições fora do 901.16', () => {
    expect(ehDeOutraConta([cel('DEBITO', 'B.4D0.FC.4.0.2.DD', { ugr: '40001 - X', uge: '40001 - X' }), cel('CREDITO', 'B.4D0.FC.4.0.2.DD', bnic)])).toBe(true);
    expect(ehDeOutraConta([cel('DEBITO', 'G.424.FC.C.0.1.B4', { ugr: '40005 - X', uge: '40014 - X' }), cel('CREDITO', 'R.901.16.0.0.1.B4', bnic)])).toBe(false);
    expect(ehDeOutraConta([cel('DEBITO', 'X.1.TESTE.0', { ugr: '12345 - X', uge: '12345 - X' }), cel('CREDITO', 'R.TESTE.0', bnic)])).toBe(false);
    expect(ehDeOutraConta([])).toBe(false);
  });
});

import { familiaDoPi as _fam } from '../utils/fontesRecurso';
describe('rancho e sobras lícitas', () => {
  it('classifica pelo PI', () => {
    expect(_fam('B44101002DD')).toBe('RANCHO');
    expect(_fam('Z4C3SLA01B4')).toBe('SOBRAS');
    expect(_fam('Z4C3SLNZ1B4')).toBe('SOBRAS');
    expect(_fam('B4D0FC402DD')).toBe('FUNCIONAMENTO');
    expect(_fam('B441MRM02DD')).toBe('OUTROS');
    expect(_fam('G424MNN01B4')).toBe('MANUTENCAO');
    expect(_fam('G484MND01B4')).toBe('MANUTENCAO');
    expect(_fam('R90116001B4')).toBe('R90116');
  });
});

describe('NE com data mesclada', () => {
  it('a data da primeira linha vale para as linhas seguintes em branco', () => {
    const l = (d: string, ne: string, v: number) => [d, '', '', ne, 'B44101002DD', 'RANCHO', '1', 'FORN', 'desc', v, '', v];
    const r = movimentosDasNE([[l('14/01/2026', '740015000012026NE000002', 10), l('', '740015000012026NE000003', 20), l('', '740015000012026NE000004', 30), l('15/01/2026', '740015000012026NE000005', 40)]]);
    expect(r.movs.map(m => m.data)).toEqual(['2026-01-14', '2026-01-14', '2026-01-14', '2026-01-15']);
  });
});

import { separarDuplicadas } from '../utils/fontesRecurso';
describe('fontes de recurso: separarDuplicadas', () => {
  it('ENTRADA/SAIDA com número já em Créditos recebidos fica de fora; NE nunca é duplicada', () => {
    const r = separarDuplicadas([{ numero: 'B4D0.2026.AC.00824', natureza: 'ENTRADA' as const }, { numero: 'B4D0.2026.AC.00824', natureza: 'EMPENHO' as const }, { numero: 'G424.2026.AC.1', natureza: 'ENTRADA' as const }], new Set(['B4D0.2026.AC.00824']));
    expect(r.duplicadas).toHaveLength(1); expect(r.validos).toHaveLength(2);
  });
});
