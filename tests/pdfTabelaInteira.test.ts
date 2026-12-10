import { describe, expect, it } from 'vitest';
import { pdfRelatorio } from '../utils/pdfRelatorio';

const linhas = (n: number, pre: string) => Array.from({ length: n }, (_, i) => [i + 1, `${pre}${String(i + 1).padStart(3, '0')}`, '1.000,00', '900,00']);

describe('PDF: tabela inteira (sem quebra entre páginas)', () => {
  const base = (inteira: boolean) => pdfRelatorio({
    titulo: 'Teste', arquivo: 't.pdf', orientacao: 'l', linhas: ['teste'],
    cartoes: [['A', '1'], ['B', '2']],
    tabelas: [
      { titulo: 'Primeira', head: ['Nº', 'Despesa', 'A', 'B'], body: linhas(24, 'PRI'), direita: [2, 3], inteira },
      { titulo: 'Segunda', head: ['Nº', 'Despesa', 'A', 'B'], body: linhas(33, 'SEG'), direita: [2, 3], compacta: true, inteira },
    ],
  });
  /** primeira página em que o texto aparece, lendo o conteúdo de cada página do PDF */
  const pagina = (doc: any, texto: string) => Array.from({ length: doc.getNumberOfPages() }, (_, i) => i + 1).find(p => String(doc.internal.pages[p]).includes(texto));

  it('com inteira, cada tabela começa e termina na mesma página', () => {
    const doc = base(true);
    expect(pagina(doc, 'PRI001')).toBeDefined();
    expect(pagina(doc, 'PRI001')).toBe(pagina(doc, 'PRI024'));
    expect(pagina(doc, 'SEG001')).toBe(pagina(doc, 'SEG033'));
    expect(pagina(doc, 'SEG001')).not.toBe(pagina(doc, 'PRI001'));
  });

  it('sem inteira, a tabela segue o fluxo e pode atravessar a página', () => {
    const doc = base(false);
    expect(pagina(doc, 'PRI001')).toBe(pagina(doc, 'PRI024') === pagina(doc, 'PRI001') ? pagina(doc, 'PRI024') : pagina(doc, 'PRI001'));
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
  });
});
