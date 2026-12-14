
import { dataBR, hojeISO } from '../utils/datas';
import { MultiFiltro } from '../components/ui/MultiFiltro';
import { SeletorPublico, useClassificadorPublico, usePublico } from '../components/ui/SeletorPublico';
import { OMTipo, arquivoPublico, passaPublico, sufixoPublico } from '../utils/publico';
import { FaturasParaPagar, SelecaoPagamento } from '../components/recebimentos/FaturasParaPagar';
import { competenciaDe, distribuirPagamento, ordenarFaturasAPagar, resumoPagamento, saldoDaFatura } from '../utils/pagamentoDocumento';
import { marcarSiplad } from '../services/faturamentoService';
import * as XLSX from 'xlsx';
import { criarResolvedor, Rotulo } from '../utils/documentosOM';
import { SeletorCliente } from '../components/ui/SeletorCliente';
import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../services/db';
import { useAuth } from '../context/AuthContext';
import { AlvoPontos, PontoIcone, PontosModal } from '../components/PontosAtencao';
import { pendentes } from '../utils/pontosAtencao';
import { executarUmaVez } from '../utils/travaBaixa';
import { acharOM } from '../utils/clienteCadastro';
import { baixasParaVirarPagamento, saldoDisponivelDoc } from '../utils/baixas';
import { ImportarSipladModal } from '../components/recebimentos/ImportarSipladModal';
import { ROTULO_NATUREZA, classificarAltcred } from '../utils/fontesRecurso';
import { FILTRO_SITUACAO, classificarSituacao, motivoBloqueio, passaFiltroSituacao } from '../utils/situacaoSiplad';
import { BaixaAssistidaModal } from '../components/recebimentos/BaixaAssistidaModal';
import { ResumoAdiantamentos } from '../components/recebimentos/ResumoAdiantamentos';
import { DadosSiplad, CamposFase2 } from '../components/recebimentos/DadosSiplad';
import { carregarCadastro, Cadastro } from '../services/recebimentosService';
import { notify, friendlyError } from '../utils/notify';
import { DevolucaoAdiantamento, ReceivedDocument, Invoice, PaymentAllocation, DocumentType, OperationType, InvoiceStatus, UserRole, OM, CAMPOS_DOC_FASE2, podeEditarDados, veComoAdmin } from '../types';
import { Button } from '../components/ui/Button';
import { FINALIDADES, CATEGORIAS } from '../utils/relatorios';
import { Input, Select, CurrencyInput } from '../components/ui/Input';
import { Modal, ConfirmModal } from '../components/ui/Modal';
import { Plus, Trash2, DollarSign, FileCheck, ChevronDown, ChevronUp, CheckCircle, Search, Edit2, FileSpreadsheet, FileText, Filter, X, Layers, Save, AlertOctagon, CheckSquare, Square } from 'lucide-react';
import { FileUp, Wand2 } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { TEMA, cabecalhoCompacto, cabecalhoInstitucional, salvarPdf, tabelaPdf, tituloRelatorio } from '../utils/pdfCabecalho';

/** Centavos: evita resíduo de ponto flutuante (ex.: 0,1 + 0,2) nas somas e nas baixas gravadas. */
const r2 = (n: number) => Math.round(n * 100) / 100;

export const ReceivedBalances: React.FC = () => {
  const { user } = useAuth();
  const isReadOnly = !podeEditarDados(user?.role);
  const isAdmin = veComoAdmin(user?.role);

  const [documents, setDocuments] = useState<ReceivedDocument[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [allocations, setAllocations] = useState<PaymentAllocation[]>([]);
  const [activeTab, setActiveTab] = useState<OperationType>(OperationType.PAGAMENTO);

  // Filters State
  const [filterMonth, setFilterMonth] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'with_balance' | 'no_balance'>('all');
  const [filterSiplad, setFilterSiplad] = useState('todas');
  const [filterSector, setFilterSector] = useState('');
  const [filterCommand, setFilterCommand] = useState('');
  const [filterBusca, setFilterBusca] = useState('');   // um só campo: nº do documento, cliente ou UG
  // os Créditos recebidos mostram só as ALTCRED; as GRU ficam na página Extra-Marinha (aqui só aparecem se escolher "GRU" ou "Todos")
  const [filterTipoDoc, setFilterTipoDoc] = useState<'auto' | 'ALTCRED' | 'GRU' | 'todos'>('auto');
  const [filterPontos, setFilterPontos] = useState('');
  const [pontosAlvo, setPontosAlvo] = useState<AlvoPontos | null>(null);

  // Forms & Modals
  const [isDocModalOpen, setIsDocModalOpen] = useState(false);
  const [docFormData, setDocFormData] = useState<Partial<ReceivedDocument>>({});
  const [saveError, setSaveError] = useState<string | null>(null); // New: Validation Error State

  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [activeDoc, setActiveDoc] = useState<ReceivedDocument | null>(null);
  const [sipladAberto, setSipladAberto] = useState(false);
  const [baixaDoc, setBaixaDoc] = useState<ReceivedDocument | null>(null);
  // ALTCRED recém-importadas marcadas para "pagar as faturas depois de gravar": a baixa assistida abre uma por vez (você confere e autoriza em cada uma)
  const [filaBaixa, setFilaBaixa] = useState<string[]>([]);
  useEffect(() => {
    if (!filaBaixa.length || baixaDoc) return;
    const num = filaBaixa[0].trim().toUpperCase();
    const d = documents.find(x => x.documentNumber.trim().toUpperCase() === num);
    if (!d) return; // a lista ainda está atualizando
    setFilaBaixa(f => f.slice(1));
    const bloqueio = motivoBloqueio(d.situacaoSiplad);
    if (bloqueio) notify.info(`${d.documentNumber}: ${bloqueio}`);
    else if (d.availableValue <= 0.005) notify.info(`${d.documentNumber} não tem saldo para pagar faturas.`);
    else setBaixaDoc(d);
  }, [filaBaixa, baixaDoc, documents]);
  const [oms, setOms] = useState<OM[]>([]);
  const [cad, setCad] = useState<Cadastro>({ oms: [], comandos: [], setores: [] });
  // filtros de várias escolhas (valores EXCLUÍDOS) pelo setor/comando/cliente do cadastro, e busca pela fatura paga
  const [exSetor, setExSetor] = useState<Set<string>>(new Set());
  const [exComando, setExComando] = useState<Set<string>>(new Set());
  const [exCliente, setExCliente] = useState<Set<string>>(new Set());
  const [filterFatura, setFilterFatura] = useState('');
  const [pagina, setPagina] = useState(0);
  // faturas escolhidas para pagar já na inclusão do documento
  const [pagarNaInclusao, setPagarNaInclusao] = useState<SelecaoPagamento>({ ids: [], manuais: {} });
  const [porPagina, setPorPagina] = useState(30);
  // ordem da lista: pela DATA DO DOCUMENTO (padrão, mais recente primeiro) ou agrupada por setor › comando › cliente
  const [ordemDocs, setOrdemDocs] = useState<'data' | 'data_antiga' | 'grupo'>(() => { try { const v = localStorage.getItem('siscont.recebimentos.ordem'); return v === 'grupo' || v === 'data_antiga' ? v : 'data'; } catch { return 'data'; } });
  const mudarOrdem = (v: 'data' | 'data_antiga' | 'grupo') => { setOrdemDocs(v); setPagina(0); try { localStorage.setItem('siscont.recebimentos.ordem', v); } catch { /* sem armazenamento */ } };

  // Edit Allocation Modal
  const [isEditAllocModalOpen, setIsEditAllocModalOpen] = useState(false);
  const [allocFormData, setAllocFormData] = useState<Partial<PaymentAllocation>>({});

  const [editingId, setEditingId] = useState<string | null>(null);

  // Payment Allocation Form
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  // dados da baixa no "Pagar Faturas": data (padrão = data do documento), observação e se já foi lançada no SIPLAD
  const [paymentMeta, setPaymentMeta] = useState({ data: '', observation: '', lancadoSiplad: false });

  // Pay Modal Filter
  const [invoiceSearch, setInvoiceSearch] = useState('');

  const [confirmDelete, setConfirmDelete] = useState<{ type: 'doc' | 'alloc', id: string } | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  // Clients for Autofill
  const [clients, setClients] = useState<any[]>([]);
  const [devolucoes, setDevolucoes] = useState<DevolucaoAdiantamento[]>([]);

  const refresh = async () => {
    let docs, invs, allocs, clist;
    db.getDevolucoes().then(setDevolucoes).catch(() => setDevolucoes([]));
    setCarregando(true);
    try {
      [docs, invs, allocs, clist] = await Promise.all([
        db.getDocuments(),
        db.getInvoices(),
        db.getAllocations(),
        db.getClients()
      ]);
      carregarCadastro().then(c => { setOms(c.oms); setCad(c); });
    } catch (err) {
      notify.fail('Erro ao carregar saldos', err);
      setCarregando(false);
      return;
    }
    setCarregando(false);
    setDocuments(docs);
    setInvoices(invs);
    setAllocations(allocs);
    setClients(clist);
  };

  useEffect(() => { refresh(); }, []);
  // outra aba (ou a volta à aba depois de um tempo) mudou os dados: recarrega para o saldo não ficar velho
  useEffect(() => {
    const aoMudar = () => { refresh(); };
    window.addEventListener('siscont:dados-mudaram', aoMudar);
    return () => window.removeEventListener('siscont:dados-mudaram', aoMudar);
  }, []);
  // volta para a 1ª página quando os filtros ou a aba mudam
  useEffect(() => { setPagina(0); }, [activeTab, filterMonth, filterYear, filterStatus, filterSiplad, filterBusca, filterTipoDoc, filterPontos, filterFatura, exSetor, exComando, exCliente, porPagina]);

  // --- Auto-fill Service Type when selecting invoice ---
  useEffect(() => {
    if (selectedInvoiceIds.length > 0) {
      // Find the last selected invoice to determine type
      const lastId = selectedInvoiceIds[selectedInvoiceIds.length - 1];
      const inv = invoices.find(i => i.id === lastId);
      if (inv) {
        setPaymentMeta(prev => ({ ...prev, serviceType: inv.type }));
      }
    }
  }, [selectedInvoiceIds, invoices]);

  // --- Auto-fill UG Logic ---
  const handleUgChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setDocFormData(prev => {
      const newState = { ...prev, ug: val };
      const match = clients.find(c => c.ug === val);
      if (match) {
        newState.client = match.name;
        newState.sector = match.sector;
        newState.command = match.command;
      }
      return newState;
    });
  };

  // --- OM de cada documento pelo cadastro (setor/comando/cliente), não pelo texto digitado ---
  const resolv = useMemo(() => criarResolvedor(cad.oms, cad.comandos, cad.setores), [cad]);
  const rotulos = useMemo(() => new Map<string, Rotulo>(documents.map(d => [d.id, resolv.rotuloDoDocumento(d)])), [documents, resolv]);
  const [publico, setPublico] = usePublico('recebimentos');
  useEffect(() => { setPagina(0); }, [publico]);
  const cls = useClassificadorPublico(cad.oms as OMTipo[]);
  const docExtra = (d: ReceivedDocument) => { const om = rotulos.get(d.id)?.omId; return om ? cls.omExtra(om) : cls.docExtra(d); };
  const rot = (d: ReceivedDocument) => rotulos.get(d.id) || { omId: null, setor: d.sector || 'Sem setor', comando: d.command || 'Sem comando', cliente: d.client || 'Sem cliente', comandoId: null };
  const faturasPagasPorDoc = useMemo(() => {
    const num = new Map(invoices.map(i => [i.id, (i.invoiceNumber || '').toLowerCase()]));
    const m = new Map<string, string[]>();
    allocations.forEach(a => { const n = num.get(a.invoiceId); if (n) m.set(a.documentId, [...(m.get(a.documentId) || []), n]); });
    return m;
  }, [invoices, allocations]);
  const daAba = (d: ReceivedDocument) => d.operation === activeTab || (activeTab === OperationType.ADIANTAMENTO && !!d.sobraAdiantamento);
  // filtros ligados (etiquetas) e o "limpar tudo": o Público não entra, é o seletor global da página
  const filtrosLigados = (() => {
    const l: { rotulo: string; limpar: () => void }[] = [];
    const MESES = ['', 'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    if (filterBusca.trim()) l.push({ rotulo: `Procurando “${filterBusca.trim()}”`, limpar: () => setFilterBusca('') });
    if (filterFatura.trim()) l.push({ rotulo: `Fatura paga: ${filterFatura.trim()}`, limpar: () => setFilterFatura('') });
    if (filterMonth) l.push({ rotulo: `Mês: ${MESES[Number(filterMonth)] || filterMonth}`, limpar: () => setFilterMonth('') });
    if (filterYear) l.push({ rotulo: `Ano: ${filterYear}`, limpar: () => setFilterYear('') });
    if (filterTipoDoc !== 'auto') l.push({ rotulo: `Tipo: ${filterTipoDoc === 'todos' ? 'ALTCRED e GRU' : `só ${filterTipoDoc}`}`, limpar: () => setFilterTipoDoc('auto') });
    if (filterSiplad !== 'todas') l.push({ rotulo: 'SIPLAD filtrado', limpar: () => setFilterSiplad('todas') });
    if (filterStatus !== 'all') l.push({ rotulo: filterStatus === 'with_balance' ? 'Só com saldo' : 'Só sem saldo', limpar: () => setFilterStatus('all') });
    if (filterPontos) l.push({ rotulo: `Pontos: ${filterPontos === 'any' ? 'com algum' : `gravidade ${filterPontos}`}`, limpar: () => setFilterPontos('') });
    if (exSetor.size) l.push({ rotulo: `Setor: ${exSetor.size} tirado(s)`, limpar: () => setExSetor(new Set()) });
    if (exComando.size) l.push({ rotulo: `Comando: ${exComando.size} tirado(s)`, limpar: () => setExComando(new Set()) });
    if (exCliente.size) l.push({ rotulo: `Cliente: ${exCliente.size} tirado(s)`, limpar: () => setExCliente(new Set()) });
    return l;
  })();
  const limparFiltros = () => {
    setFilterBusca(''); setFilterFatura(''); setFilterMonth(''); setFilterYear(''); setFilterTipoDoc('auto'); setFilterSiplad('todas'); setFilterStatus('all'); setFilterPontos('');
    setExSetor(new Set()); setExComando(new Set()); setExCliente(new Set());
  };
  const uniq = (l: string[]) => [...new Set(l)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const opSetores = useMemo(() => uniq(documents.filter(daAba).map(d => rot(d).setor)), [documents, rotulos, activeTab]);
  const opComandos = useMemo(() => uniq(documents.filter(daAba).map(d => rot(d).comando)), [documents, rotulos, activeTab]);
  const opClientes = useMemo(() => uniq(documents.filter(daAba).map(d => rot(d).cliente)), [documents, rotulos, activeTab]);

  // --- Filtering Logic ---
  const filteredDocs = documents.filter(d => {
    // automático: só ALTCRED; com o Público Extra-MB aparecem as GRU também (é como esses clientes pagam)
    const tipoDoc = filterTipoDoc === 'auto' ? (publico === 'EXTRA' ? 'todos' : 'ALTCRED') : filterTipoDoc;
    if (tipoDoc !== 'todos' && d.documentType !== tipoDoc) return false;
    // 1. Tab Filter
    // sobra de ALTCRED de pagamento enviada para adiantamento aparece também na aba Adiantamentos
    if (d.operation !== activeTab && !(activeTab === OperationType.ADIANTAMENTO && d.sobraAdiantamento)) return false;

    // 2. Date Filter
    // a data vem como AAAA-MM-DD: ler o texto (new Date() leria em UTC e o dia 1º cairia no mês anterior)
    const month = String(Number((d.date || '').slice(5, 7)));
    const year = (d.date || '').slice(0, 4);
    if (filterMonth && month !== filterMonth) return false;
    if (filterYear && year !== filterYear) return false;

    // 3. Status Filter
    if (filterStatus === 'with_balance' && d.availableValue <= 0) return false;
    if (filterStatus === 'no_balance' && d.availableValue > 0) return false;

    if (!passaFiltroSituacao(filterSiplad, d.situacaoSiplad)) return false;

    // 4. Text Filters
    const r = rot(d);
    if (exSetor.has(r.setor) || exComando.has(r.comando) || exCliente.has(r.cliente)) return false;
    if (!passaPublico(publico, docExtra(d))) return false;
    if (filterBusca.trim()) {
      const q = filterBusca.trim().toLowerCase();
      if (!`${d.documentNumber || ''} ${d.client || ''} ${r.cliente} ${d.ug || ''}`.toLowerCase().includes(q)) return false;
    }
    if (filterFatura.trim() && !(faturasPagasPorDoc.get(d.id) || []).some(n => n.includes(filterFatura.trim().toLowerCase()))) return false;
    if (filterPontos) {
      const abertos = pendentes(d.pontos);
      if (filterPontos === 'any' ? !abertos.length : !abertos.some(p => p.gravidade === filterPontos)) return false;
    }

    return true;
  });

  // --- Header Stats Calculations ---
  // conciliação (todas as abas, só com o Público e o tipo de documento): Recebido = aplicado em faturas + a destinar + outros serviços
  const conciliacao = (() => {
    const tipoDoc = filterTipoDoc === 'auto' ? (publico === 'EXTRA' ? 'todos' : 'ALTCRED') : filterTipoDoc;
    const base = documents.filter(d => !d.pendencia?.trim() && (tipoDoc === 'todos' || d.documentType === tipoDoc) && passaPublico(publico, docExtra(d)));
    const entradas = base.filter(d => d.operation !== OperationType.SAIDA);   // repasses a outra UG são saída: ficam fora do Recebido
    const recebido = r2(entradas.reduce((s, d) => s + d.totalValue, 0));
    const outros = r2(entradas.filter(d => d.operation === OperationType.OUTROS).reduce((s, d) => s + d.totalValue, 0));
    const aDestinar = r2(entradas.filter(d => d.operation !== OperationType.OUTROS).reduce((s, d) => s + Math.max(0, d.availableValue), 0));
    const repasses = r2(base.filter(d => d.operation === OperationType.SAIDA).reduce((s, d) => s + d.totalValue, 0));
    return { recebido, outros, aDestinar, aplicado: r2(recebido - outros - aDestinar), repasses };
  })();
  const stats = {
    count: filteredDocs.length,
    countWithBalance: filteredDocs.filter(d => d.availableValue > 0).length,
    totalValue: r2(filteredDocs.reduce((acc, d) => acc + d.totalValue, 0)),
    totalAvailable: r2(filteredDocs.reduce((acc, d) => acc + d.availableValue, 0))
  };

  // --- Grouping Logic (Setor > Comando > Cliente do cadastro), com paginação e subtotais ---
  const ordenados = useMemo(() => [...filteredDocs].sort((a, b) => {
    if (ordemDocs === 'data') return (b.date || '').localeCompare(a.date || '') || (b.documentNumber || '').localeCompare(a.documentNumber || '');
    if (ordemDocs === 'data_antiga') return (a.date || '').localeCompare(b.date || '') || (a.documentNumber || '').localeCompare(b.documentNumber || '');
    const ra = rot(a), rb = rot(b);
    return ra.setor.localeCompare(rb.setor, 'pt-BR') || ra.comando.localeCompare(rb.comando, 'pt-BR') || ra.cliente.localeCompare(rb.cliente, 'pt-BR') || (b.date || '').localeCompare(a.date || '');
  }), [filteredDocs, rotulos, ordemDocs]);
  const totaisGrupo = useMemo(() => {
    const m = new Map<string, { qtd: number; total: number; disponivel: number }>();
    const add = (k: string, d: ReceivedDocument) => { const t = m.get(k) || { qtd: 0, total: 0, disponivel: 0 }; t.qtd++; t.total = r2(t.total + d.totalValue); t.disponivel = r2(t.disponivel + d.availableValue); m.set(k, t); };
    filteredDocs.forEach(d => { const r = rot(d); add(r.setor, d); add(`${r.setor}|${r.comando}`, d); add(`${r.setor}|${r.comando}|${r.cliente}`, d); });
    return m;
  }, [filteredDocs, rotulos]);
  const totalPaginas = Math.max(1, Math.ceil(ordenados.length / porPagina));
  const paginaAtual = Math.min(pagina, totalPaginas - 1);
  const daPagina = ordenados.slice(paginaAtual * porPagina, (paginaAtual + 1) * porPagina);
  const groupedDocs = daPagina.reduce((acc, doc) => {
    const r = rot(doc);
    if (!acc[r.setor]) acc[r.setor] = {};
    if (!acc[r.setor][r.comando]) acc[r.setor][r.comando] = {};
    if (!acc[r.setor][r.comando][r.cliente]) acc[r.setor][r.comando][r.cliente] = [];
    acc[r.setor][r.comando][r.cliente].push(doc);
    return acc;
  }, {} as Record<string, Record<string, Record<string, ReceivedDocument[]>>>);
  const subtotal = (k: string) => { const t = totaisGrupo.get(k); return t ? `${t.qtd} doc · recebido R$ ${t.total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · disponível R$ ${t.disponivel.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''; };

  // --- Actions ---
  /** Texto da confirmação: diz quantas faturas voltam a ficar em aberto. */
  const mensagemExclusao = () => {
    if (!confirmDelete) return '';
    if (confirmDelete.type === 'alloc') {
      const a = allocations.find(x => x.id === confirmDelete.id); const inv = a && invoicesById.get(a.invoiceId);
      return `Excluir a baixa de R$ ${(a?.amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} na fatura ${inv?.invoiceNumber || ''}? O valor volta para o disponível do documento e a fatura volta a ficar em aberto.`;
    }
    const d = documents.find(x => x.id === confirmDelete.id);
    const nums = [...new Set(allocations.filter(a => a.documentId === confirmDelete.id).map(a => invoicesById.get(a.invoiceId)?.invoiceNumber || '(excluída)'))];
    return `Excluir o documento ${d?.documentNumber || ''}${nums.length ? ` e as ${nums.length} baixa(s) dele? ${nums.length} fatura(s) voltarão a ficar em aberto: ${nums.slice(0, 8).join(', ')}${nums.length > 8 ? ` e mais ${nums.length - 8}` : ''}.` : '? Ele não tem baixas.'} Esta ação não pode ser desfeita.`;
  };

  const handleEdit = (doc: ReceivedDocument) => {
    if (isReadOnly) return;
    setEditingId(doc.id);
    setDocFormData(doc);
    setSaveError(null);
    setIsDocModalOpen(true);
  };

  const handleSaveDoc = async () => {
    if (isReadOnly) return;
    setSaveError(null);
    if (!docFormData.client || !docFormData.totalValue || !docFormData.documentNumber) return;

    // --- Validation: Check for duplicate document number ---
    const isDuplicate = documents.some(d =>
      d.documentNumber.trim().toUpperCase() === docFormData.documentNumber?.trim().toUpperCase() &&
      d.id !== (editingId || '') // Ignore self if editing
    );

    if (isDuplicate) {
      setSaveError(`IMPEDIMENTO: O número de documento "${docFormData.documentNumber}" já está cadastrado no sistema.`);
      return;
    }

    // editar: o valor total não pode ficar menor do que já foi baixado nas faturas (o disponível ficaria negativo)
    if (editingId) {
      const usado = r2(allocations.filter(a => a.documentId === editingId && !invoicesById.get(a.invoiceId)?.isCanceled).reduce((t, a) => t + a.amount, 0));
      if (Number(docFormData.totalValue) < usado - 0.005) {
        setSaveError(`O valor total não pode ser menor que o já baixado nas faturas (R$ ${usado.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}). Tire ou reduza as baixas antes.`);
        return;
      }
    }

    // cliente digitado com código/sigla na frente ou atrás ("65730 - Centro X"): liga sozinho à OM do cadastro (se for uma só);
    // se não existir no cadastro, avisa antes de salvar (o crédito não abate a dívida de nenhuma OM até ser ligado)
    let ligacao: OM | undefined;
    if (!docFormData.omId && docFormData.operation !== OperationType.SAIDA) {
      ligacao = acharOM(docFormData.client!, docFormData.ug, oms);
      if (!ligacao && !window.confirm(`O cliente "${docFormData.client}" não está no cadastro de OM.\n\nSe salvar assim, o crédito NÃO abate a dívida de nenhuma OM no Mapa Analítico até você ligar o documento à OM certa.\n\nSalvar mesmo assim? (Cancele para escolher o cliente na lista.)`)) return;
    }
    const type = (docFormData.documentType as DocumentType) || DocumentType.ALTCRED;

    const ehSaida = docFormData.operation === OperationType.SAIDA;
    const payload: ReceivedDocument = {
      id: editingId || uuidv4(),
      ug: docFormData.ug || '',
      sector: docFormData.sector || (ehSaida ? 'SAÍDA' : ''),
      command: docFormData.command || (ehSaida ? 'REPASSE' : ''),
      client: ligacao ? ligacao.nome : docFormData.client!,
      documentNumber: docFormData.documentNumber!,
      documentType: type,
      totalValue: r2(Number(docFormData.totalValue)),
      availableValue: ehSaida ? 0 : editingId ? (docFormData.availableValue || 0) : r2(Number(docFormData.totalValue)),
      date: docFormData.date || hojeISO(),
      informedAdvance: false,
      operation: (docFormData.operation as OperationType) || OperationType.PAGAMENTO,
      observation: docFormData.observation || '',
      // OM e comando escolhidos no cadastro (script 029): o documento deixa de depender só do nome em texto
      ...(docFormData.omId ? { omId: docFormData.omId } : ligacao ? { omId: ligacao.id } : {}),
      ...(docFormData.comandoId ? { comandoId: docFormData.comandoId } : {}),
      // campos da Fase 2 (ALTCRED do SIPLAD, destinação, GRU): só os que existem no formulário/registro
      ...Object.fromEntries(CAMPOS_DOC_FASE2.map(([k]) => [k, docFormData[k]]).filter(([, v]) => v !== undefined)),
    };
    if (payload.operation !== OperationType.OUTROS && payload.finalidade !== undefined) payload.finalidade = null;   // a finalidade só vale para "outros serviços"

    // faturas escolhidas para pagar já na inclusão (só documento novo; não vale para "Outros")
    const escolhidas = !editingId && payload.operation !== OperationType.OUTROS && payload.operation !== OperationType.SAIDA
      ? pagarNaInclusao.ids.map(id => invoices.find(i => i.id === id)).filter(Boolean) as Invoice[] : [];
    const itens = distribuirPagamento(payload.totalValue, escolhidas.map(f => ({ id: f.id, saldo: saldoDaFatura(f) })), pagarNaInclusao.manuais).filter(i => i.valor > 0.005);
    if (itens.length && motivoBloqueio(payload.situacaoSiplad)) { setSaveError(motivoBloqueio(payload.situacaoSiplad)); return; }
    if (resumoPagamento(payload.totalValue, itens).excedeu) {
      setSaveError('O valor a pagar nas faturas escolhidas passa do valor do documento. Ajuste os valores.');
      return;
    }

    const anterior = editingId ? documents.find(d => d.id === editingId) : undefined;
    try {
      await db.saveDocument(payload);
      // a ALTCRED deixou de ser adiantamento: as baixas dela deixam de ser "adiantamento abatido" e viram pagamento
      if (anterior) {
        const corrigir = baixasParaVirarPagamento(anterior.operation, payload, allocations.filter(a => a.documentId === payload.id));
        for (const b of corrigir) await db.saveAllocation({ ...b, tipoBaixa: 'PAGAMENTO' });
        if (corrigir.length) notify.info(`${corrigir.length} baixa(s) desta ALTCRED passaram de adiantamento para pagamento.`);
      }
    } catch (err) {
      setSaveError(`Erro ao salvar: ${friendlyError(err)}`);
      return;
    }
    let baixas = 0;
    try {
      for (const it of itens) {
        await db.saveAllocation({
          id: uuidv4(), documentId: payload.id, invoiceId: it.id, amount: it.valor, date: payload.date,
          siscontSettled: false, siscontDueDate: '', observation: '', serviceType: invoices.find(i => i.id === it.id)?.type || '',
          tipoBaixa: payload.operation === OperationType.ADIANTAMENTO ? 'ADIANTAMENTO' : 'PAGAMENTO',
        });
        baixas++;
      }
    } catch (err) {
      notify.fail(`Documento salvo, mas houve erro depois de ${baixas} baixa(s); confira e complete pelo botão "Pagar faturas"`, err);
    }
    setIsDocModalOpen(false);
    setDocFormData({});
    setEditingId(null);
    setSaveError(null);
    setPagarNaInclusao({ ids: [], manuais: {} });
    notify.success(baixas ? `Documento salvo e ${baixas} fatura(s) baixada(s).` : 'Documento salvo.');
    await refresh();
  };

  // somatório das faturas marcadas em "Pagar Faturas": quanto está em aberto, quanto a ALTCRED cobre (na ordem em que foram marcadas, como na gravação) e a sobra ou a falta
  const resumoPagar = (() => {
    if (!activeDoc) return null;
    const disp = activeDoc.availableValue;
    let resta = disp, emAberto = 0, vaiPagar = 0, parciais = 0;
    selectedInvoiceIds.forEach(id => {
      const inv = invoices.find(i => i.id === id);
      if (!inv) return;
      const debt = saldoDaFatura(inv, r2(allocations.filter(a => a.invoiceId === inv.id).reduce((s, a) => s + a.amount, 0)));
      emAberto = r2(emAberto + debt);
      const pg = r2(Math.max(0, Math.min(debt, resta)));
      if (pg > 0.005 && pg < debt - 0.005) parciais += 1;
      vaiPagar = r2(vaiPagar + pg); resta = r2(resta - pg);
    });
    return { n: selectedInvoiceIds.length, emAberto, disp, vaiPagar, sobra: r2(disp - vaiPagar), falta: r2(Math.max(0, emAberto - disp)), parciais };
  })();

  /** Uma gravação por vez por ALTCRED: o segundo clique em "Confirmar Pagamento" é recusado. */
  const handleAllocate = async () => {
    if (isReadOnly || !activeDoc || selectedInvoiceIds.length === 0) return;
    try { await executarUmaVez(`baixa:${activeDoc.id}`, gravarPagamentos); }
    catch (err) { notify.error(err instanceof Error ? err.message : 'Não foi possível gravar o pagamento.'); }
  };
  const gravarPagamentos = async () => {
    if (isReadOnly) return;
    if (!activeDoc || selectedInvoiceIds.length === 0) return;
    if (motivoBloqueio(activeDoc.situacaoSiplad)) { notify.error(motivoBloqueio(activeDoc.situacaoSiplad)); return; }

    // saldos conferidos no banco agora (não na tela): evita baixa repetida se a tela estava desatualizada
    const baixasAgora = await db.baixasGravadas();
    let currentBalance = saldoDisponivelDoc(activeDoc, r2(baixasAgora.filter(a => a.documentId === activeDoc.id).reduce((s, a) => s + a.amount, 0)));
    let created = 0;
    const pagas: string[] = [];
    const dataBaixa = paymentMeta.data || activeDoc.gruDataPagamento || activeDoc.date || hojeISO();

    try {
    for (const invId of selectedInvoiceIds) {
      const inv = invoices.find(i => i.id === invId);
      if (!inv || currentBalance <= 0.005) continue;

      const totalUsed = r2(baixasAgora.filter(a => a.invoiceId === inv.id).reduce((sum, a) => sum + a.amount, 0));
      const debt = saldoDaFatura(inv, totalUsed);

      const payment = r2(Math.min(debt, currentBalance));

      if (payment > 0.005) {
        await db.saveAllocation({
          id: uuidv4(),
          documentId: activeDoc.id,
          invoiceId: inv.id,
          amount: payment,
          date: dataBaixa,
          siscontSettled: paymentMeta.lancadoSiplad,
          siscontDueDate: '',
          observation: paymentMeta.observation,
          serviceType: inv.type || inv.serviceAcronym || '',
          tipoBaixa: activeDoc.operation === OperationType.ADIANTAMENTO ? 'ADIANTAMENTO' : 'PAGAMENTO',
        });
        currentBalance = r2(currentBalance - payment);
        created++;
        pagas.push(inv.id);
      }
    }
    } catch (err) {
      notify.fail(created > 0 ? `Erro após registrar ${created} pagamento(s)` : 'Erro ao registrar pagamento', err);
      await refresh();
      return;
    }

    // "já lancei no SIPLAD": marca as faturas pagas como lançadas (senão ficam "SIPLAD pendente" como lembrete)
    if (paymentMeta.lancadoSiplad && pagas.length) {
      try { await marcarSiplad(pagas, true); } catch (err) { notify.fail('Pagamentos registrados, mas não foi possível marcar o SIPLAD', err); }
    }
    notify.success(created > 0 ? `${created} pagamento(s) registrado(s) em ${dataBR(dataBaixa)}${paymentMeta.lancadoSiplad ? ' e marcado(s) como lançado(s) no SIPLAD' : ' — SIPLAD pendente'}.` : 'Nenhum valor a pagar nas faturas selecionadas.');
    setIsPayModalOpen(false);
    setSelectedInvoiceIds([]);
    await refresh();
  };

  const handleUpdateAllocation = async () => {
    if (isReadOnly) return;
    if (allocFormData.id && allocFormData.amount !== undefined) {
      const original = allocations.find(a => a.id === allocFormData.id);
      if (original) {
        const novo = Math.round(Number(allocFormData.amount) * 100) / 100;
        const doc = documents.find(d => d.id === original.documentId);
        const inv = invoicesById.get(original.invoiceId);
        // o documento pode cobrir o que já estava nesta baixa + o disponível dele; a fatura, o saldo + esta baixa
        const limiteDoc = Math.round(((doc?.availableValue || 0) + (inv?.isCanceled ? 0 : original.amount)) * 100) / 100;
        const limiteFat = inv ? Math.round((saldoDaFatura(inv, (alocadoPorFatura.get(inv.id) || 0) - original.amount)) * 100) / 100 : Infinity;
        if (!(novo > 0)) { notify.error('Informe um valor maior que zero (para tirar a baixa, use a lixeira).'); return; }
        if (novo > limiteDoc + 0.005) { notify.error(`O valor passa do que o documento pode cobrir (R$ ${limiteDoc.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}).`); return; }
        if (novo > limiteFat + 0.005) { notify.error(`O valor passa do saldo da fatura (R$ ${limiteFat.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}).`); return; }
        try {
          await db.saveAllocation({
            ...original,
            ...allocFormData,
            amount: novo,
          } as PaymentAllocation);
          notify.success('Pagamento atualizado.');
        } catch (err) {
          notify.fail('Erro ao atualizar pagamento', err);
          return;
        }
      }
      setIsEditAllocModalOpen(false);
      setAllocFormData({});
      await refresh();
    }
  };

  const invoicesById = useMemo(() => new Map(invoices.map(i => [i.id, i])), [invoices]);
  const alocadoPorFatura = useMemo(() => {
    const m = new Map<string, number>();
    allocations.forEach(a => m.set(a.invoiceId, (m.get(a.invoiceId) || 0) + a.amount));
    return m;
  }, [allocations]);

  const getDocAllocations = (docId: string) => {
    return allocations.filter(a => a.documentId === docId).map(a => {
      const inv = invoicesById.get(a.invoiceId);
      return { ...a, invoiceNumber: inv?.invoiceNumber, invoiceValue: inv?.value, invoiceClient: inv?.client, invoiceCanceled: !!inv?.isCanceled, invoiceSiplad: !!inv?.sipladSettled };
    });
  };

  const openInvoices = useMemo(() => invoices.filter(i => i.status !== InvoiceStatus.PAID && i.status !== InvoiceStatus.CANCELLED), [invoices]);

  // --- Import/Export ---
  const exportPDF = () => {
    const doc = new jsPDF('l');
    cabecalhoCompacto(doc);
    const yIni = tituloRelatorio(doc, `Relatório de Saldos Recebidos e Histórico${sufixoPublico(publico)}`, `Posição em ${dataBR(hojeISO())}`, 26);

    const bodyRows: any[] = [];

    // Ordered: Data > Setor > Comando > Cliente > Nº Doc > Operação > Valor Total > Saldo Disp.
    [...filteredDocs].sort((a, b) => (a.date || '').localeCompare(b.date || '')).forEach(d => {
      // Main Row
      bodyRows.push([
        dataBR(d.date),
        d.sector,
        d.command,
        d.client,
        d.documentNumber,
        d.operation,
        `R$ ${d.totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
        `R$ ${d.availableValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      ]);

      // History Rows (Allocations)
      const docAllocs = allocations.filter(a => a.documentId === d.id);
      if (docAllocs.length > 0) {
        docAllocs.forEach(a => {
          const inv = invoicesById.get(a.invoiceId);
          bodyRows.push([
            { content: `-> Pgto Fatura: ${inv?.invoiceNumber || '?'} (${inv?.competence}) | Vl Pago: R$ ${a.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, colSpan: 8, styles: { fillColor: TEMA.zebra, textColor: [51, 65, 85], fontStyle: 'italic' } }
          ]);
        });
      }
    });

    const footer = [
      'TOTAL', '', '', '', '', '',
      `R$ ${stats.totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      `R$ ${stats.totalAvailable.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
    ];

    tabelaPdf(doc, {
      startY: yIni,
      head: [['Data', 'Setor', 'Comando', 'Cliente', 'Nº Doc', 'Operação', 'Valor Total', 'Saldo Disp.']],
      body: bodyRows,
      foot: [footer],
      styles: { fontSize: 8 },
      alternateRowStyles: { fillColor: [255, 255, 255] },
      columnStyles: { 6: { halign: 'right' }, 7: { halign: 'right' } }
    });

    salvarPdf(doc, `saldos_recebidos_historico${arquivoPublico(publico)}.pdf`);
  };

  /** Excel (.xlsx) de verdade: uma linha por documento e uma por baixa, com valores numéricos. */
  const exportExcel = () => {
    const linhas: (string | number)[][] = [['Data', 'Setor', 'Comando', 'Cliente', 'UG', 'Nº Doc', 'Tipo', 'Operação', 'Valor Total', 'Saldo Disponível', 'Fatura paga', 'Competência', 'Valor pago', 'Data da baixa', 'SIPLAD']];
    [...filteredDocs].sort((a, b) => (a.date || '').localeCompare(b.date || '')).forEach(d => {
      const r = rot(d);
      const base = [dataBR(d.date), r.setor, r.comando, r.cliente, d.ug || '', d.documentNumber, d.documentType, d.operation, d.totalValue, d.availableValue];
      const docAllocs = allocations.filter(a => a.documentId === d.id);
      if (!docAllocs.length) linhas.push([...base, '', '', '', '', '']);
      docAllocs.forEach(a => {
        const inv = invoicesById.get(a.invoiceId);
        linhas.push([...base, `${inv?.invoiceNumber || '(fatura excluída)'}${inv?.isCanceled ? ' (cancelada)' : ''}`, inv ? competenciaDe(inv) : '', a.amount, dataBR(a.date), inv?.sipladSettled ? 'Lançado' : 'Pendente']);
      });
    });
    linhas.push(['TOTAL', '', '', '', '', '', '', '', stats.totalValue, stats.totalAvailable]);
    const ws = XLSX.utils.aoa_to_sheet(linhas);
    ws['!cols'] = [11, 10, 34, 34, 7, 22, 8, 13, 14, 14, 26, 11, 13, 12, 9].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Créditos recebidos');
    XLSX.writeFile(wb, `saldos_recebidos_detalhado${arquivoPublico(publico)}.xlsx`);
  };

  /** Cartão de um documento (usado na lista por data e na lista agrupada). */
  const renderDoc = (doc: ReceivedDocument, comRotulo = false) => (
                          <div key={doc.id} className="bg-white rounded-lg shadow-sm border border-slate-200 overflow-hidden hover:shadow-md transition-shadow">
                            {comRotulo && (() => { const r = rot(doc); return <div className="px-4 pt-2 text-[11px] text-slate-500 bg-slate-50"><b className="text-slate-600">{r.setor}</b> › {r.comando} › <span className="text-primary-700 font-semibold">{r.cliente}</span></div>; })()}
                            <div className="p-4 flex flex-col md:flex-row items-center justify-between gap-4 bg-slate-50">
                              {/* Doc Info */}
                              <div className="flex items-center gap-4 flex-1">
                                <div className={`p-2 rounded-full ${doc.documentType === DocumentType.GRU ? 'bg-purple-100 text-purple-600' : 'bg-blue-100 text-blue-600'}`}>
                                  <FileCheck size={20} />
                                </div>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <h4 className="font-bold text-slate-900">{doc.documentNumber}</h4>
                                    <PontoIcone pontos={doc.pontos} onClick={() => setPontosAlvo({ alvo: 'documento', id: doc.id, titulo: doc.documentNumber, subtitulo: `${doc.documentType} · ${doc.client}`, pontos: doc.pontos || [] })} />
                                    <span className="text-xs px-2 py-0.5 rounded bg-slate-200 text-slate-600">{doc.documentType}</span>
                                    {doc.ug && <span className="text-xs px-2 py-0.5 rounded bg-orange-100 text-orange-700">UG: {doc.ug}</span>}
                                    {doc.pendencia?.trim() && <span className="text-xs px-2 py-0.5 rounded bg-orange-100 text-orange-900 border border-orange-300 inline-flex items-center gap-1" title="Fora do saldo, das baixas e do fluxo de caixa até a pendência ser resolvida" aria-label={`Pendência da ${doc.documentNumber}`}>⚠ Pendência: {doc.pendencia} <span className="font-normal">— fora do saldo, das baixas e do fluxo de caixa até ser resolvida</span>
                                      {!isReadOnly && <button type="button" className="underline font-semibold ml-1" onClick={async () => { if (!window.confirm(`Resolver a pendência da ${doc.documentNumber}? O crédito entra no saldo e no fluxo de caixa.`)) return; try { await db.saveDocument({ ...doc, pendencia: null, observation: [doc.observation, `Pendência resolvida em ${new Date().toLocaleDateString('pt-BR')}: ${doc.pendencia}`].filter(Boolean).join(' | ') }); notify.success('Pendência resolvida: o crédito foi incluído.'); await refresh(); } catch (e) { notify.fail('Não foi possível resolver a pendência', e); } }}>resolver</button>}
                                    </span>}
                                    {doc.aguardando && doc.availableValue > 0.005 && <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800" title="O cliente ainda não indicou as faturas">Aguardando destinação</span>}
                                    {doc.sobraAdiantamento && <span className="text-xs px-2 py-0.5 rounded bg-yellow-100 text-yellow-800" title="A sobra desta ALTCRED de pagamento é usada como adiantamento">Sobra em adiantamento</span>}
                                    {!!doc.valorEstornado && <span className="text-xs px-2 py-0.5 rounded bg-red-100 text-red-700">Estorno R$ {doc.valorEstornado.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>}
                                    {doc.celulas?.length ? (() => { const c = classificarAltcred(doc.celulas); const base = 'text-xs px-2 py-0.5 rounded font-medium '; if (c.natureza === 'ENTRADA' && c.familia === 'R90116') return <span className={base + 'bg-sky-100 text-sky-800'} title="Crédito da BNIC (UGR e UGE 40015) no PI R.901.16">Entrada 901.16</span>; return <span className={base + (c.natureza === 'ENTRADA' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700')} title={c.natureza === 'ENTRADA' ? `Entrada em outra conta (${c.chave}): não é 901.16` : 'Pelas células (UGR e UGE 40015)'}>{ROTULO_NATUREZA[c.natureza]}{c.natureza === 'ENTRADA' && c.chave ? ` ${c.chave}` : ''}</span>; })() : null}
                                    {doc.situacaoSiplad && (() => { const st = classificarSituacao(doc.situacaoSiplad); return <span className={`text-xs px-2 py-0.5 rounded font-medium ${st.classe}`} title={st.explicacao}>SIPLAD: {st.rotulo}</span>; })()}
                                  </div>
                                  <p className="text-sm text-slate-500">{dataBR(doc.date)} - {doc.client}</p>
                                </div>
                              </div>

                              {/* Values */}
                              <div className="flex items-center gap-8">
                                <div className="text-right">
                                  <p className="text-xs text-slate-400 uppercase">Valor Total</p>
                                  <p className="font-semibold text-slate-700">R$ {doc.totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                                </div>
                                {doc.operation === OperationType.SAIDA ? (
                                  <div className="text-right" title="Repasse a outra UG: sai do saldo do Fluxo de caixa; não paga fatura nem é crédito de OM">
                                    <p className="text-xs text-slate-400 uppercase">Destino</p>
                                    <p className="font-bold text-rose-700">Saída (repasse)</p>
                                    <p className="text-xs text-slate-500">outra UG</p>
                                  </div>
                                ) : doc.operation === OperationType.OUTROS ? (
                                  <div className="text-right" title="Crédito recebido na R.901.16 para outros serviços: não paga fatura; fica fora das baixas e do saldo a destinar">
                                    <p className="text-xs text-slate-400 uppercase">Destino</p>
                                    <p className="font-bold text-slate-600">Outros serviços</p>
                                    <p className="text-xs text-slate-500">{doc.finalidade ? (CATEGORIAS.find(c => c.id === doc.finalidade)?.rotulo || doc.finalidade) : 'sem finalidade indicada'}</p>
                                  </div>
                                ) : (
                                  <div className="text-right">
                                    <p className="text-xs text-slate-400 uppercase">Disponível</p>
                                    <p className={`font-bold ${doc.availableValue > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                                      R$ {doc.availableValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                    </p>
                                  </div>
                                )}
                              </div>

                              {/* Actions */}
                              <div className="flex items-center gap-2">
                                {!isReadOnly && (
                                  <button onClick={() => handleEdit(doc)} className="p-2 text-indigo-600 hover:bg-indigo-50 rounded-full" title="Editar">
                                    <Edit2 size={18} />
                                  </button>
                                )}
                                <button
                                  onClick={() => setExpandedDocId(expandedDocId === doc.id ? null : doc.id)}
                                  className="p-2 text-slate-400 hover:bg-slate-100 rounded-full"
                                  title="Ver Detalhes"
                                >
                                  {expandedDocId === doc.id ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                                </button>
                              </div>
                            </div>

                            {/* Collapsible Details */}
                            {expandedDocId === doc.id && (
                              <div className="p-4 border-t border-slate-100 bg-white animate-fadeIn">
                                <div className="flex justify-between items-center mb-4">
                                  <h5 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                                    <Layers size={14} /> Histórico de Uso
                                  </h5>
                                  {!isReadOnly && (
                                    <div className="flex gap-2">
                                      {isAdmin && (
                                        <Button size="sm" variant="danger" onClick={() => setConfirmDelete({ type: 'doc', id: doc.id })} title="Só o administrador exclui documentos (as baixas dele são apagadas junto)">
                                          <Trash2 className="w-3 h-3 mr-1" /> Excluir
                                        </Button>
                                      )}
                                      {doc.availableValue > 0.005 && (
                                        <Button size="sm" variant="secondary" onClick={() => setBaixaDoc(doc)} disabled={!!motivoBloqueio(doc.situacaoSiplad)} title={motivoBloqueio(doc.situacaoSiplad) || undefined}>
                                          <Wand2 className="w-3 h-3 mr-1" /> Baixa assistida
                                        </Button>
                                      )}
                                      {activeTab === OperationType.PAGAMENTO && doc.availableValue > 0 && (
                                        <Button size="sm" disabled={!!motivoBloqueio(doc.situacaoSiplad)} title={motivoBloqueio(doc.situacaoSiplad) || undefined} onClick={() => { setActiveDoc(doc); setPaymentMeta({ data: doc.gruDataPagamento || doc.date || hojeISO(), observation: '', lancadoSiplad: false }); setIsPayModalOpen(true); setSelectedInvoiceIds([]); setInvoiceSearch(''); }}>
                                          <DollarSign className="w-3 h-3 mr-1" /> Pagar Faturas
                                        </Button>
                                      )}
                                    </div>
                                  )}
                                </div>

                                <DadosSiplad doc={doc} />
                                {doc.observation && (
                                  <div className="mb-4 text-sm text-slate-600 bg-slate-50 p-2 rounded border border-slate-100">
                                    <strong>Obs:</strong> {doc.observation}
                                  </div>
                                )}

                                <div className="overflow-x-auto">
                                  <table className="min-w-full text-sm">
                                    <thead>
                                      <tr className="bg-slate-50 text-slate-500">
                                        <th className="px-3 py-2 text-left">Fatura</th>
                                        <th className="px-3 py-2 text-left">Tipo de Serviço</th>
                                        <th className="px-3 py-2 text-left">Valor Doc.</th>
                                        <th className="px-3 py-2 text-left">Valor Pago</th>
                                        <th className="px-3 py-2 text-right">Ações</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {getDocAllocations(doc.id).map(alloc => (
                                        <tr key={alloc.id} className={alloc.invoiceCanceled ? 'bg-red-50/50' : ''}>
                                          <td className="px-3 py-2">
                                            <div className="font-medium text-slate-800">
                                              {alloc.invoiceNumber}
                                              {alloc.invoiceCanceled && <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold" title="Fatura cancelada: o valor não é descontado do documento e volta para o disponível">fatura cancelada</span>}
                                              {!alloc.invoiceCanceled && !alloc.invoiceSiplad && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 font-semibold" title="A fatura ainda não foi marcada como lançada no SIPLAD (Faturas emitidas)">SIPLAD pendente</span>}
                                            </div>
                                            <div className="text-xs text-slate-400">{alloc.invoiceClient}</div>
                                          </td>
                                          <td className="px-3 py-2 text-slate-600">{alloc.serviceType || '-'}</td>
                                          <td className="px-3 py-2 text-slate-500">R$ {alloc.invoiceValue?.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
                                          <td className={`px-3 py-2 font-medium ${alloc.invoiceCanceled ? 'text-slate-400 line-through' : 'text-emerald-600'}`} title={alloc.invoiceCanceled ? 'Não descontado do disponível (fatura cancelada)' : undefined}>R$ {alloc.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
                                          <td className="px-3 py-2 text-right">
                                            {!isReadOnly && (
                                              <div className="flex justify-end items-center gap-2">
                                                <button onClick={() => { setAllocFormData(alloc); setIsEditAllocModalOpen(true); }} className="text-blue-500 hover:text-blue-700" title="Editar Pagamento">
                                                  <Edit2 size={14} />
                                                </button>

                                                <button onClick={() => setConfirmDelete({ type: 'alloc', id: alloc.id })} className="text-red-500 hover:text-red-700" title="Excluir Pagamento">
                                                  <Trash2 size={14} />
                                                </button>
                                              </div>
                                            )}
                                          </td>
                                        </tr>
                                      ))}
                                      {getDocAllocations(doc.id).length === 0 && (
                                        <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-400 italic">Nenhum uso registrado.</td></tr>
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}
                          </div>
  );

  // Helper for Year options
  const years = Array.from(new Set(documents.map(d => d.date.substring(0, 4)))).sort((a: string, b: string) => b.localeCompare(a));
  if (years.length === 0) years.push(new Date().getFullYear().toString());

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Créditos recebidos</h2>
          <p className="text-slate-500">ALTCRED, GRU, baixas nas faturas e adiantamentos · pela data do documento (ou agrupados por setor, comando e OM do cadastro)</p>
        </div>
        <div className="flex flex-wrap items-end gap-2 shrink-0 [&_button]:whitespace-nowrap">
          <SeletorPublico valor={publico} onChange={setPublico} />
          {!isReadOnly && (
            <span className="relative group inline-flex">
              <Button variant="secondary" size="sm" data-soltar-abre onClick={() => setSipladAberto(true)} aria-describedby="dica-importar" aria-label="Importar ALTCRED do PDF do SIPLAD">
                <FileUp className="w-4 h-4 mr-2" /> Importar
              </Button>
              <span id="dica-importar" role="tooltip"
                className="pointer-events-none absolute z-40 top-full right-0 mt-2 w-72 rounded-lg bg-slate-800 text-white text-xs leading-snug p-3 shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all">
                <span className="absolute -top-1.5 right-6 w-3 h-3 rotate-45 bg-slate-800" />
                <b className="block mb-1">Importar ALTCRED do SIPLAD</b>
                Selecione o PDF "Solicitações de Alteração de Crédito" exportado do SIPLAD. As ALTCRED novas são cadastradas e as que já existem são completadas, sem duplicar. Antes de gravar você confere tudo numa prévia.
              </span>
            </span>
          )}
          <Button variant="secondary" size="sm" onClick={exportExcel}>
            <FileSpreadsheet className="w-4 h-4 mr-2" /> Excel
          </Button>
          <Button variant="secondary" size="sm" onClick={exportPDF}>
            <FileText className="w-4 h-4 mr-2" /> PDF
          </Button>
          {!isReadOnly && (
            <Button onClick={() => { setEditingId(null); setDocFormData({}); setSaveError(null); setPagarNaInclusao({ ids: [], manuais: {} }); setIsDocModalOpen(true); }}>
              <Plus className="w-4 h-4 mr-2" /> Novo Documento
            </Button>
          )}
        </div>
      </div>

      {/* Stats Header */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
          <p className="text-xs text-slate-500 uppercase font-semibold">Total Documentos</p>
          <p className="text-xl font-bold text-slate-800">{stats.count}</p>
        </div>
        {activeTab === OperationType.OUTROS || activeTab === OperationType.SAIDA ? (
          <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
            <p className="text-xs text-slate-500 uppercase font-semibold">Destino</p>
            <p className="text-sm font-bold text-slate-700 mt-1">{activeTab === OperationType.SAIDA ? 'Repasse a outra UG' : 'Outros serviços'}</p>
            <p className="text-xs text-slate-500">{activeTab === OperationType.SAIDA ? 'sai do saldo' : 'não pagam fatura'}</p>
          </div>
        ) : (
          <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
            <p className="text-xs text-slate-500 uppercase font-semibold">Com Saldo a Destinar</p>
            <p className="text-xl font-bold text-green-600">{stats.countWithBalance}</p>
          </div>
        )}
        <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
          <p className="text-xs text-slate-500 uppercase font-semibold">Valor Total Recebido</p>
          <p className="text-xl font-bold text-blue-600">R$ {stats.totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
        </div>
        {activeTab === OperationType.OUTROS || activeTab === OperationType.SAIDA ? (
          <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
            <p className="text-xs text-slate-500 uppercase font-semibold">Não paga fatura</p>
            <p className="text-xl font-bold text-slate-600">R$ {stats.totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
          </div>
        ) : (
          <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200">
            <p className="text-xs text-slate-500 uppercase font-semibold">A Destinar (disponível p/ baixa)</p>
            <p className="text-xl font-bold text-emerald-600">R$ {stats.totalAvailable.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
          </div>
        )}
      </div>
      {/* Conferência: tudo o que entrou = o que já pagou fatura + o que espera destino + o que foi para outros serviços (todas as abas) */}
      <section aria-label="Conferência dos créditos recebidos" data-testid="conciliacao-creditos" className="bg-white rounded-lg border border-slate-200 p-3">
        <p className="text-[11px] uppercase font-semibold text-slate-400 mb-2">Conferência de todos os créditos (todas as abas)</p>
        <div className="flex flex-wrap items-stretch gap-2 text-sm">
          {([
            { t: 'Recebido', v: conciliacao.recebido, cor: 'text-blue-700', dica: 'Soma de todas as ALTCRED (todas as abas)' },
            { op: '=' },
            { t: 'Aplicado em faturas', v: conciliacao.aplicado, cor: 'text-slate-800', dica: 'Já usado para baixar faturas' },
            { op: '+' },
            { t: 'A destinar', v: conciliacao.aDestinar, cor: 'text-emerald-700', dica: 'Ainda disponível para baixar faturas ou ficar como adiantamento' },
            { op: '+' },
            { t: 'Outros serviços', v: conciliacao.outros, cor: 'text-slate-600', dica: 'Não paga fatura: fica fora das baixas e do saldo a destinar' },
            ...(conciliacao.repasses > 0.005 ? [{ op: '|' }, { t: 'Saídas (repasses a outra UG)', v: conciliacao.repasses, cor: 'text-rose-700', dica: 'ALTCRED de saída: fora do Recebido; saem do saldo do Fluxo de caixa' }] : []),
          ] as any[]).map((x, i) => x.op
            ? <span key={i} className="self-center text-lg font-bold text-slate-400" aria-hidden>{x.op}</span>
            : <div key={i} className="flex-1 min-w-[9rem] rounded-md bg-slate-50 border border-slate-200 px-3 py-2" title={x.dica}>
                <p className="text-xs text-slate-500">{x.t}</p>
                <p className={`font-bold tabular-nums ${x.cor}`}>R$ {x.v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
              </div>)}
        </div>
      </section>

      {/* Filtros: uma barra só, em grupos (o Público fica no alto da página) */}
      <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200 space-y-3" data-testid="filtros-recebimentos">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <fieldset className="flex items-end gap-2"><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Procurar</legend>
            <div className="w-56"><Input label="Busca" value={filterBusca} onChange={e => setFilterBusca(e.target.value)} placeholder="Nº do documento, cliente ou UG" /></div>
            <div className="w-52"><Input label="Fatura paga (nº)" value={filterFatura} onChange={e => setFilterFatura(e.target.value)} placeholder="Ex.: 41000-TC-09..." /></div></fieldset>
          <fieldset className="flex items-end gap-2"><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Período</legend>
            <div className="w-28"><Select label="Mês" value={filterMonth} onChange={e => setFilterMonth(e.target.value)} options={[{ v: '1', l: 'Janeiro' }, { v: '2', l: 'Fevereiro' }, { v: '3', l: 'Março' }, { v: '4', l: 'Abril' }, { v: '5', l: 'Maio' }, { v: '6', l: 'Junho' }, { v: '7', l: 'Julho' }, { v: '8', l: 'Agosto' }, { v: '9', l: 'Setembro' }, { v: '10', l: 'Outubro' }, { v: '11', l: 'Novembro' }, { v: '12', l: 'Dezembro' }].map(m => ({ label: m.l, value: m.v }))} /></div><div className="w-24"><Select label="Ano" value={filterYear} onChange={e => setFilterYear(e.target.value)} options={years.map(y => ({ label: y, value: y }))} /></div></fieldset>
          <fieldset className="flex items-end gap-2"><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Situação</legend>
            <div className="w-44"><Select label="Tipo de documento" value={filterTipoDoc} onChange={e => setFilterTipoDoc(e.target.value as any)} options={[{ label: 'Automático (ALTCRED; no Público Extra-MB, também GRU)', value: 'auto' }, { label: 'Só ALTCRED', value: 'ALTCRED' }, { label: 'Só GRU', value: 'GRU' }, { label: 'ALTCRED e GRU', value: 'todos' }]} /></div><div className="w-40"><Select label="Situação no SIPLAD" value={filterSiplad} onChange={e => setFilterSiplad(e.target.value)} options={FILTRO_SITUACAO} /></div><div className="w-36"><Select label="Saldo do documento" value={filterStatus} onChange={e => setFilterStatus(e.target.value as any)} options={[{ label: 'Todos', value: 'all' }, { label: 'Com Saldo', value: 'with_balance' }, { label: 'Sem Saldo', value: 'no_balance' }]} /></div><div className="w-32"><Select label="Pontos" value={filterPontos} onChange={e => setFilterPontos(e.target.value)} options={[{ label: 'Com algum ponto', value: 'any' }, { label: 'Gravidade alta', value: 'alta' }, { label: 'Gravidade média', value: 'media' }, { label: 'Gravidade baixa', value: 'baixa' }]} /></div></fieldset>
        </div>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3 pt-3 border-t border-slate-100">
          <fieldset className="flex flex-wrap items-end gap-3"><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Quem</legend>
            <MultiFiltro rotulo="Setor" opcoes={opSetores} excluidos={exSetor} onChange={setExSetor} />
            <MultiFiltro rotulo="Comando" opcoes={opComandos} excluidos={exComando} onChange={setExComando} largura="w-96" />
            <MultiFiltro rotulo="Cliente (OM)" opcoes={opClientes} excluidos={exCliente} onChange={setExCliente} largura="w-96" />
          </fieldset>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 text-sm" aria-live="polite">
          {filtrosLigados.length > 0
            ? <span className="text-slate-600"><b>{filteredDocs.length.toLocaleString('pt-BR')}</b> de {documents.filter(daAba).length.toLocaleString('pt-BR')} documentos atendem aos filtros:</span>
            : <span className="text-slate-500">Nenhum filtro ligado: todos os documentos desta aba.</span>}
          {filtrosLigados.map(f => (
            <span key={f.rotulo} className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-800 border border-primary-200 pl-2 pr-1 py-0.5 text-xs">
              {f.rotulo}
              <button type="button" className="rounded-full hover:bg-primary-100 px-1" aria-label={`Tirar filtro ${f.rotulo}`} onClick={f.limpar}>×</button>
            </span>
          ))}
          {filtrosLigados.length > 0 && <button type="button" className="ml-auto text-primary-700 underline text-sm" onClick={limparFiltros}>Limpar filtros</button>}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex space-x-1 border-b border-slate-200">
        {[OperationType.PAGAMENTO, OperationType.ADIANTAMENTO, OperationType.OUTROS, OperationType.SAIDA].map((op) => (
          <button
            key={op}
            onClick={() => setActiveTab(op)}
            className={`px-6 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === op
              ? 'border-primary-600 text-primary-700'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            {op === OperationType.OUTROS ? 'Outros serviços' : op === OperationType.SAIDA ? 'Saídas (repasses)' : op.charAt(0) + op.slice(1).toLowerCase() + 's'}
          </button>
        ))}
      </div>

      {activeTab === OperationType.ADIANTAMENTO && <ResumoAdiantamentos documentos={filteredDocs} baixas={allocations} faturas={invoices} devolucoes={devolucoes} podeEditar={!isReadOnly} usuario={user?.email || user?.name || ''} onAlterado={refresh} />}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs text-slate-600 flex items-center gap-2">Ordem da lista
          <select className="text-sm border border-slate-300 rounded-md px-2 py-1.5 bg-white" value={ordemDocs} onChange={e => mudarOrdem(e.target.value as any)} aria-label="Ordem da lista de documentos">
            <option value="data">Data do documento (mais recente primeiro)</option>
            <option value="data_antiga">Data do documento (mais antiga primeiro)</option>
            <option value="grupo">Agrupada por setor › comando › cliente</option>
          </select>
        </label>
      </div>

      {/* Lista pela data do documento */}
      {ordemDocs !== 'grupo' && (
        <div className="grid grid-cols-1 gap-3" aria-label="Documentos por data">
          {daPagina.map(doc => renderDoc(doc, true))}
        </div>
      )}

      {/* Hierarchical List: Sector > Command > Client > Documents */}
      <div className="space-y-6">
        {ordemDocs === 'grupo' && Object.keys(groupedDocs).sort().map(sector => (
          <div key={sector} className="space-y-4">
            <h3 className="text-lg font-bold text-slate-800 border-b border-slate-300 pb-1 flex items-center">
              <span className="w-2 h-6 bg-slate-800 rounded mr-2"></span> Setor: {sector}<span className="ml-3 text-xs font-normal text-slate-500">{subtotal(sector)}</span>
            </h3>

            {Object.keys(groupedDocs[sector]).sort().map(command => (
              <div key={command} className="pl-4 border-l-2 border-slate-200 ml-1 space-y-4">
                <h4 className="text-md font-semibold text-slate-600 uppercase tracking-wide">Comando: {command}<span className="ml-2 text-xs font-normal normal-case tracking-normal text-slate-500">{subtotal(`${sector}|${command}`)}</span></h4>

                {Object.keys(groupedDocs[sector][command]).sort().map(client => (
                  <div key={client} className="pl-4 space-y-2">
                    <h5 className="text-sm font-bold text-primary-700">Cliente: {client}<span className="ml-2 text-xs font-normal text-slate-500">{subtotal(`${sector}|${command}|${client}`)}</span></h5>

                    <div className="grid grid-cols-1 gap-4">
                      {groupedDocs[sector][command][client]
                        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                        .map(doc => (
                          renderDoc(doc)
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}

        {carregando && documents.length === 0 && (
          <div className="p-8 text-center text-slate-500 text-sm bg-white rounded-lg border border-slate-200">Carregando documentos...</div>
        )}
        {!carregando && Object.keys(groupedDocs).length === 0 && (
          <div className="text-center py-12 bg-white rounded-lg border border-slate-200 text-slate-500">
            <Search size={48} className="mx-auto mb-4 text-slate-300" />
            <p>Nenhum documento encontrado para os filtros selecionados.</p>
          </div>
        )}
        {ordenados.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600" aria-label="Paginação dos documentos">
            <span>Mostrando <b>{paginaAtual * porPagina + 1}–{Math.min((paginaAtual + 1) * porPagina, ordenados.length)}</b> de <b>{ordenados.length}</b> documentos</span>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1">Por página
                <select aria-label="Documentos por página" value={porPagina} onChange={e => setPorPagina(Number(e.target.value))} className="border border-slate-300 rounded px-1 py-0.5">
                  {[30, 60, 120, 500].map(n => <option key={n} value={n}>{n}</option>)}
                </select></label>
              <Button size="sm" variant="secondary" onClick={() => setPagina(paginaAtual - 1)} disabled={paginaAtual === 0}>Anterior</Button>
              <span>Página {paginaAtual + 1} de {totalPaginas}</span>
              <Button size="sm" variant="secondary" onClick={() => setPagina(paginaAtual + 1)} disabled={paginaAtual >= totalPaginas - 1}>Próxima</Button>
            </div>
          </div>
        )}
      </div>

      {/* Modal - Doc Create/Edit */}
      <Modal
        isOpen={isDocModalOpen}
        onClose={() => { setIsDocModalOpen(false); setEditingId(null); setDocFormData({}); setSaveError(null); setPagarNaInclusao({ ids: [], manuais: {} }); }}
        title={editingId ? "Editar Documento" : "Novo Documento"}
        maxWidth="max-w-3xl"
        footer={<div className="flex justify-end gap-2"><Button onClick={handleSaveDoc}>{!editingId && pagarNaInclusao.ids.length && docFormData.operation !== OperationType.OUTROS ? `Salvar e baixar ${pagarNaInclusao.ids.length} fatura(s)` : 'Salvar'}</Button></div>}
      >
        {saveError && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded flex items-start gap-2 text-red-700">
            <AlertOctagon size={20} className="shrink-0 mt-0.5" />
            <span className="font-semibold text-sm">{saveError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Select
            label="Operação"
            required
            options={[
              { label: 'Pagamento', value: OperationType.PAGAMENTO },
              { label: 'Adiantamento', value: OperationType.ADIANTAMENTO },
              { label: 'Outros serviços (não paga fatura)', value: OperationType.OUTROS },
              { label: 'Saída: repasse a outra UG (não paga fatura, sai do saldo)', value: OperationType.SAIDA }
            ]}
            value={docFormData.operation || ''}
            onChange={e => setDocFormData({ ...docFormData, operation: e.target.value as any })}
          />
          {docFormData.operation === OperationType.SAIDA && (
            <p className="md:col-span-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded p-2" data-testid="dica-saida">ALTCRED de <b>saída</b> (repasse a outra UG): no campo Cliente, informe a UG ou unidade de destino. Ela <b>não paga fatura</b>, não vira crédito de OM e entra no Fluxo de caixa como <b>saída</b>.</p>
          )}
          {docFormData.operation === OperationType.OUTROS && (
            <Select label="Finalidade (outros serviços)" options={[{ label: 'Sem indicação', value: '' }, ...FINALIDADES.map(f => ({ label: f.rotulo, value: f.id }))]}
              value={docFormData.finalidade || ''} onChange={e => setDocFormData({ ...docFormData, finalidade: (e.target.value || null) as any })} />
          )}
          <Select label="Tipo Documento" required options={[{ label: 'ALTCRED', value: 'ALTCRED' }, { label: 'GRU', value: 'GRU' }]} value={docFormData.documentType || ''} onChange={e => setDocFormData({ ...docFormData, documentType: e.target.value as any })} />

          <Input label="Número Documento" required value={docFormData.documentNumber || ''} onChange={e => setDocFormData({ ...docFormData, documentNumber: e.target.value })} />

          <CurrencyInput label="Valor Total" value={docFormData.totalValue} onChange={val => setDocFormData({ ...docFormData, totalValue: val })} />

          <Input label="Data" type="date" required value={docFormData.date || ''} onChange={e => setDocFormData({ ...docFormData, date: e.target.value })} />

          <Input label="UG (Unidade Gestora)" value={docFormData.ug || ''} onChange={handleUgChange} placeholder="Ex: 789000 (Auto-preenchimento)" />

          <SeletorCliente valor={docFormData.client || ''} ug={docFormData.ug}
            onTexto={t => setDocFormData({ ...docFormData, client: t })}
            onEscolher={c => setDocFormData({ ...docFormData, client: c.client, ug: c.ug, sector: c.sector, command: c.command, omId: c.omId, ...(c.comandoId ? { comandoId: c.comandoId } : {}) })} />
          <Input label="Setor" required value={docFormData.sector || ''} onChange={e => setDocFormData({ ...docFormData, sector: e.target.value })} />
          <Input label="Comando" required value={docFormData.command || ''} onChange={e => setDocFormData({ ...docFormData, command: e.target.value })} />

          <Input label="Observação" className="md:col-span-2" value={docFormData.observation || ''} onChange={e => setDocFormData({ ...docFormData, observation: e.target.value })} />
        </div>
        <CamposFase2 dados={docFormData} onChange={d => setDocFormData({ ...docFormData, ...d })} />
        {!editingId && docFormData.operation !== OperationType.OUTROS && docFormData.operation !== OperationType.SAIDA && (() => {
          const om = resolv.omDoDocumento({ client: docFormData.client || '', ug: docFormData.ug });
          return <FaturasParaPagar faturas={openInvoices} omId={om?.id ?? null} nomeOM={om?.nome} valorDoc={Number(docFormData.totalValue) || 0}
            selecao={pagarNaInclusao} onChange={setPagarNaInclusao} adiantamento={docFormData.operation === OperationType.ADIANTAMENTO} />;
        })()}
      </Modal>

      {/* Pay Modal */}
      <Modal
        isOpen={isPayModalOpen}
        onClose={() => setIsPayModalOpen(false)}
        title={`Pagar Faturas (Disp: R$ ${activeDoc?.availableValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`}
        maxWidth="max-w-3xl"
        footer={<div className="flex flex-wrap items-center justify-between gap-3" data-testid="rodape-pagar-faturas">
          <div className="text-sm text-slate-700" aria-live="polite">
            {resumoPagar && resumoPagar.n > 0
              ? <>{resumoPagar.n} fatura(s) · em aberto <b className="tabular-nums">R$ {resumoPagar.emAberto.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</b> · vai pagar <b className="tabular-nums text-emerald-700">R$ {resumoPagar.vaiPagar.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</b>{resumoPagar.falta > 0.005 ? <span className="text-red-600"> · faltam R$ {resumoPagar.falta.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span> : <span className="text-slate-500"> · sobra R$ {resumoPagar.sobra.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>}</>
              : <span className="text-slate-500">Marque as faturas para ver o total.</span>}
          </div>
          <Button onClick={handleAllocate} disabled={!selectedInvoiceIds.length}>Confirmar Pagamento{selectedInvoiceIds.length ? ` (${selectedInvoiceIds.length})` : ''}</Button></div>}
      >
        <div className="space-y-3">
          {/* somatório sempre visível, mesmo com a lista rolando */}
          <div className={`rounded-lg border px-3 py-2 text-sm flex flex-wrap items-center gap-x-5 gap-y-1 sticky top-0 z-10 ${resumoPagar && resumoPagar.n > 0 ? (resumoPagar.falta > 0.005 ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50') : 'border-slate-200 bg-slate-50'}`} data-testid="somatorio-pagar-faturas">
            <span>Marcadas: <b>{resumoPagar?.n ?? 0}</b></span>
            <span>Total em aberto: <b className="tabular-nums">R$ {(resumoPagar?.emAberto ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</b></span>
            <span>Disponível na ALTCRED: <b className="tabular-nums">R$ {(resumoPagar?.disp ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</b></span>
            {resumoPagar && resumoPagar.n > 0 && (resumoPagar.falta > 0.005
              ? <span className="text-amber-800 font-semibold">Faltam R$ {resumoPagar.falta.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}{resumoPagar.parciais ? ': a última fatura será paga só em parte' : ''}</span>
              : <span className="text-emerald-800 font-semibold">Sobram R$ {resumoPagar.sobra.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} na ALTCRED</span>)}
          </div>
          <Input
            placeholder="Filtrar por comando, UG, cliente ou número da fatura..."
            value={invoiceSearch}
            onChange={e => setInvoiceSearch(e.target.value)}
            aria-label="Filtrar faturas a pagar"
          />
          <p className="text-xs text-slate-500">Ordem: competência (a mais antiga primeiro), vencimento e comando / UG / cliente.</p>
          <div className="max-h-72 overflow-y-auto border rounded">
            <table className="w-full text-xs" aria-label="Faturas em aberto para pagar">
              <thead className="bg-slate-50 text-slate-500 sticky top-0"><tr>
                <th className="px-2 py-1.5 w-8"></th><th className="px-2 py-1.5 text-center">Comp.</th><th className="px-2 py-1.5 text-center">Vencimento</th>
                <th className="px-2 py-1.5 text-left">Comando / UG · Cliente</th><th className="px-2 py-1.5 text-left">Fatura</th><th className="px-2 py-1.5 text-right">Em aberto</th>
              </tr></thead>
              <tbody>
                {ordenarFaturasAPagar(openInvoices
                  .filter(inv => {
                    if (!invoiceSearch) return true;
                    const search = invoiceSearch.toLowerCase();
                    return `${inv.client} ${inv.invoiceNumber} ${inv.ug || ''} ${inv.command || ''}`.toLowerCase().includes(search);
                  })
                  .filter(inv => saldoDaFatura(inv, alocadoPorFatura.get(inv.id) || 0) >= 0.01))
                  .slice(0, 400)
                  .map(inv => {
                    const debt = saldoDaFatura(inv, alocadoPorFatura.get(inv.id) || 0);
                    const marcada = selectedInvoiceIds.includes(inv.id);
                    return (
                      <tr key={inv.id} className={`border-t border-slate-100 ${marcada ? 'bg-primary-50' : 'hover:bg-slate-50'}`}>
                        <td className="px-2 py-1"><input type="checkbox" className="h-4 w-4 accent-primary-600" checked={marcada} aria-label={`Pagar a fatura ${inv.invoiceNumber}`}
                          onChange={e => setSelectedInvoiceIds(e.target.checked ? [...selectedInvoiceIds, inv.id] : selectedInvoiceIds.filter(id => id !== inv.id))} /></td>
                        <td className="px-2 py-1 text-center whitespace-nowrap">{competenciaDe(inv)}</td>
                        <td className="px-2 py-1 text-center whitespace-nowrap">{dataBR(inv.dueDate)}</td>
                        <td className="px-2 py-1 max-w-[260px]" title={`${inv.command || ''} / ${inv.ug || ''} · ${inv.client}`}>
                          {inv.command && <div className="text-[10px] text-slate-400 truncate">{inv.command}</div>}
                          <div className="truncate"><span className="text-slate-500">{inv.ug ? `${inv.ug} · ` : ''}</span>{inv.client}</div>
                        </td>
                        <td className="px-2 py-1 font-mono whitespace-nowrap">{inv.invoiceNumber}<div className="font-sans text-[10px] text-slate-400">{inv.type}</div></td>
                        <td className="px-2 py-1 text-right tabular-nums font-semibold text-red-600 whitespace-nowrap">R$ {debt.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
                      </tr>
                    );
                  })}
                {openInvoices.length === 0 && <tr><td colSpan={6} className="text-center text-sm text-slate-400 py-4">Nenhuma fatura em aberto.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="p-3 bg-slate-50 rounded border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Data da baixa" type="date" value={paymentMeta.data} onChange={e => setPaymentMeta({ ...paymentMeta, data: e.target.value })} aria-label="Data da baixa" />
            <Input label="Observação" value={paymentMeta.observation} onChange={e => setPaymentMeta({ ...paymentMeta, observation: e.target.value })} />
            <p className="sm:col-span-2 text-xs text-slate-500 -mt-1">A data vem preenchida com a do documento (ou do pagamento da GRU). É ela que conta para a taxa condominial recebida no mês.</p>
            <label className="sm:col-span-2 flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 mt-0.5 accent-primary-600" checked={paymentMeta.lancadoSiplad} onChange={e => setPaymentMeta({ ...paymentMeta, lancadoSiplad: e.target.checked })} />
              <span>Já lancei esta baixa no SIPLAD <span className="text-slate-500">— sem marcar, as faturas ficam com <b>SIPLAD pendente</b> (aparecem no filtro "Siplad? Pendente" de Faturas emitidas e no histórico do documento) para lembrar que falta lançar.</span></span>
            </label>
          </div>
        </div>
      </Modal>

      {/* Edit Allocation Modal */}
      <Modal
        isOpen={isEditAllocModalOpen}
        onClose={() => setIsEditAllocModalOpen(false)}
        title="Editar Pagamento"
        footer={<div className="flex justify-end gap-2"><Button onClick={handleUpdateAllocation}>Salvar Alterações</Button></div>}
      >
        <div className="space-y-3">
          <CurrencyInput label="Valor do Pagamento" value={allocFormData.amount} onChange={val => setAllocFormData({ ...allocFormData, amount: val })} />
          <Input label="Data da baixa" type="date" value={allocFormData.date || ''} onChange={e => setAllocFormData({ ...allocFormData, date: e.target.value })} aria-label="Data da baixa (editar)" />
          <Input label="Observação" value={allocFormData.observation || ''} onChange={e => setAllocFormData({ ...allocFormData, observation: e.target.value })} />
          <p className="text-xs text-slate-500">O valor não pode passar do disponível do documento nem do saldo da fatura. O lançamento no SIPLAD é marcado na própria fatura (Faturas emitidas).</p>
        </div>
      </Modal>

      <ConfirmModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={async () => {
          try {
            if (confirmDelete?.type === 'doc') await db.deleteDocument(confirmDelete.id);
            else if (confirmDelete?.type === 'alloc') await db.deleteAllocation(confirmDelete.id);
            notify.success('Registro excluído.');
          } catch (err) {
            notify.fail('Erro ao excluir', err);
          }
          await refresh();
          setConfirmDelete(null);
        }}
        title={confirmDelete?.type === 'doc' ? 'Excluir documento' : 'Excluir baixa'}
        message={mensagemExclusao()}
      />
      <ImportarSipladModal aberto={sipladAberto} onClose={() => setSipladAberto(false)} documentos={documents} onGravado={refresh} invoices={invoices} baixas={allocations} oms={oms} onPagarDepois={isReadOnly ? undefined : setFilaBaixa} />
      <BaixaAssistidaModal doc={baixaDoc} usuario={user?.name || user?.email || ''} onClose={() => setBaixaDoc(null)} invoices={invoices} documentos={documents} baixas={allocations} oms={oms} onGravado={refresh} />
      <PontosModal alvo={pontosAlvo} onClose={() => setPontosAlvo(null)} podeEditar={!isReadOnly} usuario={user?.name || user?.email || ''}
        onAlterado={async () => {
          await refresh();
          const d = (await db.getDocuments()).find(x => x.id === pontosAlvo?.id);
          setPontosAlvo(a => (a && d ? { ...a, pontos: d.pontos || [] } : a));
        }} />
    </div>
  );
};
