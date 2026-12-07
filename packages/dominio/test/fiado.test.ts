import { describe, expect, it } from 'vitest';
import {
  TIPOS_LANCAMENTO,
  cicloSemanal,
  gerarExtratoSemanal,
  saldoDevedor,
  sinal,
  validarLancamento,
  type LancamentoFiado,
  type TipoLancamento,
} from '../src/index.ts';

let seq = 0;
function lanc(tipo: TipoLancamento, valor: number, ocorridoEm: string, clienteId = 'padaria'): LancamentoFiado {
  seq += 1;
  return { id: `l${seq}`, clienteId, tipo, valor, ocorridoEm };
}

/** Meio-dia em São Paulo do dia informado. */
const sp = (dia: string, hora = '12:00:00'): string => `${dia}T${hora}-03:00`;

describe('sinal e validarLancamento', () => {
  it('SALDO_INICIAL, DEBITO e ESTORNO_PAGAMENTO aumentam a dívida', () => {
    expect(sinal('SALDO_INICIAL')).toBe(1);
    expect(sinal('DEBITO')).toBe(1);
    expect(sinal('ESTORNO_PAGAMENTO')).toBe(1);
  });

  it('PAGAMENTO e ESTORNO_DEBITO diminuem a dívida', () => {
    expect(sinal('PAGAMENTO')).toBe(-1);
    expect(sinal('ESTORNO_DEBITO')).toBe(-1);
  });

  it('tem exatamente os 5 tipos do livro', () => {
    expect([...TIPOS_LANCAMENTO].sort()).toEqual(
      ['DEBITO', 'ESTORNO_DEBITO', 'ESTORNO_PAGAMENTO', 'PAGAMENTO', 'SALDO_INICIAL'].sort(),
    );
  });

  it('valor deve ser inteiro positivo', () => {
    expect(() => validarLancamento({ tipo: 'DEBITO', valor: 100 })).not.toThrow();
    expect(() => validarLancamento({ tipo: 'DEBITO', valor: 0 })).toThrow();
    expect(() => validarLancamento({ tipo: 'PAGAMENTO', valor: -5000 })).toThrow();
    expect(() => validarLancamento({ tipo: 'DEBITO', valor: 10.5 })).toThrow();
    expect(() => validarLancamento({ tipo: 'DEBITO', valor: Number.NaN })).toThrow();
  });

  it('tipo desconhecido é recusado', () => {
    expect(() => validarLancamento({ tipo: 'VENDA' as TipoLancamento, valor: 100 })).toThrow();
  });
});

describe('saldoDevedor (RN-FIA-02/03)', () => {
  it('T-FIA-01: deve R$ 100, paga R$ 50 → saldo R$ 50', () => {
    const l = [lanc('DEBITO', 10_000, sp('2026-11-03')), lanc('PAGAMENTO', 5_000, sp('2026-11-04'))];
    expect(saldoDevedor(l)).toBe(5_000);
  });

  it('T-FIA-02: pagamento integral → saldo zero, histórico preservado', () => {
    const l = [lanc('DEBITO', 10_000, sp('2026-11-03')), lanc('PAGAMENTO', 10_000, sp('2026-11-04'))];
    const copia = structuredClone(l);
    expect(saldoDevedor(l)).toBe(0);
    expect(l).toEqual(copia); // não altera o livro
    expect(l).toHaveLength(2);
  });

  it('fórmula completa: SALDO_INICIAL + DEBITO + ESTORNO_PAGAMENTO − PAGAMENTO − ESTORNO_DEBITO', () => {
    const l = [
      lanc('SALDO_INICIAL', 30_000, sp('2026-11-01')),
      lanc('DEBITO', 20_000, sp('2026-11-03')),
      lanc('DEBITO', 5_000, sp('2026-11-04')),
      lanc('PAGAMENTO', 15_000, sp('2026-11-09')),
      lanc('ESTORNO_PAGAMENTO', 15_000, sp('2026-11-09', '13:00:00')), // cheque devolvido
      lanc('PAGAMENTO', 10_000, sp('2026-11-09', '14:00:00')),
      lanc('ESTORNO_DEBITO', 5_000, sp('2026-11-05')), // entrega lançada errada
    ];
    // 30000 + 20000 + 5000 + 15000 − 15000 − 10000 − 5000 = 40000
    expect(saldoDevedor(l)).toBe(40_000);
  });

  it('livro vazio → zero', () => {
    expect(saldoDevedor([])).toBe(0);
  });

  it('independe da ordem dos lançamentos', () => {
    const l = [
      lanc('PAGAMENTO', 5_000, sp('2026-11-09')),
      lanc('DEBITO', 10_000, sp('2026-11-03')),
      lanc('SALDO_INICIAL', 2_000, sp('2026-11-01')),
    ];
    expect(saldoDevedor(l)).toBe(7_000);
    expect(saldoDevedor([...l].reverse())).toBe(7_000);
  });

  it('pagamento maior que a dívida gera saldo negativo (crédito; RN-FIA-08 pendente)', () => {
    const l = [lanc('DEBITO', 5_000, sp('2026-11-03')), lanc('PAGAMENTO', 8_000, sp('2026-11-09'))];
    expect(saldoDevedor(l)).toBe(-3_000);
  });
});

describe('cicloSemanal: terça (incl.) → terça seguinte (excl.)', () => {
  const esperado = {
    inicio: '2026-11-10',
    fimExclusivo: '2026-11-17',
    ultimoDiaEntregas: '2026-11-15',
    diaPagamento: '2026-11-16',
  };

  it.each([
    ['terça', '2026-11-10'],
    ['quarta', '2026-11-11'],
    ['quinta', '2026-11-12'],
    ['sexta', '2026-11-13'],
    ['sábado', '2026-11-14'],
    ['domingo', '2026-11-15'],
    ['segunda (dia do extrato/pagamento)', '2026-11-16'],
  ])('%s %s pertence ao ciclo 10/11 → 17/11', (_nome, data) => {
    expect(cicloSemanal(data)).toEqual(esperado);
  });

  it('a terça seguinte já abre novo ciclo', () => {
    expect(cicloSemanal('2026-11-17').inicio).toBe('2026-11-17');
  });

  it('a segunda 09/11 fecha o ciclo anterior (03/11 → 10/11)', () => {
    expect(cicloSemanal('2026-11-09')).toEqual({
      inicio: '2026-11-03',
      fimExclusivo: '2026-11-10',
      ultimoDiaEntregas: '2026-11-08',
      diaPagamento: '2026-11-09',
    });
  });

  it('ciclo atravessando virada de mês e de ano', () => {
    expect(cicloSemanal('2026-12-01').inicio).toBe('2026-12-01');
    expect(cicloSemanal('2026-11-30').inicio).toBe('2026-11-24');
    expect(cicloSemanal('2027-01-03')).toEqual({
      inicio: '2026-12-29',
      fimExclusivo: '2027-01-05',
      ultimoDiaEntregas: '2027-01-03',
      diaPagamento: '2027-01-04',
    });
  });

  it('propriedades: início é terça, último dia de entregas é domingo, pagamento é segunda', () => {
    for (let d = 1; d <= 28; d++) {
      const data = `2027-02-${String(d).padStart(2, '0')}`;
      const c = cicloSemanal(data);
      expect(new Date(`${c.inicio}T12:00:00Z`).getUTCDay()).toBe(2);
      expect(new Date(`${c.ultimoDiaEntregas}T12:00:00Z`).getUTCDay()).toBe(0);
      expect(new Date(`${c.diaPagamento}T12:00:00Z`).getUTCDay()).toBe(1);
      expect(c.inicio <= data && data < c.fimExclusivo).toBe(true);
    }
  });
});

describe('gerarExtratoSemanal (RN-FIA-12/13)', () => {
  // Semana 1: ter 03/11 → dom 08/11 entregas, seg 09/11 extrato+pagamento.
  // Semana 2: ter 10/11 → dom 15/11 entregas, seg 16/11 extrato+pagamento.
  const semana1 = [
    lanc('DEBITO', 50_000, sp('2026-11-03', '08:00:00')),
    lanc('DEBITO', 40_000, sp('2026-11-05', '09:00:00')),
    lanc('DEBITO', 60_000, sp('2026-11-07', '10:00:00')),
    lanc('DEBITO', 50_000, sp('2026-11-08', '23:59:00')), // domingo à noite
  ]; // total R$ 2.000
  const pagamentoSegunda = lanc('PAGAMENTO', 100_000, sp('2026-11-09', '17:00:00')); // R$ 1.000
  const semana2 = [lanc('DEBITO', 30_000, sp('2026-11-10', '07:00:00')), lanc('DEBITO', 20_000, sp('2026-11-14'))];
  const livro = [...semana1, pagamentoSegunda, ...semana2];

  it('cenário da cliente: semana deu R$ 2.000, pagou R$ 1.000 na segunda → resta R$ 1.000', () => {
    const e = gerarExtratoSemanal('padaria', livro, '2026-11-09');
    expect(e.saldoAnterior).toBe(0);
    expect(e.totalDebitos).toBe(200_000);
    expect(e.totalCreditos).toBe(100_000);
    expect(e.saldoFinal).toBe(100_000);
    expect(e.lancamentos.map((l) => l.id)).toEqual([...semana1, pagamentoSegunda].map((l) => l.id));
  });

  it('extrato gerado na segunda ANTES do pagamento mostra R$ 2.000 a pagar', () => {
    const e = gerarExtratoSemanal('padaria', semana1, '2026-11-09');
    expect(e.saldoFinal).toBe(200_000);
  });

  it('semana seguinte: saldo anterior R$ 1.000 + entregas novas', () => {
    const e = gerarExtratoSemanal('padaria', livro, '2026-11-16');
    expect(e.ciclo.inicio).toBe('2026-11-10');
    expect(e.saldoAnterior).toBe(100_000);
    expect(e.totalDebitos).toBe(50_000);
    expect(e.totalCreditos).toBe(0);
    expect(e.saldoFinal).toBe(150_000);
    expect(e.lancamentos.map((l) => l.id)).toEqual(semana2.map((l) => l.id));
  });

  it('saldo final do extrato bate com o saldo do livro até o fim do ciclo', () => {
    const e = gerarExtratoSemanal('padaria', livro, '2026-11-16');
    expect(e.saldoFinal).toBe(saldoDevedor(livro));
  });

  it('o extrato é o mesmo para qualquer dia de referência dentro do ciclo', () => {
    const ref = gerarExtratoSemanal('padaria', livro, '2026-11-03');
    for (const d of ['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09']) {
      expect(gerarExtratoSemanal('padaria', livro, d)).toEqual(ref);
    }
  });

  it('fuso: pagamento às 22h30 de segunda (01:30Z de terça) entra no ciclo da segunda', () => {
    const pagNoite = lanc('PAGAMENTO', 100_000, '2026-11-10T01:30:00Z');
    const l = [...semana1, pagNoite];
    const e1 = gerarExtratoSemanal('padaria', l, '2026-11-09');
    expect(e1.lancamentos.map((x) => x.id)).toContain(pagNoite.id);
    expect(e1.saldoFinal).toBe(100_000);
    const e2 = gerarExtratoSemanal('padaria', l, '2026-11-10');
    expect(e2.saldoAnterior).toBe(100_000);
    expect(e2.lancamentos).toHaveLength(0);
  });

  it('fuso: entrega às 00:30 de terça local (03:30Z) já é do ciclo novo', () => {
    const entrega = lanc('DEBITO', 7_000, '2026-11-10T03:30:00Z');
    const e = gerarExtratoSemanal('padaria', [entrega], '2026-11-09');
    expect(e.lancamentos).toHaveLength(0);
    expect(e.saldoFinal).toBe(0);
    const e2 = gerarExtratoSemanal('padaria', [entrega], '2026-11-10');
    expect(e2.totalDebitos).toBe(7_000);
  });

  it('fuso: entrega às 23h de domingo local (02:00Z de segunda) é do domingo', () => {
    const entrega = lanc('DEBITO', 7_000, '2026-11-09T02:00:00Z');
    const e = gerarExtratoSemanal('padaria', [entrega], '2026-11-09');
    expect(e.totalDebitos).toBe(7_000);
  });

  it('saldo inicial (caderno, RN-FIA-14) de antes do ciclo entra como saldo anterior', () => {
    const l = [lanc('SALDO_INICIAL', 80_000, sp('2026-11-01')), ...semana1];
    const e = gerarExtratoSemanal('padaria', l, '2026-11-09');
    expect(e.saldoAnterior).toBe(80_000);
    expect(e.saldoFinal).toBe(280_000);
  });

  it('ignora lançamentos de outros clientes', () => {
    const outro = [lanc('DEBITO', 999_999, sp('2026-11-04'), 'pizzaria'), lanc('SALDO_INICIAL', 1, sp('2026-11-01'), 'pizzaria')];
    const e = gerarExtratoSemanal('padaria', [...livro, ...outro], '2026-11-09');
    expect(e.clienteId).toBe('padaria');
    expect(e.saldoAnterior).toBe(0);
    expect(e.totalDebitos).toBe(200_000);
    expect(e.lancamentos.every((l) => l.clienteId === 'padaria')).toBe(true);
  });

  it('ignora lançamentos posteriores ao ciclo', () => {
    const e = gerarExtratoSemanal('padaria', livro, '2026-11-09');
    expect(e.lancamentos.some((l) => semana2.includes(l))).toBe(false);
  });

  it('lançamentos do extrato saem em ordem cronológica mesmo se o livro vier fora de ordem', () => {
    const embaralhado = [semana1[3]!, pagamentoSegunda, semana1[0]!, semana1[2]!, semana1[1]!];
    const e = gerarExtratoSemanal('padaria', embaralhado, '2026-11-09');
    expect(e.lancamentos.map((l) => l.id)).toEqual([...semana1, pagamentoSegunda].map((l) => l.id));
  });

  it('ordenação usa o instante real, não o texto (offsets diferentes)', () => {
    const a = lanc('DEBITO', 100, '2026-11-04T10:00:00-03:00'); // 13:00Z
    const b = lanc('DEBITO', 200, '2026-11-04T12:00:00Z'); // 09:00 local, antes de a
    const e = gerarExtratoSemanal('padaria', [a, b], '2026-11-04');
    expect(e.lancamentos.map((l) => l.id)).toEqual([b.id, a.id]);
  });

  it('não altera o array recebido', () => {
    const embaralhado = [pagamentoSegunda, semana1[0]!];
    const ids = embaralhado.map((l) => l.id);
    gerarExtratoSemanal('padaria', embaralhado, '2026-11-09');
    expect(embaralhado.map((l) => l.id)).toEqual(ids);
  });

  it('estornos aparecem nos totais com o sinal correto', () => {
    const l = [
      lanc('DEBITO', 10_000, sp('2026-11-03')),
      lanc('ESTORNO_DEBITO', 2_000, sp('2026-11-04')),
      lanc('PAGAMENTO', 5_000, sp('2026-11-09')),
      lanc('ESTORNO_PAGAMENTO', 5_000, sp('2026-11-09', '15:00:00')),
    ];
    const e = gerarExtratoSemanal('padaria', l, '2026-11-09');
    expect(e.saldoFinal).toBe(8_000);
    expect(e.totalDebitos - e.totalCreditos).toBe(8_000);
  });

  it('estorno de PAGAMENTO abate dos pagamentos (não soma nas entregas) — achado do navegador', () => {
    // entrega R$150, pagamento R$200, estorno do pagamento R$200
    const l = [
      lanc('DEBITO', 15_000, sp('2026-11-04')),
      lanc('PAGAMENTO', 20_000, sp('2026-11-05')),
      lanc('ESTORNO_PAGAMENTO', 20_000, sp('2026-11-06')),
    ];
    const e = gerarExtratoSemanal('padaria', l, '2026-11-09');
    expect(e.totalDebitos).toBe(15_000); // entregas líquidas
    expect(e.totalCreditos).toBe(0); // pagamentos líquidos
    expect(e.totalEntregas).toBe(15_000);
    expect(e.totalEstornosEntrega).toBe(0);
    expect(e.totalPagamentos).toBe(20_000);
    expect(e.totalEstornosPagamento).toBe(20_000);
    expect(e.saldoFinal).toBe(15_000);
  });

  it('estorno de ENTREGA abate das entregas; saldo inicial do ciclo conta como entrega', () => {
    const l = [
      lanc('SALDO_INICIAL', 3_000, sp('2026-11-03')),
      lanc('DEBITO', 10_000, sp('2026-11-04')),
      lanc('ESTORNO_DEBITO', 2_000, sp('2026-11-05')),
      lanc('PAGAMENTO', 5_000, sp('2026-11-09')),
    ];
    const e = gerarExtratoSemanal('padaria', l, '2026-11-09');
    expect(e.totalEntregas).toBe(13_000);
    expect(e.totalEstornosEntrega).toBe(2_000);
    expect(e.totalDebitos).toBe(11_000);
    expect(e.totalPagamentos).toBe(5_000);
    expect(e.totalCreditos).toBe(5_000);
    expect(e.saldoFinal).toBe(6_000);
  });

  it('estorno de pagamento de semana anterior deixa pagamentos líquidos negativos (sem mexer nas entregas)', () => {
    const l = [lanc('PAGAMENTO', 5_000, sp('2026-11-02')), lanc('ESTORNO_PAGAMENTO', 5_000, sp('2026-11-04'))];
    const e = gerarExtratoSemanal('padaria', l, '2026-11-09');
    expect(e.saldoAnterior).toBe(-5_000);
    expect(e.totalDebitos).toBe(0);
    expect(e.totalCreditos).toBe(-5_000);
    expect(e.saldoFinal).toBe(0);
  });

  it('cliente sem lançamentos → extrato zerado', () => {
    const e = gerarExtratoSemanal('novo', livro, '2026-11-09');
    expect(e.saldoAnterior).toBe(0);
    expect(e.saldoFinal).toBe(0);
    expect(e.lancamentos).toEqual([]);
  });
});
