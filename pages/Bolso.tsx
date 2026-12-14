import React, { useEffect, useMemo, useState } from 'react';
import { FileText, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Kpi, Secao, Vazio, brl, mesBR } from '../components/painel/comum';
import { useGastosBNIC } from '../components/gastos/useGastos';
import { listarFontes, listarMovimentos, MovGravado } from '../services/fontesRecursoService';
import { listarLivroCreditos } from '../services/creditosOmService';
import { listaAdiantamentos } from '../utils/adiantamentos';
import { ITENS_BOLSO, IdItemBolso, calcularBolso, caixaDosDocumentos, totaisPorFamilia } from '../utils/bolso';
import { ROTULO_FAMILIA, resumirContas } from '../utils/fontesRecurso';
import { saldoPorOm } from '../utils/creditosOm';
import { classificarSituacao } from '../utils/situacaoSiplad';
import { baixarRelatorio } from '../utils/pdfRelatorio';
import { hojeISO } from '../utils/datas';
import { notify } from '../utils/notify';

/** "Custo suportado pela BNIC": caixa do 901.16, o que é das OM, o que falta receber e o custo suportado pela base. */
export const Bolso: React.FC = () => {
  const hoje = hojeISO();
  const anoAtual = Number(hoje.slice(0, 4));
  const [ano, setAno] = useState(anoAtual);
  const [de, setDe] = useState(`${anoAtual}-01`);
  const [ate, setAte] = useState(hoje.slice(0, 7));
  const [versao, setVersao] = useState(0);
  const [marcados, setMarcados] = useState<Set<IdItemBolso>>(new Set(ITENS_BOLSO.map(i => i.id)));
  const [movs, setMovs] = useState<MovGravado[]>([]);
  const [creditos, setCreditos] = useState(0);
  const [avisoFontes, setAvisoFontes] = useState('');
  const periodo = useMemo(() => ({ de: de <= ate ? de : ate, ate: de <= ate ? ate : de }), [de, ate]);
  const { base, gastos, utilidades, inadimplenciaTC, carregando, erro } = useGastosBNIC(ano, periodo, versao);
  const mudarAno = (a: number) => { setAno(a); setDe(`${a}-01`); setAte(a === anoAtual ? hoje.slice(0, 7) : `${a}-12`); };

  useEffect(() => {
    let vivo = true;
    setAvisoFontes('');
    listarFontes().then(async f => { const fam = new Map(f.map(x => [x.chave, x.familia])); return (await listarMovimentos()).map(m => ({ ...m, familia: fam.get(m.fonteChave) ?? m.familia })); }).then(m => { if (vivo) setMovs(m); })
      .catch(e => { if (vivo) { setMovs([]); setAvisoFontes(e?.message || 'Não foi possível ler as outras fontes de recurso.'); } });
    listarLivroCreditos().then(l => { if (vivo) setCreditos(Array.from(saldoPorOm(l.movs).values()).reduce((s, v) => s + Math.max(0, v), 0)); }).catch(() => { if (vivo) setCreditos(0); });
    return () => { vivo = false; };
  }, [versao]);

  const r = useMemo(() => {
    const todasContas = resumirContas(movs.filter(m => { const mes = (m.data || '').slice(0, 7); return mes >= periodo.de && mes <= periodo.ate; }));
    const contas = todasContas.filter(c => c.familia === 'FUNCIONAMENTO');
    const porTipo = totaisPorFamilia(todasContas, ['FUNCIONAMENTO', 'MANUTENCAO', 'RANCHO', 'SOBRAS', 'OUTROS']);
    const recebida = (s?: string | null) => !s || classificarSituacao(s).codigo === 'PROCESSADA';
    const docs = base?.docs ?? [];
    const cx = caixaDosDocumentos(docs as any, periodo, recebida);
    const empenhado = gastos.totais.empenhado;
    const adiant = listaAdiantamentos(docs.filter(d => !d.pendencia?.trim()) as any, base?.baixas as any ?? [], base?.invoices as any ?? [], base?.devolucoes as any ?? []).reduce((s, l) => s + Math.max(0, l.saldo), 0);
    const abertas = (base?.invoices ?? []).filter(i => !i.isCanceled && (i.saldoAPagar ?? 0) > 0.005);
    const vencido = abertas.filter(i => i.dueDate && i.dueDate < hoje && !i.contestada).reduce((s, i) => s + (i.saldoAPagar ?? 0), 0);
    return { porTipo, ...calcularBolso({
      cotaBNIC: gastos.totais.cotaBNIC, inadimplencia: gastos.totais.inadimplencia + inadimplenciaTC,
      consumoBase: utilidades.reduce((s, u) => s + u.valor, 0), estouro: gastos.totais.estouro,
      contasFuncionamento: contas, caixa: { entrou: cx.entrou, empenhado, repassado: cx.repassado },
      adiantamentos: adiant, creditosAcerto: creditos, aReceber: { total: abertas.reduce((s, i) => s + (i.saldoAPagar ?? 0), 0), vencido },
    }, marcados) };
  }, [movs, periodo, base, gastos, utilidades, inadimplenciaTC, creditos, marcados, hoje]);

  const alternar = (id: IdItemBolso) => setMarcados(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const rotuloPeriodo = periodo.de === periodo.ate ? mesBR(periodo.de) : `${mesBR(periodo.de)} a ${mesBR(periodo.ate)}`;
  const anos = [anoAtual + 1, anoAtual, anoAtual - 1, anoAtual - 2];

  const pdf = () => {
    try {
      baixarRelatorio({
        titulo: 'Custo suportado pela BNIC', arquivo: `bolso_bnic_${periodo.de}_${periodo.ate}.pdf`, orientacao: 'p',
        linhas: [`Período: ${rotuloPeriodo}`, `Exercício da taxa: ${ano}`],
        cartoes: [['Custo suportado (itens selecionados)', brl(r.totalBolso)], ['Resultado de caixa 901.16', brl(r.caixa.resultado)], ['Devido às OM', brl(r.devido.total)], ['A receber', brl(r.aReceber.total)]],
        tabelas: [
          { titulo: 'Composição do custo suportado', head: ['Item', 'Computado', 'Valor'], body: r.itens.map(i => [i.rotulo, marcados.has(i.id) ? 'Sim' : 'Não', brl(i.valor)]), total: ['Total do custo suportado', '', brl(r.totalBolso)], direita: [2] },
          { titulo: 'Caixa da conta 901.16 no período', head: ['Linha', 'Valor'], body: [['Entrou (ALTCRED processadas)', brl(r.caixa.entrou)], ['Empenhado (NE)', brl(r.caixa.empenhado)], ['Repassado a outras UG', brl(r.caixa.repassado)]], total: ['Resultado de caixa', brl(r.caixa.resultado)], direita: [1] },
          { titulo: 'Devido às OM e a receber', head: ['Linha', 'Valor'], body: [['Adiantamentos com saldo', brl(r.devido.adiantamentos)], ['Créditos de acerto das OM', brl(r.devido.creditosAcerto)], ['Faturas em aberto', brl(r.aReceber.total)], ['  das quais vencidas', brl(r.aReceber.vencido)]], total: ['Caixa livre (resultado − devido às OM)', brl(r.caixaLivre)], direita: [1] },
          { titulo: 'Contas controladas fora do 901.16', head: ['Tipo', 'Contas', 'Entrou', 'Gasto', 'Saldo'], body: r.porTipo.map(t => [ROTULO_FAMILIA[t.familia as keyof typeof ROTULO_FAMILIA], String(t.contas), brl(t.entrou), brl(t.gasto), brl(t.saldo)]), direita: [1, 2, 3, 4] },
          ...(r.funcionamento.length ? [{ titulo: 'Funcionamento por conta (PI com FC)', head: ['Conta', 'Entrou', 'Gasto', 'Sem recurso'], body: r.funcionamento.map(f => [f.chave, brl(f.entrou), brl(f.gasto), brl(f.semRecurso)]), direita: [1, 2, 3] }] : []),
        ],
        rodape: 'Os itens do custo podem se sobrepor; selecione apenas o que deve compor o total.',
      });
    } catch (e: any) { notify.error(e?.message || 'Não foi possível gerar o PDF.'); }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Custo suportado pela BNIC</h2>
          <p className="text-slate-500 text-sm max-w-3xl">O dinheiro é um só (conta 901.16); a fatura é o controle de quem pagou e quem deve. Aqui ficam separados o caixa, o que é das OM, o que falta receber e o custo efetivamente suportado pela base.</p>
        </div>
        <div className="flex items-end gap-2 flex-wrap text-sm">
          <label className="flex flex-col text-xs text-slate-500">Exercício
            <select aria-label="Exercício" className="border rounded-lg px-2 py-1.5 text-sm text-slate-800" value={ano} onChange={e => mudarAno(Number(e.target.value))}>{anos.map(a => <option key={a} value={a}>{a}</option>)}</select></label>
          <label className="flex flex-col text-xs text-slate-500">De
            <input aria-label="De" type="month" className="border rounded-lg px-2 py-1.5 text-sm text-slate-800" value={de} onChange={e => e.target.value && setDe(e.target.value)} /></label>
          <label className="flex flex-col text-xs text-slate-500">Até
            <input aria-label="Até" type="month" className="border rounded-lg px-2 py-1.5 text-sm text-slate-800" value={ate} onChange={e => e.target.value && setAte(e.target.value)} /></label>
          <Button variant="secondary" onClick={() => setVersao(v => v + 1)}><RefreshCw size={14} /> Atualizar</Button>
          <Button onClick={pdf}><FileText size={14} /> PDF</Button>
        </div>
      </div>

      {erro && <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-lg p-3">{erro}</div>}
      {avisoFontes && <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm rounded-lg p-3">{avisoFontes} O funcionamento sem recurso fica zerado até lá.</div>}
      {carregando && <Vazio>Carregando…</Vazio>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi rotulo="Custo suportado (itens selecionados)" valor={brl(r.totalBolso)} detalhe={rotuloPeriodo} cor="#dc2626" destaque />
        <Kpi rotulo="Resultado de caixa 901.16" valor={brl(r.caixa.resultado)} detalhe="entrou − NE − repasses" cor="#0369a1" alerta={r.caixa.resultado < 0} />
        <Kpi rotulo="Devido às OM" valor={brl(r.devido.total)} detalhe="adiantamentos e créditos" cor="#7c3aed" />
        <Kpi rotulo="A receber" valor={brl(r.aReceber.total)} detalhe={`vencido ${brl(r.aReceber.vencido)}`} cor="#d97706" />
      </div>

      <Secao titulo="Composição do custo suportado" subtitulo="Selecione o que deve compor o total; alguns itens podem se sobrepor." id="itens-bolso">
        <table className="w-full text-sm"><tbody>
          {r.itens.map(i => (
            <tr key={i.id} className="border-t border-slate-100">
              <td className="py-2 pr-2 w-8"><input type="checkbox" aria-label={`Computar ${i.rotulo}`} checked={marcados.has(i.id)} onChange={() => alternar(i.id)} /></td>
              <td className="py-2"><div className="font-medium text-slate-800">{i.rotulo}</div><div className="text-xs text-slate-500">{i.explicacao}</div></td>
              <td className="py-2 text-right tabular-nums font-semibold whitespace-nowrap">{brl(i.valor)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-300"><td /><td className="py-2 font-bold">Total do custo suportado</td><td data-testid="total-bolso" className="py-2 text-right font-bold tabular-nums whitespace-nowrap">{brl(r.totalBolso)}</td></tr>
        </tbody></table>
      </Secao>

      <Secao titulo="Contas controladas fora do 901.16" subtitulo="Funcionamento, rancho e sobras lícitas: entrou por ALTCRED × gasto (NE e repasses) no período. Ainda não compõem o custo suportado." id="tipos-bolso">
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-slate-500 text-left"><th>Tipo</th><th className="text-right">Contas</th><th className="text-right">Entrou</th><th className="text-right">Gasto</th><th className="text-right">Saldo</th></tr></thead>
          <tbody>{r.porTipo.map(t => (
            <tr key={t.familia} className="border-t border-slate-100"><td className="py-1.5 font-medium">{ROTULO_FAMILIA[t.familia as keyof typeof ROTULO_FAMILIA]}</td><td className="text-right">{t.contas}</td><td className="text-right tabular-nums">{brl(t.entrou)}</td><td className="text-right tabular-nums">{brl(t.gasto)}</td><td className={`text-right tabular-nums font-semibold ${t.saldo < 0 ? 'text-red-700' : ''}`}>{brl(t.saldo)}</td></tr>
          ))}</tbody>
        </table>
      </Secao>

      <div className="grid lg:grid-cols-2 gap-4">
        <Secao titulo="Caixa da conta 901.16" subtitulo="Só ALTCRED processadas; GRU não é entrada." id="caixa-bolso">
          <table className="w-full text-sm"><tbody>
            <tr><td className="py-1">Entrou</td><td className="text-right tabular-nums">{brl(r.caixa.entrou)}</td></tr>
            <tr><td className="py-1">Empenhado (NE)</td><td className="text-right tabular-nums">− {brl(r.caixa.empenhado)}</td></tr>
            <tr><td className="py-1">Repassado a outras UG</td><td className="text-right tabular-nums">− {brl(r.caixa.repassado)}</td></tr>
            <tr className="border-t font-bold"><td className="py-1">Resultado</td><td data-testid="resultado-caixa" className="text-right tabular-nums">{brl(r.caixa.resultado)}</td></tr>
            <tr><td className="py-1">Devido às OM</td><td className="text-right tabular-nums">− {brl(r.devido.total)}</td></tr>
            <tr className="border-t font-bold"><td className="py-1">Caixa livre</td><td data-testid="caixa-livre" className="text-right tabular-nums">{brl(r.caixaLivre)}</td></tr>
          </tbody></table>
        </Secao>
        <Secao titulo="Funcionamento por conta (PI com FC)" subtitulo="Entrou por ALTCRED × gasto (NE e repasses) no período." id="func-bolso">
          {!r.funcionamento.length ? <Vazio>Nenhuma conta de funcionamento com movimento no período. Importe em Gastos da BNIC › Outras fontes de recurso.</Vazio> : (
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-slate-500 text-left"><th>Conta</th><th className="text-right">Entrou</th><th className="text-right">Gasto</th><th className="text-right">Sem recurso</th></tr></thead>
              <tbody>{r.funcionamento.map(f => (
                <tr key={f.chave} className="border-t border-slate-100"><td className="py-1 font-mono text-xs">{f.chave}</td><td className="text-right tabular-nums">{brl(f.entrou)}</td><td className="text-right tabular-nums">{brl(f.gasto)}</td><td className="text-right tabular-nums font-semibold">{brl(f.semRecurso)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Secao>
      </div>
    </div>
  );
};
export default Bolso;
