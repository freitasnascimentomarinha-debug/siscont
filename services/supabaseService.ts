
import { supabase } from './supabase';
import {
    Invoice,
    ReceivedDocument,
    DevolucaoAdiantamento,
    PaymentAllocation,
    CashFlowExit,
    Client,
    ServiceDefinition,
    User,
    CAMPOS_DOC_FASE2
} from '../types';

import { exercicio } from './exercicio';

// --- Janela de exercícios (script 039) ---
// Com a janela ligada, faturas, documentos e baixas vêm de UMA chamada (dados_janela). As três leituras pedidas juntas dividem a mesma resposta.
interface DadosJanela { invoices: any[]; documents: any[]; allocations: any[] }
let janelaMemo: { desde: number; em: number; p: Promise<DadosJanela> } | null = null;
async function lerJanela(desde: number): Promise<DadosJanela | null> {
    const agora = Date.now();
    if (!janelaMemo || janelaMemo.desde !== desde || agora - janelaMemo.em > 3000) {
        const p = (async () => {
            const { data, error } = await supabase.rpc('dados_janela', { p_desde: desde });
            if (error) throw error;
            if (!data || !Array.isArray(data.invoices) || !Array.isArray(data.documents) || !Array.isArray(data.allocations)) throw new Error('dados_janela devolveu um formato inesperado');
            return data as DadosJanela;
        })();
        janelaMemo = { desde, em: agora, p };
        p.catch(() => { if (janelaMemo?.p === p) janelaMemo = null; });
    }
    try { return await janelaMemo.p; } catch (e) { console.warn('[Janela] indisponível, carregando todos os anos:', e); return null; }
}
/** Lê a tabela: pela janela (se ligada e disponível) ou inteira. `completo` = histórico inteiro, para validações e importações. */
async function lerTabela(tabela: 'invoices' | 'received_documents' | 'payment_allocations', completo?: boolean): Promise<{ data: any[]; error: any }> {
    const desde = exercicio.get();
    if (desde !== null && !completo) {
        const j = await lerJanela(desde);
        if (j) return { data: tabela === 'invoices' ? j.invoices : tabela === 'received_documents' ? j.documents : j.allocations, error: null };
    }
    return selectAll(tabela);
}

// --- Leitura paginada ---
// O Supabase (PostgREST) devolve no máximo 1.000 linhas por consulta. Com a migração das planilhas
// passam de 6.000 faturas, então todas as leituras de tabela inteira são feitas em páginas.
const PAGINA = 1000;
async function selectAll(tabela: string): Promise<{ data: any[]; error: any }> {
    // 1ª página já traz o total; as demais são pedidas em paralelo (6.700 faturas = 7 páginas de uma vez)
    const pagina = (de: number, contar = false) => supabase.from(tabela)
        .select('*', contar ? { count: 'exact' } : undefined)
        .order('id', { ascending: true }).range(de, de + PAGINA - 1);
    const primeira = await pagina(0, true);
    if (primeira.error) return { data: [], error: primeira.error };
    const todas: any[] = [...(primeira.data || [])];
    const total = primeira.count ?? todas.length;
    if (todas.length < PAGINA || total <= PAGINA) return { data: todas, error: null };
    const resto = await Promise.all(
        Array.from({ length: Math.ceil(total / PAGINA) - 1 }, (_, i) => pagina((i + 1) * PAGINA)),
    );
    for (const r of resto) {
        if (r.error) return { data: [], error: r.error };
        todas.push(...(r.data || []));
    }
    // linhas incluídas durante a leitura: busca o que passou do total contado
    if (resto.length && (resto[resto.length - 1].data || []).length === PAGINA) {
        for (let de = Math.ceil(total / PAGINA) * PAGINA; ; de += PAGINA) {
            const r = await pagina(de);
            if (r.error) return { data: [], error: r.error };
            todas.push(...(r.data || []));
            if (!r.data || r.data.length < PAGINA) break;
        }
    }
    return { data: todas, error: null };
}

// Campos da Fase 2 (script 006): lidos só se a coluna existe e enviados só se preenchidos,
// para o sistema continuar funcionando antes do script.
const NUMERICOS = new Set(['valor_original', 'valor_estornado']);
function doFase2(d: any): Partial<ReceivedDocument> {
    const out: any = {};
    CAMPOS_DOC_FASE2.forEach(([k, col]) => {
        if (!(col in d)) return;
        out[k] = NUMERICOS.has(col) && d[col] !== null ? Number(d[col]) : d[col];
    });
    return out;
}
function paraFase2(doc: ReceivedDocument): Record<string, any> {
    const out: Record<string, any> = {};
    // data em branco vira nulo (o banco não aceita texto vazio numa coluna de data)
    CAMPOS_DOC_FASE2.forEach(([k, col]) => { if (doc[k] !== undefined) out[col] = (col === 'data_criacao' || col === 'gru_data_pagamento') && doc[k] === '' ? null : doc[k]; });
    return out;
}

// --- Retry wrapper for write operations ---
const MAX_RETRIES = 3;
const BASE_DELAY = 300; // ms

async function withRetry<T>(operation: () => Promise<T>, label = 'operation'): Promise<T> {
    let lastError: any;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        try {
            return await operation();
        } catch (err: any) {
            lastError = err;
            // Only retry on network/transient errors, not auth/permission errors
            const isTransient = !err?.code || err?.code === 'PGRST301' || err?.message?.includes('fetch') || err?.message?.includes('network');
            if (!isTransient || attempt === MAX_RETRIES - 1) {
                throw err;
            }
            const delay = BASE_DELAY * Math.pow(3, attempt);
            console.warn(`⚠️ ${label} falhou (tentativa ${attempt + 1}/${MAX_RETRIES}), retentando em ${delay}ms...`, err?.message);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
    throw lastError;
}

export const supabaseService = {
    // --- USERS ---
    async getUsers(): Promise<User[]> {
        return await withRetry(async () => {
            const { data, error } = await selectAll('profiles');
            if (error) throw error;
            return data as User[];
        }, 'getUsers');
    },

    // --- CLIENTS ---
    async getClients(): Promise<Client[]> {
        return await withRetry(async () => {
            const { data, error } = await selectAll('clients');
            if (error) throw error;
            return data as Client[];
        }, 'getClients');
    },

    async saveClient(client: Client) {
        await withRetry(async () => {
            const { error } = await supabase.from('clients').upsert({
                id: client.id,
                ug: client.ug,
                sector: client.sector,
                command: client.command,
                name: client.name
            });
            if (error) throw error;
        }, 'saveClient');
    },

    async deleteClient(id: string) {
        await withRetry(async () => {
            const { error } = await supabase.from('clients').delete().eq('id', id);
            if (error) throw error;
        }, 'deleteClient');
    },

    // --- SERVICES ---
    async getServices(): Promise<ServiceDefinition[]> {
        return await withRetry(async () => {
            const { data, error } = await selectAll('service_definitions');
            if (error) throw error;
            return (data || []).map(s => ({
                id: s.id,
                name: s.name,
                unitMeasure: s.unit_measure,
                acronym: s.acronym
            }));
        }, 'getServices');
    },

    async saveService(service: ServiceDefinition) {
        await withRetry(async () => {
            const { error } = await supabase.from('service_definitions').upsert({
                id: service.id,
                name: service.name,
                unit_measure: service.unitMeasure,
                acronym: service.acronym
            });
            if (error) throw error;
        }, 'saveService');
    },

    async deleteService(id: string) {
        await withRetry(async () => {
            const { error } = await supabase.from('service_definitions').delete().eq('id', id);
            if (error) throw error;
        }, 'deleteService');
    },

    // --- INVOICES ---
    async getInvoices(opts?: { completo?: boolean }): Promise<Invoice[]> {
        return await withRetry(async () => {
            const { data, error } = await lerTabela('invoices', opts?.completo);
            if (error) throw error;
            return (data || []).map(i => ({
                id: i.id,
                ug: i.ug,
                sector: i.sector,
                command: i.command,
                client: i.client,
                invoiceNumber: i.invoice_number,
                consumption: i.consumption,
                unitMeasure: i.unit_measure,
                serviceAcronym: i.service_acronym,
                value: Number(i.value),
                adjustmentAddition: Number(i.adjustment_addition),
                adjustmentDeduction: Number(i.adjustment_deduction),
                issueDate: i.issue_date,
                dueDate: i.due_date,
                monthCompetence: i.month_competence,
                yearCompetence: i.year_competence,
                competence: i.competence,
                type: i.type,
                isCanceled: i.is_canceled,
                observation: i.observation,
                sipladSettled: i.siplad_settled,
                // colunas do script 004 (ausentes antes dele: ficam undefined e não são reenviadas)
                omId: 'om_id' in i ? i.om_id : undefined,
                origem: 'origem' in i ? i.origem : undefined,
                quitacaoExterna: 'quitacao_externa' in i ? i.quitacao_externa : undefined,
                quitadaEm: 'quitada_em' in i ? i.quitada_em : undefined,
                contestada: 'contestada' in i ? i.contestada === true : undefined,
                pontosRegistro: Array.isArray(i.pontos_atencao) ? i.pontos_atencao : undefined,
                anexos: Array.isArray(i.anexos) ? i.anexos : undefined,
                ...('lote_id' in i ? {
                    loteId: i.lote_id, baseCalculo: i.base_calculo, estimado: !!i.estimado, acertoDe: i.acerto_de, substitui: i.substitui,
                    enviadaEm: i.enviada_em, certificadaEm: i.certificada_em, siafiEm: i.siafi_em,
                } : {}),
                ...('data_limite_certificacao' in i ? { dataLimiteCertificacao: i.data_limite_certificacao } : {}),
                ...('substituida_por' in i ? { cancelamentoMotivo: i.cancelamento_motivo, canceladaEm: i.cancelada_em, canceladaPor: i.cancelada_por, substituidaPor: i.substituida_por } : {}),
                paidAmount: 0,
                status: 'OPEN' as any
            })) as Invoice[];
        }, 'getInvoices');
    },

    async saveInvoice(invoice: Invoice) {
        await withRetry(async () => {
            const { error } = await supabase.from('invoices').upsert({
                id: invoice.id,
                ug: invoice.ug,
                sector: invoice.sector,
                command: invoice.command,
                client: invoice.client,
                invoice_number: invoice.invoiceNumber,
                consumption: invoice.consumption,
                unit_measure: invoice.unitMeasure,
                service_acronym: invoice.serviceAcronym,
                value: invoice.value,
                adjustment_addition: invoice.adjustmentAddition,
                adjustment_deduction: invoice.adjustmentDeduction,
                issue_date: invoice.issueDate,
                due_date: invoice.dueDate,
                month_competence: invoice.monthCompetence,
                year_competence: invoice.yearCompetence,
                competence: invoice.competence,
                type: invoice.type,
                is_canceled: invoice.isCanceled,
                observation: invoice.observation,
                siplad_settled: invoice.sipladSettled,
                // campos do script 004: só enviados quando preenchidos (funciona antes do script)
                ...(invoice.omId !== undefined ? { om_id: invoice.omId } : {}),
                ...(invoice.dataLimiteCertificacao !== undefined ? { data_limite_certificacao: invoice.dataLimiteCertificacao } : {}),
                ...(invoice.baseCalculo !== undefined ? { base_calculo: invoice.baseCalculo } : {}),
                ...(invoice.contestada !== undefined ? { contestada: invoice.contestada } : {}),
                ...(invoice.quitacaoExterna !== undefined ? { quitacao_externa: invoice.quitacaoExterna, quitada_em: invoice.quitadaEm ?? null } : {}),
            });
            if (error) throw error;
        }, 'saveInvoice');
    },

    async deleteInvoice(id: string) {
        await withRetry(async () => {
            const { error } = await supabase.from('invoices').delete().eq('id', id);
            if (error) throw error;
        }, 'deleteInvoice');
    },

    // --- DOCUMENTS ---
    async getDocuments(opts?: { completo?: boolean }): Promise<ReceivedDocument[]> {
        return await withRetry(async () => {
            const { data, error } = await lerTabela('received_documents', opts?.completo);
            if (error) throw error;
            return (data || []).map(d => ({
                id: d.id,
                ug: d.ug,
                sector: d.sector,
                command: d.command,
                client: d.client,
                documentNumber: d.document_number,
                documentType: d.document_type,
                totalValue: Number(d.total_value),
                date: d.date,
                operation: d.operation,
                observation: d.observation,
                comandoId: 'comando_id' in d ? d.comando_id : undefined,
                omId: 'om_id' in d ? d.om_id : undefined,
                pontosRegistro: Array.isArray(d.pontos_atencao) ? d.pontos_atencao : undefined,
                origem: d.origem ?? null,
                ...doFase2(d),
                availableValue: 0,
                informedAdvance: false
            })) as ReceivedDocument[];
        }, 'getDocuments');
    },

    async saveDocument(doc: ReceivedDocument) {
        await withRetry(async () => {
            const { error } = await supabase.from('received_documents').upsert({
                id: doc.id,
                ug: doc.ug,
                sector: doc.sector,
                command: doc.command,
                client: doc.client,
                document_number: doc.documentNumber,
                document_type: doc.documentType,
                total_value: doc.totalValue,
                date: doc.date,
                operation: doc.operation,
                observation: doc.observation,
                ...(doc.comandoId !== undefined ? { comando_id: doc.comandoId } : {}),
                ...(doc.omId !== undefined ? { om_id: doc.omId } : {}),   // script 029
                ...paraFase2(doc),
            });
            if (error && /column/i.test(error.message) && CAMPOS_DOC_FASE2.some(([, c]) => error.message.includes(c))) {
                throw new Error('Falta executar o script supabase/migrations/006_recebimentos_fase2.sql (ou o 044, para a pendência) no Supabase para gravar os dados do SIPLAD, destinação, GRU e pendência.');
            }
            if (error) throw error;
        }, 'saveDocument');
    },

    async deleteDocument(id: string) {
        await withRetry(async () => {
            const { error } = await supabase.from('received_documents').delete().eq('id', id);
            if (error) throw error;
        }, 'deleteDocument');
    },

    // --- DEVOLUÇÕES DE ADIANTAMENTO (script 049) ---
    /** Devoluções de sobra de adiantamento. Sem o script 049 devolve lista vazia (o resto do sistema segue funcionando). */
    async getDevolucoes(): Promise<DevolucaoAdiantamento[]> {
        const { data, error } = await selectAll('devolucoes_adiantamento');
        if (error) {
            if (error.code === '42P01' || error.code === 'PGRST205' || /devolucoes_adiantamento|schema cache/i.test(error.message || '')) return [];
            throw error;
        }
        return (data || []).map(d => ({
            id: d.id, documentId: d.document_id, valor: Number(d.valor), solicitadaEm: d.solicitada_em, documento: d.documento ?? null, autorizadaPor: d.autorizada_por ?? null,
            status: d.status, devolvidaEm: d.devolvida_em ?? null, observacao: d.observacao ?? null, createdBy: d.created_by ?? null,
        })) as DevolucaoAdiantamento[];
    },
    async saveDevolucao(d: DevolucaoAdiantamento) {
        await withRetry(async () => {
            const { error } = await supabase.from('devolucoes_adiantamento').upsert({
                id: d.id, document_id: d.documentId, valor: d.valor, solicitada_em: d.solicitadaEm, documento: d.documento || null, autorizada_por: d.autorizadaPor || null,
                status: d.status, devolvida_em: d.devolvidaEm || null, observacao: d.observacao || null, created_by: d.createdBy || null,
            });
            if (error) {
                if (/devolucoes_adiantamento|schema cache/i.test(error.message || '')) throw new Error('Falta executar o script supabase/migrations/049_devolucao_adiantamento.sql no Supabase para registrar devoluções.');
                throw error;
            }
        }, 'saveDevolucao');
    },

    // --- ALLOCATIONS ---
    async getAllocations(opts?: { completo?: boolean }): Promise<PaymentAllocation[]> {
        return await withRetry(async () => {
            const { data, error } = await lerTabela('payment_allocations', opts?.completo);
            if (error) throw error;
            return (data || []).map(a => ({
                id: a.id,
                documentId: a.document_id,
                invoiceId: a.invoice_id,
                amount: Number(a.amount),
                date: a.date,
                serviceType: a.service_type,
                siscontSettled: a.siscont_settled,
                siscontDueDate: a.siscont_due_date,
                origem: 'origem' in a ? a.origem ?? undefined : undefined,
                tipoBaixa: 'tipo_baixa' in a ? a.tipo_baixa : undefined,
                observation: a.observation
            })) as PaymentAllocation[];
        }, 'getAllocations');
    },

    async saveAllocation(alloc: PaymentAllocation) {
        await withRetry(async () => {
            const linha: Record<string, any> = {
                id: alloc.id,
                document_id: alloc.documentId,
                invoice_id: alloc.invoiceId,
                amount: alloc.amount,
                date: alloc.date,
                service_type: alloc.serviceType,
                siscont_settled: alloc.siscontSettled,
                siscont_due_date: alloc.siscontDueDate || null,   // '' não é data: o banco recusa (erro de sintaxe do tipo date)
                observation: alloc.observation,
                ...(alloc.tipoBaixa ? { tipo_baixa: alloc.tipoBaixa } : {}),
            };
            let { error } = await supabase.from('payment_allocations').upsert(linha);
            // antes do script 006 não existe a coluna tipo_baixa: grava sem ela
            if (error && /tipo_baixa/.test(error.message)) {
                delete linha.tipo_baixa;
                ({ error } = await supabase.from('payment_allocations').upsert(linha));
            }
            if (error) throw error;
        }, 'saveAllocation');
    },

    /** Apaga várias baixas numa só chamada (antes eram uma por vez, ~2 s cada). */
    async deleteAllocations(ids: string[]) {
        for (let i = 0; i < ids.length; i += 200) {
            const lote = ids.slice(i, i + 200);
            await withRetry(async () => {
                const { error } = await supabase.from('payment_allocations').delete().in('id', lote);
                if (error) throw error;
            }, 'deleteAllocations');
        }
    },

    async deleteAllocation(id: string) {
        await withRetry(async () => {
            const { error } = await supabase.from('payment_allocations').delete().eq('id', id);
            if (error) throw error;
        }, 'deleteAllocation');
    },

    // --- CASH FLOW EXITS ---
    async getExits(): Promise<CashFlowExit[]> {
        return await withRetry(async () => {
            const { data, error } = await selectAll('cash_flow_exits');
            if (error) throw error;
            return (data || []).map(e => ({
                id: e.id,
                date: e.date,
                documentNumber: e.document_number,
                documentType: e.document_type,
                client: e.client,
                value: Number(e.value),
                rubric: e.rubric,
                description: e.description,
                observation: e.observation,
                isCanceled: e.is_canceled
            })) as CashFlowExit[];
        }, 'getExits');
    },

    async saveExit(exit: CashFlowExit) {
        await withRetry(async () => {
            const { error } = await supabase.from('cash_flow_exits').upsert({
                id: exit.id,
                date: exit.date,
                document_number: exit.documentNumber,
                document_type: exit.documentType,
                client: exit.client,
                value: exit.value,
                rubric: exit.rubric,
                description: exit.description,
                observation: exit.observation,
                is_canceled: exit.isCanceled
            });
            if (error) throw error;
        }, 'saveExit');
    },

    async deleteExit(id: string) {
        await withRetry(async () => {
            const { error } = await supabase.from('cash_flow_exits').delete().eq('id', id);
            if (error) throw error;
        }, 'deleteExit');
    }
};
