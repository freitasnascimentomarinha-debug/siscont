import { describe, it, expect } from 'vitest';

import { saldoDisponivelDoc } from '../utils/baixas';
import { comoRecebimentoOutros, comoSaidaImportada, ItemImportacao } from '../services/recebimentosService';

describe('ALTCRED "Outros" (outros serviços: não paga fatura)', () => {
  it('não oferece saldo para baixa de fatura; as demais continuam como antes', () => {
    expect(saldoDisponivelDoc({ operation: 'OUTROS', totalValue: 5000 }, 0)).toBe(0);
    expect(saldoDisponivelDoc({ operation: 'SAIDA', totalValue: 5000 }, 0)).toBe(0);   // repasse a outra UG: saída, não crédito
    expect(saldoDisponivelDoc({ operation: 'PAGAMENTO', totalValue: 5000 }, 1200.5)).toBe(3799.5);
    expect(saldoDisponivelDoc({ operation: 'ADIANTAMENTO', totalValue: 100 }, 100)).toBe(0);
  });
  it('comoRecebimentoOutros troca a operação, tira o "aguardando" e a destinação, e deixa a nota; estorno e ignorar ficam como estão', () => {
    const base: any = { sol: {}, avisos: [], doc: { operation: 'PAGAMENTO', aguardando: true, informedAdvance: false, destinacao: [{ tipo: 'FATURA', valor: 'X' }], observation: 'obs' } };
    const novo = comoRecebimentoOutros({ ...base, acao: 'NOVA' } as ItemImportacao);
    expect(novo.doc).toMatchObject({ operation: 'OUTROS', aguardando: false, destinacao: [] });
    expect(novo.doc.observation).toBe('obs | Recebida na R.901.16 para outros serviços (não paga fatura).');
    const est = { ...base, acao: 'ESTORNO' } as ItemImportacao, ign = { ...base, acao: 'IGNORAR' } as ItemImportacao;
    expect(comoRecebimentoOutros(est)).toBe(est); expect(comoRecebimentoOutros(ign)).toBe(ign);
  });
});

describe('ALTCRED de saída importada do SIPLAD', () => {
  it('comoSaidaImportada vira operação SAIDA, sem saldo/destinação, com a nota; estorno e ignorar ficam como estão', () => {
    const base: any = { sol: {}, avisos: [], doc: { operation: 'PAGAMENTO', aguardando: true, availableValue: 900, destinacao: [{ tipo: 'FATURA', valor: 'X' }], observation: 'obs' } };
    const novo = comoSaidaImportada({ ...base, acao: 'NOVA' } as ItemImportacao);
    expect(novo.doc).toMatchObject({ operation: 'SAIDA', aguardando: false, availableValue: 0, destinacao: [] });
    expect(novo.doc.observation).toBe('obs | ALTCRED de saída: repasse/transferência a outra UG (não paga fatura).');
    const est = { ...base, acao: 'ESTORNO' } as ItemImportacao, ign = { ...base, acao: 'IGNORAR' } as ItemImportacao;
    expect(comoSaidaImportada(est)).toBe(est); expect(comoSaidaImportada(ign)).toBe(ign);
  });
});

describe('ALTCRED com pendência', () => {
  it('fica fora do saldo disponível até a pendência ser resolvida', () => {
    expect(saldoDisponivelDoc({ operation: 'PAGAMENTO', totalValue: 1000, pendencia: 'Confirmar a OM' }, 0)).toBe(0);
    expect(saldoDisponivelDoc({ operation: 'PAGAMENTO', totalValue: 1000, pendencia: null }, 250)).toBe(750);
    expect(saldoDisponivelDoc({ operation: 'PAGAMENTO', totalValue: 1000, pendencia: '  ' }, 0)).toBe(1000);
  });
});
