/**
 * Fontes de recurso da BNIC (funções puras).
 *
 * O PI separa as contas (o mesmo PTRES e a mesma fonte aparecem com PI diferentes):
 *  - 901.16        PI que começa com R.901.16 — recursos das OM (já controlados em Créditos recebidos e no Fluxo de caixa)
 *  - FUNCIONAMENTO PI com ".FC." (B.4D0.FC..., G.424.FC..., G.471.FC...) — uma conta por PI
 *  - OUTROS        qualquer outro PI — uma conta por PI, com nome dado pelo usuário
 *
 * Só é da BNIC o que envolve a UGR e a UGE 40015 (decisão do usuário):
 *  - ENTRADA       célula de crédito (CDC) da BNIC e débito em outra UG
 *  - SAIDA         célula de débito (CDD) da BNIC e crédito em outra UG
 *  - INTERNO       débito e crédito da BNIC (remanejamento, troca de ND): líquido zero
 *  - FORA          nenhuma célula da BNIC
 *  - INDEFINIDO    sem células lidas (não dá para afirmar)
 */
export type FamiliaFonte = 'R90116' | 'FUNCIONAMENTO' | 'MANUTENCAO' | 'RANCHO' | 'SOBRAS' | 'OUTROS';
export type NaturezaAltcred = 'ENTRADA' | 'SAIDA' | 'INTERNO' | 'FORA' | 'INDEFINIDO';

export const UG_BNIC = '40015';
export const ROTULO_FAMILIA: Record<FamiliaFonte, string> = { R90116: '901.16 (recursos das OM)', FUNCIONAMENTO: 'Funcionamento', MANUTENCAO: 'Manutenção (MN)', RANCHO: 'Rancho', SOBRAS: 'Sobras lícitas', OUTROS: 'Outros PI' };
export const ROTULO_NATUREZA: Record<NaturezaAltcred, string> = {
  ENTRADA: 'Entrada', SAIDA: 'Saída (repasse)', INTERNO: 'Remanejamento interno', FORA: 'Não é da BNIC', INDEFINIDO: 'Sem células',
};

interface Celula { tipo: 'DEBITO' | 'CREDITO'; pi?: string; ugr?: string; uge?: string; valor: number; ptres?: string; fr?: string; nd?: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
/** "40015 - BNIC" → "40015". */
export const codigoUG = (t?: string | null) => String(t ?? '').match(/\b\d{5}\b/)?.[0] ?? null;
export const celulaDaBNIC = (c: { ugr?: string; uge?: string }) => codigoUG(c.ugr) === UG_BNIC && codigoUG(c.uge) === UG_BNIC;

/** PI sem pontos, em maiúsculas: "G.424.FC.N.0.1.B4" e "G424FCN01B4" são o mesmo. */
export const piCompacto = (pi?: string | null) => String(pi ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function familiaDoPi(pi?: string | null): FamiliaFonte {
  const c = piCompacto(pi);
  if (c.startsWith('R90116')) return 'R90116';
  // o código do PI tem 11 posições: [A][BBB][CC]...; "FC" fica nas posições 5-6 (índices 4 e 5)
  if (c.slice(4, 6) === 'FC') return 'FUNCIONAMENTO';
  // "MN" nas posições 5-6: funcionamento e manutenção, mantido à parte do FC até o usuário decidir juntar
  if (c.slice(4, 6) === 'MN') return 'MANUTENCAO';
  // rancho: B.441.01 ("alimentação de militares em rancho"); sobras lícitas: Z.4C3.SL* ("sobras lícitas do município")
  if (c.startsWith('B44101')) return 'RANCHO';
  if (c.startsWith('Z4C3') && c.slice(4, 6) === 'SL') return 'SOBRAS';
  return 'OUTROS';
}

/** Chave da conta: as três primeiras partes do PI (R.901.16, B.4D0.FC, B.441.01, Y.167.MT). */
export function chaveFonte(pi?: string | null): string {
  const partes = String(pi ?? '').toUpperCase().split('.');
  if (partes.length >= 3) return partes.slice(0, 3).join('.');
  const c = piCompacto(pi);
  return c.length >= 6 ? `${c[0]}.${c.slice(1, 4)}.${c.slice(4, 6)}` : c;
}

export interface ClassificacaoAltcred {
  natureza: NaturezaAltcred;
  /** PI e conta de onde o dinheiro entrou (entrada), saiu (saída) ou foi remanejado */
  pi: string | null; chave: string | null; familia: FamiliaFonte | null;
  valor: number;
  /** quando é entrada: PTRES, fonte e ND da célula de crédito */
  ptres: string | null; fr: string | null; nd: string | null;
  /** a outra ponta: UG que mandou (entrada) ou recebeu (saída) */
  ugContraparte: string | null;
}

const vazia = (natureza: NaturezaAltcred): ClassificacaoAltcred => ({ natureza, pi: null, chave: null, familia: null, valor: 0, ptres: null, fr: null, nd: null, ugContraparte: null });

export function classificarAltcred(celulas: Celula[] | null | undefined): ClassificacaoAltcred {
  const cs = celulas || [];
  if (!cs.length) return vazia('INDEFINIDO');
  const deb = cs.filter(c => c.tipo === 'DEBITO'), cred = cs.filter(c => c.tipo === 'CREDITO');
  const debBNIC = deb.filter(celulaDaBNIC), credBNIC = cred.filter(celulaDaBNIC);
  const monta = (natureza: NaturezaAltcred, base: Celula[], contra: Celula[]): ClassificacaoAltcred => {
    const c0 = base[0];
    return {
      natureza, pi: c0.pi || null, chave: chaveFonte(c0.pi), familia: familiaDoPi(c0.pi), valor: r2(base.reduce((s, c) => s + (Number(c.valor) || 0), 0)),
      ptres: c0.ptres || null, fr: c0.fr || null, nd: c0.nd || null,
      ugContraparte: codigoUG(contra[0]?.ugr) ?? codigoUG(contra[0]?.uge) ?? null,
    };
  };
  if (credBNIC.length && debBNIC.length) return monta('INTERNO', credBNIC, debBNIC);
  if (credBNIC.length) return monta('ENTRADA', credBNIC, deb);
  if (debBNIC.length) return monta('SAIDA', debBNIC, cred);
  return vazia('FORA');
}

// ------------------------------------------------------------------ movimentos das contas (fora do 901.16)
export type NaturezaMov = 'ENTRADA' | 'SAIDA' | 'EMPENHO';
export interface MovFonte {
  numero: string; natureza: NaturezaMov; fonteChave: string; familia: FamiliaFonte; pi: string | null; ptres: string | null; fr: string | null; nd: string | null;
  valor: number; data: string | null; ugContraparte: string | null; situacao: string | null; tipoAlteracao: string | null; observacao: string | null; favorecido: string | null;
  /** descrição do PI (vem do Tesouro Gerencial) para preencher o nome da conta */
  descricaoPi?: string | null;
}
export const chaveMov = (m: Pick<MovFonte, 'numero' | 'natureza' | 'fonteChave'>) => `${m.natureza}|${m.numero}|${m.fonteChave}`;

interface SolicitacaoLida { numero: string; dataCriacao: string | null; dataSituacao: string | null; tipoAlteracao: string; situacao: string; observacao: string; celulas: Celula[] }

/** Entradas e repasses das contas que NÃO são o 901.16, lidos do PDF do SIPLAD. Só ALTCRED processada; o resto é contado à parte. */
export function movimentosDasAltcred(sols: SolicitacaoLida[], situacaoRecebida: (t: string) => boolean) {
  const movs: MovFonte[] = [];
  const resumo = { total: sols.length, r90116: 0, internos: 0, fora: 0, naoProcessadas: 0, semCelulas: 0 };
  for (const s of sols) {
    const c = classificarAltcred(s.celulas);
    if (c.natureza === 'INDEFINIDO') { resumo.semCelulas++; continue; }
    if (c.natureza === 'FORA') { resumo.fora++; continue; }
    if (c.natureza === 'INTERNO') { resumo.internos++; continue; }
    if (c.familia === 'R90116') { resumo.r90116++; continue; }   // o 901.16 segue em Créditos recebidos
    if (!situacaoRecebida(s.situacao)) { resumo.naoProcessadas++; continue; }
    if (!c.chave || !c.familia || c.valor === 0) continue;
    movs.push({
      numero: s.numero, natureza: c.natureza === 'ENTRADA' ? 'ENTRADA' : 'SAIDA', fonteChave: c.chave, familia: c.familia, pi: c.pi, ptres: c.ptres, fr: c.fr, nd: c.nd,
      valor: c.valor, data: s.dataSituacao || s.dataCriacao, ugContraparte: c.ugContraparte, situacao: s.situacao || null, tipoAlteracao: s.tipoAlteracao || null,
      observacao: s.observacao || null, favorecido: null,
    });
  }
  return { movs, resumo };
}

// ------------------------------------------------------------------ NE do Tesouro Gerencial (xlsx)
const numBR = (v: unknown) => (typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/\./g, '').replace(',', '.')) || 0);
const dataBR = (v: unknown): string | null => { const m = String(v ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
/** "B4D0FC402DD" → "B.4D0.FC.4.0.2.DD" (o PI do Tesouro Gerencial vem junto; o do SIPLAD, com pontos). */
export const piComPontos = (pi: string) => { const c = piCompacto(pi); return c.length === 11 ? [c[0], c.slice(1, 4), c.slice(4, 6), c[6], c[7], c[8], c.slice(9, 11)].join('.') : pi; };

/**
 * Lê as linhas do relatório "Despesas empenhadas (controle empenho)": uma aba por mês, com as NE de saldo a liquidar repetidas
 * nas abas seguintes. A NE entra uma vez só (a primeira aba em que aparece). Só vale a NE da UG da BNIC (740015) e fora do 901.16.
 */
export function movimentosDasNE(abas: unknown[][][]) {
  const vistas = new Set<string>();
  const movs: MovFonte[] = [];
  const resumo = { lidas: 0, r90116: 0, valor901: 0 };
  for (const linhas of abas) {
   // as células de data vêm mescladas no relatório: só a primeira linha do grupo traz a data, as seguintes ficam em branco
   let dataAtual: unknown = '';
   for (const r of linhas) {
    if (String(r[0] ?? '').trim()) dataAtual = r[0];
    const ne = String(r[3] ?? '').trim();
    if (!/^\d{6}\d{5}\d{4}NE\d{6}$/.test(ne) || vistas.has(ne)) continue;
    vistas.add(ne); resumo.lidas++;
    const pi = String(r[4] ?? '').trim();
    const valor = r2(numBR(r[9]));
    if (!pi || valor === 0) continue;
    if (familiaDoPi(pi) === 'R90116') { resumo.r90116++; resumo.valor901 = r2(resumo.valor901 + valor); continue; }   // já em Fluxo de caixa
    const pc = piComPontos(pi);
    movs.push({
      numero: ne, natureza: 'EMPENHO', fonteChave: chaveFonte(pc), familia: familiaDoPi(pi), pi: pc, ptres: null, fr: null, nd: null, valor,
      data: dataBR(String(r[0] ?? '').trim() ? r[0] : dataAtual), ugContraparte: null, situacao: null, tipoAlteracao: null, observacao: String(r[8] ?? '').trim().slice(0, 300) || null,
      favorecido: String(r[7] ?? '').trim() || null, descricaoPi: String(r[5] ?? '').trim() || null,
    });
   }
  }
  return { movs, resumo };
}

// ------------------------------------------------------------------ resumo por conta
export interface ResumoConta { chave: string; familia: FamiliaFonte; entrou: number; repassado: number; empenhado: number; saldo: number; qtd: number; porMes: Record<string, { entrou: number; saiu: number }> }
/** entrou − repassado − empenhado = saldo. Empenho é despesa (NE), repasse é ALTCRED de saída: ambos saem da conta, mas são mostrados à parte. */
export function resumirContas(movs: Pick<MovFonte, 'natureza' | 'fonteChave' | 'familia' | 'valor' | 'data'>[]): ResumoConta[] {
  const m = new Map<string, ResumoConta>();
  for (const x of movs) {
    const c = m.get(x.fonteChave) ?? { chave: x.fonteChave, familia: x.familia, entrou: 0, repassado: 0, empenhado: 0, saldo: 0, qtd: 0, porMes: {} };
    const mes = (x.data || '').slice(0, 7) || 'sem data';
    const pm = c.porMes[mes] ?? { entrou: 0, saiu: 0 };
    if (x.natureza === 'ENTRADA') { c.entrou = r2(c.entrou + x.valor); pm.entrou = r2(pm.entrou + x.valor); }
    else if (x.natureza === 'SAIDA') { c.repassado = r2(c.repassado + x.valor); pm.saiu = r2(pm.saiu + x.valor); }
    else { c.empenhado = r2(c.empenhado + x.valor); pm.saiu = r2(pm.saiu + x.valor); }
    c.porMes[mes] = pm; c.qtd++; c.saldo = r2(c.entrou - c.repassado - c.empenhado);
    m.set(x.fonteChave, c);
  }
  return [...m.values()].sort((a, b) => b.entrou + b.empenhado - (a.entrou + a.empenhado));
}

/** ALTCRED de outra conta (funcionamento ou outro PI): não entra em Créditos recebidos nem no Fluxo de caixa do 901.16; vai para "Outras fontes de recurso". */
export const ehDeOutraConta = (celulas: Celula[] | null | undefined) => {
  const c = classificarAltcred(celulas);
  // PI que não tem as 11 posições do padrão não é reconhecido: segue o fluxo antigo (não desvia para outra conta por engano)
  return (c.natureza === 'ENTRADA' || c.natureza === 'SAIDA') && c.familia !== null && c.familia !== 'R90116' && piCompacto(c.pi).length === 11;
};

/**
 * ALTCRED que está nas duas telas (mesmo número em Créditos recebidos e em Outras fontes de recurso): são dois controles do mesmo crédito.
 * Em Créditos recebidos é o pagamento da OM (baixas de fatura); em Outras fontes é o crédito que entrou na conta (o PI da célula de crédito).
 * O crédito conta uma vez só, na conta em que entrou (não no 901.16); o documento segue em Créditos recebidos. NE (empenho) nunca está lá.
 */
export function separarDuplicadas<T extends Pick<MovFonte, 'numero' | 'natureza'>>(movs: T[], numerosEmCreditos: Set<string>) {
  const validos: T[] = [], duplicadas: T[] = [];
  for (const m of movs) (m.natureza !== 'EMPENHO' && numerosEmCreditos.has(m.numero) ? duplicadas : validos).push(m);
  return { validos, duplicadas };
}
