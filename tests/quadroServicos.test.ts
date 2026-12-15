import { describe, expect, it } from 'vitest';
import { quadroServicos } from '../utils/quadroServicos';

describe('empenhado × pago pelas OM por serviço', () => {
  const g = { totais: { empenhado: 1000, empenhadoRubricas: 300 }, semRubrica: [{ categoria: 'ENERGIA', empenhado: 400 }, { categoria: 'AGUA', empenhado: 200 }, { categoria: 'OUTROS', empenhado: 80 }, { categoria: 'SEM_INDICACAO', empenhado: 20 }] };
  it('cruza cada categoria com o serviço faturado e calcula o resto', () => {
    const q = quadroServicos(g, { EL: 450, AE: 150, TC: 100, VT: 30 });
    expect(q.linhas.map(l => [l.id, l.empenhado, l.pago, l.resto])).toEqual([['EL', 400, 450, -50], ['AE', 200, 150, 50], ['TC', 300, 100, 200], ['OUTROS', 100, 30, 70]]);
    expect(q.empenhado).toBe(1000);
    expect(q.pago).toBe(730);
    expect(q.resto).toBe(270);
  });
  it('não mostra linha sem movimento', () => {
    expect(quadroServicos({ totais: { empenhado: 0, empenhadoRubricas: 0 }, semRubrica: [] }, {}).linhas).toEqual([]);
  });
});
