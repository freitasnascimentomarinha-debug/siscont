import { v4 as uuidv4 } from 'uuid';
import { db } from './db';
import { DevolucaoAdiantamento } from '../types';
import { hojeISO } from '../utils/datas';
import { executarUmaVez } from '../utils/travaBaixa';
import { listaAdiantamentos } from '../utils/adiantamentos';
import { DadosSolicitacao, validarDevolucao, validarSolicitacao } from '../utils/devolucaoAdiantamento';

/** Saldo e devoluções pendentes do adiantamento, lidos de novo do banco. */
async function situacaoAtual(documentId: string) {
  const [docs, baixas, faturas, devs] = await Promise.all([db.getDocuments(), db.getAllocations(), db.getInvoices(), db.getDevolucoes()]);
  const l = listaAdiantamentos(docs, baixas, faturas, devs).find(x => x.docId === documentId);
  if (!l) throw new Error('Adiantamento não encontrado. Atualize a tela e tente de novo.');
  return l;
}

/** A OM pediu a devolução: registra como SOLICITADA (o saldo ainda não muda). */
export function solicitarDevolucao(documentId: string, d: DadosSolicitacao, usuario: string) {
  return executarUmaVez(`devolucao:${documentId}`, async () => {
    const l = await situacaoAtual(documentId);
    const erros = validarSolicitacao(d, l.saldo, l.pendente, hojeISO());
    if (erros.length) throw new Error(erros[0]);
    const nova: DevolucaoAdiantamento = { id: uuidv4(), documentId, valor: Math.round(d.valor * 100) / 100, solicitadaEm: d.solicitadaEm, documento: d.documento.trim(), autorizadaPor: d.autorizadaPor.trim(), status: 'SOLICITADA', createdBy: usuario };
    await db.saveDevolucao(nova);
    return nova;
  });
}

/** O dinheiro foi devolvido à OM: passa para DEVOLVIDA e só agora o saldo do adiantamento diminui. */
export function marcarDevolvida(dev: DevolucaoAdiantamento, devolvidaEm: string) {
  return executarUmaVez(`devolucao:${dev.documentId}`, async () => {
    const l = await situacaoAtual(dev.documentId);
    const erros = validarDevolucao(dev.solicitadaEm, devolvidaEm, dev.valor, l.saldo, hojeISO());
    if (erros.length) throw new Error(erros[0]);
    await db.saveDevolucao({ ...dev, status: 'DEVOLVIDA', devolvidaEm });
  });
}

/** A OM desistiu (ou foi lançada por engano): cancela a solicitação; o saldo não muda. */
export function cancelarDevolucao(dev: DevolucaoAdiantamento) {
  return executarUmaVez(`devolucao:${dev.documentId}`, async () => { await db.saveDevolucao({ ...dev, status: 'CANCELADA' }); });
}
