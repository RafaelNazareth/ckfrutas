import { describe, expect, it } from 'vitest';
import { decidirAtualizacao } from './atualizacao.ts';

describe('decidirAtualizacao (doc 11: nova versão só com fila vazia)', () => {
  it('fila vazia: pode atualizar', () => {
    expect(decidirAtualizacao(0)).toEqual({ pode: true });
  });

  it('com vendas pendentes: bloqueia e diz o que fazer', () => {
    expect(decidirAtualizacao(1)).toEqual({
      pode: false,
      mensagem: 'Envie as vendas pendentes antes de atualizar (1 venda pendente).',
    });
    expect(decidirAtualizacao(3)).toEqual({
      pode: false,
      mensagem: 'Envie as vendas pendentes antes de atualizar (3 vendas pendentes).',
    });
  });

  it('não conseguiu conferir a fila: bloqueia (na dúvida, não arrisca)', () => {
    const d = decidirAtualizacao(null);
    expect(d.pode).toBe(false);
    if (!d.pode) expect(d.mensagem).toMatch(/conferir as vendas pendentes/);
  });

  it('valor inválido é tratado como desconhecido', () => {
    expect(decidirAtualizacao(-1).pode).toBe(false);
    expect(decidirAtualizacao(Number.NaN).pode).toBe(false);
  });
});
