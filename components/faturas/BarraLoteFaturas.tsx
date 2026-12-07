import React, { useState } from 'react';
import { marcarFaturas, marcarSiplad } from '../../services/faturamentoService';
import { hojeISO } from '../../utils/datas';
import { notify } from '../../utils/notify';
import { Button } from '../ui/Button';
import { Invoice } from '../../types';

const semAcento = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '');
/** Nome do arquivo: cliente, serviço e ano quando as faturas escolhidas têm tudo igual (ex.: Faturas_SecNSNQ_Agua_e_Esgoto_2026). */
export function nomeDoLoteDeFaturas(faturas: Pick<Invoice, 'client' | 'type' | 'yearCompetence'>[], hoje: string): string {
  const unico = (f: (i: Pick<Invoice, 'client' | 'type' | 'yearCompetence'>) => string) => { const v = new Set(faturas.map(f)); return v.size === 1 ? [...v][0] : ''; };
  const partes = [unico(i => i.client), unico(i => i.type), unico(i => String(i.yearCompetence))].filter(Boolean).map(semAcento).filter(Boolean);
  return `Faturas_${partes.length ? partes.join('_') : hoje}`.slice(0, 120);
}

/** Barra que aparece com faturas selecionadas: marca SIPLAD, envio, certificação e SIAFI de uma vez e baixa os PDFs (ZIP ou um PDF só). */
export const BarraLoteFaturas: React.FC<{
  selecionadas: string[]; totalFiltradas: number; selecionouTodas: boolean;
  /** as faturas selecionadas (para baixar os PDFs) */
  faturas?: Invoice[];
  onSelecionarFiltradas: () => void; onLimpar: () => void; onFeito: () => Promise<void> | void;
}> = ({ selecionadas, totalFiltradas, selecionouTodas, faturas = [], onSelecionarFiltradas, onLimpar, onFeito }) => {
  const [ocupado, setOcupado] = useState<string | null>(null);
  if (!selecionadas.length) return null;

  const rodar = async (rotulo: string, f: () => Promise<void>) => {
    setOcupado(rotulo);
    try { await f(); notify.success(`${selecionadas.length} fatura(s): ${rotulo}.`); onLimpar(); await onFeito(); }
    catch (e) { notify.fail(`Erro: ${rotulo}`, e); } finally { setOcupado(null); }
  };
  const hoje = hojeISO();
  // baixar os PDFs não mexe nas faturas: a seleção continua
  // fatura cancelada não tem PDF (o botão da linha também não aparece): fica fora do lote
  const geraveis = faturas.filter(f => !f.isCanceled);
  const baixar = async (rotulo: string, f: () => Promise<{ fora?: number } | void>) => {
    setOcupado(rotulo);
    try { const r = await f(); notify.success(`${geraveis.length} fatura(s) em PDF${faturas.length > geraveis.length ? ` (${faturas.length - geraveis.length} cancelada(s) ficaram de fora)` : ''}.${r && r.fora ? ` ${r.fora} anexo(s) de contestação não couberam no PDF.` : ''}`); }
    catch (e) { notify.fail('Erro ao gerar os PDF', e); } finally { setOcupado(null); }
  };
  const nome = nomeDoLoteDeFaturas(geraveis, hoje);
  const umComando = new Set(geraveis.map(i => i.command || '')).size <= 1;   // ZIP sem pastas quando é um comando só; senão, uma pasta por comando
  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 p-3 rounded-lg border border-primary-200 bg-primary-50 text-sm" role="region" aria-label="Ações em lote">
      <b>{selecionadas.length} selecionada(s)</b>
      {!selecionouTodas && totalFiltradas > selecionadas.length && <button type="button" className="text-primary-700 underline" onClick={onSelecionarFiltradas}>selecionar as {totalFiltradas} do filtro</button>}
      <span className="flex-1" />
      <Button size="sm" variant="secondary" isLoading={ocupado === 'SIPLAD lançado'} onClick={() => rodar('SIPLAD lançado', () => marcarSiplad(selecionadas, true))}>SIPLAD: lançado</Button>
      <Button size="sm" variant="secondary" isLoading={ocupado === 'SIPLAD pendente'} onClick={() => rodar('SIPLAD pendente', () => marcarSiplad(selecionadas, false))}>SIPLAD: pendente</Button>
      <Button size="sm" variant="secondary" isLoading={ocupado === 'marcadas como enviadas'} onClick={() => rodar('marcadas como enviadas', () => marcarFaturas(selecionadas, 'enviada_em', hoje))}>Enviadas hoje</Button>
      <Button size="sm" variant="secondary" isLoading={ocupado === 'marcadas como certificadas'} onClick={() => rodar('marcadas como certificadas', () => marcarFaturas(selecionadas, 'certificada_em', hoje))}>Certificadas hoje</Button>
      <Button size="sm" variant="secondary" isLoading={ocupado === 'registradas no SIAFI'} onClick={() => rodar('registradas no SIAFI', () => marcarFaturas(selecionadas, 'siafi_em', hoje))}>SIAFI hoje</Button>
      {geraveis.length > 0 && (<>
        <Button size="sm" variant="primary" isLoading={ocupado === 'zip'} disabled={!!ocupado} title="Um PDF (FR-172) por fatura, num arquivo .zip, na ordem de tipo e número"
          onClick={() => baixar('zip', async () => { const { baixarZipFr172 } = await import('../../services/fr172Service'); await baixarZipFr172(geraveis, nome, undefined, { unico: umComando }); })}>Baixar PDFs (ZIP)</Button>
        <Button size="sm" variant="primary" isLoading={ocupado === 'unico'} disabled={!!ocupado} title="Todas as faturas escolhidas num PDF só, uma depois da outra"
          onClick={() => baixar('unico', async () => { const { baixarPdfUnicoFr172 } = await import('../../services/fr172Service'); return baixarPdfUnicoFr172(geraveis, nome); })}>Baixar num PDF único</Button>
      </>)}
      <Button size="sm" variant="ghost" onClick={onLimpar} disabled={!!ocupado}>Limpar seleção</Button>
    </div>
  );
};
