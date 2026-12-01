import { v4 as uuidv4 } from 'uuid';
import { DocumentType, OperationType, ReceivedDocument, Invoice, PaymentAllocation, Comando, OM, Setor } from '../types';
import { db } from './db';
import { cadastroService } from './cadastroService';
import { SolicitacaoAltcred } from '../utils/altcredSiplad';
import { FaturaCandidata, ItemProposta } from '../utils/baixaAssistida';
import { ehAdiantamento } from '../utils/baixas';
import { classificarSituacao, motivoBloqueio } from '../utils/situacaoSiplad';
import { conferirNovasBaixas, executarUmaVez } from '../utils/travaBaixa';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface Cadastro { oms: OM[]; comandos: Comando[]; setores: Setor[] }

export async function carregarCadastro(): Promise<Cadastro> {
  try {
    const [oms, comandos, setores] = await Promise.all([cadastroService.listOMs(), cadastroService.listComandos(), cadastroService.listSetores()]);
    return { oms, comandos, setores };
  } catch {
    return { oms: [], comandos: [], setores: [] };
  }
}

/** Cliente pagador pela UG: comando com esse código ou, se não houver, a OM e o comando dela. */
export function clientePorUG(codigo: string | null | undefined, cad: Cadastro) {
  if (!codigo) return null;
  const setor = (id?: string | null) => (id && cad.setores.find(s => s.id === id)?.sigla) || '';
  const c = cad.comandos.find(x => x.codigo === codigo);
  if (c) return { comandoId: c.id, client: `${codigo} - ${c.sigla || c.nome}`, command: `${codigo} - ${c.nome}`, sector: setor(c.setorId) };
  const atual = cad.oms.find(x => x.codigo === codigo && x.ativo) || cad.oms.find(x => x.codigo === codigo);
  // a UG pode ser uma que a OM já teve (mudou de UG): acha a OM ativa e avisa qual é a UG de hoje
  const antiga = atual ? undefined : cad.oms.find(x => x.ativo && (x.codigosAnteriores || []).includes(codigo));
  const o = atual || antiga;
  if (!o) return null;
  const oc = o.comandoId ? cad.comandos.find(x => x.id === o.comandoId) : undefined;
  return {
    comandoId: oc?.id ?? null, client: `${antiga ? o.codigo : codigo} - ${o.sigla || o.nome}`, omId: o.id,
    command: oc ? `${oc.codigo ? oc.codigo + ' - ' : ''}${oc.nome}` : '', sector: setor(o.setorId || oc?.setorId),
    ugAntiga: antiga ? { de: codigo, para: o.codigo } : undefined,
  };
}

// ------------------------------------------------------------------ importação do PDF do SIPLAD
export type AcaoImportacao = 'NOVA' | 'COMPLETAR' | 'ESTORNO' | 'IGNORAR';
export interface ItemImportacao {
  /** cliente como aparece no extrato do SIPLAD (UG Cliente; se vazia, a UG debitada) e se foi reconhecido no cadastro */
  clienteSiplad?: string; clienteCadastrado?: boolean;
  sol: SolicitacaoAltcred;
  acao: AcaoImportacao;
  doc: ReceivedDocument; // documento a gravar (novo, existente completado, ou a ALTCRED de origem com o estorno)
  existente?: ReceivedDocument;
  avisos: string[];
}

const ehEstorno = (s: SolicitacaoAltcred) => /estorn|anula/i.test(`${s.tipoAlteracao} ${s.observacao}`);

export function planejarImportacaoSiplad(sols: SolicitacaoAltcred[], docs: ReceivedDocument[], cad: Cadastro): ItemImportacao[] {
  const porNumero = new Map(docs.map(d => [d.documentNumber.trim().toUpperCase(), d]));
  return sols.map(sol => {
    const avisos = [...sol.avisos];
    const detalhes: Partial<ReceivedDocument> = {
      exercicio: Number(sol.numero.split('.')[1]) || (sol.dataSituacao ? Number(sol.dataSituacao.slice(0, 4)) : null),
      dataCriacao: sol.dataCriacao, tipoAlteracao: sol.tipoAlteracao || null, situacaoSiplad: sol.situacao || null,
      ugCliente: sol.ugCliente || null, altcredOrigem: sol.altcredOrigem, observacaoSolicitante: sol.observacao || null,
      celulas: sol.celulas,
    };
    const existente = porNumero.get(sol.numero.toUpperCase());
    if (existente) {
      if (Math.abs(existente.totalValue - sol.valor) > 0.01 && !existente.valorEstornado) {
        avisos.push(`Valor no sistema R$ ${existente.totalValue.toFixed(2)} × no SIPLAD R$ ${sol.valor.toFixed(2)}; o valor do sistema foi mantido.`);
      }
      // mantém a destinação já gravada e acrescenta as faturas citadas na observação que ainda não constam (ex.: número digitado com espaço)
      const jaTem = new Set((existente.destinacao || []).map(d => d.valor.toUpperCase()));
      const destinacao = [...(existente.destinacao || []), ...sol.faturasCitadas.filter(n => !jaTem.has(n)).map(n => ({ tipo: 'FATURA' as const, valor: n }))];
      // situação que mudou desde a última importação (ex.: aguardando → processada): a data do documento passa a ser a do processamento
      const antes = classificarSituacao(existente.situacaoSiplad), agora = classificarSituacao(sol.situacao);
      const virouProcessada = !!existente.situacaoSiplad && !antes.recebido && agora.codigo === 'PROCESSADA' && !!sol.dataSituacao;
      if (existente.situacaoSiplad && antes.codigo !== agora.codigo) avisos.push(`Situação mudou: ${antes.rotulo} → ${agora.rotulo}${virouProcessada ? `; data do documento atualizada para ${sol.dataSituacao!.split('-').reverse().join('/')}` : ''}.`);
      return { sol, acao: 'COMPLETAR', existente, avisos, doc: { ...existente, ...detalhes, ...(virouProcessada ? { date: sol.dataSituacao! } : {}), destinacao, valorOriginal: existente.valorOriginal ?? sol.valor } };
    }
    const origem = sol.altcredOrigem ? porNumero.get(sol.altcredOrigem.toUpperCase()) : undefined;
    if (origem && ehEstorno(sol)) {
      const original = origem.valorOriginal ?? origem.totalValue;
      const estornado = r2((origem.valorEstornado || 0) + sol.valor);
      const novoTotal = r2(original - estornado);
      if (novoTotal < origem.totalValue - origem.availableValue - 0.005) {
        avisos.push(`O estorno deixa a ${origem.documentNumber} com R$ ${novoTotal.toFixed(2)}, menos do que já foi baixado (R$ ${(origem.totalValue - origem.availableValue).toFixed(2)}). Desfaça baixas antes.`);
      }
      return {
        sol, acao: 'ESTORNO', existente: origem, avisos,
        doc: {
          ...origem, valorOriginal: original, valorEstornado: estornado, totalValue: novoTotal,
          observation: [origem.observation, `Estorno de R$ ${sol.valor.toFixed(2)} pela ${sol.numero} (${sol.dataSituacao ?? ''}).`].filter(Boolean).join(' | '),
        },
      };
    }
    if (sol.altcredOrigem && !origem && ehEstorno(sol)) avisos.push(`ALTCRED de origem ${sol.altcredOrigem} não está no sistema: importada como documento separado.`);
    // cliente: a UG Cliente do SIPLAD; quando vem vazia ("--", comum em remanejamento), vale a UG debitada
    const debito = sol.celulas.find(c => c.tipo === 'DEBITO')?.ugr || '';
    const codDebito = debito.match(/\b\d{5}\b/)?.[0] || null;
    let cli = clientePorUG(sol.ugClienteCodigo, cad);
    let viaDebito = false;
    if (!cli && !sol.ugClienteCodigo && codDebito) { const alt = clientePorUG(codDebito, cad); if (alt) { cli = alt; viaDebito = true; } }
    const clienteSiplad = sol.ugCliente || debito || '';
    if (!cli) avisos.push(`Cliente não cadastrado: ${clienteSiplad || '(UG cliente vazia no SIPLAD)'}. Mostrado como veio do extrato do SIPLAD; cadastre o comando/OM para ligar as faturas.`);
    if (viaDebito) avisos.push(`UG cliente vazia no SIPLAD: usada a UG debitada (${debito}).`);
    if ((cli as any)?.ugAntiga) avisos.push(`UG antiga: ${(cli as any).ugAntiga.de} agora é ${(cli as any).ugAntiga.para} (a OM mudou de UG); ligada à OM de hoje.`);
    const adiant = /adiantament/i.test(sol.observacao);
    const destinacao = sol.faturasCitadas.map(n => ({ tipo: 'FATURA' as const, valor: n }));
    return {
      sol, acao: 'NOVA', avisos, clienteSiplad, clienteCadastrado: !!cli,
      doc: {
        id: uuidv4(), ug: sol.ugClienteCodigo || (viaDebito ? codDebito || '' : ''), sector: cli?.sector || '', command: cli?.command || '', client: cli?.client || clienteSiplad,
        documentNumber: sol.numero, documentType: DocumentType.ALTCRED, totalValue: sol.valor,
        date: sol.dataSituacao || sol.dataCriacao || new Date().toISOString().slice(0, 10),
        operation: adiant ? OperationType.ADIANTAMENTO : OperationType.PAGAMENTO,
        observation: sol.situacao && !/processad/i.test(sol.situacao) ? `Situação no SIPLAD: ${sol.situacao}` : '',
        comandoId: cli?.comandoId ?? null, omId: (cli as any)?.omId ?? null, availableValue: sol.valor, informedAdvance: adiant,
        ...detalhes, valorOriginal: sol.valor, valorEstornado: 0, destinacao,
        aguardando: !adiant && destinacao.length === 0, sobraAdiantamento: false,
      },
    };
  });
}

/**
 * ALTCRED recebida na R.901.16 que NÃO é para pagar fatura (outros serviços): cadastrada na operação "Outros".
 * Não paga fatura: não fica "aguardando destinação" e não oferece saldo para baixa nem adiantamento. Continua listada no Fluxo de caixa como toda ALTCRED.
 */
export function comoRecebimentoOutros(i: ItemImportacao, finalidade?: ReceivedDocument['finalidade']): ItemImportacao {
  if (i.acao === 'ESTORNO' || i.acao === 'IGNORAR') return i;
  const nota = 'Recebida na R.901.16 para outros serviços (não paga fatura).';
  return { ...i, doc: { ...i.doc, operation: OperationType.OUTROS, aguardando: false, informedAdvance: false, sobraAdiantamento: false, destinacao: [], finalidade: finalidade ?? null,
    observation: [i.doc.observation, nota].filter(Boolean).join(' | ') } };
}

/**
 * ALTCRED que é SAÍDA (repasse/transferência a outra UG): cadastrada na operação "Saída".
 * Não paga fatura, não vira crédito de OM e entra no Fluxo de caixa como saída (reduz o saldo).
 */
export function comoSaidaImportada(i: ItemImportacao): ItemImportacao {
  if (i.acao === 'ESTORNO' || i.acao === 'IGNORAR') return i;
  const nota = 'ALTCRED de saída: repasse/transferência a outra UG (não paga fatura).';
  return { ...i, doc: { ...i.doc, operation: OperationType.SAIDA, aguardando: false, informedAdvance: false, sobraAdiantamento: false, destinacao: [], finalidade: null, availableValue: 0,
    observation: [i.doc.observation, nota].filter(Boolean).join(' | ') } };
}

/** ALTCRED com pendência (algo a verificar): fica registrada e visível, mas FORA do saldo, das baixas e do fluxo de caixa até a pendência ser resolvida. */
export function comPendencia(i: ItemImportacao, texto: string): ItemImportacao {
  if (i.acao === 'IGNORAR' || !texto.trim()) return i;
  return { ...i, doc: { ...i.doc, pendencia: texto.trim(), aguardando: false,
    observation: [i.doc.observation, `PENDÊNCIA: ${texto.trim()}`].filter(Boolean).join(' | ') } };
}

/** ALTCRED que o cliente mandou como adiantamento (valor guardado para faturas futuras): operação Adiantamento. */
export function comoAdiantamentoImportado(i: ItemImportacao): ItemImportacao {
  if (i.acao === 'ESTORNO' || i.acao === 'IGNORAR') return i;
  return { ...i, doc: { ...i.doc, operation: OperationType.ADIANTAMENTO, aguardando: false, informedAdvance: true, finalidade: null } };
}

export async function gravarImportacaoSiplad(itens: ItemImportacao[]) {
  let n = 0;
  for (const i of itens) {
    if (i.acao === 'IGNORAR') continue;
    await db.saveDocument(i.doc);
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ baixa assistida
/** Faturas em aberto com o saldo real (serviço + acréscimo − débito − adiantamentos − pagamentos). */
export function faturasCandidatas(invoices: Invoice[], docs: ReceivedDocument[], baixas: PaymentAllocation[], oms: OM[]): FaturaCandidata[] {
  const docPorId = new Map(docs.map(d => [d.id, d]));
  const usado = new Map<string, number>();
  baixas.forEach(b => { if (docPorId.has(b.documentId)) usado.set(b.invoiceId, (usado.get(b.invoiceId) || 0) + b.amount); });
  const comandoDaOm = new Map(oms.map(o => [o.id, o.comandoId ?? null]));
  return invoices
    .filter(i => !i.isCanceled && !i.quitacaoExterna)
    .map(i => ({
      id: i.id, numero: i.invoiceNumber, omId: i.omId ?? null, ug: i.ug || '', cliente: i.client, tipo: i.type,
      comandoId: i.omId ? comandoDaOm.get(i.omId) ?? null : null, vencimento: i.dueDate || '', contestada: !!i.contestada,
      saldo: r2(i.value + (i.adjustmentAddition || 0) - (i.adjustmentDeduction || 0) - (usado.get(i.id) || 0)),
    }))
    .filter(f => f.saldo > 0.005);
}

/** Grava as baixas da ALTCRED. Uma gravação por vez por ALTCRED (clique duplo é recusado) e, antes de gravar, confere de novo no banco o saldo das faturas e da ALTCRED. */
export function gravarBaixaAssistida(doc: ReceivedDocument, itens: ItemProposta[], invoices: Invoice[], opcoes: { enviarSobra: boolean; data: string; motivoFora?: string; usuario?: string }) {
  return executarUmaVez(`baixa:${doc.id}`, () => gravarBaixaAssistidaSemTrava(doc, itens, invoices, opcoes));
}

async function gravarBaixaAssistidaSemTrava(doc: ReceivedDocument, itens: ItemProposta[], invoices: Invoice[], opcoes: { enviarSobra: boolean; data: string; motivoFora?: string; usuario?: string }) {
  const motivoFora = (opcoes.motivoFora || '').trim();
  if (itens.some(i => i.foraDestinacao && i.valor > 0.005) && doc.destinacao?.length && !motivoFora) throw new Error('Informe o motivo de a baixa sair fora do que a OM indicou.');
  if (motivoBloqueio(doc.situacaoSiplad)) throw new Error(motivoBloqueio(doc.situacaoSiplad));
  const erros = conferirNovasBaixas({ doc, itens, faturas: invoices, baixasAtuais: await db.baixasGravadas() });
  if (erros.length) throw new Error(erros[0]);
  const tipo = doc.operation === OperationType.ADIANTAMENTO ? 'ADIANTAMENTO' : 'PAGAMENTO';
  const tipoFatura = new Map(invoices.map(i => [i.id, i.type]));
  const usados = itens.filter(i => i.valor > 0.005);
  for (const i of usados) {
    await db.saveAllocation({
      id: uuidv4(), documentId: doc.id, invoiceId: i.faturaId, amount: r2(i.valor), date: opcoes.data,
      serviceType: tipoFatura.get(i.faturaId), siscontSettled: false, tipoBaixa: tipo,
      observation: `Baixa assistida${i.foraDestinacao ? ` (fora da destinação${motivoFora ? `: ${motivoFora}` : ''})` : ''}`,
    });
  }
  // o motivo de pagar diferente do indicado já fica registrado no ponto de atenção (ciente), para não precisar informar de novo
  if (motivoFora && usados.some(i => i.foraDestinacao)) {
    await db.resolverPonto('documento', doc.id, { tipo: 'BAIXA_FORA_DESTINACAO', titulo: 'Baixa fora da destinação', gravidade: 'media', mensagem: '', comoCorrigir: '', automatico: true, origem: 'sistema' }, opcoes.usuario || '', motivoFora);
  }
  const sobra = r2(doc.availableValue - usados.reduce((s, i) => s + i.valor, 0));
  const precisaAtualizar = doc.aguardando || (opcoes.enviarSobra && sobra > 0.005 && tipo === 'PAGAMENTO');
  if (precisaAtualizar) {
    const marcarSobra = opcoes.enviarSobra && sobra > 0.005 && tipo === 'PAGAMENTO';
    await db.saveDocument({
      ...doc, aguardando: false,
      ...(marcarSobra ? {
        sobraAdiantamento: true,
        observation: [doc.observation, `SALDO DE R$ ${sobra.toFixed(2)} ENVIADO PARA ADIANTAMENTO em ${opcoes.data.split('-').reverse().join('/')}`].filter(Boolean).join(' | '),
      } : {}),
    });
  }
  return { baixas: usados.length, sobra };
}

/** Situação da baixa: usada para o rótulo "PAGO / FALTA PAGAR / PAGO A MAIOR" do extrato e das listas. */
export const situacaoPagamento = (total: number, baixado: number) =>
  baixado > total + 0.01 ? 'PAGO A MAIOR' : baixado >= total - 0.01 ? 'PAGO' : 'FALTA PAGAR';

export { ehAdiantamento };
