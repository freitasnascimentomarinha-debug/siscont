import React, { useEffect, useMemo, useState } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Kpi, Secao, brl, mesBR } from '../components/painel/comum';
import type { ResultadoGastos } from '../utils/gastosBNIC';
import { listarFontes, listarMovimentos, MovGravado, numerosEmCreditos } from '../services/fontesRecursoService';
import { caixa901, quadroContas } from '../utils/bolso';
import { ROTULO_FAMILIA, resumirContas, separarDuplicadas } from '../utils/fontesRecurso';
import { classificarSituacao } from '../utils/situacaoSiplad';
import { baixarRelatorio } from '../utils/pdfRelatorio';
import { notify } from '../utils/notify';

const ROTULO_SITUACAO: Record<string, string> = { FECHADA: 'Fechada', SOBRA: 'Crédito a empenhar', CREDITO_MENOR: 'A verificar: crédito registrado menor que o empenhado', SEM_CREDITO: 'A verificar: sem crédito registrado' };
const ROTULO_SITUACAO_TIPO = (familia: string) => (familia === 'R90116' ? '(recursos das OM)' : `(${ROTULO_FAMILIA[familia as keyof typeof ROTULO_FAMILIA] ?? familia})`);
type Quadro = { linhas: { chave: string; familia: string; entrou: number; repassado: number; empenhado: number; saldo: number; aVerificar: number; situacao: string }[]; entrou: number; repassado: number; empenhado: number; saldoCredito: number; aVerificar: number };
const TabelaContas: React.FC<{ q: Quadro; descr: Map<string, string>; testes?: boolean }> = ({ q, descr, testes }) => (
  <div className="overflow-x-auto"><table className="w-full text-sm">
    <thead><tr className="text-xs text-slate-500 text-left"><th>Conta</th><th className="text-right">Crédito recebido</th><th className="text-right">Repassado</th><th className="text-right">Empenhado (NE)</th><th className="text-right">Saldo de crédito</th><th className="text-right">A verificar</th><th className="pl-3">Situação</th></tr></thead>
    <tbody>
      {q.linhas.map(l => (
        <tr key={l.chave} className="border-t border-slate-100 align-top">
          <td className="py-1.5"><span className="font-mono text-xs font-semibold">{l.chave}</span> <span className="text-xs text-slate-500">{l.familia === 'R90116' ? 'recursos das OM' : (ROTULO_FAMILIA[l.familia as keyof typeof ROTULO_FAMILIA] ?? l.familia)}</span>
            {descr.get(l.chave) && <div className="text-[11px] text-slate-400 max-w-[18rem] truncate">{descr.get(l.chave)}</div>}</td>
          <td className="text-right tabular-nums">{brl(l.entrou)}</td><td className="text-right tabular-nums">{brl(l.repassado)}</td><td className="text-right tabular-nums">{brl(l.empenhado)}</td>
          <td className="text-right tabular-nums font-semibold">{brl(l.saldo)}</td>
          <td className={`text-right tabular-nums ${l.aVerificar ? 'font-semibold text-amber-700' : 'text-slate-400'}`}>{l.aVerificar ? brl(l.aVerificar) : '-'}</td>
          <td className={`pl-3 text-xs ${l.situacao === 'SEM_CREDITO' || l.situacao === 'CREDITO_MENOR' ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>{ROTULO_SITUACAO[l.situacao]}</td>
        </tr>
      ))}
      <tr className="border-t-2 border-slate-300 font-bold"><td className="py-1.5">Total</td><td className="text-right tabular-nums">{brl(q.entrou)}</td><td className="text-right tabular-nums">{brl(q.repassado)}</td><td data-testid={testes ? 'total-gastou' : undefined} className="text-right tabular-nums">{brl(q.empenhado)}</td><td className="text-right tabular-nums">{brl(q.saldoCredito)}</td><td data-testid={testes ? 'total-a-verificar' : undefined} className="text-right tabular-nums text-amber-700">{brl(q.aVerificar)}</td><td></td></tr>
    </tbody>
  </table></div>
);

/** Crédito por conta (PI) da BNIC: crédito recebido × empenhado × saldo de cada conta. Vive dentro de Gastos da BNIC e usa o exercício, o período e os dados dela. */
export interface DadosCredito { ano: number; periodo: { de: string; ate: string }; versao: number; base: any; gastos: ResultadoGastos }
export const Bolso: React.FC<{ dados: DadosCredito }> = ({ dados }) => {
  const { ano, periodo, versao, base, gastos } = dados;
  const [movs, setMovs] = useState<MovGravado[]>([]);
  const [descr, setDescr] = useState<Map<string, string>>(new Map());
  const [numeros, setNumeros] = useState<Set<string>>(new Set());
  const [avisoFontes, setAvisoFontes] = useState('');

  useEffect(() => {
    let vivo = true;
    setAvisoFontes('');
    listarFontes().then(async f => { if (vivo) setDescr(new Map(f.filter(x => x.descricao).map(x => [x.chave, x.descricao as string]))); const fam = new Map(f.map(x => [x.chave, x.familia])); const fora = new Set(f.filter(x => !x.ativo).map(x => x.chave)); return (await listarMovimentos()).filter(m => !fora.has(m.fonteChave)).map(m => ({ ...m, familia: fam.get(m.fonteChave) ?? m.familia })); }).then(m => { if (vivo) setMovs(m); })
      .catch(e => { if (vivo) { setMovs([]); setAvisoFontes(e?.message || 'Não foi possível ler as outras fontes de recurso.'); } });
    numerosEmCreditos().then(n => { if (vivo) setNumeros(n); }).catch(() => { if (vivo) setNumeros(new Set()); });
    return () => { vivo = false; };
  }, [versao]);
  const { duplicadas } = useMemo(() => separarDuplicadas(movs, numeros), [movs, numeros]);
  const emOutraConta = useMemo(() => new Set(duplicadas.map(d => d.numero)), [duplicadas]);

  const r = useMemo(() => {
    const todasContas = resumirContas(movs.filter(m => { const mes = (m.data || '').slice(0, 7); return mes >= periodo.de && mes <= periodo.ate; }));
    const recebida = (s?: string | null) => !s || classificarSituacao(s).codigo === 'PROCESSADA';
    const cx = caixa901((base?.docs ?? []) as any, periodo, recebida, emOutraConta);
    const quadro = quadroContas({ entrou: cx.entrou, repassado: cx.repassado, empenhado: gastos.totais.empenhado }, todasContas);
    return { quadro, cx };
  }, [movs, emOutraConta, periodo, base, gastos]);

  const rotuloPeriodo = periodo.de === periodo.ate ? mesBR(periodo.de) : `${mesBR(periodo.de)} a ${mesBR(periodo.ate)}`;

  const pdf = () => {
    try {
      baixarRelatorio({
        titulo: 'Custos da BNIC', arquivo: `bolso_bnic_${periodo.de}_${periodo.ate}.pdf`, orientacao: 'p',
        linhas: [`Período: ${rotuloPeriodo}`, `Exercício da taxa: ${ano}`],
        cartoes: [['Crédito recebido', brl(r.quadro.entrou)], ['Empenhado (NE)', brl(r.quadro.empenhado)], ['Saldo de crédito', brl(r.quadro.saldoCredito)], ['A verificar', brl(r.quadro.aVerificar)]],
        tabelas: [
          { titulo: 'Crédito por conta', head: ['Conta', 'Crédito recebido', 'Repassado', 'Empenhado (NE)', 'Saldo de crédito', 'A verificar'], body: r.quadro.linhas.map(l => [`${l.chave} ${ROTULO_SITUACAO_TIPO(l.familia)}`, brl(l.entrou), brl(l.repassado), brl(l.empenhado), brl(l.saldo), l.aVerificar ? brl(l.aVerificar) : '-']), total: ['Total', brl(r.quadro.entrou), brl(r.quadro.repassado), brl(r.quadro.empenhado), brl(r.quadro.saldoCredito), brl(r.quadro.aVerificar)], direita: [1, 2, 3, 4, 5] },
          ...(r.quadro.aDecidir.linhas.length ? [{ titulo: 'Contas a decidir (fora dos totais)', head: ['Conta', 'Crédito recebido', 'Repassado', 'Empenhado (NE)', 'Saldo de crédito', 'A verificar'], body: r.quadro.aDecidir.linhas.map(l => [`${l.chave} ${ROTULO_SITUACAO_TIPO(l.familia)}`, brl(l.entrou), brl(l.repassado), brl(l.empenhado), brl(l.saldo), l.aVerificar ? brl(l.aVerificar) : '-']), total: ['Total', brl(r.quadro.aDecidir.entrou), brl(r.quadro.aDecidir.repassado), brl(r.quadro.aDecidir.empenhado), brl(r.quadro.aDecidir.saldoCredito), brl(r.quadro.aDecidir.aVerificar)], direita: [1, 2, 3, 4, 5] }] : []),
        ],
        rodape: '"A verificar" não é gasto da BNIC nem saldo negativo: é empenho cujo crédito chegou por outro meio (dotação inicial, NC) e ainda não foi importado.',
      });
    } catch (e: any) { notify.error(e?.message || 'Não foi possível gerar o PDF.'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <p className="text-slate-500 text-sm max-w-3xl">Crédito recebido, empenhado e saldo de crédito de cada conta da BNIC. O controle de quem pagou cada fatura e dos adiantamentos de cada OM fica em Créditos recebidos.</p>
        <Button variant="secondary" onClick={pdf}><FileText size={14} /> PDF do crédito por conta</Button>
      </div>

      {avisoFontes && <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm rounded-lg p-3">{avisoFontes} O funcionamento sem recurso fica zerado até lá.</div>}
      {duplicadas.length > 0 && (
        <div role="alert" data-testid="alerta-duplicadas-bolso" className="bg-amber-50 border border-amber-300 text-amber-900 text-sm rounded-lg p-3">
          <p className="font-semibold">{duplicadas.length} ALTCRED ({brl(duplicadas.reduce((a, d) => a + d.valor, 0))}) pagaram fatura das OM e entraram como crédito de outra conta: contadas na conta em que entraram, e não no 901.16.</p>
          <p className="text-xs mt-0.5">{duplicadas.map(d => `${d.numero} (${d.fonteChave})`).join(', ')}.</p>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi rotulo="Crédito recebido" valor={brl(r.quadro.entrou)} detalhe="OM no 901.16 + ALTCRED das contas" cor="#16a34a" />
        <Kpi rotulo="Empenhado (NE)" valor={brl(r.quadro.empenhado)} detalhe="o que a BNIC empenhou no período" cor="#dc2626" />
        <Kpi rotulo="Saldo de crédito" valor={brl(r.quadro.saldoCredito)} detalhe="crédito registrado ainda não empenhado" cor="#0369a1" destaque />
        <Kpi rotulo="A verificar" valor={brl(r.quadro.aVerificar)} detalhe="empenho acima do crédito registrado: não é gasto da BNIC" cor="#b45309" alerta={r.quadro.aVerificar > 0} />
      </div>

      <Secao titulo="Crédito por conta" subtitulo="Empenho só existe contra crédito disponível. Se o empenhado passa do crédito registrado, o crédito veio por outro meio (dotação inicial, NC) e fica “a verificar”: não é saldo negativo nem gasto do caixa da BNIC. No 901.16, o crédito é o que as OM de fato mandaram." id="fluxo-bolso">
        <TabelaContas q={r.quadro} descr={descr} testes />
        <p className="text-xs text-slate-500 mt-2">Do 901.16, as OM mandaram {brl(r.cx.faturas)} em faturas pagas, {brl(r.cx.adiantamentos)} em adiantamentos e {brl(r.cx.outros)} em outros serviços.{r.cx.passagem > 0 ? ` ${brl(r.cx.passagem)} entraram e saíram na mesma quantia (de passagem) e ficam fora das somas.` : ''}</p>
      </Secao>

      {r.quadro.aDecidir.linhas.length > 0 && (
        <Secao titulo={`Contas a decidir (${r.quadro.aDecidir.linhas.length})`} subtitulo="Contas “Outros PI” que ainda faltam classificar (Rancho, outro tipo ou fora do controle). Ficam fora dos totais acima e do PDF principal." id="a-decidir">
          <TabelaContas q={r.quadro.aDecidir} descr={descr} />
        </Secao>
      )}
    </div>
  );
};
export default Bolso;
