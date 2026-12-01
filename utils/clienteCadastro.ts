/**
 * Cliente digitado ou vindo do SIPLAD ("65730 - Centro de Perícias Médicas da Marinha", "62200 - CIAW") × OM do cadastro.
 * O texto costuma trazer o código da UG na frente ou a sigla atrás; sem tirar isso o crédito/documento "não achava" a OM.
 */
const base = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Nome sem o código da UG na frente ("65730 - ...") e sem a sigla no fim (" - CPMM"). */
export function nomeSemCodigo(t: string): string {
  let s = (t || '').trim().replace(/^\d{4,6}\s*[-–—:]\s*/, '');
  s = s.replace(/\s+[-–—]\s+[A-Za-z0-9ºª.]{2,10}$/, '');
  return s.trim();
}
/** Chave de comparação: igual para "65730 - Centro X", "Centro X" e "Centro X - CPMM". */
export const chaveCliente = (t: string) => base(nomeSemCodigo(t));

export interface OMBusca { id: string; codigo?: string; nome: string; sigla?: string | null; nomesAlternativos?: string[]; ativo?: boolean }
/** Acha a OM do cadastro para um texto de cliente: nome (ou nome alternativo) ignorando código/sigla; desempata pela UG e por ativa. */
export function acharOM<T extends OMBusca>(texto: string, ug: string | undefined, oms: T[]): T | undefined {
  const k = chaveCliente(texto);
  if (!k) return undefined;
  const iguais = oms.filter(o => chaveCliente(o.nome) === k || (o.nomesAlternativos || []).some(a => chaveCliente(a) === k) || (o.sigla && base(o.sigla) === base(nomeSemCodigo(texto)) && texto.trim() !== ''));
  if (!iguais.length) return undefined;
  const ugN = (ug || '').match(/\d{4,6}/)?.[0];
  const porUg = ugN ? iguais.filter(o => o.codigo === ugN) : [];
  const lista = porUg.length ? porUg : iguais;
  return lista.find(o => o.ativo !== false) || lista[0];
}
