import { describe, expect, it } from 'vitest';
import { ACOES, PERFIS, ehPerfil, pode, type Acao } from '../src/index.ts';

const todasAcoes = Object.keys(ACOES) as Acao[];

describe('perfis (RN-USR-01)', () => {
  it('existem exatamente ADMIN, OPERADOR e CONSULTA', () => {
    expect([...PERFIS].sort()).toEqual(['ADMIN', 'CONSULTA', 'OPERADOR']);
  });

  it('ehPerfil', () => {
    expect(ehPerfil('ADMIN')).toBe(true);
    expect(ehPerfil('OPERADOR')).toBe(true);
    expect(ehPerfil('CONSULTA')).toBe(true);
    for (const v of ['admin', 'Admin', '', 'ROOT', 'toString']) expect(ehPerfil(v)).toBe(false);
  });
});

describe('produto.editar: SÓ ADMIN (RN-PRD-09, confirmado pela cliente)', () => {
  it('ADMIN pode', () => {
    expect(pode('ADMIN', 'produto.editar')).toBe(true);
  });
  it('OPERADOR não pode', () => {
    expect(pode('OPERADOR', 'produto.editar')).toBe(false);
  });
  it('CONSULTA não pode', () => {
    expect(pode('CONSULTA', 'produto.editar')).toBe(false);
  });
  it('regra marcada como confirmada (não pendente)', () => {
    expect(ACOES['produto.editar'].pendente).toBe(false);
    expect([...ACOES['produto.editar'].perfis]).toEqual(['ADMIN']);
  });
});

describe('CONSULTA (jurídico): só leitura', () => {
  it('nunca registra venda', () => {
    expect(pode('CONSULTA', 'venda.registrar')).toBe(false);
  });

  // Ações só de leitura: consulta.* e *.consultar (ex.: fiscal.consultar — ver notas e exportar para o contador).
  it.each(todasAcoes.filter((a) => !a.startsWith('consulta.') && !a.endsWith('.consultar')))('não pode "%s"', (acao) => {
    expect(pode('CONSULTA', acao)).toBe(false);
  });

  it('pode ver extratos/dívidas e catálogo', () => {
    expect(pode('CONSULTA', 'consulta.fiado')).toBe(true);
    expect(pode('CONSULTA', 'consulta.catalogo')).toBe(true);
  });
});

describe('ADMIN pode tudo', () => {
  it.each(todasAcoes)('ADMIN pode "%s"', (acao) => {
    expect(pode('ADMIN', acao)).toBe(true);
  });
});

describe('OPERADOR (funcionário do caixa)', () => {
  it('vende no caixa', () => {
    expect(pode('OPERADOR', 'venda.registrar')).toBe(true);
  });
  it('pode marcar esgotado ("acabou o morango") — RN-PRD-10', () => {
    expect(pode('OPERADOR', 'produto.marcar_esgotado')).toBe(true);
  });
  it('não gerencia usuários nem lança saldo inicial', () => {
    expect(pode('OPERADOR', 'usuario.gerenciar')).toBe(false);
    expect(pode('OPERADOR', 'fiado.saldo_inicial')).toBe(false);
  });
  it('não mexe em dinheiro já registrado (regra provisória): estorno, cancelamento, desconto', () => {
    expect(pode('OPERADOR', 'fiado.estornar')).toBe(false);
    expect(pode('OPERADOR', 'venda.cancelar')).toBe(false);
    expect(pode('OPERADOR', 'venda.desconto')).toBe(false);
  });
});

describe('robustez', () => {
  it('perfil desconhecido não pode nada', () => {
    for (const acao of todasAcoes) {
      expect(pode('admin' as never, acao)).toBe(false);
    }
  });

  it('ação desconhecida nunca é concedida (falha fechada)', () => {
    for (const acao of ['produto.apagar_tudo', 'toString', 'constructor']) {
      let resultado: boolean | 'erro';
      try {
        resultado = pode('ADMIN', acao as Acao);
      } catch {
        resultado = 'erro';
      }
      expect(resultado).not.toBe(true);
    }
  });

  it('toda ação tem pelo menos um perfil e descrição', () => {
    for (const acao of todasAcoes) {
      expect(ACOES[acao].perfis.length).toBeGreaterThan(0);
      expect(ACOES[acao].descricao.length).toBeGreaterThan(0);
    }
  });
});
