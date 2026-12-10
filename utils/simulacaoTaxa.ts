import { DadosProposta } from '../services/taxaCondominialService';
import { calcularTaxaAno } from './taxaConsolidada';

/** Resultado do rateio da taxa com valores de rubricas e lotações trocados só na memória (nada é gravado). */
export function simularTaxa(dados: DadosProposta, ano: number, parametros: any[], valores: Record<number, number>, lotacoes: Record<string, number>) {
  return calcularTaxaAno({
    ...dados,
    rubricas: dados.rubricas.map(r => (r.numero in valores ? { ...r, valorPrevisto: Number(valores[r.numero]) } : r)),
    lotacoes: dados.lotacoes.map(l => (l.omId in lotacoes ? { ...l, lotacao: Number(lotacoes[l.omId]) } : l)),
  }, ano, parametros as any);
}
