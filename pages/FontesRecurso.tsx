import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileSpreadsheet, FileText, Trash2 } from 'lucide-react';
// @ts-ignore - pacote xlsx sem tipos completos no build
import * as XLSX from 'xlsx';
import { Button } from '../components/ui/Button';
import { Kpi, Secao, Vazio, br, brl, mesBR } from '../components/painel/comum';
import { useAuth } from '../context/AuthContext';
import { podeEditarDados } from '../types';
import { FonteRecurso, MovGravado, excluirMovimento, gravarMovimentos, listarFontes, listarMovimentos, numerosEmCreditos, salvarFonte } from '../services/fontesRecursoService';
import { itensDoPdf, lerSolicitacoesDetalhado } from '../utils/altcredSiplad';
import { classificarSituacao } from '../utils/situacaoSiplad';
import { FamiliaFonte, MovFonte, ROTULO_FAMILIA, chaveMov, movimentosDasAltcred, movimentosDasNE, resumirContas, separarDuplicadas } from '../utils/fontesRecurso';
import { notify } from '../utils/notify';

const lerArquivo = (f: File) => new Promise<ArrayBuffer>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result as ArrayBuffer);
  r.onerror = () => rej(new Error(`Não foi possível ler ${f.name}.`));
  r.readAsArrayBuffer(f);
});
const ROTULO_NAT = { ENTRADA: 'Entrada (ALTCRED)', SAIDA: 'Repasse (ALTCRED)', EMPENHO: 'Empenho (NE)' } as const;
const COR_FAMILIA: Record<FamiliaFonte, string> = { R90116: 'bg-sky-100 text-sky-800', FUNCIONAMENTO: 'bg-emerald-100 text-emerald-800', MANUTENCAO: 'bg-teal-100 text-teal-800', RANCHO: 'bg-rose-100 text-rose-800', SOBRAS: 'bg-violet-100 text-violet-800', OUTROS: 'bg-amber-100 text-amber-800' };

interface Previa { origem: 'SIPLAD' | 'NE'; movs: MovFonte[]; avisos: string[] }

/** Contas de recurso da BNIC que não são o 901.16: funcionamento e outros PI, uma conta por PI, com o que entrou, o que foi repassado e o que foi empenhado. */
export const FontesRecurso: React.FC = () => {
  const { user } = useAuth();
  const podeEditar = podeEditarDados(user?.role);
  const [fontes, setFontes] = useState<FonteRecurso[]>([]);
  const [movs, setMovs] = useState<MovGravado[]>([]);
  const [numeros, setNumeros] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [lendo, setLendo] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [aberta, setAberta] = useState<string | null>(null);
  const [ano, setAno] = useState('todos');
  const [filtroFamilia, setFiltroFamilia] = useState<'todas' | FamiliaFonte>('todas');
  const pdfRef = useRef<HTMLInputElement>(null), xlsRef = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro('');
    try { const [f, m, n] = await Promise.all([listarFontes(), listarMovimentos(), numerosEmCreditos().catch(() => new Set<string>())]); setFontes(f); setMovs(m); setNumeros(n); }
    catch (e: any) { setErro(e.message || String(e)); }
    finally { setCarregando(false); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const familiaDe = useMemo(() => new Map(fontes.map(f => [f.chave, f.familia])), [fontes]);
  const anos = useMemo(() => [...new Set(movs.map(m => (m.data || '').slice(0, 4)).filter(Boolean))].sort().reverse(), [movs]);
  const foraDeControle = useMemo(() => new Set(fontes.filter(f => !f.ativo).map(f => f.chave)), [fontes]);
  const [verFora, setVerFora] = useState(false);
  const doAno = useMemo(() => movs.filter(m => (ano === 'todos' || (m.data || '').startsWith(ano)) && !foraDeControle.has(m.fonteChave)).map(m => ({ ...m, familia: familiaDe.get(m.fonteChave) ?? m.familia })), [movs, ano, familiaDe, foraDeControle]);
  const { duplicadas } = useMemo(() => separarDuplicadas(doAno, numeros), [doAno, numeros]);
  const ehDuplicada = useMemo(() => new Set(duplicadas.map(d => d.id)), [duplicadas]);
  const contas = useMemo(() => resumirContas(doAno).filter(c => filtroFamilia === 'todas' || c.familia === filtroFamilia), [doAno, filtroFamilia]);
  const total = useMemo(() => contas.reduce((a, c) => ({ entrou: a.entrou + c.entrou, repassado: a.repassado + c.repassado, empenhado: a.empenhado + c.empenhado }), { entrou: 0, repassado: 0, empenhado: 0 }), [contas]);

  const lerPdf = async (files: FileList | null) => {
    if (!files?.length) return;
    setLendo(true); setPrevia(null);
    try {
      const vistas = new Map<string, any>();
      let continuacoes = 0;
      for (const f of Array.from(files)) {
        const l = lerSolicitacoesDetalhado(await itensDoPdf(await lerArquivo(f)));
        continuacoes += l.continuacoes.length;
        [...l.lidas, ...l.descartadas].forEach(s => vistas.set(s.numero, s));
      }
      const r = movimentosDasAltcred([...vistas.values()], t => classificarSituacao(t).codigo === 'PROCESSADA');
      const avisos = [
        `${r.resumo.total} solicitações lidas: ${r.resumo.r90116} do 901.16 (seguem em Créditos recebidos), ${r.resumo.internos} remanejamentos internos, ${r.resumo.fora} que não são da BNIC, ${r.resumo.naoProcessadas} ainda não processadas e ${r.resumo.semCelulas} sem células.`,
        ...(continuacoes ? [`${continuacoes} página(s) de continuação: confira os totais no SIPLAD.`] : []),
      ];
      setPrevia({ origem: 'SIPLAD', movs: r.movs, avisos });
    } catch (e: any) { notify.error(e.message || 'Não foi possível ler o PDF.'); }
    finally { setLendo(false); if (pdfRef.current) pdfRef.current.value = ''; }
  };

  const lerExcel = async (files: FileList | null) => {
    if (!files?.length) return;
    setLendo(true); setPrevia(null);
    try {
      const abas: unknown[][][] = [];
      for (const f of Array.from(files)) {
        const wb = XLSX.read(await lerArquivo(f), { type: 'array' });
        wb.SheetNames.forEach((n: string) => abas.push(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })));
      }
      const r = movimentosDasNE(abas);
      setPrevia({ origem: 'NE', movs: r.movs, avisos: [`${r.resumo.lidas} NE lidas (cada uma uma vez): ${r.resumo.r90116} do 901.16 (já no Fluxo de caixa, ${brl(r.resumo.valor901)}) e ${r.movs.length} das outras contas.`] });
    } catch (e: any) { notify.error(e.message || 'Não foi possível ler a planilha.'); }
    finally { setLendo(false); if (xlsRef.current) xlsRef.current.value = ''; }
  };

  const gravados = useMemo(() => new Set(movs.map(chaveMov)), [movs]);
  // contas fora do controle (não são da BNIC) não são oferecidas na prévia nem gravadas
  const previaMovs = useMemo(() => (previa?.movs || []).filter(m => !foraDeControle.has(m.fonteChave)), [previa, foraDeControle]);
  const ignoradosDaPrevia = (previa?.movs.length || 0) - previaMovs.length;
  const duplicadasDaPrevia = useMemo(() => separarDuplicadas(previaMovs, numeros).duplicadas, [previa, numeros]);
  const novosDaPrevia = useMemo(() => previaMovs.filter(m => !gravados.has(chaveMov(m))), [previaMovs, gravados]);
  const gravar = async () => {
    if (!previa) return;
    setGravando(true);
    try {
      const r = await gravarMovimentos(previaMovs, user?.name || user?.email || '');
      notify.success(`${r.novos} movimento(s) gravado(s)${r.jaExistiam ? `, ${r.jaExistiam} já existiam` : ''}${r.contasNovas ? `; ${r.contasNovas} conta(s) nova(s)` : ''}${r.foraDoControle ? `; ${r.foraDoControle} de conta(s) fora do controle (ignorados)` : ''}.`);
      setPrevia(null); await carregar();
    } catch (e: any) { notify.error(e.message || 'Não foi possível gravar.'); }
    finally { setGravando(false); }
  };

  const porContaPrevia = useMemo(() => {
    const m = new Map<string, { chave: string; familia: FamiliaFonte; entradas: number; repasses: number; empenhos: number; novos: number; todos: number }>();
    previaMovs.forEach(x => {
      const c = m.get(x.fonteChave) ?? { chave: x.fonteChave, familia: x.familia, entradas: 0, repasses: 0, empenhos: 0, novos: 0, todos: 0 };
      if (x.natureza === 'ENTRADA') c.entradas += x.valor; else if (x.natureza === 'SAIDA') c.repasses += x.valor; else c.empenhos += x.valor;
      c.todos++; if (!gravados.has(chaveMov(x))) c.novos++;
      m.set(x.fonteChave, c);
    });
    return [...m.values()].sort((a, b) => b.entradas + b.empenhos - (a.entradas + a.empenhos));
  }, [previaMovs, gravados]);

  const salvarDescricao = async (f: FonteRecurso, texto: string) => {
    if ((f.descricao || '') === texto.trim()) return;
    try { await salvarFonte({ chave: f.chave, descricao: texto }); setFontes(fs => fs.map(x => x.chave === f.chave ? { ...x, descricao: texto.trim() || null } : x)); }
    catch (e: any) { notify.error(e.message || 'Não foi possível salvar.'); }
  };

  const alternarControle = async (chave: string, ativo: boolean) => {
    const f = fontes.find(x => x.chave === chave); if (!f) return;
    try { await salvarFonte({ chave, descricao: f.descricao, ativo }); setFontes(fs => fs.map(x => x.chave === chave ? { ...x, ativo } : x)); notify.success(ativo ? `${chave} voltou ao controle.` : `${chave} saiu do controle (não é da BNIC).`); }
    catch (e: any) { notify.error(e.message || 'Não foi possível salvar.'); }
  };

  const mudarFamilia = async (f: FonteRecurso, familia: FamiliaFonte) => {
    try { await salvarFonte({ chave: f.chave, descricao: f.descricao, familia }); setFontes(fs => fs.map(x => x.chave === f.chave ? { ...x, familia } : x)); }
    catch (e: any) { notify.error(e.message || 'Não foi possível salvar.'); }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-800">Outras fontes de recurso</h2>
        <p className="text-slate-500 text-sm max-w-3xl">Funcionamento e outros PI, uma conta por PI, separadas do 901.16 (que continua em Créditos recebidos e no Fluxo de caixa). É da BNIC só o que tem UGR e UGE 40015: crédito = entrada, débito = repasse. A GRU não entra. Empenho (NE) e repasse são lançamentos diferentes e não se somam à mesma despesa.</p>
      </div>

      {erro && <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-lg p-3">{erro}</div>}
      {duplicadas.length > 0 && (
        <div role="alert" data-testid="alerta-duplicadas" className="bg-amber-50 border border-amber-300 text-amber-900 text-sm rounded-lg p-3">
          <p className="font-semibold">{duplicadas.length} ALTCRED ({brl(duplicadas.reduce((a, d) => a + d.valor, 0))}) também estão em Créditos recebidos, como pagamento de fatura das OM.</p>
          <ul className="mt-1 text-xs space-y-0.5">{duplicadas.map(d => <li key={d.id}><span className="font-mono">{d.numero}</span> · {d.fonteChave} · {ROTULO_NAT[d.natureza]} · {brl(d.valor)}</li>)}</ul>
          <p className="text-xs mt-1">São dois controles do mesmo crédito: lá é o pagamento da OM; aqui é o crédito que entrou na conta e foi usado. Contam aqui, na conta em que entraram, e não no 901.16.</p>
        </div>
      )}

      {podeEditar && (
        <Secao titulo="Importar" subtitulo="Só entra o que ainda não está gravado; repetir o arquivo não duplica." id="importar-fontes">
          <div className="flex flex-wrap gap-2">
            <input ref={pdfRef} type="file" accept="application/pdf" multiple className="hidden" onChange={e => lerPdf(e.target.files)} />
            <input ref={xlsRef} type="file" accept=".xlsx,.xls" multiple className="hidden" onChange={e => lerExcel(e.target.files)} />
            <Button variant="secondary" disabled={lendo} onClick={() => pdfRef.current?.click()}><FileText size={16} className="mr-1.5" />PDF do SIPLAD (ALTCRED)</Button>
            <Button variant="secondary" disabled={lendo} onClick={() => xlsRef.current?.click()}><FileSpreadsheet size={16} className="mr-1.5" />Excel do Tesouro Gerencial (NE)</Button>
            {lendo && <span className="text-sm text-slate-500 self-center">Lendo o arquivo…</span>}
          </div>
          {previa && (
            <div className="mt-4 space-y-3" data-testid="previa-fontes">
              {previa.avisos.map((a, i) => <p key={i} className="text-sm text-slate-600">{a}</p>)}
              {ignoradosDaPrevia > 0 && <p className="text-sm text-slate-600" data-testid="aviso-previa-fora">{ignoradosDaPrevia} movimento(s) de contas fora do controle (não são da BNIC) foram ignorados.</p>}
              {duplicadasDaPrevia.length > 0 && <p className="text-sm text-amber-800" data-testid="aviso-previa-duplicadas">{duplicadasDaPrevia.length} ALTCRED deste arquivo já estão em Créditos recebidos ({duplicadasDaPrevia.map(d => d.numero).join(', ')}): serão gravadas como crédito da conta e continuam em Créditos recebidos como pagamento da OM.</p>}
              {!porContaPrevia.length ? <Vazio>Nada para importar deste arquivo.</Vazio> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1.5 pr-3">Conta</th><th className="pr-3">Tipo</th><th className="pr-3 text-right">Entradas</th><th className="pr-3 text-right">Repasses</th><th className="pr-3 text-right">Empenhos</th><th className="pr-3 text-right">Novos / lidos</th></tr></thead>
                    <tbody>{porContaPrevia.map(c => (
                      <tr key={c.chave} className="border-b border-slate-100">
                        <td className="py-1.5 pr-3 font-mono">{c.chave}</td>
                        <td className="pr-3"><span className={`text-xs px-1.5 py-0.5 rounded ${COR_FAMILIA[c.familia]}`}>{ROTULO_FAMILIA[c.familia]}</span></td>
                        <td className="pr-3 text-right tabular-nums">{c.entradas ? brl(c.entradas) : '—'}</td>
                        <td className="pr-3 text-right tabular-nums">{c.repasses ? brl(c.repasses) : '—'}</td>
                        <td className="pr-3 text-right tabular-nums">{c.empenhos ? brl(c.empenhos) : '—'}</td>
                        <td className="pr-3 text-right tabular-nums">{c.novos} / {c.todos}</td>
                      </tr>))}</tbody>
                  </table>
                </div>
              )}
              <div className="flex gap-2">
                <Button disabled={gravando || !novosDaPrevia.length} onClick={gravar}>{gravando ? 'Gravando…' : `Gravar ${novosDaPrevia.length} movimento(s) novo(s)`}</Button>
                <Button variant="secondary" onClick={() => setPrevia(null)}>Descartar</Button>
              </div>
            </div>
          )}
        </Secao>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi rotulo="Entrou" valor={brl(total.entrou)} />
        <Kpi rotulo="Repassado (ALTCRED de saída)" valor={brl(total.repassado)} />
        <Kpi rotulo="Empenhado (NE)" valor={brl(total.empenhado)} />
        <Kpi rotulo="Saldo (entrou − repassado − empenhado)" valor={brl(total.entrou - total.repassado - total.empenhado)} />
      </div>

      <Secao titulo="Contas" subtitulo="Dê um nome a cada conta quando descobrir o que é; o nome do Tesouro Gerencial já vem preenchido quando houve importação de NE." id="contas-fontes"
        acoes={<div className="flex gap-2 text-sm">
          <select aria-label="Ano" className="border rounded px-2 py-1" value={ano} onChange={e => setAno(e.target.value)}><option value="todos">Todos os anos</option>{anos.map(a => <option key={a} value={a}>{a}</option>)}</select>
          <select aria-label="Tipo de conta" className="border rounded px-2 py-1" value={filtroFamilia} onChange={e => setFiltroFamilia(e.target.value as any)}><option value="todas">Todos os tipos</option><option value="FUNCIONAMENTO">Funcionamento</option><option value="MANUTENCAO">Manutenção (MN)</option><option value="RANCHO">Rancho</option><option value="SOBRAS">Sobras lícitas</option><option value="OUTROS">Outros PI</option></select>
        </div>}>
        {carregando ? <Vazio>Carregando…</Vazio> : !contas.length ? <Vazio>Nenhum movimento ainda. Importe o PDF do SIPLAD e a planilha de NE do Tesouro Gerencial.</Vazio> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1.5 w-6"></th><th className="pr-3">Conta</th><th className="pr-3">Nome</th><th className="pr-3 text-right">Entrou</th><th className="pr-3 text-right">Repassado</th><th className="pr-3 text-right">Empenhado</th><th className="pr-3 text-right">Saldo</th></tr></thead>
              <tbody>{contas.map(c => {
                const f = fontes.find(x => x.chave === c.chave);
                const abertaAgora = aberta === c.chave;
                return (
                  <React.Fragment key={c.chave}>
                    <tr className="border-b border-slate-100 align-top">
                      <td className="py-1.5"><button type="button" aria-label={abertaAgora ? 'Fechar detalhes' : 'Abrir detalhes'} onClick={() => setAberta(abertaAgora ? null : c.chave)}>{abertaAgora ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button></td>
                      <td className="pr-3 font-mono whitespace-nowrap">{c.chave}<div>{f && podeEditar && c.familia !== 'R90116'
                        ? <select aria-label={`Tipo da conta ${c.chave}`} className={`text-[11px] px-1 py-0.5 rounded border-0 ${COR_FAMILIA[c.familia]}`} value={c.familia} onChange={e => mudarFamilia(f, e.target.value as FamiliaFonte)}>{(['FUNCIONAMENTO', 'MANUTENCAO', 'RANCHO', 'SOBRAS', 'OUTROS'] as FamiliaFonte[]).map(x => <option key={x} value={x}>{ROTULO_FAMILIA[x]}</option>)}</select>
                        : <span className={`text-[11px] px-1.5 py-0.5 rounded ${COR_FAMILIA[c.familia]}`}>{ROTULO_FAMILIA[c.familia]}</span>}</div></td>
                      <td className="pr-3 min-w-[14rem]">{f && podeEditar
                        ? <input aria-label={`Nome da conta ${c.chave}`} className="w-full border rounded px-2 py-1 text-sm" defaultValue={f.descricao || ''} placeholder="O que é este PI?" onBlur={e => salvarDescricao(f, e.target.value)} />
                        : <span className="text-slate-600">{f?.descricao || '—'}</span>}</td>
                      <td className="pr-3 text-right tabular-nums">{brl(c.entrou)}</td>
                      <td className="pr-3 text-right tabular-nums">{brl(c.repassado)}</td>
                      <td className="pr-3 text-right tabular-nums">{brl(c.empenhado)}</td>
                      <td className={`pr-3 text-right tabular-nums font-semibold ${c.saldo < 0 ? 'text-red-700' : ''}`}>{brl(c.saldo)}</td>
                    </tr>
                    {abertaAgora && (
                      <tr><td></td><td colSpan={6} className="pb-3">
                        {podeEditar && <button type="button" className="text-xs text-amber-800 underline mb-2" onClick={() => alternarControle(c.chave, false)}>Tirar do controle (não é da BNIC)</button>}
                        <p className="text-xs font-semibold text-slate-500 mt-1 mb-1">Por mês</p>
                        <table className="text-xs mb-3"><thead><tr className="text-slate-500"><th className="pr-4 text-left">Mês</th><th className="pr-4 text-right">Entrou</th><th className="pr-4 text-right">Saiu</th></tr></thead>
                          <tbody>{Object.entries(c.porMes).sort(([a], [b]) => a.localeCompare(b)).map(([mes, v]) => <tr key={mes}><td className="pr-4">{mesBR(mes)}</td><td className="pr-4 text-right tabular-nums">{v.entrou ? brl(v.entrou) : '—'}</td><td className="pr-4 text-right tabular-nums">{v.saiu ? brl(v.saiu) : '—'}</td></tr>)}</tbody></table>
                        <p className="text-xs font-semibold text-slate-500 mb-1">Movimentos</p>
                        <ul className="text-xs divide-y divide-slate-100 max-h-72 overflow-y-auto border rounded">
                          {doAno.filter(m => m.fonteChave === c.chave).sort((a, b) => String(b.data).localeCompare(String(a.data))).map(m => (
                            <li key={m.id} className="px-2 py-1.5 flex flex-wrap gap-x-3 gap-y-0.5 items-center">
                              <span className="tabular-nums">{br(m.data)}</span><span className="font-mono">{m.numero}</span><span>{ROTULO_NAT[m.natureza]}</span>
                              <span className="tabular-nums font-semibold">{brl(m.valor)}</span>
                              {ehDuplicada.has(m.id) && <span className="text-amber-800 bg-amber-100 rounded px-1.5" title="Mesma ALTCRED em Créditos recebidos (pagamento da OM)">Também em Créditos recebidos</span>}
                              <span className="text-slate-500 truncate max-w-[22rem]">{m.favorecido || (m.ugContraparte ? `UG ${m.ugContraparte}` : '')}{m.observacao ? ` — ${m.observacao}` : ''}</span>
                              {podeEditar && <button type="button" className="ml-auto text-red-600" aria-label={`Excluir ${m.numero}`} onClick={async () => { try { await excluirMovimento(m.id); await carregar(); } catch (e: any) { notify.error(e.message); } }}><Trash2 size={14} /></button>}
                            </li>))}
                        </ul>
                      </td></tr>
                    )}
                  </React.Fragment>);
              })}</tbody>
            </table>
          </div>
        )}
      </Secao>

      {foraDeControle.size > 0 && (
        <Secao titulo={`Contas fora do controle (${foraDeControle.size})`} subtitulo="Programas de terceiros que a UG da BNIC só executa (empenha). Não entram em nenhuma soma nem na importação." id="fora-controle">
          <button type="button" className="text-xs underline text-slate-600" onClick={() => setVerFora(v => !v)}>{verFora ? 'Ocultar' : 'Mostrar'} contas</button>
          {verFora && <ul className="mt-2 text-sm divide-y divide-slate-100">{fontes.filter(f => !f.ativo).map(f => (
            <li key={f.chave} className="py-1 flex items-center gap-3"><span className="font-mono text-xs">{f.chave}</span><span className="text-slate-500 truncate">{f.descricao}</span>
              {podeEditar && <button type="button" className="ml-auto text-xs underline" aria-label={`Voltar ao controle ${f.chave}`} onClick={() => alternarControle(f.chave, true)}>Voltar ao controle</button>}</li>))}</ul>}
        </Secao>
      )}
    </div>
  );
};

export default FontesRecurso;
