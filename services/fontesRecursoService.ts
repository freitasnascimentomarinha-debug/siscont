import { supabase } from './supabase';
import { FamiliaFonte, MovFonte, NaturezaMov } from '../utils/fontesRecurso';

export interface FonteRecurso { chave: string; familia: FamiliaFonte; descricao: string | null; ativo: boolean }

export class Fase54NaoInstaladaError extends Error {
  constructor() { super('Falta executar os scripts supabase/migrations/054_fontes_recurso.sql e 055_movimentos_fonte_empenho.sql no Supabase.'); }
}
const checar = (error: any) => {
  if (!error) return;
  if (error.code === '42P01' || error.code === 'PGRST205' || /fontes_recurso|movimentos_fonte/.test(error.message || '')) throw new Fase54NaoInstaladaError();
  throw new Error(error.message);
};

async function todos(tabela: string, ordem: string) {
  const out: any[] = [];
  for (let off = 0; ; off += 1000) {
    const { data, error } = await supabase.from(tabela).select('*').order(ordem, { ascending: true }).range(off, off + 999);
    checar(error);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function listarFontes(): Promise<FonteRecurso[]> {
  return (await todos('fontes_recurso', 'chave')).map(r => ({ chave: r.chave, familia: r.familia, descricao: r.descricao, ativo: r.ativo !== false }));
}

export async function salvarFonte(f: Pick<FonteRecurso, 'chave' | 'descricao'> & Partial<FonteRecurso>) {
  const { error } = await supabase.from('fontes_recurso').update({ descricao: f.descricao?.trim() || null, ...(f.ativo === undefined ? {} : { ativo: f.ativo }), ...(f.familia ? { familia: f.familia } : {}) }).eq('chave', f.chave);
  checar(error);
}

export interface MovGravado extends MovFonte { id: string }
export async function listarMovimentos(): Promise<MovGravado[]> {
  return (await todos('movimentos_fonte', 'data')).map(r => ({
    id: r.id, numero: r.numero, natureza: r.natureza as NaturezaMov, fonteChave: r.fonte_chave, familia: 'OUTROS' as FamiliaFonte, pi: r.pi, ptres: r.ptres, fr: r.fr, nd: r.nd, valor: Number(r.valor),
    data: r.data, ugContraparte: r.ug_contraparte, situacao: r.situacao_siplad, tipoAlteracao: r.tipo_alteracao, observacao: r.observacao, favorecido: r.favorecido,
  }));
}

/** Cria as contas que faltam (com a descrição do PI, se veio) e grava só os movimentos novos (a chave nº + natureza + conta evita duplicar). */
export async function gravarMovimentos(movs: MovFonte[], usuario: string): Promise<{ novos: number; jaExistiam: number; contasNovas: number; foraDoControle: number }> {
  if (!movs.length) return { novos: 0, jaExistiam: 0, contasNovas: 0, foraDoControle: 0 };
  const cadastradas = await listarFontes();
  // conta fora do controle (não é da BNIC) não recebe movimento novo
  const fora = new Set(cadastradas.filter(f => !f.ativo).map(f => f.chave));
  const totalAntes = movs.length;
  movs = movs.filter(m => !fora.has(m.fonteChave));
  const foraDoControle = totalAntes - movs.length;
  if (!movs.length) return { novos: 0, jaExistiam: 0, contasNovas: 0, foraDoControle };
  const existentes = new Set(cadastradas.map(f => f.chave));
  const novasContas = new Map<string, { chave: string; familia: FamiliaFonte; descricao: string | null }>();
  for (const m of movs) if (!existentes.has(m.fonteChave) && !novasContas.has(m.fonteChave)) novasContas.set(m.fonteChave, { chave: m.fonteChave, familia: m.familia, descricao: m.descricaoPi || null });
  if (novasContas.size) { const { error } = await supabase.from('fontes_recurso').insert([...novasContas.values()]); checar(error); }
  // descrição que ainda está vazia recebe a do Tesouro Gerencial
  const comDescricao = new Map<string, string>();
  for (const m of movs) if (m.descricaoPi && !comDescricao.has(m.fonteChave)) comDescricao.set(m.fonteChave, m.descricaoPi);
  const jaCadastradas = (await listarFontes()).filter(f => !f.descricao && comDescricao.has(f.chave));
  for (const f of jaCadastradas) await supabase.from('fontes_recurso').update({ descricao: comDescricao.get(f.chave) }).eq('chave', f.chave);

  const antes = new Set((await listarMovimentos()).map(m => `${m.natureza}|${m.numero}|${m.fonteChave}`));
  const novos = movs.filter(m => !antes.has(`${m.natureza}|${m.numero}|${m.fonteChave}`));
  for (let i = 0; i < novos.length; i += 200) {
    const { error } = await supabase.from('movimentos_fonte').insert(novos.slice(i, i + 200).map(m => ({
      numero: m.numero, natureza: m.natureza, fonte_chave: m.fonteChave, pi: m.pi, ptres: m.ptres, fr: m.fr, nd: m.nd, valor: m.valor, data: m.data, ug_contraparte: m.ugContraparte,
      situacao_siplad: m.situacao, tipo_alteracao: m.tipoAlteracao, observacao: m.observacao, favorecido: m.favorecido, criado_por: usuario,
    })));
    checar(error);
  }
  return { novos: novos.length, jaExistiam: movs.length - novos.length, contasNovas: novasContas.size, foraDoControle };
}

export async function excluirMovimento(id: string) {
  const { error } = await supabase.from('movimentos_fonte').delete().eq('id', id);
  checar(error);
}

/** Números dos documentos já lançados em Créditos recebidos (para não somar a mesma ALTCRED nas duas telas). */
export async function numerosEmCreditos(): Promise<Set<string>> {
  const out = new Set<string>();
  for (let off = 0; ; off += 1000) {
    const { data, error } = await supabase.from('received_documents').select('document_number').order('document_number', { ascending: true }).range(off, off + 999);
    if (error) throw new Error(error.message);
    (data || []).forEach((r: any) => r.document_number && out.add(String(r.document_number)));
    if (!data || data.length < 1000) break;
  }
  return out;
}
