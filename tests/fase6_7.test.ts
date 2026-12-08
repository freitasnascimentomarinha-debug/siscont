import { describe, expect, it } from 'vitest';
import { anoFinalJanela, comparativo, mediaTrienal, montarParticipantes, naviosAtivos, ratear, valorVigente } from '../utils/taxaCondominial';
import { acharPorNome, lerDespesas, lerHistorico, sugerirAnosDasAbas, lerLotacoes, lerMatriz, lerProposta, ligarOMs } from '../utils/taxaCondominialImport';
import { backupAtrasado, diasSemBackup, diferencas, resumo } from '../utils/auditoria';
import { acharNavio } from '../utils/importMedicoes';

describe('Fase 6 — média trienal', () => {
  it('janela flexível: padrão termina no ano anterior; parâmetro janela_media_AAAA antecipa (mapa feito antes de o ano fechar)', () => {
    expect(anoFinalJanela([], 2027)).toBe(2026);
    expect(anoFinalJanela([{ chave: 'janela_media_2027', valor: '2025' }], 2027)).toBe(2025);
    expect(anoFinalJanela([{ chave: 'janela_media_2027', valor: '2030' }], 2027)).toBe(2026); // fora do permitido
    const d = [2023, 2024, 2025, 2026].map(ano => ({ ano, classeId: 'B', dias: 100 * (ano - 2022), navios: 1 }));
    expect(mediaTrienal(d, 2027, ['B'], 2025)[0].anos.map(x => x.ano)).toEqual([2023, 2024, 2025]);
    expect(mediaTrienal(d, 2027, ['B'])[0].anos.map(x => x.ano)).toEqual([2024, 2025, 2026]);
  });
  it('Corvetas Classe Barroso (planilha 2026): 355 + 288 + 0 em 1 navio → 214,3/ano e 17,86/mês', () => {
    const [m] = mediaTrienal([
      { ano: 2023, classeId: 'B', dias: 355, navios: 1 }, { ano: 2024, classeId: 'B', dias: 288, navios: 1 }, { ano: 2025, classeId: 'B', dias: 0, navios: 1 },
    ], 2026, ['B']);
    expect(m.total).toBe(643);
    expect(m.mediaAnual).toBe(214.3);
    expect(m.mediaMensal).toBe(17.86);
  });
  it('divide pelos navios ativos de cada ano e ignora ano sem navio', () => {
    const [m] = mediaTrienal([{ ano: 2023, classeId: 'E', dias: 330, navios: 2 }, { ano: 2024, classeId: 'E', dias: 187, navios: 1 }, { ano: 2025, classeId: 'E', dias: 50, navios: 0 }], 2026, ['E']);
    expect(m.anos.map(a => a.porNavio)).toEqual([165, 187, 0]);
    expect(m.total).toBe(352);
  });
  it('navios ativos no ano pelo cadastro (ativação/desativação)', () => {
    const oms = [
      { tipo: 'NAVIO', classeId: 'C', ativadoEm: '2020-01-01', desativadoEm: null },
      { tipo: 'NAVIO', classeId: 'C', ativadoEm: '2020-01-01', desativadoEm: '2024-06-30' },
      { tipo: 'NAVIO', classeId: 'C', ativadoEm: '2025-03-01', desativadoEm: null },
      { tipo: 'TERRA', classeId: 'C' },
    ];
    expect(naviosAtivos(oms, 'C', 2024)).toBe(2);
    expect(naviosAtivos(oms, 'C', 2025)).toBe(2);
    expect(naviosAtivos(oms, 'C', 2023)).toBe(2);
  });
});

describe('Fase 6 — rateio da taxa condominial', () => {
  const rub = (numero: number, valorPrevisto: number, descontoGeral = 0) => ({ numero, descricao: `R${numero}`, valorPrevisto, descontoGeral });
  it('peso = lotação × dias; parcela proporcional; mensal = anual ÷ 12', () => {
    const r = ratear([rub(1, 190000)], [
      { omId: 'a', nome: 'AMRJ', tipo: 'TERRA', lotacao: 1010, dias: 30 },
      { omId: 'b', nome: 'BNIC', tipo: 'TERRA', lotacao: 812, dias: 30 },
    ], new Set(['1|a', '1|b']), []);
    const a = r.oms.find(o => o.omId === 'a')!;
    expect(a.peso).toBe(30300);
    expect(a.anual).toBeCloseTo(190000 * 1010 / 1822, 1);
    expect(a.mensal).toBeCloseTo(a.anual / 12, 2);
    expect(r.total).toBeCloseTo(190000, 0);
  });
  it('só participa quem está marcado na matriz; rubrica sem participante é sinalizada', () => {
    const r = ratear([rub(1, 1000), rub(2, 500)], [{ omId: 'a', nome: 'A', tipo: 'TERRA', lotacao: 10, dias: 30 }, { omId: 'b', nome: 'B', tipo: 'TERRA', lotacao: 10, dias: 30 }], new Set(['1|a']), []);
    expect(r.oms.find(o => o.omId === 'a')!.anual).toBe(1000);
    expect(r.oms.find(o => o.omId === 'b')!.anual).toBe(0);
    expect(r.valorRubricas.find(v => v.numero === 2)!.semParticipante).toBe(true);
  });
  it('desconto geral reduz a rubrica para todos; vigente = previsto − desconto', () => {
    expect(valorVigente(rub(1, 200000, 53903.08))).toBe(146096.92);
    const r = ratear([rub(1, 1200, 200)], [{ omId: 'a', nome: 'A', tipo: 'TERRA', lotacao: 1, dias: 30 }], new Set(['1|a']), []);
    expect(r.total).toBe(1000);
  });
  it('SecNSNQ: 23,5% no total → R$ 157.762,56 vira R$ 120.688,36', () => {
    const r = ratear([rub(1, 157762.56)], [{ omId: 's', nome: 'SecNSNQ', tipo: 'TERRA', lotacao: 140, dias: 30 }], new Set(['1|s']),
      [{ id: 'd', omId: 's', rubrica: null, tipo: 'PERCENTUAL', valor: 23.5, justificativa: 'edifício' }]);
    expect(r.oms[0].anual).toBe(120688.36);
    expect(r.oms[0].descontos).toBe(37074.2);
  });
  it('desconto da OM numa rubrica (R$) não é redistribuído', () => {
    const r = ratear([rub(1, 1000)], [{ omId: 'a', nome: 'A', tipo: 'TERRA', lotacao: 1, dias: 30 }, { omId: 'b', nome: 'B', tipo: 'TERRA', lotacao: 1, dias: 30 }], new Set(['1|a', '1|b']),
      [{ id: 'd', omId: 'a', rubrica: 1, tipo: 'VALOR', valor: 100, justificativa: 'x' }]);
    expect(r.oms.find(o => o.omId === 'a')!.anual).toBe(400);
    expect(r.oms.find(o => o.omId === 'b')!.anual).toBe(500);
    expect(r.total).toBe(900);
  });
  it('navio: diária = custo por militar-dia × lotação; classe sem histórico usa a regra alternativa', () => {
    const r = ratear([rub(1, 120000)], [
      { omId: 't', nome: 'Terra', tipo: 'TERRA', lotacao: 100, dias: 30 },
      { omId: 'n1', nome: 'Navio 1', tipo: 'NAVIO', lotacao: 100, dias: 10 },
      { omId: 'n2', nome: 'Navio 2', tipo: 'NAVIO', lotacao: 50, dias: 20 },
      { omId: 'n3', nome: 'Navio novo', tipo: 'NAVIO', lotacao: 80, dias: 0, semHistorico: true },
    ], new Set(['1|t', '1|n1', '1|n2', '1|n3']), []);
    const n1 = r.oms.find(o => o.omId === 'n1')!, n2 = r.oms.find(o => o.omId === 'n2')!, n3 = r.oms.find(o => o.omId === 'n3')!;
    // pesos 3000, 1000, 1000 → navios recebem 24.000 cada; militar-dias/ano = (100×10 + 50×20) × 12 = 24.000 → R$ 2/militar-dia
    expect(n1.anual).toBe(24000);
    expect(r.custoMilitarDia).toBe(2);
    expect(n1.diaria).toBe(200);
    expect(n2.diaria).toBe(100);
    expect(n3.anual).toBe(0);
    expect(n3.regraDiaria).toBe('SEM_HISTORICO');
    // média das diárias 150 ÷ média da lotação 75 = 2 → × 80
    expect(n3.diaria).toBe(160);
  });
  it('participantes: terra 30 dias, navio pela média da classe ou pelos dias informados', () => {
    const p = montarParticipantes(
      [{ id: 't', nome: 'T', tipo: 'TERRA' }, { id: 'x', nome: 'X', tipo: 'EXTRA_MB' }, { id: 'n', nome: 'N', tipo: 'NAVIO', classeId: 'C' }, { id: 'm', nome: 'M', tipo: 'NAVIO', classeId: 'C' }, { id: 'z', nome: 'Z', tipo: 'NAVIO', classeId: 'Z' }],
      [{ omId: 't', lotacao: 10 }, { omId: 'x', lotacao: 5 }, { omId: 'n', lotacao: 20 }, { omId: 'm', lotacao: 20, dias: 9 }, { omId: 'z', lotacao: 7 }, { omId: 'fora', lotacao: 3 }],
      new Map([['C', 17.86]]),
    );
    expect(p.map(x => [x.omId, x.tipo, x.dias, !!x.semHistorico])).toEqual([['t', 'TERRA', 30, false], ['x', 'TERRA', 30, false], ['n', 'NAVIO', 17.86, false], ['m', 'NAVIO', 9, false], ['z', 'NAVIO', 0, true]]);
  });
  it('comparativo (Anexo B) com variação %', () => {
    const r = ratear([rub(1, 1200)], [{ omId: 'a', nome: 'A', tipo: 'TERRA', lotacao: 1, dias: 30 }], new Set(['1|a']), []);
    expect(comparativo(r.oms, new Map([['a', 80]]))[0]).toMatchObject({ anteriorAnual: 960, propostaMensal: 100, variacao: 25 });
  });
});

describe('Fase 6 — leitura das planilhas', () => {
  it('Despesas_NOVO: número, conta, despesa, previsto e gasto do ano anterior', () => {
    const r = lerDespesas([
      ['Nº DE ORDEM', 'Conta Contábil', 'DESCRIÇÃO CONTAS CONTÁBEIS', 'DESPESAS', 'VALOR PARA 2026 (R$)', '%RUB', 'VALOR 2025( R$)', 'VARIAÇÃO', 'DESCONTOS'],
      [],
      [1, '8.9.9.1.1.08.02 ', 'DEMAIS', 'Manutenção de Telhados', 200000, 0.02, 391421.64, -0.48, 53903.07],
      [2, '8.9.9.1.1.08.02', '', 'Recuperação de Marquises', 0, 0, 0],
      ['TOTAL', '', '', '', 200000],
    ]);
    expect(r).toEqual([
      { numero: 1, descricao: 'Manutenção de Telhados', contaContabil: '8.9.9.1.1.08.02', valorPrevisto: 200000, gastoAnterior: 391421.64, descontoPlanilha: 53903.07, atualizadoPlanilha: null, destino: 'TC' },
      { numero: 2, descricao: 'Recuperação de Marquises', contaContabil: '8.9.9.1.1.08.02', valorPrevisto: 0, gastoAnterior: 0, descontoPlanilha: null, atualizadoPlanilha: null, destino: 'TC' },
    ]);
  });
  it('Matriz_NOVO: X (maiúsculo ou minúsculo) por rubrica; ignora título de grupo', () => {
    const m = lerMatriz([
      ['', 'CLIENTES', 'GRUPO DE DESPESAS'],
      ['', '', 1, 2, 3, 4],
      ['', '1 – Parte baixa da Ilha'],
      ['', 'AMRJ', 'x', '', 'X', ''],
      ['', 'BNIC', 'X', 'X', '', 'x'],
    ]);
    expect(m).toEqual([{ nome: 'AMRJ', rubricas: [1, 3] }, { nome: 'BNIC', rubricas: [1, 2, 4] }]);
  });
  it('RATEIO: terra e navios separados pelo título NAVIOS; para no TOTAL GERAL', () => {
    const l = lerLotacoes([
      ['CLIENTES', 'CRITÉRIO'], ['OM DE TERRA', '(A)', 'Lotação Anterior', '(B)'], ['', 'LOTAÇÃO', '', 'DIAS', '(A)x(B)'],
      ['SecNSNQ (Ed.23)', 140, 76, 30], ['AMAZUL (Ed.23)', 9, '- ', 30], ['SUB TOTAL', 149, 76, 60],
      ['NAVIOS', '(A)', 'Lotação Anterior', '(B)'], ['', 'LOTAÇÃO', '', 'Nº MÉDIO DIAS'],
      ['CORVETA CLASSE BARROSO', 148, 125, 28], ['REBOCADOR CLASSE – REBOCADOR TRINTÃO', 49, 46, 0.74],
      ['SUB TOTAL', 197], ['TOTAL GERAL', 346], ['COLUNA (A) = ...'],
    ]);
    expect(l).toEqual([
      { nome: 'SecNSNQ (Ed.23)', lotacao: 140, lotacaoAnterior: 76, dias: 30, navio: false },
      { nome: 'AMAZUL (Ed.23)', lotacao: 9, lotacaoAnterior: null, dias: 30, navio: false },
      { nome: 'CORVETA CLASSE BARROSO', lotacao: 148, lotacaoAnterior: 125, dias: 28, navio: true },
      { nome: 'REBOCADOR CLASSE – REBOCADOR TRINTÃO', lotacao: 49, lotacaoAnterior: 46, dias: 0.74, navio: true },
    ]);
  });
  it('proposta sem alguma aba: avisa em vez de falhar', () => {
    const p = lerProposta([{ nome: 'TAXA CONDOMINIAL', linhas: [] }]);
    expect(p.avisos).toHaveLength(3);
    expect(p.rubricas).toEqual([]);
  });
  it('histórico: classe repetida em branco, navios com dias > 0 contados; aba por navio prevalece no mesmo ano', () => {
    const cab = ['CLASSE NAVIO', 'NAVIO', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ', 'TOTAL'];
    const h = lerHistorico([
      { nome: '2023', linhas: [['TÍTULO'], ['CLASSE NAVIO', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ', 'TOTAL'], ['Classe Marlim', 47, 64, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 111]] },
      { nome: '2023_2', linhas: [cab, ['Classe Marlim', 'Albacora', 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10], ['', 'Anequim', 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10], ['', 'Marlim', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ['TOTAL']] },
      { nome: 'LISTA DE NAVIOS', linhas: [] },
    ]);
    expect(h).toEqual([{ ano: 2023, classe: 'Classe Marlim', dias: 20, navios: 2, aba: '2023_2' }]);
  });
  it('histórico: duas abas "2023" — a segunda é 2024 (pela MEDIA TRIENAL ou por ser a seguinte); o ano confirmado na tela vale; null ignora a aba', () => {
    const cab = ['CLASSE NAVIO', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ', 'TOTAL'];
    const aba = (nome: string, total: number) => ({ nome, linhas: [['T'], cab, ['Classe Marlim', total, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, total]] });
    const abas = [aba('2023', 100), aba('2023_2', 200), aba('LISTA DE NAVIOS', 0)];
    const sug = sugerirAnosDasAbas(abas);
    expect(sug.map(x => [x.aba, x.ano, x.sugerido])).toEqual([['2023', 2023, false], ['2023_2', 2024, true]]);
    // com a aba MEDIA TRIENAL, o ano vem dos dias de cada coluna
    const media = { nome: 'MEDIA TRIENAL', linhas: [['CLASSE', 'Nº DIAS 2023', 'Nº DIAS 2024', 'Nº DIAS 2025'], ['Classe Marlim', 100, 200, 0]] };
    expect(sugerirAnosDasAbas([...abas, media]).map(x => [x.aba, x.ano])).toEqual([['2023', 2023], ['2023_2', 2024]]);
    // sem o mapa, cada aba vale pelo próprio nome (comportamento antigo); com o mapa, vale o ano confirmado
    expect(lerHistorico(abas).map(x => [x.ano, x.dias])).toEqual([[2023, 200]]);
    expect(lerHistorico(abas, { '2023': 2023, '2023_2': 2024 }).map(x => [x.ano, x.dias])).toEqual([[2023, 100], [2024, 200]]);
    expect(lerHistorico(abas, { '2023': 2023, '2023_2': null }).map(x => [x.ano, x.dias])).toEqual([[2023, 100]]);
  });
  it('liga nomes ao cadastro: exato, sem parênteses, sigla, prefixo (corte de 50 caracteres) e navio após o travessão', () => {
    const oms = [
      { id: '1', nome: 'SecNSNQ', sigla: null, tipo: 'TERRA' },
      { id: '2', nome: 'Diretoria de Abastecimento da Marinha', sigla: 'DAbM', tipo: 'TERRA' },
      { id: '3', nome: 'Embarcação de Desembarque de Carga Geral - EDCG Classe Guarapari', tipo: 'TERRA' },
      { id: '4', nome: 'Rebocador Trintão', tipo: 'NAVIO', ativo: true },
    ];
    expect(acharPorNome('SecNSNQ (Ed.23)', oms)?.id).toBe('1');
    expect(acharPorNome('DAbM (Ed.Gastão Motta – Ed.28)', oms)?.id).toBe('2');
    expect(acharPorNome('Embarcação de Desembarque de Carga Geral - EDCG Cl', oms)?.id).toBe('3');
    const m = ligarOMs([{ nome: 'REBOCADOR CLASSE – REBOCADOR TRINTÃO', navio: true }, { nome: 'Inexistente', navio: false }], oms, acharNavio);
    expect(m.get('REBOCADOR CLASSE – REBOCADOR TRINTÃO')).toBe('4');
    expect(m.get('Inexistente')).toBeNull();
  });
});

describe('Fase 7 — auditoria e backup', () => {
  it('diferenças: só os campos que mudaram, sem updated_at', () => {
    const d = diferencas({ acao: 'UPDATE', antes: { status: 'PENDENTE', value: 10, updated_at: 'a' }, depois: { status: 'PAGO', value: 10, updated_at: 'b' } });
    expect(d).toEqual([{ campo: 'status', de: 'PENDENTE', para: 'PAGO' }]);
  });
  it('inclusão lista os campos preenchidos; resumo legível', () => {
    expect(diferencas({ acao: 'INSERT', antes: null, depois: { a: 1, b: null, c: '' } })).toEqual([{ campo: 'a', de: null, para: 1 }]);
    expect(resumo({ id: 1, tabela: 'invoices', registroId: 'x', acao: 'UPDATE', em: '', usuarioId: null, usuarioEmail: null, antes: { status: 'PENDENTE' }, depois: { status: 'PAGO' } })).toBe('status: PENDENTE → PAGO');
    expect(resumo({ id: 1, tabela: 'invoices', registroId: 'x', acao: 'DELETE', em: '', usuarioId: null, usuarioEmail: null, antes: { invoice_number: '40030-TC-09-2025-014-0' }, depois: null })).toBe('excluído (40030-TC-09-2025-014-0)');
  });
  it('lembrete de backup: nunca feito ou há mais de 7 dias', () => {
    const hoje = new Date('2026-11-07T12:00:00Z');
    expect(diasSemBackup(null, hoje)).toBeNull();
    expect(diasSemBackup('2026-11-01T12:00:00Z', hoje)).toBe(6);
    expect(backupAtrasado(null)).toBe(true);
    expect(backupAtrasado(6)).toBe(false);
    expect(backupAtrasado(8)).toBe(true);
  });
});

import { lerExtrato, lerValoresFechados, lerDiariasFechadas, lerSubsidios, lerSubsidiosVarios, valorLeniente } from '../utils/taxaCondominialImport';
describe('planilha da proposta — conferência e subsídios', () => {
  it('extrato do cliente: ignora "TOTAL MÊS (ANO / 12)" e lê parcela, desconto e atualizado', () => {
    const e = lerExtrato('SecNSNQ', [
      ['', 'EXTRATO DEMONSTRATIVO DA TAXA CONDOMINIAL – 2026'],
      ['', 'Nº DE ORDEM', 'DESPESAS – SecNSNQ', 'VALOR ANUAL APROVADO EM REAIS', 'VALOR MENSAL', 'ANUAL 2025', 'MENSAL 2025', '%RUB', 'VALOR DESCONTO', 'VALOR ATUALIZADO'],
      ['', 1, 'Manutenção de Telhados', 4712.22, 392.68, 2846.3, 237.19, 0.03, 1107.37, 3604.85],
      ['', 2, 'Recuperação de Marquises', '-', 0, null, 0, 0, 0, 0],
      ['', 'TOTAL ANO', '', 157762.56, 0, 87449.45, 7287.45, 1, 37074.2, 120688.36],
      ['', 'TOTAL MÊS (ANO / 12)', '', 13146.88, 13146.88],
    ])!;
    expect(e.nome).toBe('SecNSNQ');
    expect(e.linhas).toEqual([{ numero: 1, descricao: 'Manutenção de Telhados', bruto: 4712.22, desconto: 1107.37, liquido: 3604.85 }, { numero: 2, descricao: 'Recuperação de Marquises', bruto: 0, desconto: 0, liquido: 0 }]);
    expect(e.totalAnual).toBe(157762.56);
  });
  it('aba PROPOSTA: valor fechado das OM e diária dos navios', () => {
    const l = [
      ['OM', 'TAXA 2025', 'MENSAL', 'PROPOSTA 2026 (A)', 'MENSAL', '% (A)', '', 'DESCONTOS\nANUAL', 'DESCONTOS\nMENSAL', 'PROPOSTA ATUALIZADA', 'MENSAL'],
      ['SecNSNQ (Ed.23)', 87449.45, 7287.45, 157762.56, 13146.88, 0.8, 0.23, 37074.2, 3089.52, 120688.36, 10057.36],
      ['SUB-TOTAL', 1, 1],
      ['NAVIOS', 'DIÁRIA 2025\n', 'PROPOSTA DIÁRIA 2026 (A)', '% (A)', 'N° DIAS  MÉDIO', 'VALOR ESTIMADO MÊS'],
      ['CORVETA CLASSE BARROSO', 426.57, 403.86, -0.05, 28, 11308.21],
      ['SUB-TOTAL'],
    ];
    expect(lerValoresFechados(l)).toEqual([{ nome: 'SecNSNQ (Ed.23)', anteriorAnual: 87449.45, anteriorMensal: 7287.45, proposta: 157762.56, descontos: 37074.2, atualizada: 120688.36, mensal: 10057.36 }]);
    expect(lerDiariasFechadas(l)[0]).toMatchObject({ tipo: 'DA', nome: 'CORVETA CLASSE BARROSO', anteriorMensal: 426.57, atualizada: 403.86, mensal: 11308.21 });
  });
  it('subsídios e justificativas da planilha modelo (linhas de exemplo ignoradas)', () => {
    const r = lerSubsidios([
      { nome: 'SUBSÍDIOS', linhas: [['RUBRICA', 'DESCRIÇÃO', 'DOCUMENTO', 'VALOR', 'OBSERVAÇÃO'], [1, 'EXEMPLO — x', '', 1, ''], [1, 'Contrato de telhados', 'Contrato 12/2026', '150.000,00', '12 meses'], [3, 'Pesquisa de preços', null, 50000, null]] },
      { nome: 'JUSTIFICATIVAS', linhas: [['RUBRICA', 'DESPESA', 'JUSTIFICATIVA DO VALOR'], [1, 'Telhados', 'Contrato vigente + reajuste'], [2, 'Marquises', '']] },
    ]);
    expect(r.subsidios).toEqual([{ rubrica: 1, descricao: 'Contrato de telhados', documento: 'Contrato 12/2026', valor: 150000, observacao: '12 meses' }, { rubrica: 3, descricao: 'Pesquisa de preços', documento: null, valor: 50000, observacao: null }]);
    expect(r.justificativas).toEqual([{ rubrica: 1, texto: 'Contrato vigente + reajuste' }]);
    expect(r.semLinhas).toBe(false);
  });
  it('valores digitados de qualquer jeito: R$1.200,000,00, 1.234,56, 1234.5, números e texto sem número', () => {
    expect([valorLeniente('R$1.200,000,00'), valorLeniente('R$ 1.234,56'), valorLeniente('1234.5'), valorLeniente('1.500'), valorLeniente('12,5'), valorLeniente(1500), valorLeniente('R$ 350.000,00')]).toEqual([1200000, 1234.56, 1234.5, 1500, 12.5, 1500, 350000]);
    expect([valorLeniente(''), valorLeniente('a definir'), valorLeniente(null)]).toEqual([null, null, null]);
  });
  const formulario = (rub: string, linhas: any[][]) => [
    ['ATUALIZAÇÃO DE TAXA CONDOMINIAL – 2027'], [], [rub, 'Descrição da Rubrica:'], [],
    ['Processo', '', 'Descrição', '', '', '', '', '', '', '', 'Valor (R$)', 'Observações'], ...linhas, [],
    ['Orientações:'], ['1) No campo rubrica nº e descrição da rubrica, preencher conforme a consta em ...'], ['4) No campo “valor” preencher o valor estimado do serviço/material para TODO O ANO de 2027.'],
  ];
  it('formulário "Atualização de taxa condominial" (uma rubrica por arquivo, Processo/Descrição/Valor/Observações) é lido como subsídio', () => {
    const r = lerSubsidios([{ nome: 'Plan1', linhas: formulario('Rubrica nº 16 ', [['Atas de Registro de Preço', '', 'Aquisição de Defensas Marítimas', '', '', '', '', '', '', '', 'R$1.200,000,00', 'Devido à exposição contínua ao ambiente marinho...'], ['Dispensa eletrônica', '', 'Reposição de cabos', '', '', '', '', '', '', '', 35000, '']]) as any }]);
    expect(r.subsidios).toEqual([
      { rubrica: 16, descricao: 'Aquisição de Defensas Marítimas', documento: 'Atas de Registro de Preço', valor: 1200000, observacao: 'Devido à exposição contínua ao ambiente marinho...' },
      { rubrica: 16, descricao: 'Reposição de cabos', documento: 'Dispensa eletrônica', valor: 35000, observacao: null },
    ]);
    expect(r.semLinhas).toBe(false);
    expect(r.avisos.join(' ')).toMatch(/rubrica 16, o valor veio escrito "R\$1\.200,000,00" e foi lido como R\$ 1\.200\.000,00/);   // avisa a leitura de um valor suspeito
    expect(r.subsidios.some(x => /Orienta|campo/i.test(x.descricao))).toBe(false);                                                  // as orientações no pé não viram subsídio
  });
  it('formulário com células deslocadas (descrição e valor em colunas diferentes por linha) e "Rubrica nº _26__": lê pela ordem do que está preenchido', () => {
    const r = lerSubsidios([{ nome: 'Planilha1', linhas: [
      ['BASE NAVAL DA ILHA DAS COBRAS'], ['ATUALIZAÇÃO DE TAXA CONDOMINIAL – 2027'], ['Rubrica nº _26__', 'Descrição da Rubrica: Manutenção e Operação de Viaturas Compartilhadas'],
      ['Processo', '', 'Descrição', '', 'Valor (R$)', 'Observações', ''],
      ['63031.007838/2026-24 ( pregão eletrônico N° 90016/2026)', '', 'contratação de serviços comuns de\ngerenciamento de manutenção de veículos', '', '', 135585.03],
      ['63031.000913/2026-26 ( Pregão eletrônico nº 72/2026 )', '', '', 'Contratação de seguro veicular das viaturas', '', '', 47260, 'Este valor é meramente uma cotação do ano corrente'],
      ['63031.0031198/2026-83 ( n° do artefato 86/2026 )', '', '', 'Cobertura securitária do ônibus Volksbus 17230', '', '', 'R$ 24,100,00'],
      ['Orientações:'], ['4) No campo “valor” preencher o valor estimado'],
    ] as any }]);
    expect(r.subsidios.map(x => [x.rubrica, x.documento, x.valor, x.observacao])).toEqual([
      [26, '63031.007838/2026-24 ( pregão eletrônico N° 90016/2026)', 135585.03, null], [26, '63031.000913/2026-26 ( Pregão eletrônico nº 72/2026 )', 47260, 'Este valor é meramente uma cotação do ano corrente'], [26, '63031.0031198/2026-83 ( n° do artefato 86/2026 )', 24100, null]]);
    expect(r.subsidios[0].descricao).toBe('contratação de serviços comuns de gerenciamento de manutenção de veículos');
  });
  it('o mesmo formulário enviado duas vezes não dobra o valor (linha igual de outro arquivo conta uma vez)', () => {
    const f = (nome: string) => ({ nome, abas: [{ nome: 'Plan1', linhas: formulario('Rubrica nº 16 ', [['Atas de Registro de Preço', '', 'Aquisição de Defensas Marítimas', '', '', '', '', '', '', '', 'R$1.200,000,00', 'obs']]) as any }] });
    const r = lerSubsidiosVarios([f('a.ods'), f('b.ods')]);
    expect(r.subsidios.length).toBe(1);
    expect(r.avisos.join(' ')).toMatch(/b\.ods: 1 linha\(s\) igual\(is\) às de outro arquivo/);
  });
  it('vários arquivos de uma vez: junta os subsídios e diz de qual arquivo vem cada aviso', () => {
    const f = (rub: string, valor: any) => ({ nome: `${rub}.xlsx`, abas: [{ nome: 'Plan1', linhas: formulario(rub, [['Pregão', '', 'Serviço', '', '', '', '', '', '', '', valor, '']]) as any }] });
    const r = lerSubsidiosVarios([f('Rubrica nº 3', 1000), f('Rubrica nº 5', 2500), { nome: 'vazio.xlsx', abas: [{ nome: 'Plan1', linhas: [['nada']] }] }]);
    expect(r.subsidios.map(x => [x.rubrica, x.valor])).toEqual([[3, 1000], [5, 2500]]);
    expect(r.semLinhas).toBe(false);
    expect(r.avisos.join(' ')).toMatch(/vazio\.xlsx: .*Não encontrei a coluna RUBRICA/);
    expect(lerSubsidiosVarios([{ nome: 'x.xlsx', abas: [{ nome: 'Plan1', linhas: [['nada']] }] }]).semLinhas).toBe(true);
  });
  it('modelo baixado e não preenchido: só a linha de exemplo e justificativas em branco → mensagem clara, nada a gravar', () => {
    const vazio = lerSubsidios([
      { nome: 'INSTRUÇÕES', linhas: [['Subsídios da proposta']] },
      { nome: 'SUBSÍDIOS', linhas: [['RUBRICA', 'DESCRIÇÃO', 'DOCUMENTO', 'VALOR', 'OBSERVAÇÃO'], [1, 'EXEMPLO — Contrato de manutenção predial (12 meses)', 'Contrato nº 00/2026', 150000, 'Valor mensal']] },
      { nome: 'JUSTIFICATIVAS', linhas: [['RUBRICA', 'DESPESA', 'JUSTIFICATIVA DO VALOR'], [1, 'Telhados', ''], [2, 'Marquises', '']] },
    ]);
    expect([vazio.subsidios.length, vazio.justificativas.length, vazio.semLinhas]).toEqual([0, 0, true]);
    expect(vazio.avisos[0]).toMatch(/sem nenhuma linha preenchida.*EXEMPLO.*ignorada/);
    expect(lerSubsidios([{ nome: 'Plan1', linhas: [['A', 'B'], [1, 2]] }]).avisos[0]).toMatch(/não encontrei a coluna RUBRICA/i);
  });
});

import { ratearProposta } from '../utils/taxaCondominial';
describe('critério de rateio por rubrica', () => {
  const terra = [
    { omId: 'a', nome: 'A', tipo: 'TERRA' as const, lotacao: 100, dias: 30, area: 1000, pesoManual: 1 },
    { omId: 'b', nome: 'B', tipo: 'TERRA' as const, lotacao: 300, dias: 30, area: 1000, pesoManual: 3 },
  ];
  const navios = [{ omId: 'n', nome: 'N', tipo: 'NAVIO' as const, lotacao: 100, dias: 10 }];
  const m = new Set(['1|a', '1|b']);
  const rub = (extra: any = {}) => [{ numero: 1, descricao: 'R', valorPrevisto: 1200, descontoGeral: 0, ...extra }];
  const anual = (r: any, id: string) => r.tc.oms.find((o: any) => o.omId === id).anual;
  it('por pessoa (padrão), por área, partes iguais e peso informado', () => {
    expect([anual(ratearProposta(rub(), terra, [], m, []), 'a'), anual(ratearProposta(rub(), terra, [], m, []), 'b')]).toEqual([300, 900]);
    expect(anual(ratearProposta(rub({ criterio: 'AREA' }), terra, [], m, []), 'a')).toBe(600);
    expect(anual(ratearProposta(rub({ criterio: 'IGUAL' }), terra, [], m, []), 'a')).toBe(600);
    expect(anual(ratearProposta(rub({ criterio: 'PESO' }), terra, [], m, []), 'b')).toBe(900);
  });
  it('valor parcial para as OM (%OM)', () => {
    expect(ratearProposta(rub({ percentualOM: 50 }), terra, [], m, []).tc.total).toBe(600);
  });
  it('navios à parte (modelo 2026): OM pagam 100% e navios a sua % sem afetar as OM', () => {
    const r = ratearProposta(rub({ percentualNavios: 56 }), terra, navios, m, []);
    expect(r.tc.total).toBe(1200);
    expect(r.totalNavios).toBe(672);
    expect(r.da.oms[0].anual).toBe(672);
    expect(r.da.oms[0].diaria).toBe(5.6); // 672 ÷ (100 × 10 × 12) × 100
  });
  it('navios INTEGRAL: o VALOR SUGERIDO da linha vai inteiro para os navios, sem diminuir as OM', () => {
    const r = ratearProposta(rub({ descontoGeral: 200, naviosModo: 'INTEGRAL' }), terra, navios, m, []);
    expect(r.tc.total).toBe(1000); // OM rateiam 1.200 − 200 de desconto geral
    expect(r.totalNavios).toBe(1200); // os navios recebem o valor sugerido (1.200), sem o desconto geral
    // descontos das OM não mexem na parte dos navios
    const d = ratearProposta(rub({ naviosModo: 'INTEGRAL' }), terra, navios, m, [{ id: 'x', omId: 'a', rubrica: 1, tipo: 'VALOR', valor: 100, justificativa: 'x' }]);
    expect(d.tc.total).toBe(1100);
    expect(d.totalNavios).toBe(1200);
  });
  it('navios: base sugerido − desconto geral (opção), valor fixo e não entra', () => {
    expect(ratearProposta(rub({ descontoGeral: 200, naviosModo: 'INTEGRAL' }), terra, navios, m, [], 'VIGENTE').totalNavios).toBe(1000); // opção: sugerido − desconto geral
    expect(ratearProposta(rub({ naviosModo: 'FIXO', valorNavios: 350 }), terra, navios, m, []).totalNavios).toBe(350);
    expect(ratearProposta(rub({ naviosModo: 'NAO', percentualNavios: 50 }), terra, navios, m, []).totalNavios).toBe(0);
  });
  it('rateio entre TODAS as OM da taxa (as que estão na matriz), como os outros gastos', () => {
    // a e b estão na matriz (marcadas em outra linha): dividem a linha "entre todas" sem marcação nela
    const r = ratearProposta(rub({ rateioTodas: true }), terra, [], new Set(['7|a', '7|b']), []);
    expect([anual(r, 'a'), anual(r, 'b')]).toEqual([300, 900]);
    // a taxa só é cobrada de OM cadastrada na matriz: b tem lotação, mas nenhuma linha marcada, e não paga
    const so = ratearProposta(rub({ rateioTodas: true }), terra, [], new Set(['7|a']), []);
    expect([anual(so, 'a'), anual(so, 'b')]).toEqual([1200, 0]);
    expect(ratearProposta(rub({ rateioTodas: true }), terra, [], new Set(), []).tc.total).toBe(0); // ninguém na matriz: ninguém paga
    expect(ratearProposta(rub(), terra, [], new Set(), []).tc.total).toBe(0); // pela matriz, sem marcação: ninguém paga
  });
  it('rubrica paga só pelos navios: OM 0% e navios 100%', () => {
    const r = ratearProposta(rub({ percentualOM: 0, percentualNavios: 100 }), terra, navios, m, []);
    expect(r.tc.total).toBe(0);
    expect(r.totalNavios).toBe(1200);
  });
});

import { compararNavios, lerListaNavios, lerQtdTrienal, resumoPorClasse } from '../utils/listaNavios';
describe('lista de navios do Histórico Trienal × cadastro', () => {
  const abas = [{ nome: 'LISTA DE NAVIOS', linhas: [
    ['CLASSE NAVIO', 'NAVIO'], ['Corvetas Classe Barroso', 'Corveta Barroso'], ['Navios-Patrulha (Classe Grajaú)', 'Gurupi'], ['', 'Gurupá'],
    ['Aviso Rio Chuí (Classe Pardo)', ''], ['Navio Polar', 'Almirante Maximiano'],
  ] }, { nome: 'DIARIAS', linhas: [['COMSUP', 'CLASSE NAVIO', 'NAVIO', 'LOTAÇÃO', 'DIARIA'], ['ComForSup', 'Corvetas Classe Barroso', 'Corveta Barroso', 148, 403.86]] }];
  it('lê a lista (classe repetida em branco) e completa com a aba DIARIAS', () => {
    const l = lerListaNavios(abas);
    expect(l.filter(x => x.navio).map(x => x.navio)).toEqual(['Corveta Barroso', 'Gurupi', 'Gurupá', 'Almirante Maximiano']);
    expect(l.find(x => x.navio === 'Gurupá')!.classe).toBe('Navios-Patrulha (Classe Grajaú)');
    expect(l.find(x => x.navio === 'Corveta Barroso')).toMatchObject({ lotacao: 148, diaria: 403.86, comsup: 'ComForSup' });
    expect(l.some(x => x.classe === 'Aviso Rio Chuí (Classe Pardo)' && !x.navio)).toBe(true);
  });
  it('compara: confere, classe diferente, navio novo, classe nova e navio fora da lista', () => {
    const c = compararNavios(lerListaNavios(abas), [
      { id: '1', nome: 'Corveta Barroso', tipo: 'NAVIO', ativo: true, classeId: 'cb' },
      { id: '2', nome: 'Navio-Patrulha Gurupi', tipo: 'NAVIO', ativo: true, classeId: null },
      { id: '3', nome: 'Navio-Patrulha Mangaratiba', tipo: 'NAVIO', ativo: true },
      { id: '4', nome: 'NApOc Polar', tipo: 'NAVIO', ativo: true, nomesAlternativos: ['Almirante Maximiano'], classeId: 'np' },
    ], [{ id: 'cb', nome: 'Corvetas Classe Barroso', ativo: true }, { id: 'gr', nome: 'Navios-Patrulha (Classe Grajaú)', ativo: true }, { id: 'np', nome: 'Navio Polar', ativo: true }]);
    expect(c.conferem.map(x => x.navio.id).sort()).toEqual(['1', '4']);
    expect(c.classeDiferente.map(x => [x.navio.id, x.classeLista?.id])).toEqual([['2', 'gr']]);
    expect(c.naviosNovos.map(x => x.navio)).toEqual(['Gurupá']);
    expect(c.classesNovas).toEqual(['Aviso Rio Chuí (Classe Pardo)']);
    expect(c.foraDaLista.map(x => x.id)).toEqual(['3']);
  });
  it('desativados: os que estão na lista voltam a ser reativados; os fora da lista continuam desativados', () => {
    const c = compararNavios(lerListaNavios(abas), [
      { id: '1', nome: 'Corveta Barroso', tipo: 'NAVIO', ativo: false, classeId: 'cb' },
      { id: '5', nome: 'Navio Baixado', tipo: 'NAVIO', ativo: false },
    ], [{ id: 'cb', nome: 'Corvetas Classe Barroso', ativo: true }]);
    expect(c.desativadosNaLista.map(x => x.navio.id)).toEqual(['1']);
    expect(c.desativadosForaDaLista.map(x => x.id)).toEqual(['5']);
    expect(c.foraDaLista).toEqual([]);
  });
  it('resumo por classe: lista, quantidade da média trienal e cadastro', () => {
    const abas2 = [...abas, { nome: 'MEDIA TRIENAL', linhas: [['t'], [''], ['CLASSE NAVIO', 'QTDE NAVIOS 2022', 'QTDE NAVIOS 2023', 'QTDE NAVIOS 2024'], ['Corvetas Classe Barroso', 2, 1, 1], ['TOTAL', '', '', '']] }];
    expect(lerQtdTrienal(abas2)).toEqual([{ classe: 'Corvetas Classe Barroso', porAno: { '2022': 2, '2023': 1, '2024': 1 } }]);
    const oms = [{ id: '1', nome: 'Corveta Barroso', tipo: 'NAVIO', ativo: false, classeId: 'cb' }, { id: '6', nome: 'Outra', tipo: 'NAVIO', ativo: true, classeId: 'cb' }];
    const cls = [{ id: 'cb', nome: 'Corvetas Classe Barroso', ativo: true }];
    const l = lerListaNavios(abas2);
    const r = resumoPorClasse(l, lerQtdTrienal(abas2), compararNavios(l, oms, cls), oms, cls).find(x => x.classeId === 'cb')!;
    expect(r).toMatchObject({ naLista: 1, ativos: 1, desativados: 1, reativar: 1, trienal: { '2022': 2, '2023': 1, '2024': 1 } });
  });
});

import { calcularTotalNavios } from '../utils/taxaCondominial';
describe('desconto do grupo NAVIOS', () => {
  const terra = [{ omId: 'a', nome: 'A', tipo: 'TERRA' as const, lotacao: 100, dias: 30 }];
  const navios = [{ omId: 'n', nome: 'N', tipo: 'NAVIO' as const, lotacao: 100, dias: 10 }];
  const rubs = [{ numero: 1, descricao: 'R1', valorPrevisto: 1000, descontoGeral: 0, naviosModo: 'INTEGRAL' as const }, { numero: 2, descricao: 'R2', valorPrevisto: 500, descontoGeral: 0, naviosModo: 'INTEGRAL' as const }];
  const m = new Set(['1|a', '2|a']);
  it('na linha (R$) e no total (%): reduz só o valor destinado aos navios, não as OM', () => {
    const d = [
      { id: '1', omId: null, grupo: 'NAVIOS' as const, rubrica: 1, tipo: 'VALOR' as const, valor: 200, justificativa: 'x' },
      { id: '2', omId: null, grupo: 'NAVIOS' as const, rubrica: null, tipo: 'PERCENTUAL' as const, valor: 10, justificativa: 'x' },
    ];
    const t = calcularTotalNavios(rubs, d);
    expect(t.bruto).toBe(1500);
    expect(t.total).toBe(1170); // (800 + 500) − 10%
    expect(t.descontos).toBe(330);
    const r = ratearProposta(rubs, terra, navios, m, d);
    expect(r.totalNavios).toBe(1170);
    expect(r.tc.total).toBe(1500); // as OM continuam pagando tudo
    expect(r.da.oms[0].anual).toBe(1170);
  });
  it('desconto não passa do valor', () => {
    expect(calcularTotalNavios(rubs, [{ id: '1', omId: null, grupo: 'NAVIOS', rubrica: 2, tipo: 'VALOR', valor: 9999, justificativa: 'x' }]).total).toBe(1000);
  });
});
