/**
 * "O que custo suportado da BNIC" (funções puras).
 *
 * O dinheiro é um só (conta 901.16) e a fatura é só o controle de quem pagou e quem deve. Por isso o quadro tem quatro blocos,
 * cada um com a sua pergunta, e o total "custo suportado" soma só os itens que o usuário deixa marcados (podem se sobrepor):
 *  Quadro por conta: o que entrou, o que foi repassado e o que foi empenhado (NE); o resultado mostra o que a BNIC cobriu do próprio caixa.
 *  Referências de controle (cota, inadimplência, consumo, estouro) são cálculos sobre as rubricas, não gasto real.
 */
import { ResumoConta } from './fontesRecurso';

const r2 = (n: number) => Math.round(n * 100) / 100;

export type IdItemBolso = 'cota' | 'inadimplencia' | 'consumo' | 'estouro' | 'funcionamento';
export const ITENS_BOLSO: { id: IdItemBolso; rotulo: string; explicacao: string }[] = [
  { id: 'cota', rotulo: 'Cota da BNIC no rateio da taxa', explicacao: 'Parte da BNIC em cada rubrica da taxa condominial (a BNIC não é cliente de si mesma: a parte dela fica com ela).' },
  { id: 'inadimplencia', rotulo: 'Inadimplência das OM', explicacao: 'Taxa condominial vencida e não paga: a despesa já foi empenhada e a base cobre até a OM pagar.' },
  { id: 'consumo', rotulo: 'Consumo da própria base', explicacao: 'Água, energia, telefonia e demais serviços medidos para a própria BNIC no período.' },
  { id: 'estouro', rotulo: 'Estouro de rubricas', explicacao: 'Empenhado acima do previsto na rubrica (nunca negativo): o que passou do orçado.' },
  { id: 'funcionamento', rotulo: 'Funcionamento sem recurso recebido', explicacao: 'Nas contas de funcionamento (PI com FC): empenhado e repassado acima do que entrou por ALTCRED.' },
];

export interface EntradaBolso {
  cotaBNIC: number; inadimplencia: number; consumoBase: number; estouro: number;
  /** contas de funcionamento (já filtradas pelo período) */
  contasFuncionamento: Pick<ResumoConta, 'chave' | 'entrou' | 'repassado' | 'empenhado'>[];
  caixa: { entrou: number; empenhado: number; repassado: number };
  aReceber: { total: number; vencido: number };
}

export interface ResultadoBolso {
  itens: { id: IdItemBolso; rotulo: string; explicacao: string; valor: number }[];
  funcionamento: { chave: string; entrou: number; gasto: number; semRecurso: number }[];
  caixa: { entrou: number; empenhado: number; repassado: number; resultado: number };
  aReceber: { total: number; vencido: number };
  /** soma dos itens marcados */
  totalBolso: number;
}

export function calcularBolso(e: EntradaBolso, marcados: Set<IdItemBolso> = new Set(ITENS_BOLSO.map(i => i.id))): ResultadoBolso {
  const funcionamento = e.contasFuncionamento.map(c => {
    const gasto = r2(c.empenhado + c.repassado);
    return { chave: c.chave, entrou: r2(c.entrou), gasto, semRecurso: r2(Math.max(0, gasto - c.entrou)) };
  }).sort((a, b) => b.semRecurso - a.semRecurso);
  const valores: Record<IdItemBolso, number> = {
    cota: r2(e.cotaBNIC), inadimplencia: r2(e.inadimplencia), consumo: r2(e.consumoBase), estouro: r2(e.estouro),
    funcionamento: r2(funcionamento.reduce((s, f) => s + f.semRecurso, 0)),
  };
  const itens = ITENS_BOLSO.map(i => ({ ...i, valor: valores[i.id] }));
  const resultado = r2(e.caixa.entrou - e.caixa.empenhado - e.caixa.repassado);
  return {
    itens, funcionamento,
    caixa: { entrou: r2(e.caixa.entrou), empenhado: r2(e.caixa.empenhado), repassado: r2(e.caixa.repassado), resultado },
    aReceber: { total: r2(e.aReceber.total), vencido: r2(e.aReceber.vencido) },
    totalBolso: r2(itens.filter(i => marcados.has(i.id)).reduce((s, i) => s + i.valor, 0)),
  };
}

/**
 * Caixa do 901.16 no período, a partir dos documentos (ALTCRED) de Créditos recebidos. GRU, pendência e não processada ficam de fora.
 * Dinheiro "de passagem" (entrou como OUTROS e saiu na mesma quantia como SAIDA) não é recurso da BNIC nem gasto dela:
 * sai das duas pontas para não inflar "entrou" e "repassado".
 */
export function caixa901(
  docs: { documentType: string; operation: string; totalValue: number; date: string; situacaoSiplad?: string | null; pendencia?: string | null; documentNumber?: string }[],
  periodo: { de: string; ate: string }, recebida: (situacao?: string | null) => boolean,
  /** números de ALTCRED cujo crédito entrou em OUTRA conta (existe movimento da conta com o mesmo número): o documento segue em Créditos recebidos como pagamento da OM, mas o crédito não é do 901.16 */
  emOutraConta: Set<string> = new Set(),
) {
  let faturas = 0, adiantamentos = 0, outros = 0, passagem = 0, repassado = 0;
  const saidas: number[] = [], outrosVals: number[] = [];
  for (const d of docs) {
    if (d.documentType === 'GRU' || d.pendencia?.trim() || !recebida(d.situacaoSiplad)) continue;
    if (d.documentNumber && emOutraConta.has(d.documentNumber)) continue;
    const mes = String(d.date || '').slice(0, 7);
    if (mes < periodo.de || mes > periodo.ate) continue;
    if (d.operation === 'SAIDA') saidas.push(d.totalValue);
    else if (d.operation === 'PAGAMENTO') faturas += d.totalValue;
    else if (d.operation === 'ADIANTAMENTO') adiantamentos += d.totalValue;
    else outrosVals.push(d.totalValue);
  }
  for (const v of outrosVals) {
    const i = saidas.findIndex(x => Math.abs(x - v) < 0.005);
    if (i >= 0) { saidas.splice(i, 1); passagem += v; } else outros += v;
  }
  repassado = saidas.reduce((a, b) => a + b, 0);
  return { faturas: r2(faturas), adiantamentos: r2(adiantamentos), outros: r2(outros), passagem: r2(passagem), entrou: r2(faturas + adiantamentos + outros), repassado: r2(repassado) };
}

/** Contas controladas à parte do 901.16 (funcionamento, rancho e sobras lícitas): total por tipo, para acompanhar entrou × gasto × saldo. */
export function totaisPorFamilia(contas: Pick<ResumoConta, 'familia' | 'entrou' | 'repassado' | 'empenhado'>[], familias: string[]) {
  return familias.map(f => {
    const cs = contas.filter(c => c.familia === f);
    const entrou = r2(cs.reduce((s, c) => s + c.entrou, 0)), gasto = r2(cs.reduce((s, c) => s + c.repassado + c.empenhado, 0));
    const empenhado = r2(cs.reduce((s, c) => s + c.empenhado, 0)), repassado = r2(cs.reduce((s, c) => s + c.repassado, 0));
    return { familia: f, contas: cs.length, entrou, empenhado, repassado, gasto, saldo: r2(entrou - gasto) };
  });
}

export type SituacaoConta = 'FECHADA' | 'SOBRA' | 'CREDITO_MENOR' | 'SEM_CREDITO';
export interface LinhaConta { chave: string; familia: string; entrou: number; repassado: number; empenhado: number; /** crédito registrado ainda não empenhado (nunca negativo) */ saldo: number; /** empenho acima do crédito registrado: a verificar (nunca é dívida) */ aVerificar: number; situacao: SituacaoConta }
/**
 * Crédito por conta. Empenho só existe contra crédito disponível, então crédito − empenhado nunca é negativo de verdade:
 * se aparece negativo, é crédito que chegou por outro meio (dotação inicial, NC) e ainda não foi importado.
 *  saldo de crédito = crédito recebido − repassado − empenhado
 *  SEM_CREDITO   conta com empenho e nenhum crédito registrado        → "a verificar"
 *  CREDITO_MENOR crédito registrado menor que o empenhado               → "a verificar"
 * Nada disso é "gasto do bolso da BNIC" nem saldo negativo: é crédito não registrado, a verificar (ex.: dotação inicial). O 901.16 entra como a primeira conta (o que as OM mandaram).
 * Repasse a outra UG não é gasto.
 */
export function quadroContas(
  c901: { entrou: number; repassado: number; empenhado: number },
  contas: { chave: string; familia: string; entrou: number; repassado: number; empenhado: number }[],
) {
  const linha = (chave: string, familia: string, entrou: number, repassado: number, empenhado: number): LinhaConta => {
    const bruto = r2(entrou - repassado - empenhado);
    const situacao: SituacaoConta = entrou <= 0.005 && empenhado > 0.005 ? 'SEM_CREDITO' : bruto < -0.005 ? 'CREDITO_MENOR' : bruto > 0.005 ? 'SOBRA' : 'FECHADA';
    return { chave, familia, entrou: r2(entrou), repassado: r2(repassado), empenhado: r2(empenhado), saldo: Math.max(0, bruto), aVerificar: Math.max(0, -bruto), situacao };
  };
  const todas = contas.filter(c => c.familia !== 'R90116' && (c.entrou > 0.005 || c.empenhado > 0.005 || c.repassado > 0.005))
    .map(c => linha(c.chave, c.familia, c.entrou, c.repassado, c.empenhado)).sort((a, b) => b.empenhado - a.empenhado);
  // "Outros PI": contas que o usuário ainda vai decidir (rancho, outro tipo ou fora do controle): ficam à parte, fora dos totais
  const totais = (ls: LinhaConta[]) => {
    const soma = (k: 'entrou' | 'repassado' | 'empenhado') => r2(ls.reduce((t, l) => t + l[k], 0));
    return {
      linhas: ls, entrou: soma('entrou'), repassado: soma('repassado'), empenhado: soma('empenhado'),
      /** crédito registrado e ainda não empenhado */
      saldoCredito: r2(ls.reduce((t, l) => t + l.saldo, 0)),
      /** empenho acima do crédito registrado (contas sem crédito + o que passou do registrado): a verificar */
      aVerificar: r2(ls.reduce((t, l) => t + l.aVerificar, 0)),
    };
  };
  return { ...totais([linha('901.16', 'R90116', c901.entrou, c901.repassado, c901.empenhado), ...todas.filter(l => l.familia !== 'OUTROS')]), aDecidir: totais(todas.filter(l => l.familia === 'OUTROS')) };
}
