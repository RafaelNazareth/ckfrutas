import { describe, expect, it } from 'vitest';
import {
  descreverPeriodo,
  descreverSaldo,
  avisoPagamentoAcimaDaDivida,
  diaMes,
  filtrarClientes,
  instanteDaLoja,
  linkWhatsApp,
  meioDiaDaLoja,
  outraSemana,
  paraCampoDataHora,
  restanteEstornavel,
  textoDoLancamento,
  textoWhatsApp,
  tipoDeEstorno,
  valorComSinal,
  type Extrato,
} from './logica.ts';

const ciclo = { inicio: '2026-11-03', fimExclusivo: '2026-11-10', ultimoDiaEntregas: '2026-11-08', diaPagamento: '2026-11-09' };

describe('filtrarClientes', () => {
  const clientes = [
    { nome: 'Zé da Feira', tipo: 'VAREJO' as const, responsavel: null, telefone: '(11) 98888-7777' },
    { nome: 'Mercado Bom Preço', tipo: 'ATACADO' as const, responsavel: 'João', telefone: null },
    { nome: 'Açaí do Bairro', tipo: 'ATACADO' as const, responsavel: null, telefone: null },
    { nome: 'Ana Varejo', tipo: 'VAREJO' as const, responsavel: null, telefone: null },
  ];

  it('sem busca: atacado primeiro, depois alfabético', () => {
    expect(filtrarClientes(clientes, '').map((c) => c.nome)).toEqual(['Açaí do Bairro', 'Mercado Bom Preço', 'Ana Varejo', 'Zé da Feira']);
  });

  it('ignora acento e maiúscula', () => {
    expect(filtrarClientes(clientes, 'acai').map((c) => c.nome)).toEqual(['Açaí do Bairro']);
    expect(filtrarClientes(clientes, 'ZE').map((c) => c.nome)).toEqual(['Zé da Feira']);
  });

  it('acha pelo responsável e pelo telefone', () => {
    expect(filtrarClientes(clientes, 'joão').map((c) => c.nome)).toEqual(['Mercado Bom Preço']);
    expect(filtrarClientes(clientes, '98888').map((c) => c.nome)).toEqual(['Zé da Feira']);
  });

  it('com busca, quem tem o termo no nome vem antes de quem casa só pelo responsável (mesmo atacado)', () => {
    const lista = [
      { nome: 'Quitanda da Dona Maria', tipo: 'ATACADO' as const, responsavel: 'Maria Aparecida', telefone: null },
      { nome: 'Dona Cida', tipo: 'VAREJO' as const, responsavel: null, telefone: null },
    ];
    expect(filtrarClientes(lista, 'cida').map((c) => c.nome)).toEqual(['Dona Cida', 'Quitanda da Dona Maria']);
  });
});

describe('data e hora da loja', () => {
  it('converte o relógio da loja para instante com fuso -03:00', () => {
    expect(instanteDaLoja('2026-11-04T14:30')).toBe('2026-11-04T14:30:00-03:00');
    expect(Date.parse(instanteDaLoja('2026-11-04T23:50')!)).toBe(Date.parse('2026-11-05T02:50:00Z'));
  });

  it('recusa texto inválido', () => {
    expect(instanteDaLoja('04/11/2026 14:30')).toBeNull();
    expect(instanteDaLoja('')).toBeNull();
  });

  it('mostra o instante no relógio da loja', () => {
    expect(paraCampoDataHora(new Date('2026-11-05T02:50:00Z'))).toBe('2026-11-04T23:50');
  });

  it('meio-dia da loja para lançamentos só com data', () => {
    expect(meioDiaDaLoja('2026-11-02')).toBe('2026-11-02T12:00:00-03:00');
  });
});

describe('estorno', () => {
  it('tipo de estorno certo para cada lançamento', () => {
    expect(tipoDeEstorno('DEBITO')).toBe('ESTORNO_DEBITO');
    expect(tipoDeEstorno('SALDO_INICIAL')).toBe('ESTORNO_DEBITO');
    expect(tipoDeEstorno('PAGAMENTO')).toBe('ESTORNO_PAGAMENTO');
    expect(tipoDeEstorno('ESTORNO_DEBITO')).toBeNull();
  });

  it('desconta estornos já feitos', () => {
    const entrega = { id: 'a', tipo: 'DEBITO' as const, valor: 10_000 };
    const todos = [
      { estornaId: null, valor: 10_000 },
      { estornaId: 'a', valor: 3_000 },
      { estornaId: 'b', valor: 1_000 },
    ];
    expect(restanteEstornavel(entrega, todos)).toBe(7_000);
    expect(restanteEstornavel(entrega, [...todos, { estornaId: 'a', valor: 7_000 }])).toBe(0);
    expect(restanteEstornavel({ id: 'x', tipo: 'ESTORNO_DEBITO', valor: 5 }, [])).toBe(0);
  });

  it('sinal na tela', () => {
    expect(valorComSinal({ tipo: 'DEBITO', valor: 500 })).toBe(500);
    expect(valorComSinal({ tipo: 'PAGAMENTO', valor: 500 })).toBe(-500);
    expect(valorComSinal({ tipo: 'ESTORNO_PAGAMENTO', valor: 500 })).toBe(500);
  });
});

describe('textos', () => {
  it('saldo em palavras', () => {
    expect(descreverSaldo(1000)).toMatch(/^Deve R\$\s10,00$/);
    expect(descreverSaldo(-500)).toMatch(/^Crédito de R\$\s5,00$/);
    expect(descreverSaldo(0)).toBe('Nada a pagar');
  });

  it('período e dia/mês', () => {
    expect(descreverPeriodo(ciclo)).toBe('03/11 a 09/11/2026');
    expect(diaMes('2026-11-05T02:50:00Z')).toBe('04/11'); // ainda dia 4 em São Paulo
    expect(outraSemana('2026-11-03', -1)).toBe('2026-10-27');
    expect(outraSemana('2026-11-03', 1)).toBe('2026-11-10');
  });

  it('texto do lançamento', () => {
    expect(textoDoLancamento({ tipo: 'DEBITO', descricao: '20 cx morango' })).toBe('20 cx morango');
    expect(textoDoLancamento({ tipo: 'DEBITO' })).toBe('Entrega');
    expect(textoDoLancamento({ tipo: 'PAGAMENTO', formaPagamento: 'PIX' })).toBe('Pagamento · Pix');
  });
});

describe('textoWhatsApp', () => {
  const extrato: Extrato = {
    cliente: { id: 'c1', nome: 'Mercado Bom Preço', tipo: 'ATACADO' },
    clienteId: 'c1',
    ciclo,
    saldoAnterior: 100_000,
    lancamentos: [
      { id: '1', tipo: 'DEBITO', valor: 50_000, ocorridoEm: '2026-11-04T13:00:00Z', descricao: '20 cx morango' },
      { id: '2', tipo: 'DEBITO', valor: 15_050, ocorridoEm: '2026-11-06T13:00:00Z' },
      { id: '3', tipo: 'PAGAMENTO', valor: 30_000, ocorridoEm: '2026-11-09T13:00:00Z', formaPagamento: 'PIX' },
    ],
    totalDebitos: 65_050,
    totalCreditos: 30_000,
    saldoFinal: 135_050,
  };

  it('monta o texto com saldo anterior, entregas, pagamentos e total', () => {
    const t = textoWhatsApp(extrato).replace(/ /g, ' ');
    expect(t).toBe(
      [
        '*CK Frutas* · Extrato semanal',
        'Cliente: Mercado Bom Preço',
        'Semana: 03/11 a 09/11/2026',
        '',
        'Saldo anterior: R$ 1.000,00',
        '*Entregas*',
        '04/11 20 cx morango: R$ 500,00',
        '06/11 Entrega: R$ 150,50',
        '*Pagamentos*',
        '09/11 Pagamento · Pix: -R$ 300,00',
        '',
        '*Total a pagar: R$ 1.350,50*',
      ].join('\n'),
    );
  });

  it('semana vazia e crédito', () => {
    const t = textoWhatsApp({ ...extrato, saldoAnterior: -500, lancamentos: [], saldoFinal: -500 }).replace(/ /g, ' ');
    expect(t).toContain('Saldo anterior: -R$ 5,00');
    expect(t).toContain('Sem lançamentos nesta semana.');
    expect(t).toContain('*Crédito do cliente: R$ 5,00*');
  });

  it('estorno de pagamento fica em Pagamentos (somando de volta) e estorno de entrega em Entregas', () => {
    const t = textoWhatsApp({
      ...extrato,
      saldoAnterior: 0,
      lancamentos: [
        { id: '1', tipo: 'DEBITO', valor: 15_000, ocorridoEm: '2026-11-04T13:00:00Z', descricao: 'tomate' },
        { id: '2', tipo: 'ESTORNO_DEBITO', valor: 1_000, ocorridoEm: '2026-11-04T14:00:00Z' },
        { id: '3', tipo: 'PAGAMENTO', valor: 20_000, ocorridoEm: '2026-11-05T13:00:00Z' },
        { id: '4', tipo: 'ESTORNO_PAGAMENTO', valor: 20_000, ocorridoEm: '2026-11-05T14:00:00Z' },
      ],
      saldoFinal: 14_000,
    }).replace(/ /g, ' ');
    const [entregas, pagamentos] = t.split('*Pagamentos*');
    expect(entregas).toContain('04/11 tomate: R$ 150,00');
    expect(entregas).toMatch(/04\/11 .*: -R\$ 10,00/);
    expect(entregas).not.toContain('200,00');
    expect(pagamentos).toMatch(/05\/11 .*: -R\$ 200,00/);
    expect(pagamentos).toMatch(/05\/11 .*: \+R\$ 200,00/);
  });
});

describe('linkWhatsApp', () => {
  it('põe 55 em celular com DDD e codifica o texto', () => {
    expect(linkWhatsApp('oi *x*', '(11) 98888-7777')).toBe('https://wa.me/5511988887777?text=oi%20*x*');
  });
  it('sem telefone válido abre para escolher o contato', () => {
    expect(linkWhatsApp('oi', null)).toBe('https://wa.me/?text=oi');
    expect(linkWhatsApp('oi', '1234')).toBe('https://wa.me/?text=oi');
  });
});

describe('avisoPagamentoAcimaDaDivida', () => {
  it('até a dívida: sem aviso', () => {
    expect(avisoPagamentoAcimaDaDivida(5000, 5000)).toBeNull();
    expect(avisoPagamentoAcimaDaDivida(5000, 1000)).toBeNull();
  });
  it('acima da dívida: diz a dívida e o crédito que sobra', () => {
    expect(avisoPagamentoAcimaDaDivida(5000, 8000)).toBe(
      'O valor é maior que a dívida (R$ 50,00). O excedente vira crédito de R$ 30,00. Confirmar?',
    );
  });
  it('cliente sem dívida (ou com crédito): tudo vira crédito', () => {
    expect(avisoPagamentoAcimaDaDivida(0, 2000)).toBe('O cliente não deve nada. O valor vira crédito de R$ 20,00. Confirmar?');
    expect(avisoPagamentoAcimaDaDivida(-500, 2000)).toBe('O cliente não deve nada. O valor vira crédito de R$ 20,00. Confirmar?');
  });
});
