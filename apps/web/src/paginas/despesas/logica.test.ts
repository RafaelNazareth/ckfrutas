import { describe, expect, it } from 'vitest';
import { formVazio, montarDespesa } from './logica.ts';

const HOJE = '2026-12-08';

describe('montarDespesa', () => {
  it('formulário vazio: um erro por campo obrigatório', () => {
    const r = montarDespesa({ ...formVazio(HOJE) }, HOJE);
    expect('erros' in r && Object.keys(r.erros).sort()).toEqual(['categoria', 'descricao', 'formaPagamento', 'valorCentavos']);
  });

  it('data no futuro', () => {
    const r = montarDespesa({ data: '2026-12-09', descricao: 'x', categoria: 'Outras', valorCentavos: 100, formaPagamento: 'PIX' }, HOJE);
    expect(r).toEqual({ erros: { data: 'A data não pode ser no futuro' } });
  });

  it('corpo pronto, com textos limpos', () => {
    const r = montarDespesa({ data: '2026-12-01', descricao: '  Aluguel  ', categoria: ' Aluguel ', valorCentavos: 150_000, formaPagamento: 'BOLETO' }, HOJE);
    expect(r).toEqual({ corpo: { data: '2026-12-01', descricao: 'Aluguel', categoria: 'Aluguel', valorCentavos: 150_000, formaPagamento: 'BOLETO' } });
  });
});
