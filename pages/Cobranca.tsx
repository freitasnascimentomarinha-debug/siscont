import React, { useEffect, useMemo, useState } from 'react';
import { useAbaNoEndereco } from '../utils/abaNoEndereco';
import { MultiFiltro, useExcluidosLembrados } from '../components/ui/MultiFiltro';
import { cadastroService } from '../services/cadastroService';
import { Copy, FileSpreadsheet, FileText, Mail, RefreshCw } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { podeEditarDados } from '../types';
import {
  carregarBase, comandoDoTexto, faturasAbertas, listarCobrancas, registrarCobranca, rotularPeloCadastro,
} from '../services/relatoriosService';
import { FAIXAS, FaturaAberta, Pivo, diasAtraso, faixaDe, mensagemCobranca, pivo, quadroAberto } from '../utils/relatorios';
import { PRAZO_PADRAO_DIAS, somarDias, trocarDataNoTexto } from '../utils/cobrancaMensagem';

const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
import { notify } from '../utils/notify';
import { hojeISO } from '../utils/datas';
import { Modal } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { FaturaMapa, OMRef, creditosDoMapa, montarMapa } from '../utils/mapaAnalitico';
import { pdfCobrancaEnxuto } from '../utils/pdfArvore';
import { SeletorPublico, useClassificadorPublico, usePublico } from '../components/ui/SeletorPublico';
import { OMTipo, arquivoPublico, passaPublico, sufixoPublico } from '../utils/publico';
import { TEMA, cabecalhoCompacto, fimDaTabela, salvarPdf, tabelaPdf, tituloRelatorio } from '../utils/pdfCabecalho';

const brl = (n: number) => `R$ ${(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const br = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
// calendário local (às 21h de Brasília o UTC já é o dia seguinte e marcaria como vencida a fatura que vence hoje)
const hoje = () => hojeISO();
const sel = 'text-sm border border-slate-300 rounded-md px-2 py-1.5 bg-white';
type Base = Awaited<ReturnType<typeof carregarBase>>;
type Aba = 'quadro' | 'mensagens';

const TabelaPivo: React.FC<{ titulo: string; p: Pivo; rotuloLinha: string }> = ({ titulo, p, rotuloLinha }) => (
  <section className="bg-white rounded-lg border border-slate-200 overflow-hidden">
    <h3 className="px-4 py-2 bg-slate-800 text-white text-sm font-semibold flex justify-between"><span>{titulo}</span><span className="tabular-nums">{brl(p.total)}</span></h3>
    {p.total === 0 ? <p className="px-4 py-3 text-sm text-slate-400">Nenhuma fatura.</p> : (
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-slate-500 uppercase"><tr><th className="px-3 py-2 text-left">{rotuloLinha}</th>{p.colunas.map(c => <th key={c} className="px-3 py-2 text-right">{c}</th>)}<th className="px-3 py-2 text-right">Total</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {p.linhas.map(l => (
              <tr key={l}><td className="px-3 py-1.5 font-medium">{l}</td>{p.colunas.map(c => <td key={c} className="px-3 py-1.5 text-right tabular-nums">{p.valores[l][c] ? brl(p.valores[l][c]) : ''}</td>)}<td className="px-3 py-1.5 text-right tabular-nums font-semibold">{brl(p.totLinha[l])}</td></tr>
            ))}
            <tr className="bg-slate-100 font-bold"><td className="px-3 py-1.5">Total geral</td>{p.colunas.map(c => <td key={c} className="px-3 py-1.5 text-right tabular-nums">{brl(p.totColuna[c])}</td>)}<td className="px-3 py-1.5 text-right tabular-nums">{brl(p.total)}</td></tr>
          </tbody>
        </table>
      </div>
    )}
  </section>
);

/** Cobrança: faturas em aberto e mensagens por comando. (O Painel do Encarregado é a página própria PainelEncarregado.) */
export const Cobranca: React.FC = () => {
  const { user } = useAuth();
  const podeEditar = podeEditarDados(user?.role);
  const [aba, setAba] = useAbaNoEndereco<Aba>(['quadro', 'mensagens'], 'quadro');
  const [base, setBase] = useState<Base | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [atualizadoEm, setAtualizadoEm] = useState('');
  const [linhaPor, setLinhaPor] = useState<'setor' | 'comando' | 'cliente'>('setor');
  // setores: múltipla escolha (guarda os excluídos) + um grupo nomeado e editável (antes fixo em DGMM)
  // filtro de setores lembrado separado para a Cobrança e para o Painel do Encarregado
  const [exSetores, setExSetores] = useExcluidosLembrados('siscont.cobranca.setores');
  const [indicativos, setIndicativos] = useState<Record<string, string>>({});
  const [editarGrupo, setEditarGrupo] = useState<{ nome: string; setores: Set<string> } | null>(null);
  const [incluirContestadas, setIncluirContestadas] = useState(false);
  const [incluirAVencer, setIncluirAVencer] = useState(false); // opcional: além das vencidas, também as em aberto (a vencer)
  // filtros das mensagens de cobrança (a tabela, a mensagem e o PDF seguem o filtro)
  const [exComandos, setExComandos] = useExcluidosLembrados('siscont.cobranca.comandos');
  const [exClientes, setExClientes] = useExcluidosLembrados('siscont.cobranca.clientes');
  const [faixaMsg, setFaixaMsg] = useState('');
  const [buscaMsg, setBuscaMsg] = useState('');
  const [ordemMsg, setOrdemMsg] = useState<'valor' | 'ug' | 'comando' | 'antiga'>('valor');
  const [ultimaMsg, setUltimaMsg] = useState<'' | 'nunca' | '30' | '60' | '90'>('');
  // MB × Extra-MB (a Cobrança começa só na MB, como o quadro da planilha; o Painel do Encarregado, em Todos)
  const [publico, setPublico] = usePublico('cobranca', 'MB');
  const [cobrancas, setCobrancas] = useState<{ comando: string; enviadaEm: string }[]>([]);
  const [msg, setMsg] = useState<{ comando: string; indicativo: string | null; texto: string; faturas: FaturaAberta[]; posicao: string; prazo: string } | null>(null);

  const carregar = async () => {
    setCarregando(true);
    try {
      const b = await carregarBase();
      setBase(b); setAtualizadoEm(new Date().toLocaleString('pt-BR'));
      listarCobrancas().then(setCobrancas).catch(() => setCobrancas([]));
    } catch (e) { notify.fail('Erro ao carregar', e); } finally { setCarregando(false); }
  };
  useEffect(() => { carregar(); }, []);

  const h = hoje();
  const setoresMaterial = useMemo(() => (base?.par.setores_material ?? 'DGMM').split(',').map(s => s.trim().toUpperCase()).filter(Boolean), [base]);
  const nomeGrupo = base?.par.nome_grupo_setores || 'Setor do Material';
  // setor e comando pelo cadastro da OM (não pelo texto da fatura)
  const abertasTodas = useMemo(() => (base ? rotularPeloCadastro(faturasAbertas(base.invoices), base) : []), [base]);
  const todosSetores = useMemo(() => [...new Set(abertasTodas.map(f => f.setor).filter(Boolean))].sort(), [abertasTodas]);
  const cls = useClassificadorPublico(base?.oms as OMTipo[] | undefined);
  const faturaExtra = (f: FaturaAberta) => cls.faturaExtra({ omId: f.omId, client: f.cliente, sector: f.setor, command: f.comando });
  const abertas = useMemo(() => {
    if (!base) return [];
    return abertasTodas.filter(f => !exSetores.has(f.setor) && !exComandos.has(f.comando) && !exClientes.has(f.cliente) && passaPublico(publico, faturaExtra(f)));
  }, [base, exSetores, exComandos, exClientes, abertasTodas, publico, cls]);
  // listas dos filtros: de todas as faturas em aberto (para o que foi tirado poder voltar)
  const opComandos = useMemo(() => [...new Set(abertasTodas.map(f => f.comando).filter(Boolean))].sort(), [abertasTodas]);
  const opClientes = useMemo(() => [...new Set(abertasTodas.map(f => f.cliente).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [abertasTodas]);
  const noGrupo = (s: string) => setoresMaterial.includes(s.toUpperCase());
  const gravarGrupo = async () => {
    if (!editarGrupo) return;
    try {
      await cadastroService.saveParametro({ chave: 'setores_material', valor: [...editarGrupo.setores].join(','), descricao: 'Setores do grupo destacado na Cobrança (separados por vírgula)' } as any);
      await cadastroService.saveParametro({ chave: 'nome_grupo_setores', valor: editarGrupo.nome.trim() || 'Setor do Material', descricao: 'Nome do grupo de setores destacado na Cobrança' } as any);
      notify.success('Grupo de setores gravado.'); setEditarGrupo(null); carregar();
    } catch (e) { notify.fail('Não foi possível gravar (somente o administrador altera parâmetros)', e); }
  };
  const q = useMemo(() => quadroAberto(abertas, h), [abertas, h]);
  // quadro como na planilha: sem extra-MB e sem contestadas (abas próprias), salvo se marcado
  const qQuadro = useMemo(() => quadroAberto(abertas.filter(f => incluirContestadas || !f.contestada), h), [abertas, h, incluirContestadas]);
  const linha = (f: FaturaAberta) => (linhaPor === 'setor' ? f.setor : linhaPor === 'comando' ? f.comando : f.cliente);
  const blocos = [
    ...qQuadro.porExercicio.map(e => ({ titulo: `Faturas vencidas ${e.ano}`, fs: e.faturas })),
    { titulo: 'Faturas vencidas — total', fs: qQuadro.vencidas }, { titulo: 'Faturas a vencer', fs: qQuadro.aVencer }, { titulo: 'Faturas em aberto — total', fs: qQuadro.todas },
  ].map(b => ({ ...b, p: pivo(b.fs, linha, f => f.tipo) }));

  const exportarExcel = () => {
    const wb = XLSX.utils.book_new();
    blocos.forEach(b => {
      const aoa = [[`MARINHA DO BRASIL · BASE NAVAL DA ILHA DAS COBRAS · DIVISÃO DE CONTABILIDADE`], [`${b.titulo}${sufixoPublico(publico)}`, '', `Atualizado em: ${atualizadoEm}`], [],
        [linhaPor.toUpperCase(), ...b.p.colunas, 'Total geral'], ...b.p.linhas.map(l => [l, ...b.p.colunas.map(c => b.p.valores[l][c] || null), b.p.totLinha[l]]),
        ['Total geral', ...b.p.colunas.map(c => b.p.totColuna[c]), b.p.total]];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), b.titulo.replace(/[—/]/g, '-').slice(0, 31));
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Setor', 'Comando', 'Cliente', 'Fatura', 'Tipo', 'Data-limite', 'Saldo', 'Contestada'],
      ...abertas.map(f => [f.setor, f.comando, f.cliente, f.numero, f.tipo, br(f.vencimento), f.saldo, f.contestada ? 'SIM' : ''])]), 'Detalhe');
    XLSX.writeFile(wb, `faturas_em_aberto${arquivoPublico(publico)}_${h}.xlsx`);
  };
  const exportarPdf = () => {
    const doc = new jsPDF('l');
    cabecalhoCompacto(doc);
    let y = tituloRelatorio(doc, `Quadro resumo — faturas em aberto${publico === 'EXTRA' ? sufixoPublico(publico) : ''}`, `Posição em ${br(h)} · atualizado em ${atualizadoEm}`, 26) - 2;
    blocos.forEach(b => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...TEMA.faixa); doc.text(b.titulo.toUpperCase(), 14, y + 4); doc.setTextColor(0);
      tabelaPdf(doc, { startY: y + 6, head: [[linhaPor.toUpperCase(), ...b.p.colunas, 'Total']], body: [...b.p.linhas.map(l => [l, ...b.p.colunas.map(c => (b.p.valores[l][c] ? brl(b.p.valores[l][c]) : '')), brl(b.p.totLinha[l])]), ['Total geral', ...b.p.colunas.map(c => brl(b.p.totColuna[c])), brl(b.p.total)]], styles: { fontSize: 8 }, headStyles: { fillColor: TEMA.cab } });
      y = fimDaTabela(doc) + 5;
      if (y > 165) { doc.addPage(); y = 16; }
    });
    salvarPdf(doc, `faturas_em_aberto${arquivoPublico(publico)}_${h}.pdf`, { yFim: y - 5 });
  };

  // ------------- mensagens de cobrança
  const vencidasFiltradas = useMemo(() => {
    const b = semAcento(buscaMsg.trim());
    return (incluirAVencer ? q.todas : q.vencidas).filter(f => (incluirContestadas || !f.contestada) && !exComandos.has(f.comando)
      && (!faixaMsg || faixaDe(Math.max(0, diasAtraso(f.vencimento, h))) === faixaMsg)
      && (!b || semAcento(`${f.numero} ${f.cliente} ${f.comando} ${f.setor} ${f.tipo}`).includes(b)));
  }, [q, incluirContestadas, incluirAVencer, exComandos, faixaMsg, buscaMsg, h]);
  const ugDe = (f: { numero: string }) => (f.numero.split('-')[0] || '').trim();
  const vencidasPorComando = useMemo(() => {
    const m = new Map<string, FaturaAberta[]>();
    vencidasFiltradas.forEach(f => m.set(f.comando, [...(m.get(f.comando) || []), f]));
    const ult = (c: string) => cobrancas.filter(x => x.comando === c).map(x => x.enviadaEm).sort().pop();
    return [...m.entries()].map(([c, fs]) => ({ comando: c, fs, ug: [...new Set(fs.map(ugDe).filter(Boolean))].sort().join(', '), total: fs.reduce((s, f) => s + f.saldo, 0), maisAntiga: fs.reduce((a, f) => (f.vencimento < a ? f.vencimento : a), '9999') }))
      .filter(v => {
        if (!ultimaMsg) return true;
        const u = ult(v.comando);
        if (ultimaMsg === 'nunca') return !u;
        return !u || diasAtraso(u.slice(0, 10), h) > Number(ultimaMsg);
      })
      .sort((a, b) => ordemMsg === 'ug' ? a.ug.localeCompare(b.ug, 'pt-BR', { numeric: true }) || b.total - a.total
        : ordemMsg === 'comando' ? a.comando.localeCompare(b.comando, 'pt-BR')
        : ordemMsg === 'antiga' ? a.maisAntiga.localeCompare(b.maisAntiga) : b.total - a.total);
  }, [vencidasFiltradas, cobrancas, ultimaMsg, ordemMsg, h]);
  const filtrosMsgLigados = !!(exSetores.size || exComandos.size || exClientes.size || faixaMsg || buscaMsg.trim() || ultimaMsg || incluirContestadas || incluirAVencer);
  const limparFiltrosMsg = () => { setExSetores(new Set()); setExComandos(new Set()); setExClientes(new Set()); setFaixaMsg(''); setBuscaMsg(''); setUltimaMsg(''); setIncluirContestadas(false); setIncluirAVencer(false); };

  /** Comando do cadastro pelo texto "40030 - Nome" (código) ou pelo nome. */
  const comandoDe = (texto: string) => {
    if (!base) return undefined;
    const cod = texto.match(/^\d{4,5}/)?.[0];
    return cod ? base.comandos.find(x => x.codigo === cod) : base.comandos.find(x => x.nome.toLowerCase() === texto.toLowerCase());
  };
  const semIndicativo = useMemo(() => (base ? vencidasPorComando.filter(v => !comandoDoTexto(v.comando, base.comandos).indicativo).length : 0), [vencidasPorComando, base]);
  const gravarIndicativo = async (texto: string) => {
    const c = comandoDe(texto); const ind = (indicativos[texto] || '').trim().toUpperCase();
    if (!c || !ind) return;
    try { await cadastroService.saveComando({ ...c, indicativoNaval: ind }); notify.success(`Indicativo ${ind} gravado no comando.`); setIndicativos(x => { const n = { ...x }; delete n[texto]; return n; }); carregar(); }
    catch (e) { notify.fail('Não foi possível gravar o indicativo (somente quem edita o cadastro)', e); }
  };
  const ultimaCobranca = (c: string) => cobrancas.filter(x => x.comando === c).map(x => x.enviadaEm).sort().pop();

  // ------------- PDF da cobrança no formato da árvore do Mapa Analítico (com o crédito disponível de cada OM)
  const omsMapa = useMemo<OMRef[]>(() => {
    if (!base) return [];
    const cmd = new Map(base.comandos.map(c => [c.id, c]));
    const set = new Map<string, string>((base.setores as { id: string; sigla: string }[]).map(x => [x.id, x.sigla]));
    return (base.oms as { id: string; nome: string; comandoId?: string | null; setorId?: string | null }[]).map(o => {
      const c = o.comandoId ? cmd.get(o.comandoId) : undefined;
      return { omId: o.id, nome: o.nome, setor: (o.setorId && set.get(o.setorId)) || (c?.setorId && set.get(c.setorId)) || '', comando: c ? `${c.codigo ? `${c.codigo} - ` : ''}${c.nome}` : '' };
    });
  }, [base]);
  const creditosMapa = useMemo(() => (base ? creditosDoMapa(
    base.docs.filter(d => d.availableValue > 0.005).map(d => ({ id: d.id, omId: d.omId ?? null, client: d.client, sector: d.sector, command: d.command, numero: d.documentNumber, availableValue: d.availableValue })),
    base.baixas.map(b => ({ documentId: b.documentId, invoiceId: b.invoiceId, amount: b.amount })),
    base.invoices.map(i => ({ id: i.id, invoiceNumber: i.invoiceNumber, omId: i.omId ?? null, client: i.client, isCanceled: i.isCanceled })), omsMapa) : []), [base, omsMapa]);
  const mapaDasFaturas = (lista: FaturaAberta[]) => montarMapa(
    lista.map(f => ({ id: f.id, omId: f.omId ?? null, client: f.cliente, sector: f.setor, command: f.comando, numero: f.numero, tipo: f.tipo, vencimento: f.vencimento, saldo: f.saldo, contestada: f.contestada }) as FaturaMapa),
    // só as OM das faturas cobradas (o filtro 'vencidas' tira as OM que só têm crédito)
    creditosMapa, omsMapa, { hoje: h, ordem: 'nome', faturas: incluirAVencer ? 'abertas' : 'vencidas' });
  const REGRA_CREDITO = `Valor a pagar = soma das faturas ${incluirAVencer ? 'em aberto (vencidas e a vencer)' : 'vencidas'}. Crédito da OM (ALTCRED/GRU com saldo) não é abatido enquanto não for atribuído às faturas.`;
  const nomeArquivo = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  const docCobranca = (m: { comando: string; indicativo: string | null; faturas: FaturaAberta[]; cliente?: string; setor?: string; posicao?: string }) => {
    const contest = m.faturas.filter(f => f.contestada).length;
    const lista = (k: 'cliente' | 'comando') => [...new Set(m.faturas.map(f => f[k]))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return pdfCobrancaEnxuto(mapaDasFaturas(m.faturas), {
      titulo: 'Faturas em aberto',
      subtitulo: m.setor ? `Setor ${m.setor}` : m.cliente ? m.cliente : m.comando,
      linhas: [
        ...(m.setor ? [`Comandos devedores do setor (${lista('comando').length}): ${lista('comando').join('; ')}`, `OM devedoras: ${lista('cliente').length}`]
          : m.cliente ? [`Comando: ${m.comando}`] : [`OM devedoras do comando (${lista('cliente').length}): ${lista('cliente').join('; ')}`]),
        `${m.setor ? '' : `Para: ${m.indicativo || '(sem indicativo naval)'} · `}posição em ${br(m.posicao || h)} · ${m.faturas.length} fatura(s) ${incluirAVencer ? `em aberto (${m.faturas.filter(f => f.vencimento < h).length} vencida(s), ${m.faturas.filter(f => f.vencimento >= h).length} a vencer)` : 'vencida(s)'}${contest ? ` (${contest} em contestação)` : ''}`,
      ],
      nota: REGRA_CREDITO,
      rotuloTotal: m.setor ? 'VALOR A PAGAR PELO SETOR' : m.cliente ? 'VALOR A PAGAR PELA OM' : 'VALOR A PAGAR PELO COMANDO',
    });
  };
  const pdfCobranca = (m: { comando: string; indicativo: string | null; faturas: FaturaAberta[] }) =>
    docCobranca(m).save(`${arquivoComando(m.comando)}_${h}.pdf`);
  /** Nome do arquivo do comando: "cobranca_COMANDO_40030_DIM" (código + sigla do cadastro, ou o nome). */
  const arquivoComando = (texto: string) => {
    const c = comandoDe(texto);
    const cod = c?.codigo || texto.match(/^\d{4,5}/)?.[0] || '';
    const nome = c?.sigla || c?.nome || texto.replace(/^\d{4,5}\s*-\s*/, '');
    return `cobranca_COMANDO_${nomeArquivo(`${cod} ${nome}`.trim())}`;
  };

  /** Lote: um PDF por OM cliente (ou por comando), todos num .zip, para enviar cada um separadamente. */
  const [lotePor, setLotePor] = useState<'cliente' | 'comando' | 'setor'>('cliente');
  const [gerandoLote, setGerandoLote] = useState(false);
  const gerarLote = async () => {
    const lista = vencidasPorComando.flatMap(v => v.fs);
    if (!lista.length || !base) { notify.error('Nenhuma fatura no filtro.'); return; }
    setGerandoLote(true);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      const codigoOM = new Map((base.oms as { id: string; codigo?: string | null }[]).map(o => [o.id, o.codigo || '']));
      const grupos = new Map<string, { titulo: string; comando: string; cliente?: string; setor?: string; fs: FaturaAberta[] }>();
      lista.forEach(f => {
        const k = lotePor === 'setor' ? f.setor || 'Sem setor' : lotePor === 'comando' ? f.comando : f.omId || `${f.cliente}|${f.comando}`;
        const g = grupos.get(k) || { titulo: lotePor === 'setor' ? f.setor || 'Sem setor' : lotePor === 'comando' ? f.comando : `${(f.omId && codigoOM.get(f.omId)) || ''} ${f.cliente}`.trim(), comando: f.comando, cliente: lotePor === 'cliente' ? f.cliente : undefined, setor: lotePor === 'setor' ? f.setor || 'Sem setor' : undefined, fs: [] as FaturaAberta[] };
        g.fs.push(f); grupos.set(k, g);
      });
      const usados = new Set<string>();
      const indice: (string | number)[][] = [['Arquivo', lotePor === 'cliente' ? 'OM cliente' : lotePor === 'setor' ? 'Setor' : 'Comando', 'Comando(s)', 'UG', 'Indicativo', 'Faturas', 'Total (valor a pagar)']];
      [...grupos.values()].sort((x, y) => (ordemMsg === 'ug' ? ugDe(x.fs[0]).localeCompare(ugDe(y.fs[0]), 'pt-BR', { numeric: true }) : 0) || x.titulo.localeCompare(y.titulo, 'pt-BR')).forEach(g => {
        const indicativo = g.setor ? null : comandoDoTexto(g.comando, base.comandos).indicativo || null;
        const base0 = lotePor === 'setor' ? `cobranca_SETOR_${nomeArquivo(g.titulo)}` : lotePor === 'comando' ? arquivoComando(g.comando) : `cobranca_OM_${nomeArquivo(g.titulo)}`;
        let nome = `${base0}_${h}`, n = 2;
        while (usados.has(nome)) nome = `${base0}_${n++}_${h}`;
        usados.add(nome);
        zip.file(`${nome}.pdf`, docCobranca({ comando: g.comando, indicativo, faturas: g.fs, cliente: g.cliente, setor: g.setor }).output('arraybuffer'));
        const cmds = [...new Set(g.fs.map(f => f.comando))].sort().join('; ');
        indice.push([`${nome}.pdf`, g.setor || g.cliente || `${g.comando} — OM: ${[...new Set(g.fs.map(f => f.cliente))].sort().join('; ')}`, cmds, [...new Set(g.fs.map(ugDe).filter(Boolean))].sort().join(', '), indicativo || '', g.fs.length, Math.round(g.fs.reduce((s, f) => s + f.saldo, 0) * 100) / 100]);
      });
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(indice), 'Lote');
      zip.file(`indice_do_lote_${h}.xlsx`, XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
      const blob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `cobranca_lote${arquivoPublico(publico)}_por_${lotePor === 'cliente' ? 'om' : lotePor}_${h}.zip`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      notify.success(`${grupos.size} PDF(s) gerado(s) — um por ${lotePor === 'cliente' ? 'OM cliente' : lotePor}.`);
    } catch (e) { notify.fail('Não foi possível gerar o lote', e); } finally { setGerandoLote(false); }
  };

  return (
    <div className="space-y-5">
      <div className="flex justify-between items-start gap-3 flex-wrap">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Cobrança</h2>
          <p className="text-slate-500 text-sm">Faturas em aberto por exercício, setor, comando e tipo; mensagens de cobrança por comando. {atualizadoEm && <span className="text-slate-400">Atualizado em {atualizadoEm}.</span>}</p>
        </div>
        <div className="flex items-end gap-3">
          <SeletorPublico valor={publico} onChange={setPublico} />
          <Button size="sm" variant="ghost" onClick={carregar} isLoading={carregando}>{!carregando && <RefreshCw size={14} className="mr-1" />} Atualizar</Button>
        </div>
      </div>
      <div className="flex space-x-1 border-b border-slate-200">
        {([['quadro', 'Faturas em aberto'], ['mensagens', 'Mensagens de cobrança']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setAba(k)} className={`px-4 py-2.5 text-sm font-medium border-b-2 ${aba === k ? 'border-primary-600 text-primary-700 font-bold' : 'border-transparent text-slate-500'}`}>{l}</button>
        ))}
      </div>
      {!base && carregando && <p className="text-sm text-slate-500">Carregando...</p>}

      {base && aba === 'quadro' && (
        <div className="space-y-3">
          <div className="bg-white rounded-lg border border-slate-200 p-4 space-y-2" data-testid="filtros-cobranca">
            <div className="flex flex-wrap gap-x-6 gap-y-3 items-end">
              <fieldset><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Quem</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <MultiFiltro rotulo="Setores" opcoes={todosSetores} excluidos={exSetores} onChange={setExSetores} />
                  <MultiFiltro rotulo="Comando" opcoes={opComandos} excluidos={exComandos} onChange={setExComandos} largura="w-96" />
                  <MultiFiltro rotulo="Cliente (OM)" opcoes={opClientes} excluidos={exClientes} onChange={setExClientes} largura="w-96" />
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <button className="px-2 py-1 rounded-full border border-slate-300 hover:bg-slate-50" onClick={() => setExSetores(new Set(todosSetores.filter(s => !noGrupo(s))))} title={setoresMaterial.join(', ')}>Só {nomeGrupo}</button>
            <button className="px-2 py-1 rounded-full border border-slate-300 hover:bg-slate-50" onClick={() => setExSetores(new Set(todosSetores.filter(noGrupo)))}>Exceto {nomeGrupo}</button>
            <button className="px-2 py-1 rounded-full border border-slate-300 hover:bg-slate-50" onClick={() => setExSetores(new Set())}>Todos</button>
            {podeEditar && <button className="text-primary-700 underline" onClick={() => setEditarGrupo({ nome: nomeGrupo, setores: new Set(setoresMaterial) })}>definir grupo…</button>}
          </div></fieldset>
              <fieldset><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Situação</legend>
                <label className="text-sm flex items-center gap-2 pb-2"><input type="checkbox" className="h-4 w-4 accent-primary-600" checked={incluirContestadas} onChange={e => setIncluirContestadas(e.target.checked)} /> Incluir faturas em contestação</label></fieldset>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-sm" aria-live="polite">
              {(exSetores.size > 0 || exComandos.size > 0 || exClientes.size > 0 || incluirContestadas)
                ? <><span className="text-slate-600">Filtros ligados:</span>
                    {exSetores.size > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-800 border border-primary-200 px-2 py-0.5 text-xs">Setores: {exSetores.size} tirado(s)</span>}
                    {exComandos.size > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-800 border border-primary-200 px-2 py-0.5 text-xs">Comando: {exComandos.size} tirado(s)</span>}
                    {exClientes.size > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-800 border border-primary-200 px-2 py-0.5 text-xs">Cliente: {exClientes.size} tirado(s)</span>}
                    {incluirContestadas && <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-800 border border-primary-200 px-2 py-0.5 text-xs">com as contestadas</span>}
                    <button className="ml-auto text-primary-700 underline text-sm" onClick={() => { setExSetores(new Set()); setExComandos(new Set()); setExClientes(new Set()); setIncluirContestadas(false); }}>limpar filtros</button></>
                : <span className="text-slate-500">Nenhum filtro ligado: todos os setores, comandos e clientes, sem as faturas em contestação.</span>}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3" data-testid="visualizacao-cobranca">
            <label className="text-xs text-slate-600">Mostrar linhas por
              <select className={`${sel} block mt-1`} value={linhaPor} onChange={e => setLinhaPor(e.target.value as any)} aria-label="Linhas por">
                <option value="setor">Setor</option><option value="comando">Comando</option><option value="cliente">OM cliente</option>
              </select>
            </label>
            <div className="flex-1" />
            <Button variant="secondary" onClick={exportarExcel}><FileSpreadsheet size={16} className="mr-1" />Excel</Button>
            <Button variant="secondary" onClick={exportarPdf}><FileText size={16} className="mr-1" />PDF</Button>
          </div>
        </div>
      )}

      {base && aba === 'quadro' && <div className="space-y-4">{blocos.map(b => <TabelaPivo key={b.titulo} titulo={b.titulo} p={b.p} rotuloLinha={linhaPor === 'setor' ? 'Setor' : linhaPor === 'comando' ? 'Comando' : 'OM cliente'} />)}</div>}

      {base && aba === 'mensagens' && (
        <div className="space-y-3">
          {semIndicativo > 0 && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">{semIndicativo} comando(s) com faturas vencidas não têm indicativo naval: a mensagem sairia sem o destinatário. Digite o indicativo na coluna e clique em gravar (fica no cadastro do comando).</p>}
          {!cobrancas.length && <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-2">Nenhuma cobrança registrada ainda. Depois de enviar a mensagem, clique em <b>Enviada — registrar</b> para a data aparecer em "Última cobrança".</p>}
          <div className="bg-white rounded-lg border border-slate-200 p-4 space-y-3" aria-label="Filtros da cobrança">
            <div className="flex flex-wrap gap-x-6 gap-y-3 items-end">
              <fieldset><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Quem</legend>
                <div className="flex flex-wrap items-end gap-3"><MultiFiltro rotulo="Setores" opcoes={todosSetores} excluidos={exSetores} onChange={setExSetores} />
                  <MultiFiltro rotulo="Comando" opcoes={opComandos} excluidos={exComandos} onChange={setExComandos} largura="w-96" />
                  <MultiFiltro rotulo="Cliente (OM)" opcoes={opClientes} excluidos={exClientes} onChange={setExClientes} largura="w-96" /></div></fieldset>
              <fieldset><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Cobrança</legend>
                <div className="flex flex-wrap items-end gap-3"><label className="text-xs text-slate-600">Atraso
              <select className={`${sel} block mt-1`} value={faixaMsg} onChange={e => setFaixaMsg(e.target.value)} aria-label="Faixa de atraso">
                <option value="">Todas as faixas</option>
                {FAIXAS.filter(x => x.rotulo !== 'A vencer').map(x => <option key={x.rotulo} value={x.rotulo}>{x.rotulo}</option>)}
              </select>
            </label>
                  <label className="text-xs text-slate-600">Última cobrança
              <select className={`${sel} block mt-1`} value={ultimaMsg} onChange={e => setUltimaMsg(e.target.value as any)} aria-label="Última cobrança">
                <option value="">Qualquer</option><option value="nunca">Nunca cobrados</option>
                <option value="30">Há mais de 30 dias (ou nunca)</option><option value="60">Há mais de 60 dias (ou nunca)</option><option value="90">Há mais de 90 dias (ou nunca)</option>
              </select>
            </label></div></fieldset>
              <fieldset><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Ordenar</legend><label className="text-xs text-slate-600">Ordenar por
              <select className={`${sel} block mt-1`} value={ordemMsg} onChange={e => setOrdemMsg(e.target.value as any)} aria-label="Ordenar por">
                <option value="valor">Maior valor</option><option value="ug">UG</option><option value="comando">Comando (A–Z)</option><option value="antiga">Fatura mais antiga</option>
              </select>
            </label></fieldset>
              <fieldset><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Procurar</legend><label className="text-xs text-slate-600">Buscar
              <input className={`${sel} block mt-1 w-56`} placeholder="OM, fatura, comando, tipo" value={buscaMsg} onChange={e => setBuscaMsg(e.target.value)} aria-label="Buscar nas faturas vencidas" />
            </label></fieldset>
              <fieldset><legend className="text-[10px] uppercase font-semibold text-slate-400 mb-0.5">Situação</legend><label className="text-sm flex items-center gap-2 pb-2"><input type="checkbox" className="h-4 w-4 accent-primary-600" checked={incluirContestadas} onChange={e => setIncluirContestadas(e.target.checked)} /> Incluir faturas em contestação</label>
                <label className="text-sm flex items-center gap-2 pb-2" title="Por padrão só as vencidas entram na mensagem, no PDF e no lote. Marque para incluir também as faturas em aberto que ainda não venceram."><input type="checkbox" className="h-4 w-4 accent-primary-600" checked={incluirAVencer} onChange={e => setIncluirAVencer(e.target.checked)} /> Incluir faturas a vencer (em aberto)</label></fieldset>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-100">
              <span className="text-sm text-slate-600">{vencidasPorComando.length} comando(s) · {vencidasPorComando.reduce((s, v) => s + v.fs.length, 0)} fatura(s) · <b className="tabular-nums">{brl(vencidasPorComando.reduce((s, v) => s + v.total, 0))}</b></span>
              {filtrosMsgLigados && <button className="text-sm text-primary-700 underline" onClick={limparFiltrosMsg}>limpar filtros</button>}
              <div className="ml-auto flex items-end gap-3">
                <label className="text-xs text-slate-600">Um PDF por
                <select className={`${sel} block mt-1`} value={lotePor} onChange={e => setLotePor(e.target.value as any)} aria-label="Um PDF por">
                  <option value="cliente">OM cliente</option><option value="comando">Comando (do cadastro)</option><option value="setor">Setor (COMOPNAV, DGPM, DGMM…)</option>
                </select>
              </label>
                <Button variant="secondary" onClick={gerarLote} isLoading={gerandoLote} title="Gera um PDF (em árvore) para cada OM ou comando do filtro, todos num arquivo .zip, com um índice em Excel"><FileText size={16} className="mr-1" />PDFs em lote (.zip)</Button>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{['UG', 'Comando', 'Indicativo', incluirAVencer ? 'Faturas em aberto' : 'Faturas vencidas', 'Total', 'Mais antiga', 'Última cobrança', ''].map(x => <th key={x} className="px-3 py-2 text-left">{x}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {vencidasPorComando.map(v => {
                  const c = comandoDoTexto(v.comando, base.comandos);
                  return (
                    <tr key={v.comando}>
                      <td className="px-3 py-2 text-xs tabular-nums">{v.ug || '—'}</td>
                      <td className="px-3 py-2 max-w-[280px] truncate" title={v.comando}>{v.comando}</td>
                      <td className="px-3 py-2 text-xs">{c.indicativo || (podeEditar && comandoDe(v.comando) ? (
                        <span className="inline-flex items-center gap-1">
                          <input className="w-24 border border-amber-300 rounded px-1 py-0.5 text-xs" placeholder="ex.: DIMRJ" aria-label={`Indicativo naval de ${v.comando}`}
                            value={indicativos[v.comando] ?? ''} onChange={e => setIndicativos(x => ({ ...x, [v.comando]: e.target.value.toUpperCase() }))} />
                          <button type="button" className="text-primary-700 underline disabled:opacity-40" disabled={!(indicativos[v.comando] || '').trim()} onClick={() => gravarIndicativo(v.comando)}>gravar</button>
                        </span>) : <span className="text-amber-700">sem indicativo</span>)}</td>
                      <td className="px-3 py-2">{v.fs.length}</td>
                      <td className="px-3 py-2 tabular-nums font-semibold">{brl(v.total)}</td>
                      <td className="px-3 py-2 text-xs">{br(v.maisAntiga)}</td>
                      <td className="px-3 py-2 text-xs">{ultimaCobranca(v.comando) ? br(ultimaCobranca(v.comando)) : <span className="text-amber-700">nunca</span>}</td>
                      <td className="px-3 py-2 text-right"><button className="text-primary-700 underline text-xs" onClick={() => setMsg({ comando: v.comando, indicativo: c.indicativo, faturas: v.fs, posicao: h, prazo: somarDias(h, PRAZO_PADRAO_DIAS), texto: mensagemCobranca(c, v.fs, h, somarDias(h, PRAZO_PADRAO_DIAS)) })}><Mail size={12} className="inline mr-1" />gerar mensagem</button></td>
                    </tr>
                  );
                })}
                {!vencidasPorComando.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">{filtrosMsgLigados ? 'Nenhuma fatura no filtro.' : (incluirAVencer ? 'Nenhuma fatura em aberto.' : 'Nenhuma fatura vencida.')}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal isOpen={!!msg} onClose={() => setMsg(null)} title={`Mensagem de cobrança — ${msg?.comando ?? ''}`} maxWidth="max-w-3xl"
        footer={<div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => pdfCobranca(msg!)}><FileText size={14} className="mr-1" />PDF das faturas</Button>
          <Button variant="secondary" onClick={() => { navigator.clipboard?.writeText(msg!.texto); notify.success('Mensagem copiada.'); }}><Copy size={14} className="mr-1" />Copiar</Button>
          {podeEditar && <Button onClick={async () => {
            try {
              await registrarCobranca({ comando: msg!.comando, indicativo: msg!.indicativo, faturas: msg!.faturas.map(f => f.numero), valor: msg!.faturas.reduce((s, f) => s + f.saldo, 0), texto: msg!.texto, usuario: user?.name || user?.email || '' });
              notify.success('Cobrança registrada.'); setMsg(null); setCobrancas(await listarCobrancas());
            } catch (e) { notify.fail('Não foi possível registrar', e); }
          }}>Enviada — registrar</Button>}
        </div>}>
        <div className="flex flex-wrap items-end gap-4 mb-2">
          <label className="text-xs font-semibold text-slate-600">Dívidas em aberto até (posição do extrato)
            <input type="date" aria-label="Posição do extrato" className="mt-1 block border border-slate-300 rounded px-2 py-1 text-sm font-normal" value={msg?.posicao ?? ''}
              onChange={e => { const v = e.target.value; if (!v) return; setMsg(m => (m ? { ...m, posicao: v, texto: trocarDataNoTexto(m.texto, m.posicao, v, false) } : m)); }} /></label>
          <label className="text-xs font-semibold text-slate-600">Prazo para indicar os créditos
            <input type="date" aria-label="Prazo para indicar os créditos" className="mt-1 block border border-slate-300 rounded px-2 py-1 text-sm font-normal" value={msg?.prazo ?? ''}
              onChange={e => { const v = e.target.value; if (!v) return; setMsg(m => (m ? { ...m, prazo: v, texto: trocarDataNoTexto(m.texto, m.prazo, v, true) } : m)); }} /></label>
        </div>
        <p className="text-xs text-slate-500 mb-2">Mensagem no padrão da Base Naval. As duas datas acima atualizam o texto; o texto todo continua editável. As faturas vão no <b>PDF das faturas</b> (extrato em árvore, setor › comando › OM › faturas) para anexar à mensagem.</p>
        <textarea className="w-full h-80 font-mono text-xs border border-slate-300 rounded p-2" value={msg?.texto ?? ''} onChange={e => setMsg(m => (m ? { ...m, texto: e.target.value } : m))} aria-label="Texto da cobrança" />
      </Modal>
      <Modal isOpen={!!editarGrupo} onClose={() => setEditarGrupo(null)} title="Grupo de setores destacado">
        {editarGrupo && <div className="space-y-3 text-sm">
          <p className="text-slate-600">Defina quais setores formam o grupo usado nos atalhos "Só…" e "Exceto…" (antes era fixo: Setor do Material = DGMM).</p>
          <label className="block">Nome do grupo<input className={`${sel} w-full`} value={editarGrupo.nome} onChange={e => setEditarGrupo({ ...editarGrupo, nome: e.target.value })} aria-label="Nome do grupo" /></label>
          <div className="grid grid-cols-2 gap-1 max-h-60 overflow-y-auto border border-slate-200 rounded p-2">
            {[...new Set([...todosSetores, ...setoresMaterial])].sort().map(s => (
              <label key={s} className="flex items-center gap-2"><input type="checkbox" checked={editarGrupo.setores.has(s.toUpperCase())} onChange={e => { const n = new Set(editarGrupo.setores); e.target.checked ? n.add(s.toUpperCase()) : n.delete(s.toUpperCase()); setEditarGrupo({ ...editarGrupo, setores: n }); }} />{s}</label>
            ))}
          </div>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setEditarGrupo(null)}>Cancelar</Button><Button onClick={gravarGrupo}>Gravar</Button></div>
        </div>}
      </Modal>
    </div>
  );
};
