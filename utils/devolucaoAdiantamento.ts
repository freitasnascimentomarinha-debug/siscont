/** Regras da devolução de sobra de adiantamento à OM (só se a OM solicitar; o saldo só diminui quando DEVOLVIDA). */
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface DadosSolicitacao { valor: number; solicitadaEm: string; documento: string; autorizadaPor: string }

/** Erros ao registrar a solicitação (lista vazia = pode gravar). `saldo` = saldo do adiantamento, `pendente` = devoluções já solicitadas e não devolvidas. */
export function validarSolicitacao(d: DadosSolicitacao, saldo: number, pendente: number, hoje: string): string[] {
  const e: string[] = [];
  if (!(d.valor > 0.005)) e.push('Informe o valor a devolver.');
  else if (d.valor > r2(saldo - pendente) + 0.005) e.push(`O valor passa do saldo livre do adiantamento (R$ ${r2(saldo - pendente).toFixed(2).replace('.', ',')}, já descontadas as devoluções solicitadas).`);
  if (!d.solicitadaEm) e.push('Informe a data em que a OM solicitou a devolução.');
  else if (d.solicitadaEm > hoje) e.push('A data da solicitação não pode ser futura.');
  if (!d.documento.trim()) e.push('Informe o documento ou ofício em que a OM pediu a devolução.');
  if (!d.autorizadaPor.trim()) e.push('Informe quem autorizou a devolução.');
  return e;
}

/** Erros ao marcar como DEVOLVIDA: a data não pode ser anterior à solicitação nem futura, e o valor precisa caber no saldo de agora. */
export function validarDevolucao(solicitadaEm: string, devolvidaEm: string, valor: number, saldoAtual: number, hoje: string): string[] {
  const e: string[] = [];
  if (!devolvidaEm) e.push('Informe a data da devolução.');
  else if (devolvidaEm < solicitadaEm) e.push('A data da devolução não pode ser anterior à da solicitação.');
  else if (devolvidaEm > hoje) e.push('A data da devolução não pode ser futura.');
  if (valor > r2(saldoAtual) + 0.005) e.push(`O adiantamento só tem R$ ${r2(saldoAtual).toFixed(2).replace('.', ',')} de saldo agora (parte foi usada em faturas depois da solicitação).`);
  return e;
}

/** Dias sem movimentação do saldo (desde o último uso, devolução ou o recebimento). */
export const diasParado = (ultimaMov: string, hoje: string) => Math.max(0, Math.round((Date.parse(hoje) - Date.parse(ultimaMov.slice(0, 10))) / 86400000));

/**
 * O que fazer com a sobra de uma ALTCRED de pagamento, por padrão (a decisão continua sendo de quem baixa):
 * sem mais faturas em aberto da OM → vira adiantamento; ainda com faturas em aberto → aplicar nelas.
 */
export function sugestaoSobra(sobra: number, faturasEmAberto: { saldo: number }[]): { enviarSugerido: boolean; emAberto: number; valorEmAberto: number } {
  const abertas = faturasEmAberto.filter(f => f.saldo > 0.005);
  return { enviarSugerido: sobra > 0.005 && abertas.length === 0, emAberto: abertas.length, valorEmAberto: r2(abertas.reduce((s, f) => s + f.saldo, 0)) };
}
