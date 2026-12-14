import React, { useEffect, useMemo, useState } from 'react';
import { FileText, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Kpi, Secao, Vazio, brl, mesBR } from '../components/painel/comum';
import { useGastosBNIC } from '../components/gastos/useGastos';
import { listarFontes, listarMovimentos, MovGravado } from '../services/fontesRecursoService';
import { ITENS_BOLSO, IdItemBolso, calcularBolso, caixaDosDocumentos, fluxoBNIC, totaisPorFamilia } from '../utils/bolso';
import { ROTULO_FAMILIA, resumirContas } from '../utils/fontesRecurso';
import { classificarSituacao } from '../utils/situacaoSiplad';
import { baixarRelatorio } from '../utils/pdfRelatorio';
import { hojeISO } from '../utils/datas';
import { notify } from '../utils/notify';

/** "Custo suportado pela BNIC": o fluxo (recebeu × gastou) por origem do recurso e o custo suportado pela base. */
export const Bolso: React.FC = () => {
  const hoje = hojeISO();
  const anoAtual = Number(hoje.slice(0, 4));
  const [ano, setAno] = useState(anoAtual);
  const [de, setDe] = useState(`${anoAtual}-01`);
  const [ate, setAte] = useState(hoje.slice(0, 7));
  const [versao, setVersao] = useState(0);
  const [marcados, setMarcados] = useState<Set<IdItemBolso>>(new Set(ITENS_BOLSO.map(i => i.id)));
  const [movs, setMovs] = useState<MovGravado[]>([]);
  const [avisoFontes, setAvisoFontes] = useState('');
  const periodo = useMemo(() => ({ de: de <= ate ? de : ate, ate: de <= ate ? ate : de }), [de, ate]);
  const { base, gastos, utilidades, inadimplenciaTC, carregando, erro } = useGastosBNIC(ano, periodo, versao);
  const mudarAno = (a: number) => { setAno(a); setDe(`${a}-01`); setAte(a === anoAtual ? hoje.slice(0, 7) : `${a}-12`); };

  useEffect(() => {
    let vivo = true;
    setAvisoFontes('');
    listarFontes().then(async f => { const fam = new Map(f.map(x => [x.chave, x.familia])); return (await listarMovimentos()).map(m => ({ ...m, familia: fam.get(m.fonteChave) ?? m.familia })); }).then(m => { if (vivo) setMovs(m); })
      .catch(e => { if (vivo) { setMovs([]); setAvisoFontes(e?.message || 'Não foi possível ler as outras fontes de recurso.'); } });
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
    const abertas = (base?.invoices ?? []).filter(i => !i.isCanceled && (i.saldoAPagar ?? 0) > 0.005);
    const vencido = abertas.filter(i => i.dueDate && i.dueDate < hoje && !i.contestada).reduce((s, i) => s + (i.saldoAPagar ?? 0), 0);
    const fluxo = fluxoBNIC({ entrou: cx.entrou, empenhado, repassado: cx.repassado }, porTipo, f => ROTULO_FAMILIA[f as keyof typeof ROTULO_FAMILIA] ?? f);
    return { porTipo, fluxo, ...calcularBolso({
      cotaBNIC: gastos.totais.cotaBNIC, inadimplencia: gastos.totais.inadimplencia + inadimplenciaTC,
      consumoBase: utilidades.reduce((s, u) => s + u.valor, 0), estouro: gastos.totais.estouro,
      contasFuncionamento: contas, caixa: { entrou: cx.entrou, empenhado, repassado: cx.repassado },
      aReceber: { total: abertas.reduce((s, i) => s + (i.saldoAPagar ?? 0), 0), vencido },
    }, marcados) };
  }, [movs, periodo, base, gastos, utilidades, inadimplenciaTC, marcados, hoje]);

  const alternar = (id: IdItemBolso) => setMarcados(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const rotuloPeriodo = periodo.de === periodo.ate ? mesBR(periodo.de) : `${mesBR(periodo.de)} a ${mesBR(periodo.ate)}`;
  const anos = [anoAtual + 1, anoAtual, anoAtual - 1, anoAtual - 2];

  const pdf = () => {
    try {
      baixarRelatorio({
        titulo: 'Custo suportado pela BNIC', arquivo: `bolso_bnic_${periodo.de}_${periodo.ate}.pdf`, orientacao: 'p',
        linhas: [`Período: ${rotuloPeriodo}`, `Exercício da taxa: ${ano}`],
        cartoes: [['Recebeu', brl(r.fluxo.total.recebeu)], ['Gastou', brl(r.fluxo.total.gastou)], ['Saldo', brl(r.fluxo.total.saldo)], ['Custo suportado (itens selecionados)', brl(r.totalBolso)]],
        tabelas: [
          { titulo: 'Composição do custo suportado', head: ['Item', 'Computado', 'Valor'], body: r.itens.map(i => [i.rotulo, marcados.has(i.id) ? 'Sim' : 'Não', brl(i.valor)]), total: ['Total do custo suportado', '', brl(r.totalBolso)], direita: [2] },
          { titulo: 'Fluxo da BNIC: recebeu × gastou', head: ['Origem', 'Recebeu', 'Empenhado (NE)', 'Repassado', 'Saldo'], body: r.fluxo.linhas.map(l => [l.origem, brl(l.recebeu), brl(l.empenhado), brl(l.repassado), brl(l.saldo)]), total: ['Total', brl(r.fluxo.total.recebeu), brl(r.fluxo.total.empenhado), brl(r.fluxo.total.repassado), brl(r.fluxo.total.saldo)], direita: [1, 2, 3, 4] },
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
          <p className="text-slate-500 text-sm max-w-3xl">O fluxo da BNIC: quanto recebeu e quanto gastou, por origem do recurso. O controle de quem pagou cada fatura e dos adiantamentos de cada OM fica em Créditos recebidos.</p>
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
        <Kpi rotulo="Recebeu" valor={brl(r.fluxo.total.recebeu)} detalhe={`ALTCRED de entrada · ${rotuloPeriodo}`} cor="#16a34a" />
        <Kpi rotulo="Gastou" valor={brl(r.fluxo.total.gastou)} detalhe="empenhado (NE) + repasses a outras UG" cor="#dc2626" />
        <Kpi rotulo="Saldo" valor={brl(r.fluxo.total.saldo)} detalhe="recebeu − gastou" cor="#0369a1" alerta={r.fluxo.total.saldo < 0} destaque />
        <Kpi rotulo="Custo suportado (itens selecionados)" valor={brl(r.totalBolso)} detalhe="composição abaixo" cor="#7c3aed" />
      </div>

      <Secao titulo="Fluxo da BNIC: recebeu × gastou" subtitulo="Por origem do recurso. Recebeu = ALTCRED de entrada processadas (GRU não entra); gastou = empenhado (NE) + repasses a outras UG." id="fluxo-bolso">
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-xs text-slate-500 text-left"><th>Origem</th><th className="text-right">Recebeu</th><th className="text-right">Empenhado (NE)</th><th className="text-right">Repassado</th><th className="text-right">Gastou</th><th className="text-right">Saldo</th></tr></thead>
          <tbody>
            {r.fluxo.linhas.map(l => (
              <tr key={l.origem} className="border-t border-slate-100"><td className="py-1.5 font-medium">{l.origem}</td><td className="text-right tabular-nums">{brl(l.recebeu)}</td><td className="text-right tabular-nums">{brl(l.empenhado)}</td><td className="text-right tabular-nums">{brl(l.repassado)}</td><td className="text-right tabular-nums">{brl(l.gastou)}</td><td className={`text-right tabular-nums font-semibold ${l.saldo < 0 ? 'text-red-700' : ''}`}>{brl(l.saldo)}</td></tr>
            ))}
            <tr className="border-t-2 border-slate-300 font-bold"><td className="py-1.5">Total</td><td className="text-right tabular-nums">{brl(r.fluxo.total.recebeu)}</td><td className="text-right tabular-nums">{brl(r.fluxo.total.empenhado)}</td><td className="text-right tabular-nums">{brl(r.fluxo.total.repassado)}</td><td data-testid="total-gastou" className="text-right tabular-nums">{brl(r.fluxo.total.gastou)}</td><td data-testid="total-saldo" className="text-right tabular-nums">{brl(r.fluxo.total.saldo)}</td></tr>
          </tbody>
        </table></div>
      </Secao>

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

      <div className="grid gap-4">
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
