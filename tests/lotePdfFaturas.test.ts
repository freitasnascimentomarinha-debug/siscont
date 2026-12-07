import { describe, it, expect } from 'vitest';
import { nomeDoLoteDeFaturas } from '../components/faturas/BarraLoteFaturas';
import { pdfUnicoFr172, DadosFr172 } from '../utils/fr172';

const f = (client: string, type: string, ano: number) => ({ client, type, yearCompetence: ano });

describe('baixar faturas em lote (ZIP ou PDF único)', () => {
  it('o nome do arquivo traz cliente, serviço e ano quando as faturas escolhidas têm tudo igual', () => {
    expect(nomeDoLoteDeFaturas([f('SecNSNQ', 'Água e Esgoto', 2026), f('SecNSNQ', 'Água e Esgoto', 2026)], '2026-12-07')).toBe('Faturas_SecNSNQ_Agua_e_Esgoto_2026');
    expect(nomeDoLoteDeFaturas([f('SecNSNQ', 'Água e Esgoto', 2026), f('DIM', 'Água e Esgoto', 2026)], '2026-12-07')).toBe('Faturas_Agua_e_Esgoto_2026');   // clientes diferentes: fica o que é igual
    expect(nomeDoLoteDeFaturas([f('A', 'X', 2025), f('B', 'Y', 2026)], '2026-12-07')).toBe('Faturas_2026-12-07');                                              // nada em comum: a data
  });
  it('o PDF único junta as faturas, uma depois da outra, na ordem de tipo e numeração', async () => {
    const dado = (numero: string): DadosFr172 => ({
      numero, emissao: '2026-03-10', limite: '2026-03-25', vencimento: '2026-04-10', mesCompetencia: 3, anoCompetencia: 2026, omUsuaria: 'SecNSNQ', comimsup: null, sigla: 'AE',
      servicoOficial: 'Água e Esgoto', valorServico: 1000, adiantamento: 0, acrescimo: 0, debito: 0, altcreds: [], pagamentos: [], params: {},
    } as unknown as DadosFr172);
    const ordem: string[] = [];
    const doc = await pdfUnicoFr172([dado('18000-AE-03-2026-002-0'), dado('18000-AE-01-2026-001-0'), dado('18000-AE-02-2026-001-0')], async d => { ordem.push(d.numero); });
    expect(doc.getNumberOfPages()).toBe(3);
    expect(ordem).toEqual(['18000-AE-01-2026-001-0', '18000-AE-02-2026-001-0', '18000-AE-03-2026-002-0']);   // ordem de numeração; o complemento (anexos) roda uma vez por fatura
  });
});
