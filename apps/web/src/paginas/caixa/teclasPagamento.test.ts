import { describe, expect, it } from 'vitest';
import type { ContaRecebimento } from '@frutas/dominio';
import { acaoDoEnter, proximaConta, teclaNoCampoValor } from './teclasPagamento.ts';

const ctx = { fiadoDisponivel: true, mostraContas: true };

describe('teclado do pagamento', () => {
  it('dígitos, vírgula e Backspace nunca são atalho (mesmo com a maquininha por escolher)', () => {
    for (const key of ['1', '2', '3', '4', '5', '0', ',', '.', 'Backspace']) {
      expect(teclaNoCampoValor({ key }, ctx)).toEqual({ tipo: 'NADA' });
    }
  });
  it('letras escolhem a forma; Ctrl+C não', () => {
    expect(teclaNoCampoValor({ key: 'b' }, ctx)).toEqual({ tipo: 'FORMA', forma: 'CARTAO_DEBITO' });
    expect(teclaNoCampoValor({ key: 'C' }, ctx)).toEqual({ tipo: 'FORMA', forma: 'CARTAO_CREDITO' });
    expect(teclaNoCampoValor({ key: 'c', ctrlKey: true }, ctx)).toEqual({ tipo: 'NADA' });
  });
  it('F com fiado indisponível não escolhe fiado', () => {
    expect(teclaNoCampoValor({ key: 'f' }, { ...ctx, fiadoDisponivel: false })).toEqual({ tipo: 'FIADO_INDISPONIVEL' });
    expect(teclaNoCampoValor({ key: 'f' }, ctx)).toEqual({ tipo: 'FORMA', forma: 'FIADO' });
  });
  it('↑ ↓ trocam a maquininha só quando ela aparece', () => {
    expect(teclaNoCampoValor({ key: 'ArrowDown' }, ctx)).toEqual({ tipo: 'CONTA', passo: 1 });
    expect(teclaNoCampoValor({ key: 'ArrowUp' }, ctx)).toEqual({ tipo: 'CONTA', passo: -1 });
    expect(teclaNoCampoValor({ key: 'ArrowDown' }, { ...ctx, mostraContas: false })).toEqual({ tipo: 'NADA' });
  });
  it('Enter com campo vazio só preenche o que falta; não lança nem conclui', () => {
    expect(acaoDoEnter('', 1550)).toEqual({ tipo: 'PREENCHER', texto: '15,50' });
    expect(acaoDoEnter('   ', 1550)).toEqual({ tipo: 'PREENCHER', texto: '15,50' });
    expect(acaoDoEnter('15', 1550)).toEqual({ tipo: 'LANCAR' });
    expect(acaoDoEnter('', 0)).toEqual({ tipo: 'CONCLUIR' });
  });
  it('roda de maquininhas: cartão obriga, Pix pode ficar sem conta', () => {
    const contas = ['ITAU_REDE', 'C6'] as ContaRecebimento[];
    expect(proximaConta(contas, null, 1, false)).toBe('ITAU_REDE');
    expect(proximaConta(contas, null, -1, false)).toBe('C6');
    expect(proximaConta(contas, 'C6', 1, false)).toBe('ITAU_REDE');
    expect(proximaConta(contas, null, 1, true)).toBe('ITAU_REDE');
    expect(proximaConta(contas, 'C6', 1, true)).toBeNull();
    expect(proximaConta([], null, 1, false)).toBeNull();
  });
});

describe('código de barras lido no campo de valor (leitor, doc 26)', () => {
  it('não vira dinheiro: o caixa avisa e limpa', () => {
    expect(acaoDoEnter('7891234567895', 1000)).toEqual({ tipo: 'CODIGO_LIDO' });
    expect(acaoDoEnter('100,00', 1000)).toEqual({ tipo: 'LANCAR' });
  });
});
