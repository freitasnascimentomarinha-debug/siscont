import { v4 as uuidv4 } from 'uuid';
import { supabase } from './supabase';
import { cadastroService } from './cadastroService';
import { salvarPrecos, listarPrecos, listarAtracacoes } from './faturamentoService';
import { listarRubricas, salvarRubricas } from './relatoriosService';
import { ClasseNavio, OM } from '../types';
import { AnoClasse, BaseNavios, Desconto, NaviosModo, RubricaTC, ResultadoRateio, naviosModoDe } from '../utils/taxaCondominial';
import { pad } from '../utils/faturamento';

export class Fase6NaoInstaladaError extends Error {
  constructor() { super('Falta executar o script supabase/migrations/010_rotinas_anuais_auditoria.sql no Supabase.'); }
}
const checar = (error: any) => {
  if (!error) return;
  const msg = error.message || '';
  // regras do banco (valor fora do permitido): mensagem clara em vez de "execute o script"
  if (/lotacoes_tc_dias_check/.test(msg)) throw new Error('Dias atracados por mês de algum navio fora do permitido (de 0 a 31). Confira a coluna Dias/mês.');
  if (/lotacoes_tc_lotacao_check|lotacao >= 0/.test(msg)) throw new Error('Lotação negativa: confira a coluna Lotação.');
  if (/rubricas_desconto_ck/.test(msg)) throw new Error('Desconto geral maior que o valor previsto em alguma rubrica.');
  if (/descontos_tc_valor_check|descontos_tc_check/.test(msg)) throw new Error('Desconto inválido: o valor deve ser maior que zero (e até 100 se for percentual).');
  if (/violates check constraint|violates foreign key|violates not-null/.test(msg)) throw new Error(`O banco recusou um valor: ${msg}`);
  // só "não existe" indica script não executado
  if (/does not exist|schema cache|Could not find/i.test(msg) && /propostas_tc|lotacoes_tc|matriz_tc|descontos_tc|atracacao_anual|valor_previsto|desconto_geral|gasto_anterior/.test(msg)) throw new Fase6NaoInstaladaError();
  if (/does not exist|schema cache|Could not find/i.test(msg) && /pendentes_tc|destino|desconto_planilha/.test(msg)) throw new Error('Falta executar o script supabase/migrations/012_clientes_taxas.sql no Supabase.');
  throw new Error(error.message);
};

export type StatusProposta = 'PROPOSTA' | 'APROVADA' | 'DIVULGADA';
export interface Proposta { ano: number; status: StatusProposta; aprovadaEm?: string | null; divulgadaEm?: string | null; observacao?: string | null; /** total do grupo Navios na planilha importada (conferência) */ naviosPlanilha?: number | null; /** valor da linha usado para os navios: o valor sugerido/previsto (padrão) ou o sugerido − desconto geral */ baseNavios?: BaseNavios }
export type Destino = 'TC' | 'DA' | 'PAR' | 'OG';
/** linhas que entram na taxa condominial (rateadas entre as OM): rubricas e outros gastos */
export const entraNaTaxa = (r: { destino: Destino }) => r.destino === 'TC' || r.destino === 'OG';
export interface RubricaProposta extends RubricaTC {
  contaContabil?: string | null; gastoAnterior?: number | null; justificativa?: string | null;
  /** TC = rubrica da taxa (1 a 33); OG = outros gastos incorporados à taxa (34 a 37); PAR = fora da taxa; DA = total dos navios da planilha (conferência) */
  destino: Destino;
  /** parte desta rubrica paga pelos navios (aba NAVIOS); a soma de todas é o valor rateado entre os navios */
  parcelaNavios?: number | null;
  /** por que este valor (memória para conferência) */
  justificativaValor?: string | null;
  /** DIGITADO: o valor é o digitado; SUBSIDIOS: o valor é a soma dos subsídios (acompanha as mudanças deles) */
  valorModo?: 'DIGITADO' | 'SUBSIDIOS';
  /** quem envia o subsídio / atualização desta rubrica (lista de responsáveis) */
  responsavel?: string | null;
  /** rubrica sem orçamento neste ano ("sem orçamento"): não é pendência de subsídio */
  zeroConfirmado?: boolean;
  /** coluna DESCONTOS da planilha importada (conferência) */
  descontoPlanilha?: number | null;
}
/** Linha da planilha sem correspondente no cadastro, guardada para decidir depois. */
export interface Pendente {
  id: string; ano: number; nome: string; tipo: 'TERRA' | 'NAVIO'; lotacao: number | null; lotacaoAnterior: number | null; dias: number | null;
  rubricas: number[]; descontos: { rubrica: number; valor: number }[];
}
export const destinoPadrao = (descricao: string): Destino => (/\bNAVIOS?\b/i.test(descricao) ? 'DA' : 'TC');
export interface Subsidio { id: string; ano: number; rubrica: number; descricao: string; documento: string | null; valor: number; observacao: string | null; criadoPor?: string | null }
export interface Anexo { id: string; ano: number; rubrica: number; nomeArquivo: string; caminho: string; tamanho: number | null; tipo: string | null; descricao: string | null; enviadoPor: string | null; createdAt: string }
export interface Fechado { tipo?: 'TC' | 'DA'; nome: string; omId: string | null; anteriorAnual: number | null; anteriorMensal: number | null; proposta: number | null; descontos: number | null; atualizada: number | null; mensal: number | null }
export interface ExtratoPlanilha { nome: string; omId: string | null; rubrica: number; bruto: number; desconto: number; liquido: number }
export interface Lotacao { omId: string; lotacao: number; lotacaoAnterior: number | null; /** dias/mês informados (navio); vazio = média trienal da classe */ dias: number | null; /** área ocupada (m²) e peso informado, para os critérios por área e por peso */ area?: number | null; peso?: number | null }

export interface DadosProposta {
  proposta: Proposta; rubricas: RubricaProposta[]; lotacoes: Lotacao[]; matriz: Set<string>; descontos: Desconto[];
  atracacaoAnual: AnoClasse[]; oms: OM[]; classes: ClasseNavio[]; pendentes: Pendente[];
  subsidios: Subsidio[]; anexos: Anexo[]; fechados: Fechado[]; extratos: ExtratoPlanilha[];
  /** lotação de cada OM/navio no ano anterior: é sempre a "lotação anterior" do ano */
  lotacaoAnoAnterior: Map<string, number>;
}

/**
 * Lê TODAS as linhas de uma tabela (o banco devolve no máximo 1.000 por consulta): busca em páginas de 1.000,
 * em ordem estável (chave da tabela), até acabar. Devolve { data, error } como uma consulta comum.
 */
async function lerTudo(tabela: string, filtro: (q: any) => any, ordem: string[], colunas = '*'): Promise<{ data: any[] | null; error: any }> {
  const out: any[] = [];
  for (let de = 0; ; de += 1000) {
    let q = filtro(supabase.from(tabela).select(colunas));
    ordem.forEach(c => { q = q.order(c); });
    const { data, error } = await q.range(de, de + 999);
    if (error) return { data: null, error };
    out.push(...(data || []));
    if (!data || data.length < 1000) return { data: out, error: null };
  }
}

export async function carregarProposta(ano: number): Promise<DadosProposta> {
  const [p, rub, lot, mat, desc, atr, oms, classes] = await Promise.all([
    supabase.from('propostas_tc').select('*').eq('ano', ano).maybeSingle(),
    lerTudo('rubricas', q => q.eq('ano', ano), ['numero']),
    lerTudo('lotacoes_tc', q => q.eq('ano', ano), ['om_id']),
    lerTudo('matriz_tc', q => q.eq('ano', ano), ['rubrica', 'om_id']),
    lerTudo('descontos_tc', q => q.eq('ano', ano), ['id']),
    lerTudo('atracacao_anual', q => q.gte('ano', ano - 5).lte('ano', ano), ['ano', 'classe_id']),
    cadastroService.listOMs(), cadastroService.listClasses(),
  ]);
  const pend = await lerTudo('pendentes_tc', q => q.eq('ano', ano), ['id']); // ausente antes do script 012
  const lotAnt = await lerTudo('lotacoes_tc', q => q.eq('ano', ano - 1), ['om_id'], 'om_id, lotacao');
  const lotacaoAnoAnterior = new Map<string, number>((lotAnt.error ? [] : lotAnt.data || []).map((l: any) => [l.om_id, Number(l.lotacao)]));
  // tabelas do script 013 (vazias se ainda não executado)
  const [sub, anx, fec, ext] = await Promise.all(([['subsidios_tc', ['id']], ['anexos_tc', ['id']], ['fechados_tc', ['nome']], ['extratos_tc', ['nome', 'rubrica']]] as [string, string[]][])
    .map(([t, ordem]) => lerTudo(t, q => q.eq('ano', ano), ordem)));
  const ok = (x: any) => (x.error ? [] : x.data || []);
  const N = (v: any) => (v == null ? null : Number(v));
  [p, rub, lot, mat, desc, atr].forEach(r => checar(r.error));
  const res: DadosProposta = {
    proposta: p.data ? { ano, status: p.data.status, aprovadaEm: p.data.aprovada_em, divulgadaEm: p.data.divulgada_em, observacao: p.data.observacao, naviosPlanilha: p.data.navios_planilha == null ? null : Number(p.data.navios_planilha), baseNavios: p.data.base_navios === 'VIGENTE' ? 'VIGENTE' : 'PREVISTO' } : { ano, status: 'PROPOSTA', baseNavios: 'PREVISTO' },
    rubricas: (rub.data || []).map(r => ({
      numero: r.numero, descricao: r.descricao, contaContabil: r.conta_contabil, valorPrevisto: Number(r.valor_previsto ?? r.valor_anual ?? 0),
      descontoGeral: Number(r.desconto_geral ?? 0), gastoAnterior: r.gasto_anterior === null || r.gasto_anterior === undefined ? null : Number(r.gasto_anterior), justificativa: r.justificativa_desconto,
      destino: (['TC', 'DA', 'PAR', 'OG'].includes(r.destino) ? r.destino : destinoPadrao(r.descricao || '')) as Destino,
      rateioTodas: r.rateio_todas === true, valorNavios: N(r.valor_navios),
      naviosModo: (['NAO', 'INTEGRAL', 'PERCENTUAL', 'FIXO'].includes(r.navios_modo) ? r.navios_modo : (Number(r.percentual_navios || 0) > 0 ? 'PERCENTUAL' : 'NAO')) as NaviosModo,
      descontoPlanilha: r.desconto_planilha == null ? null : Number(r.desconto_planilha),
      parcelaNavios: N(r.parcela_navios), justificativaValor: r.justificativa_valor ?? null, valorModo: r.valor_modo === 'SUBSIDIOS' ? 'SUBSIDIOS' : 'DIGITADO', responsavel: r.responsavel ?? null, zeroConfirmado: r.zero_confirmado === true,
      criterio: (r.criterio || 'LOTACAO'), percentualOM: r.percentual_om == null ? 100 : Number(r.percentual_om), modoNavios: r.modo_navios === 'CONJUNTO' ? 'CONJUNTO' : 'SEPARADO',
      // antes do 014 só havia a parte dos navios em R$: vira percentual do valor previsto
      percentualNavios: r.percentual_navios != null ? Number(r.percentual_navios) : (r.parcela_navios && Number(r.valor_previsto ?? r.valor_anual) ? Math.round((Number(r.parcela_navios) / Number(r.valor_previsto ?? r.valor_anual)) * 1e6) / 1e4 : 0),
    })),
    lotacoes: (lot.data || []).map(l => ({ omId: l.om_id, lotacao: Number(l.lotacao), lotacaoAnterior: lotacaoAnoAnterior.get(l.om_id) ?? (l.lotacao_anterior == null ? null : Number(l.lotacao_anterior)), dias: l.dias === null || l.dias === undefined ? null : Number(l.dias), area: l.area == null ? null : Number(l.area), peso: l.peso == null ? null : Number(l.peso) })),
    matriz: new Set((mat.data || []).map(m => `${m.rubrica}|${m.om_id}`)),
    descontos: (desc.data || []).map(d => ({ id: d.id, omId: d.om_id, grupo: d.grupo === 'NAVIOS' ? 'NAVIOS' as const : null, rubrica: d.rubrica, tipo: d.tipo, valor: Number(d.valor), justificativa: d.justificativa || '' })),
    atracacaoAnual: (atr.data || []).map(a => ({ ano: a.ano, classeId: a.classe_id, dias: Number(a.dias), navios: a.navios })),
    oms, classes, lotacaoAnoAnterior,
    pendentes: pend.error ? [] : (pend.data || []).map(x => ({
      id: x.id, ano: x.ano, nome: x.nome, tipo: x.tipo, lotacao: x.lotacao == null ? null : Number(x.lotacao), lotacaoAnterior: x.lotacao_anterior == null ? null : Number(x.lotacao_anterior),
      dias: x.dias == null ? null : Number(x.dias), rubricas: x.rubricas || [], descontos: x.descontos || [],
    })),
    subsidios: ok(sub).map((x: any) => ({ id: x.id, ano: x.ano, rubrica: x.rubrica, descricao: x.descricao, documento: x.documento, valor: Number(x.valor), observacao: x.observacao, criadoPor: x.criado_por })),
    anexos: ok(anx).map((x: any) => ({ id: x.id, ano: x.ano, rubrica: x.rubrica, nomeArquivo: x.nome_arquivo, caminho: x.caminho, tamanho: N(x.tamanho), tipo: x.tipo, descricao: x.descricao, enviadoPor: x.enviado_por, createdAt: x.created_at })),
    fechados: ok(fec).map((x: any) => ({ tipo: x.tipo === 'DA' ? 'DA' : 'TC', nome: x.nome, omId: x.om_id, anteriorAnual: N(x.anterior_anual), anteriorMensal: N(x.anterior_mensal), proposta: N(x.proposta), descontos: N(x.descontos), atualizada: N(x.atualizada), mensal: N(x.mensal) })),
    extratos: ok(ext).map((x: any) => ({ nome: x.nome, omId: x.om_id, rubrica: x.rubrica, bruto: Number(x.bruto || 0), desconto: Number(x.desconto || 0), liquido: Number(x.liquido || 0) })),
  };
  // rubricas em modo SUBSIDIOS valem a soma dos subsídios (acompanham inclusão, troca e exclusão)
  for (const r of res.rubricas) {
    if (r.valorModo !== 'SUBSIDIOS') continue;
    const it = res.subsidios.filter(x => x.rubrica === r.numero);
    if (it.length) r.valorPrevisto = Math.round(it.reduce((t, x) => t + x.valor, 0) * 100) / 100;
  }
  return res;
}

export async function salvarProposta(p: Proposta) {
  const reg: any = { ano: p.ano, status: p.status, aprovada_em: p.aprovadaEm ?? null, divulgada_em: p.divulgadaEm ?? null, observacao: p.observacao ?? null, ...(p.naviosPlanilha !== undefined ? { navios_planilha: p.naviosPlanilha } : {}), ...(p.baseNavios ? { base_navios: p.baseNavios } : {}) };
  let { error } = await supabase.from('propostas_tc').upsert(reg);
  if (error && /base_navios/.test(error.message || '')) { if (p.baseNavios === 'VIGENTE') throw new Error('Para usar o valor sugerido − desconto geral na parte dos navios, execute o script supabase/migrations/021_taxa_outros_gastos_navios.sql no Supabase.'); delete reg.base_navios; ({ error } = await supabase.from('propostas_tc').upsert(reg)); }
  if (error && /navios_planilha/.test(error.message || '')) { delete reg.navios_planilha; ({ error } = await supabase.from('propostas_tc').upsert(reg)); }
  checar(error);
}

export async function salvarRubricasProposta(ano: number, rs: RubricaProposta[]) {
  // valor vigente (usado pelo fluxo de caixa e pelo %RUB) = previsto − desconto geral
  await salvarRubricas(rs.map(r => ({ ano, numero: r.numero, descricao: r.descricao, contaContabil: r.contaContabil ?? null, valorAnual: Math.max(0, r.valorPrevisto - r.descontoGeral), percentual: null })));
  for (const r of rs) {
    const base = { valor_previsto: r.valorPrevisto, desconto_geral: r.descontoGeral, gasto_anterior: r.gastoAnterior ?? null, justificativa_desconto: r.justificativa ?? null };
    const criterios = { criterio: r.criterio || 'LOTACAO', percentual_om: r.percentualOM ?? 100, percentual_navios: r.percentualNavios ?? 0, modo_navios: 'SEPARADO' };
    // script 021: outros gastos (OG), rateio entre todas e modo dos navios
    const novos = { navios_modo: naviosModoDe(r), valor_navios: r.valorNavios ?? null, rateio_todas: !!r.rateioTodas };
    {
      const { error: e021 } = await supabase.from('rubricas').update({ ...novos, destino: r.destino }).eq('ano', ano).eq('numero', r.numero);
      if (e021) {
        if (/navios_modo|valor_navios|rateio_todas|rubricas_destino_ck/.test(e021.message || '')) {
          if (r.destino === 'OG' || r.rateioTodas || ['INTEGRAL', 'FIXO'].includes(naviosModoDe(r))) throw new Error('Falta executar o script supabase/migrations/021_taxa_outros_gastos_navios.sql no Supabase (outros gastos, rateio entre todas e modo dos navios).');
        } else checar(e021);
      }
    }
    {
      // script 047: rubrica sem orçamento no ano
      const { error: e047 } = await supabase.from('rubricas').update({ zero_confirmado: r.zeroConfirmado === true }).eq('ano', ano).eq('numero', r.numero);
      if (e047) { if (/zero_confirmado/.test(e047.message || '')) { if (r.zeroConfirmado) throw new Error('Falta executar o script supabase/migrations/047_rubricas_zero_confirmado.sql no Supabase.'); } else checar(e047); }
    }
    {
      // script 046: responsável pela rubrica
      const { error: e046 } = await supabase.from('rubricas').update({ responsavel: r.responsavel?.trim() || null }).eq('ano', ano).eq('numero', r.numero);
      if (e046) { if (/responsavel/.test(e046.message || '')) { if (r.responsavel?.trim()) throw new Error('Falta executar o script supabase/migrations/046_rubricas_responsavel.sql no Supabase.'); } else checar(e046); }
    }
    {
      // script 045: valor digitado × pela soma dos subsídios
      const { error: e045 } = await supabase.from('rubricas').update({ valor_modo: r.valorModo === 'SUBSIDIOS' ? 'SUBSIDIOS' : 'DIGITADO' }).eq('ano', ano).eq('numero', r.numero);
      if (e045) { if (/valor_modo/.test(e045.message || '')) { if (r.valorModo === 'SUBSIDIOS') throw new Error('Falta executar o script supabase/migrations/045_rubricas_valor_modo.sql no Supabase.'); } else checar(e045); }
    }
    let { error } = await supabase.from('rubricas').update({ ...base, ...criterios, destino: r.destino, desconto_planilha: r.descontoPlanilha ?? null, parcela_navios: r.parcelaNavios ?? null, justificativa_valor: r.justificativaValor ?? null }).eq('ano', ano).eq('numero', r.numero);
    if (error && /criterio|percentual_om|percentual_navios|modo_navios/.test(error.message || '')) {
      const padrao = (r.criterio || 'LOTACAO') === 'LOTACAO' && (r.percentualOM ?? 100) === 100 && (r.modoNavios || 'SEPARADO') === 'SEPARADO';
      if (!padrao) throw new Error('Para mudar o critério de rateio, execute o script supabase/migrations/014_criterios_rateio.sql no Supabase.');
      // antes do 014: guarda a parte dos navios em R$
      ({ error } = await supabase.from('rubricas').update({ ...base, destino: r.destino, desconto_planilha: r.descontoPlanilha ?? null, parcela_navios: r.percentualNavios ? Math.round(r.valorPrevisto * r.percentualNavios) / 100 : r.parcelaNavios ?? null, justificativa_valor: r.justificativaValor ?? null }).eq('ano', ano).eq('numero', r.numero));
    }
    if (error && /parcela_navios|justificativa_valor|rubricas_destino_ck/.test(error.message || '')) {
      if (r.destino === 'PAR' || r.parcelaNavios || r.justificativaValor) throw new Error('Falta executar o script supabase/migrations/013_subsidios_conferencia.sql no Supabase (destino PAR, parcela dos navios e justificativa do valor).');
      ({ error } = await supabase.from('rubricas').update({ ...base, destino: r.destino, desconto_planilha: r.descontoPlanilha ?? null }).eq('ano', ano).eq('numero', r.numero)); // antes do 013
    }
    if (error && /destino|desconto_planilha/.test(error.message || '')) ({ error } = await supabase.from('rubricas').update(base).eq('ano', ano).eq('numero', r.numero)); // antes do 012
    checar(error);
  }
}

export async function salvarLotacoes(ano: number, ls: Lotacao[], removidas: string[] = []) {
  if (removidas.length) { const { error } = await supabase.from('lotacoes_tc').delete().eq('ano', ano).in('om_id', removidas); checar(error); }
  if (!ls.length) return;
  const linhas = ls.map(l => ({ ano, om_id: l.omId, lotacao: l.lotacao, lotacao_anterior: l.lotacaoAnterior, dias: l.dias, ...(l.area != null || l.peso != null ? { area: l.area ?? null, peso: l.peso ?? null } : {}) }));
  let { error } = await supabase.from('lotacoes_tc').upsert(linhas, { onConflict: 'ano,om_id' });
  if (error && /area|peso/.test(error.message || '')) throw new Error('Para usar área ou peso informado, execute o script supabase/migrations/014_criterios_rateio.sql no Supabase.');
  checar(error);
}

export async function salvarMatriz(ano: number, matriz: Set<string>) {
  const { error: e1 } = await supabase.from('matriz_tc').delete().eq('ano', ano);
  checar(e1);
  const linhas = [...matriz].map(k => { const [r, om] = k.split('|'); return { ano, rubrica: Number(r), om_id: om }; });
  for (let i = 0; i < linhas.length; i += 500) {
    const { error } = await supabase.from('matriz_tc').insert(linhas.slice(i, i + 500));
    checar(error);
  }
}

export async function salvarDesconto(ano: number, d: Desconto) {
  const reg: any = { id: d.id || uuidv4(), ano, om_id: d.grupo === 'NAVIOS' ? null : d.omId, rubrica: d.rubrica, tipo: d.tipo, valor: d.valor, justificativa: d.justificativa };
  if (d.grupo === 'NAVIOS') reg.grupo = 'NAVIOS';
  const { error } = await supabase.from('descontos_tc').upsert(reg);
  if (error && d.grupo === 'NAVIOS' && /grupo|om_id|not-null|null value/.test(error.message || '')) throw new Error('Para dar desconto ao grupo NAVIOS, execute o script supabase/migrations/023_desconto_grupo_navios.sql no Supabase.');
  checar(error);
}
/** Descontos por OM vindos da planilha: substitui os importados antes (os lançados à mão ficam). */
export const JUSTIFICATIVA_IMPORTADA = 'Importado da planilha (aba PROPOSTA CONDOMINIO)';
export async function importarDescontos(ano: number, ds: { omId: string; rubrica: number; valor: number }[]) {
  const { error: e1 } = await supabase.from('descontos_tc').delete().eq('ano', ano).eq('justificativa', JUSTIFICATIVA_IMPORTADA);
  checar(e1);
  if (!ds.length) return;
  const { error } = await supabase.from('descontos_tc').insert(ds.map(d => ({ id: uuidv4(), ano, om_id: d.omId, rubrica: d.rubrica, tipo: 'VALOR', valor: d.valor, justificativa: JUSTIFICATIVA_IMPORTADA })));
  checar(error);
}

// ------------------------------------------------------------------ pendentes (nomes sem correspondente)
export async function salvarPendentes(ano: number, ps: Omit<Pendente, 'id' | 'ano'>[]) {
  if (!ps.length) return;
  const { error: e1 } = await supabase.from('pendentes_tc').delete().eq('ano', ano).in('nome', ps.map(p => p.nome));
  checar(e1);
  const { error } = await supabase.from('pendentes_tc').insert(ps.map(p => ({
    id: uuidv4(), ano, nome: p.nome, tipo: p.tipo, lotacao: p.lotacao, lotacao_anterior: p.lotacaoAnterior, dias: p.dias, rubricas: p.rubricas, descontos: p.descontos,
  })));
  checar(error);
}
export async function excluirPendente(id: string) { const { error } = await supabase.from('pendentes_tc').delete().eq('id', id); checar(error); }

/** Liga a pendência a uma OM do cadastro: grava lotação, participação nas rubricas e descontos, e apaga a pendência. */
export async function resolverPendente(p: Pendente, omId: string, om?: OM) {
  if (p.lotacao) await salvarLotacoes(p.ano, [{ omId, lotacao: p.lotacao, lotacaoAnterior: p.lotacaoAnterior, dias: p.tipo === 'NAVIO' ? p.dias : null }]);
  if (p.rubricas.length) {
    const { error } = await supabase.from('matriz_tc').upsert(p.rubricas.map(r => ({ ano: p.ano, rubrica: r, om_id: omId })), { onConflict: 'ano,rubrica,om_id' });
    checar(error);
  }
  if (p.descontos.length) {
    const { error } = await supabase.from('descontos_tc').insert(p.descontos.map(d => ({ id: uuidv4(), ano: p.ano, om_id: omId, rubrica: d.rubrica, tipo: 'VALOR', valor: d.valor, justificativa: JUSTIFICATIVA_IMPORTADA })));
    checar(error);
  }
  // o nome da planilha passa a ser reconhecido nas próximas importações
  if (om && !(om.nomesAlternativos || []).includes(p.nome)) await supabase.rpc('om_adicionar_nome_alternativo', { p_om: omId, p_nome: p.nome }).then(() => undefined, () => undefined);
  await excluirPendente(p.id);
}

export async function excluirDesconto(id: string) { const { error } = await supabase.from('descontos_tc').delete().eq('id', id); checar(error); }

export async function salvarAtracacaoAnual(linhas: AnoClasse[], origem: string) {
  const { error } = await supabase.from('atracacao_anual').upsert(linhas.map(l => ({ ano: l.ano, classe_id: l.classeId, dias: l.dias, navios: l.navios, origem })), { onConflict: 'ano,classe_id' });
  checar(error);
}

/** Dias atracados ("A") de cada classe num ano, somando os mapas BNIC-35 registrados (realizado). */
export async function diasDoBnic35(ano: number, oms: OM[]): Promise<Map<string, number>> {
  const at = (await listarAtracacoes(Array.from({ length: 12 }, (_, i) => `${ano}-${pad(i + 1)}`))).filter(a => !a.previsao);
  const classeDe = new Map(oms.map(o => [o.id, o.classeId]));
  const m = new Map<string, number>();
  at.forEach(a => { const c = classeDe.get(a.omId); if (c) m.set(c, (m.get(c) || 0) + a.diasAtracado); });
  return m;
}

/** Tabela vigente: TC mensal de cada OM e diária de cada navio, gravadas nos Preços do ano (usados pela emissão). */
export async function publicar(ano: number, r: ResultadoRateio, usuario: string, parte: 'TC' | 'DA' = 'TC') {
  const precos = parte === 'TC'
    ? r.oms.filter(o => o.tipo === 'TERRA' && o.mensal > 0).map(o => ({ ano, sigla: 'TC', omId: o.omId, valor: o.mensal, unidade: 'MÊS', descricao: `Proposta ${ano} publicada por ${usuario}` }))
    : r.oms.filter(o => o.tipo === 'NAVIO' && (o.diaria || 0) > 0).map(o => ({ ano, sigla: 'DA', omId: o.omId, valor: o.diaria!, unidade: 'DIA', descricao: `Proposta ${ano} publicada por ${usuario} (${o.regraDiaria === 'SEM_HISTORICO' ? 'classe sem histórico' : 'custo militar-dia × lotação'})` }));
  await salvarPrecos(precos);
  // a tabela do ano passa a ter só quem está na proposta: preço de quem saiu da matriz (ou dos navios) é retirado,
  // para não ser emitida fatura para OM fora da matriz
  const sigla = parte === 'TC' ? 'TC' : 'DA';
  const ficam = new Set(precos.map(p => p.omId));
  const sair = (await listarPrecos([ano])).filter(p => p.sigla === sigla && p.omId && !ficam.has(p.omId));
  if (sair.length) { const { error } = await supabase.from('precos').delete().in('id', sair.map(p => p.id)); checar(error); }
  await salvarProposta({ ano, status: 'DIVULGADA', divulgadaEm: new Date().toISOString().slice(0, 10) });
  return precos.length;
}

/** Ids das OM cadastradas na matriz do ano (com ao menos uma linha marcada): só elas pagam taxa condominial. */
export async function omsNaMatriz(ano: number): Promise<string[]> {
  const { data, error } = await lerTudo('matriz_tc', q => q.eq('ano', ano), ['rubrica', 'om_id'], 'om_id');
  checar(error);
  return [...new Set((data || []).map((m: any) => m.om_id as string))];
}

/** TC mensal e diária do ano anterior (para os comparativos). */
export async function tcAnterior(ano: number, sigla: 'TC' | 'DA' = 'TC') {
  const p = (await listarPrecos([ano - 1])).filter(x => x.sigla === sigla && x.omId);
  return new Map(p.map(x => [x.omId!, x.valor]));
}

export { listarRubricas };

// ------------------------------------------------------------------ subsídios, contratos e conferência (script 013)
const falta013 = (e: any) => { if (e && /subsidios_tc|anexos_tc|fechados_tc|extratos_tc|bucket/i.test(e.message || '')) throw new Error('Falta executar o script supabase/migrations/013_subsidios_conferencia.sql no Supabase.'); checar(e); };

export async function salvarSubsidio(s: Omit<Subsidio, 'id'> & { id?: string }) {
  const { error } = await supabase.from('subsidios_tc').upsert({ id: s.id || uuidv4(), ano: s.ano, rubrica: s.rubrica, descricao: s.descricao.trim(), documento: s.documento?.trim() || null, valor: s.valor, observacao: s.observacao?.trim() || null, criado_por: s.criadoPor ?? null });
  falta013(error);
  await sincronizarValoresPorSubsidios(s.ano);
}
/** Rubricas em modo SUBSIDIOS: o valor previsto (e o vigente) passa a ser a soma dos subsídios. Chamada depois de incluir, importar ou excluir subsídios. */
export async function sincronizarValoresPorSubsidios(ano: number) {
  const { data: rubs, error } = await supabase.from('rubricas').select('numero, descricao, conta_contabil, desconto_geral').eq('ano', ano).eq('valor_modo', 'SUBSIDIOS');
  if (error) return; // antes do script 045 não há modo
  if (!rubs?.length) return;
  const { data: subs } = await supabase.from('subsidios_tc').select('rubrica, valor').eq('ano', ano);
  for (const r of rubs) {
    const it = (subs || []).filter((x: any) => x.rubrica === r.numero);
    if (!it.length) continue;
    const soma = Math.round(it.reduce((t: number, x: any) => t + Number(x.valor), 0) * 100) / 100;
    await supabase.from('rubricas').update({ valor_previsto: soma, valor_anual: Math.max(0, soma - Number(r.desconto_geral || 0)) }).eq('ano', ano).eq('numero', r.numero);
  }
}
export async function excluirSubsidio(id: string, ano?: number) { const { error } = await supabase.from('subsidios_tc').delete().eq('id', id); falta013(error); if (ano) await sincronizarValoresPorSubsidios(ano); }
/** Importar SUBSTITUI os subsídios das rubricas que vêm no arquivo (importar de novo não duplica). Rubricas fora do arquivo ficam como estão. */
export async function importarSubsidios(ano: number, linhas: Omit<Subsidio, 'id' | 'ano'>[]) {
  if (!linhas.length) return;
  const rubricas = [...new Set(linhas.map(l => l.rubrica))];
  const del = await supabase.from('subsidios_tc').delete().eq('ano', ano).in('rubrica', rubricas);
  falta013(del.error);
  const { error } = await supabase.from('subsidios_tc').insert(linhas.map(l => ({ id: uuidv4(), ano, rubrica: l.rubrica, descricao: l.descricao, documento: l.documento, valor: l.valor, observacao: l.observacao, criado_por: l.criadoPor ?? null })));
  falta013(error);
  await sincronizarValoresPorSubsidios(ano);
}

const BUCKET = 'contratos-tc';
const nomeSeguro = (n: string) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(-120);
/** Envia o arquivo para o Storage privado e registra o anexo da rubrica. */
export async function enviarAnexo(ano: number, rubrica: number, arquivo: File, descricao: string, usuario: string) {
  const caminho = `${ano}/${rubrica}/${uuidv4()}-${nomeSeguro(arquivo.name)}`;
  const up = await supabase.storage.from(BUCKET).upload(caminho, arquivo, { contentType: arquivo.type || undefined, upsert: false });
  if (up.error) falta013(up.error);
  const { error } = await supabase.from('anexos_tc').insert({ id: uuidv4(), ano, rubrica, nome_arquivo: arquivo.name, caminho, tamanho: arquivo.size, tipo: arquivo.type || null, descricao: descricao.trim() || null, enviado_por: usuario });
  if (error) { await supabase.storage.from(BUCKET).remove([caminho]); falta013(error); }
}
export async function linkAnexo(caminho: string) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 300);
  falta013(error);
  return data!.signedUrl;
}
export async function excluirAnexo(a: Anexo) {
  await supabase.storage.from(BUCKET).remove([a.caminho]);
  const { error } = await supabase.from('anexos_tc').delete().eq('id', a.id);
  falta013(error);
}

/** Guarda os valores fechados e os extratos da planilha importada (substitui os do ano). */
export async function salvarConferencia(ano: number, fechados: Fechado[], extratos: ExtratoPlanilha[]) {
  const d1 = await supabase.from('fechados_tc').delete().eq('ano', ano);
  if (d1.error && /fechados_tc/.test(d1.error.message)) return false; // sem o 013: a conferência só não fica guardada
  await supabase.from('extratos_tc').delete().eq('ano', ano);
  if (fechados.length) falta013((await supabase.from('fechados_tc').insert(fechados.map(f => ({ ano, tipo: f.tipo || 'TC', nome: f.nome, om_id: f.omId, anterior_anual: f.anteriorAnual, anterior_mensal: f.anteriorMensal, proposta: f.proposta, descontos: f.descontos, atualizada: f.atualizada, mensal: f.mensal })))).error);
  for (let i = 0; i < extratos.length; i += 500) {
    falta013((await supabase.from('extratos_tc').insert(extratos.slice(i, i + 500).map(e => ({ ano, nome: e.nome, om_id: e.omId, rubrica: e.rubrica, bruto: e.bruto, desconto: e.desconto, liquido: e.liquido })))).error);
  }
  return true;
}


/**
 * Rubricas consolidadas do ano (valor final por rubrica, depois dos descontos das OM), calculadas com os dados da
 * Taxa condominial — é o que o Fluxo de caixa mostra e usa no %RUB. Retorna `semRateio` quando a proposta do ano
 * ainda não tem OM com lotação (nada a ratear).
 */
export async function rubricasConsolidadas(ano: number): Promise<{ rubricas: import('../utils/taxaConsolidada').RubricaConsolidada[]; semRateio: boolean; status: string }> {
  const [{ calcularTaxaAno, consolidarRubricas }, { cadastroService }] = await Promise.all([import('../utils/taxaConsolidada'), import('./cadastroService')]);
  const [dados, parametros] = await Promise.all([carregarProposta(ano), cadastroService.listParametros().catch(() => [])]);
  const calc = calcularTaxaAno(dados, ano, parametros as any);
  return { rubricas: consolidarRubricas(dados, calc), semRateio: !calc.resultado.oms.length, status: dados.proposta?.status || 'PROPOSTA' };
}


/**
 * Base dos "Gastos da BNIC": rubricas do ano com o valor vigente (previsto) e a parte da OM emissora no rateio.
 * Usa o mesmo cálculo da tela Taxa condominial e diárias, então os números não divergem.
 */
export async function taxaParaGastos(ano: number) {
  const [{ calcularTaxaAno, consolidarRubricas }, { cadastroService }, { resolverEmissora }] = await Promise.all([import('../utils/taxaConsolidada'), import('./cadastroService'), import('../utils/emissora')]);
  const [dados, parametros] = await Promise.all([carregarProposta(ano), cadastroService.listParametros().catch(() => [])]);
  const calc = calcularTaxaAno(dados, ano, parametros as any);
  const emissora = resolverEmissora(dados.oms, parametros as any);
  const linha = emissora.omId ? calc.resultado.oms.find(o => o.omId === emissora.omId) : undefined;
  return {
    rubricas: consolidarRubricas(dados, calc), status: dados.proposta?.status || 'PROPOSTA',
    emissora: { omId: emissora.omId, nome: emissora.nome, participaRateio: emissora.participaRateio },
    quota: linha ? { anual: linha.anual, mensal: linha.mensal, percentual: linha.percentual } : null,
    /** a cota da OM emissora em cada rubrica (parcela líquida no rateio): é fixa, definida na proposta */
    /** a parcela líquida de CADA OM em cada rubrica (o proporcional que a OM paga): serve para dividir a taxa vencida e não paga por rubrica */
    parcelasPorOM: Object.fromEntries(calc.resultado.oms.map((o: any) => [o.omId, Object.fromEntries(o.parcelas.map((p: any) => [p.rubrica, p.liquido]))])) as Record<string, Record<number, number>>,
    quotaPorRubrica: Object.fromEntries((linha?.parcelas || []).map((p: any) => [p.rubrica, p.liquido])) as Record<number, number>,
    aRatear: calc.resultado.total,
    parametros: parametros as { chave: string; valor: string | null }[],
    nomes: Object.fromEntries(dados.oms.map((o: any) => [o.id, o.nome as string])) as Record<string, string>,
  };
}

export type EscopoLimpeza = 'SUBSIDIOS' | 'JUSTIFICATIVAS' | 'LOTACAO' | 'HISTORICO' | 'MATRIZ' | 'DESCONTOS' | 'PENDENTES' | 'VALORES';
/**
 * Limpa o que foi importado no exercício (pedido pela Ficha/tela da taxa). Nunca mexe em outro exercício, nos anexos (documentos),
 * no cadastro de OM nem em propostas já aprovadas/divulgadas (a tela bloqueia). Cada tabela tem trilha de auditoria.
 */
export async function limparImportado(ano: number, escopos: EscopoLimpeza[], anoFinalMedia: number) {
  const tem = (e: EscopoLimpeza) => escopos.includes(e);
  const del = async (tabela: string, filtro: (q: any) => any) => { const { error } = await filtro(supabase.from(tabela).delete()); if (error) checar(error); };
  if (tem('SUBSIDIOS')) {
    await del('subsidios_tc', q => q.eq('ano', ano));
    // sem subsídios não há soma: as rubricas voltam ao modo digitado (o valor atual fica como está)
    const { error } = await supabase.from('rubricas').update({ valor_modo: 'DIGITADO' }).eq('ano', ano);
    if (error && !/valor_modo/.test(error.message || '')) checar(error);
  }
  if (tem('JUSTIFICATIVAS')) { const { error } = await supabase.from('rubricas').update({ justificativa_valor: null }).eq('ano', ano); if (error && !/justificativa_valor/.test(error.message || '')) checar(error); }
  if (tem('LOTACAO')) await del('lotacoes_tc', q => q.eq('ano', ano));
  if (tem('MATRIZ')) await del('matriz_tc', q => q.eq('ano', ano));
  if (tem('DESCONTOS')) await del('descontos_tc', q => q.eq('ano', ano));
  if (tem('PENDENTES')) { const { error } = await supabase.from('pendentes_tc').delete().eq('ano', ano); if (error && !/pendentes_tc/.test(error.message || '')) checar(error); }
  if (tem('HISTORICO')) await del('atracacao_anual', q => q.gte('ano', anoFinalMedia - 2).lte('ano', anoFinalMedia));
  if (tem('VALORES')) {
    const { error } = await supabase.from('rubricas').update({ valor_previsto: 0, valor_anual: 0, desconto_geral: 0, gasto_anterior: null }).eq('ano', ano);
    checar(error);
  }
}

/** Carrega os dois exercícios (o atual e o anterior), calcula a taxa de cada um e explica a variação por OM e rubrica. */
export async function analiseDeVariacoes(ano: number) {
  const [{ calcularTaxaAno }, { analisarVariacoes }, { cadastroService }] = await Promise.all([import('../utils/taxaConsolidada'), import('../utils/analiseVariacao'), import('./cadastroService')]);
  const [dAtu, dAnt, parametros] = await Promise.all([carregarProposta(ano), carregarProposta(ano - 1), cadastroService.listParametros().catch(() => [])]);
  const monta = (a: number, d: DadosProposta) => ({ ano: a, calc: calcularTaxaAno(d, a, parametros as any), matriz: d.matriz, rubricas: d.rubricas });
  const temAnterior = dAnt.rubricas.length > 0 && dAnt.lotacoes.length > 0;
  return { temAnterior, analise: temAnterior ? analisarVariacoes(monta(ano - 1, dAnt), monta(ano, dAtu)) : [], statusAnterior: dAnt.proposta?.status || 'PROPOSTA' };
}

/**
 * Nova rubrica de "outros gastos da BNIC" (linhas 34 em diante, destino OG), sem valor previsto: serve para receber empenhos.
 * O número é o seguinte ao maior já usado no exercício. Copia os critérios de uma rubrica OG existente (ou da primeira rubrica).
 */
export async function criarRubricaOutrosGastos(ano: number, descricao: string): Promise<number> {
  const nome = descricao.trim();
  if (!nome) throw new Error('Informe o nome da rubrica.');
  const dados = await carregarProposta(ano);
  if (dados.rubricas.some(r => r.descricao.trim().toLowerCase() === nome.toLowerCase())) throw new Error('Já existe uma rubrica com esse nome.');
  const numero = Math.max(0, ...dados.rubricas.map(r => r.numero)) + 1;
  if (numero > 99) throw new Error('O limite é de 99 rubricas por exercício.');
  const modelo = dados.rubricas.find(r => r.destino === 'OG') || dados.rubricas[0];
  const nova: RubricaProposta = {
    ...(modelo || ({} as RubricaProposta)), numero, descricao: nome, valorPrevisto: 0, descontoGeral: 0, destino: 'OG', gastoAnterior: null, justificativa: null, justificativaValor: null,
    valorModo: 'DIGITADO', zeroConfirmado: true, responsavel: null, descontoPlanilha: null, parcelaNavios: null, valorNavios: null, contaContabil: null,
  };
  await salvarRubricasProposta(ano, [nova]);
  return numero;
}

// ================================================================== Simulações (cenários da taxa; não alteram a proposta)
export interface CenarioSimulacao {
  id: string; ano: number; nome: string; valores: Record<number, number>; lotacoes: Record<string, number>; reajuste: string; criadoPor: string | null; criadoEm: string;
  /** ORIGINAL = foto completa da proposta antes de aplicar cenários; CENARIO = só o que foi mudado na simulação */
  tipo: 'CENARIO' | 'ORIGINAL';
  aplicadoEm: string | null; aplicadoPor: string | null;
  /** estado da proposta antes de aplicar (só o que o cenário mudou): permite desfazer */
  antesValores: Record<number, number> | null; antesLotacoes: Record<string, number> | null; antesModos: Record<number, string> | null;
}
const semTabelaSimulacao = (error: any) => {
  if (error && /does not exist|schema cache|Could not find/i.test(error.message || '') && /simulacoes_tc/.test(error.message || '')) throw new Error('Para salvar cenários, execute o script supabase/migrations/052_simulacoes_taxa.sql no Supabase.');
  checar(error);
};
export async function listarCenarios(ano: number): Promise<CenarioSimulacao[]> {
  const { data, error } = await supabase.from('simulacoes_tc').select('*').eq('ano', ano).order('created_at');
  if (error && /simulacoes_tc/.test(error.message || '') && /does not exist|schema cache|Could not find/i.test(error.message || '')) return [];
  checar(error);
  return (data || []).map((x: any) => ({ id: x.id, ano: x.ano, nome: x.nome, valores: x.valores || {}, lotacoes: x.lotacoes || {}, reajuste: x.reajuste || '0', criadoPor: x.criado_por, criadoEm: x.created_at,
    tipo: x.tipo === 'ORIGINAL' ? 'ORIGINAL' : 'CENARIO', aplicadoEm: x.aplicado_em || null, aplicadoPor: x.aplicado_por || null,
    antesValores: x.antes_valores || null, antesLotacoes: x.antes_lotacoes || null, antesModos: x.antes_modos || null }));
}
export async function salvarCenario(c: { ano: number; nome: string; valores: Record<number, number>; lotacoes: Record<string, number>; reajuste: string }, usuario: string, id?: string) {
  const reg = { ano: c.ano, nome: c.nome.trim(), valores: c.valores, lotacoes: c.lotacoes, reajuste: c.reajuste, criado_por: usuario || null };
  const { error } = id ? await supabase.from('simulacoes_tc').update(reg).eq('id', id) : await supabase.from('simulacoes_tc').insert({ id: uuidv4(), ...reg });
  semTabelaSimulacao(error);
}
export async function excluirCenario(id: string) {
  const { error } = await supabase.from('simulacoes_tc').delete().eq('id', id);
  semTabelaSimulacao(error);
}

/** Foto completa da proposta (valor de cada rubrica da taxa e lotação de cada OM): é o "original" do histórico. Substitui a foto anterior. */
export async function guardarOriginal(ano: number, dados: DadosProposta, usuario: string) {
  const valores: Record<number, number> = {}; dados.rubricas.filter(entraNaTaxa).forEach(r => { valores[r.numero] = r.valorPrevisto; });
  const lotacoes: Record<string, number> = {}; dados.lotacoes.forEach(l => { lotacoes[l.omId] = l.lotacao; });
  const { error: e1 } = await supabase.from('simulacoes_tc').delete().eq('ano', ano).eq('tipo', 'ORIGINAL');
  semTabelaSimulacao(e1);
  const { error } = await supabase.from('simulacoes_tc').insert({ id: uuidv4(), ano, nome: 'Original (antes das aplicações)', tipo: 'ORIGINAL', valores, lotacoes, reajuste: '0', criado_por: usuario || null });
  semTabelaSimulacao(error);
}

/**
 * Aplica um cenário de simulação na proposta do ano: grava os valores das rubricas e a lotação das OM que o cenário mudou.
 * Só vale para proposta em elaboração (PROPOSTA). Rubricas com valor "pela soma dos subsídios" passam a valor digitado.
 * Antes de gravar, guarda a foto do original (se ainda não existe) e o estado anterior no próprio cenário (para desfazer).
 * Retorna o que foi alterado, para o aviso na tela. Não aprova nem publica.
 */
export async function aplicarCenario(ano: number, dados: DadosProposta, c: { id?: string; valores: Record<number, number>; lotacoes: Record<string, number> }, usuario = '', temOriginal = true) {
  if (dados.proposta.status !== 'PROPOSTA') throw new Error(`A proposta de ${ano} está ${dados.proposta.status === 'APROVADA' ? 'aprovada' : 'divulgada'}: reabra a proposta para aplicar um cenário.`);
  if (!temOriginal) await guardarOriginal(ano, dados, usuario);
  const antesValores: Record<number, number> = {}, antesModos: Record<number, string> = {}, antesLotacoes: Record<string, number> = {};
  let rubricas = 0, soma = 0, lotacoes = 0;
  for (const r of dados.rubricas) {
    if (!(r.numero in c.valores)) continue;
    const novo = Math.max(0, Math.round(Number(c.valores[r.numero]) * 100) / 100);
    if (Math.abs(novo - r.valorPrevisto) < 0.005) continue;
    const vigente = Math.max(0, Math.round((novo - r.descontoGeral) * 100) / 100);
    const { error } = await supabase.from('rubricas').update({ valor_previsto: novo, valor_anual: vigente }).eq('ano', ano).eq('numero', r.numero);
    checar(error);
    antesValores[r.numero] = r.valorPrevisto; antesModos[r.numero] = r.valorModo || 'DIGITADO';
    if (r.valorModo === 'SUBSIDIOS') {
      const { error: e } = await supabase.from('rubricas').update({ valor_modo: 'DIGITADO' }).eq('ano', ano).eq('numero', r.numero);
      if (e && !/valor_modo/.test(e.message || '')) checar(e);
    }
    rubricas++; soma += novo - r.valorPrevisto;
  }
  const mudadas = dados.lotacoes.filter(l => l.omId in c.lotacoes && Math.round(c.lotacoes[l.omId]) !== l.lotacao);
  if (mudadas.length) { mudadas.forEach(l => { antesLotacoes[l.omId] = l.lotacao; }); await salvarLotacoes(ano, mudadas.map(l => ({ ...l, lotacao: Math.max(0, Math.round(c.lotacoes[l.omId])) }))); lotacoes = mudadas.length; }
  if (c.id) {
    const { error } = await supabase.from('simulacoes_tc').update({ aplicado_em: new Date().toISOString(), aplicado_por: usuario || null, antes_valores: antesValores, antes_lotacoes: antesLotacoes, antes_modos: antesModos }).eq('id', c.id);
    semTabelaSimulacao(error);
  }
  return { rubricas, lotacoes, diferenca: Math.round(soma * 100) / 100 };
}

/** Desfaz a aplicação de um cenário: devolve à proposta o que ela tinha antes (valores, modo e lotação) e tira a marca de aplicado. */
export async function desfazerAplicacao(ano: number, dados: DadosProposta, c: CenarioSimulacao) {
  if (dados.proposta.status !== 'PROPOSTA') throw new Error(`A proposta de ${ano} está ${dados.proposta.status === 'APROVADA' ? 'aprovada' : 'divulgada'}: reabra a proposta para desfazer.`);
  if (!c.aplicadoEm || !c.antesValores) throw new Error('Este cenário não tem estado anterior guardado para desfazer.');
  let rubricas = 0, lotacoes = 0;
  for (const [n, v] of Object.entries(c.antesValores)) {
    const r = dados.rubricas.find(x => x.numero === Number(n)); if (!r) continue;
    const vigente = Math.max(0, Math.round((Number(v) - r.descontoGeral) * 100) / 100);
    const { error } = await supabase.from('rubricas').update({ valor_previsto: Number(v), valor_anual: vigente }).eq('ano', ano).eq('numero', Number(n));
    checar(error);
    if (c.antesModos?.[Number(n)] === 'SUBSIDIOS') {
      const { error: e } = await supabase.from('rubricas').update({ valor_modo: 'SUBSIDIOS' }).eq('ano', ano).eq('numero', Number(n));
      if (e && !/valor_modo/.test(e.message || '')) checar(e);
    }
    rubricas++;
  }
  const ls = dados.lotacoes.filter(l => c.antesLotacoes && l.omId in c.antesLotacoes);
  if (ls.length) { await salvarLotacoes(ano, ls.map(l => ({ ...l, lotacao: Number(c.antesLotacoes![l.omId]) }))); lotacoes = ls.length; }
  const { error } = await supabase.from('simulacoes_tc').update({ aplicado_em: null, aplicado_por: null, antes_valores: null, antes_lotacoes: null, antes_modos: null }).eq('id', c.id);
  semTabelaSimulacao(error);
  return { rubricas, lotacoes };
}
