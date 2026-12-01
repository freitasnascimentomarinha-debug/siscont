import { describe, expect, it } from 'vitest';
import { acharOM, chaveCliente, nomeSemCodigo } from '../utils/clienteCadastro';
import { CreditoMapa, OMRef, clientesDoMapa, creditosDoMapa, montarMapa } from '../utils/mapaAnalitico';

const oms = [
  { id: 'cp', codigo: '65730', nome: 'Centro de Perícias Médicas da Marinha - CPMM', ativo: true },
  { id: 'hc', codigo: '65701', nome: 'Hospital Central da Marinha', ativo: true },
  { id: 'ar1', codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', ativo: true },
  { id: 'ar2', codigo: '41000', nome: 'Arsenal de Marinha do Rio de Janeiro', ativo: false },
];
describe('cliente digitado × OM do cadastro', () => {
  it('tira o código da UG da frente e a sigla de trás', () => {
    expect(nomeSemCodigo('65730 - Centro de Perícias Médicas da Marinha')).toBe('Centro de Perícias Médicas da Marinha');
    expect(nomeSemCodigo('Centro de Perícias Médicas da Marinha - CPMM')).toBe('Centro de Perícias Médicas da Marinha');
    expect(chaveCliente('62200 - Centro de Instrução Almirante Wandenkolk')).toBe(chaveCliente('Centro de Instrução Almirante Wandenkolk'));
  });
  it('acha a OM com código na frente, sem sigla ou com nome igual', () => {
    expect(acharOM('65730 - Centro de Perícias Médicas da Marinha', undefined, oms)?.id).toBe('cp');
    expect(acharOM('Centro de Perícias Médicas da Marinha', '65730', oms)?.id).toBe('cp');
    expect(acharOM('65701 - Hospital Central da Marinha', '65701', oms)?.id).toBe('hc');
    expect(acharOM('Arsenal de Marinha do Rio de Janeiro', '41000', oms)?.id).toBe('ar1');   // duas com o mesmo nome: a ativa
    expect(acharOM('Cliente que não existe', undefined, oms)).toBeUndefined();
  });
  it('o crédito liga à OM pelo omId ou pelo nome com código na frente (não vira "sem OM no cadastro")', () => {
    const omsMapa: OMRef[] = [{ omId: 'cp', nome: 'Centro de Perícias Médicas da Marinha - CPMM', setor: 'DGPM', comando: '65730 - CPMM' }];
    const cr = (id: string, client: string, omId?: string): CreditoMapa => ({ id, client, omId, sector: 'DGPM', command: 'x', numero: 'AC-' + id, valor: 100 });
    const sem = montarMapa([], [cr('1', '65730 - Centro de Perícias Médicas da Marinha'), cr('2', 'Qualquer texto', 'cp')], omsMapa, { hoje: '2026-12-01' });
    const cli = clientesDoMapa(sem);
    expect(cli).toHaveLength(1);
    expect(cli[0]).toMatchObject({ semCadastro: false, credito: 200 });
    const fora = montarMapa([], [cr('3', 'Cliente fora do cadastro')], omsMapa, { hoje: '2026-12-01' });
    expect(clientesDoMapa(fora)[0].semCadastro).toBe(true);
  });
  it('creditosDoMapa leva o omId do documento', () => {
    const c = creditosDoMapa([{ id: 'd', omId: 'cp', client: 'x', sector: '', command: '', numero: 'N', availableValue: 50 }], [], [], []);
    expect(c[0].omId).toBe('cp');
  });
});
