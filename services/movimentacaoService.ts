import { supabase } from './supabase';
import { Movimento, TipoMov } from '../utils/movimentacao';

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Lançamentos entre duas datas (AAAA-MM-DD, inclusive; dia local) lidos da view vw_movimentacoes (script 048).
 * Devolve null se a view ainda não existe no banco.
 */
export async function listarMovimentos(de: string, ate: string): Promise<Movimento[] | null> {
  const ini = new Date(`${de}T00:00:00`).toISOString();
  const fim = new Date(new Date(`${ate}T00:00:00`).getTime() + 86400000).toISOString();
  const out: Movimento[] = [];
  const PAGINA = 1000;
  for (let off = 0; off < 100000; off += PAGINA) {
    const { data, error } = await supabase.from('vw_movimentacoes').select('*').gte('data_hora', ini).lt('data_hora', fim)
      .order('data_hora', { ascending: false }).order('id_origem', { ascending: true }).range(off, off + PAGINA - 1);
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205' || /vw_movimentacoes|schema cache/i.test(error.message || '')) return null;
      throw new Error(error.message);
    }
    (data || []).forEach((r: any) => out.push({
      dataHora: r.data_hora, dataRef: r.data_ref ?? null, tipo: r.tipo as TipoMov, natureza: r.natureza ?? null, om: r.om || '', comando: r.comando || '', descricao: r.descricao || '',
      valor: num(r.valor), aplicado: num(r.aplicado), sobra: num(r.sobra), usuario: r.usuario ?? null, idOrigem: r.id_origem, tabelaOrigem: r.tabela_origem,
    }));
    if (!data || data.length < PAGINA) break;
  }
  return out;
}
