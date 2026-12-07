import { describe, expect, it } from 'vitest';
import { ErroApi } from '../../api/cliente.ts';
import {
  SEM_INTERNET,
  chamadasCaixa,
  conferirValorMovimento,
  linhasConferencia,
  linhasGaveta,
  mensagemAcaoCaixa,
  situacaoDiferenca,
  type ResumoSessaoCaixa,
  type SessaoCaixa,
} from './movimentosCaixa.ts';

const resumo: ResumoSessaoCaixa = {
  quantidadeVendas: 5,
  totalVendasCentavos: 20000,
  porForma: { DINHEIRO: 8000, PIX: 5000, CARTAO_DEBITO: 3000, CARTAO_CREDITO: 2000, FIADO: 2000 },
  porConta: [],
  gaveta: {
    fundoCentavos: 10000,
    vendasDinheiroCentavos: 8000,
    recebimentosFiadoDinheiroCentavos: 0,
    suprimentosCentavos: 2000,
    sangriasCentavos: 5000,
    esperadoCentavos: 15000,
  },
  diferenca: null,
};

describe('situacaoDiferenca (ao vivo no fechamento)', () => {
  it('sem valor contado: nada a mostrar', () => {
    expect(situacaoDiferenca(null, 15000)).toBeNull();
  });
  it('confere', () => {
    expect(situacaoDiferenca(15000, 15000)).toEqual({ situacao: 'CONFERE', texto: 'Confere', diferencaCentavos: 0 });
  });
  it('sobra', () => {
    expect(situacaoDiferenca(15250, 15000)).toEqual({ situacao: 'SOBRA', texto: 'Sobra R$ 2,50', diferencaCentavos: 250 });
  });
  it('falta', () => {
    expect(situacaoDiferenca(14000, 15000)).toEqual({ situacao: 'FALTA', texto: 'Falta R$ 10,00', diferencaCentavos: -1000 });
  });
});

describe('linhasGaveta', () => {
  it('fundo, vendas em dinheiro, suprimentos, sangrias e esperado (com sinal)', () => {
    expect(linhasGaveta(resumo.gaveta).map((l) => [l.rotulo, l.valorCentavos, l.sinal])).toEqual([
      ['Fundo de troco', 10000, ''],
      ['Vendas em dinheiro', 8000, '+'],
      ['Suprimentos', 2000, '+'],
      ['Sangrias', 5000, '−'],
      ['Esperado na gaveta', 15000, '='],
    ]);
  });
  it('mostra recebimento de fiado só quando houver', () => {
    const l = linhasGaveta({ ...resumo.gaveta, recebimentosFiadoDinheiroCentavos: 700 });
    expect(l.map((x) => x.rotulo)).toContain('Fiado recebido em dinheiro');
  });
});

describe('linhasConferencia (maquininhas e fiado, sem dinheiro)', () => {
  it('Pix, débito, crédito e fiado, mesmo zerados', () => {
    expect(linhasConferencia({ ...resumo, porForma: { ...resumo.porForma, CARTAO_CREDITO: 0 } })).toEqual([
      { chave: 'PIX', rotulo: 'Pix', valorCentavos: 5000 },
      { chave: 'CARTAO_DEBITO', rotulo: 'Débito', valorCentavos: 3000 },
      { chave: 'CARTAO_CREDITO', rotulo: 'Crédito', valorCentavos: 0 },
      { chave: 'FIADO', rotulo: 'Fiado', valorCentavos: 2000 },
    ]);
  });
});

describe('conferirValorMovimento (antes de enviar)', () => {
  it('sem valor ou zero', () => {
    expect(conferirValorMovimento('SUPRIMENTO', null, 0)).toBe('Digite o valor.');
    expect(conferirValorMovimento('SUPRIMENTO', 0, 0)).toBe('Digite um valor maior que zero.');
  });
  it('sangria acima do esperado', () => {
    expect(conferirValorMovimento('SANGRIA', 15001, 15000)).toBe(
      'A gaveta deveria ter R$ 150,00. Confira o valor da sangria.',
    );
    expect(conferirValorMovimento('SANGRIA', 15000, 15000)).toBeNull();
  });
  it('suprimento não tem limite', () => {
    expect(conferirValorMovimento('SUPRIMENTO', 999999, 0)).toBeNull();
  });
});

describe('mensagemAcaoCaixa', () => {
  it('sem conexão vira "Precisa de internet para registrar"', () => {
    expect(mensagemAcaoCaixa(new ErroApi(0, 'Sem conexão'))).toBe(SEM_INTERNET);
    expect(mensagemAcaoCaixa(new TypeError('Failed to fetch'))).toBe(SEM_INTERNET);
  });
  it('banco fora do ar (503) também pede para tentar com internet', () => {
    expect(mensagemAcaoCaixa(new ErroApi(503, 'banco de dados indisponível'))).toMatch(/tente de novo/i);
  });
  it('erro de regra mostra a mensagem do servidor', () => {
    expect(mensagemAcaoCaixa(new ErroApi(400, 'este caixa já está aberto; feche o caixa antes de abrir de novo'))).toBe(
      'Este caixa já está aberto; feche o caixa antes de abrir de novo',
    );
  });
});

describe('chamadasCaixa (contrato com a API)', () => {
  const sessao = { id: 's1' } as SessaoCaixa;
  function falso() {
    const chamadas: { metodo: string; caminho: string; corpo?: unknown }[] = [];
    const api = async <T,>(metodo: string, caminho: string, corpo?: unknown): Promise<T> => {
      chamadas.push({ metodo, caminho, corpo });
      return { sessao } as T;
    };
    return { chamadas, c: chamadasCaixa(api) };
  }

  it('buscar sessão do dispositivo', async () => {
    const { chamadas, c } = falso();
    expect(await c.buscar('d-1')).toBe(sessao);
    expect(chamadas[0]).toEqual({ metodo: 'GET', caminho: '/api/caixa/sessao?dispositivoId=d-1', corpo: undefined });
  });
  it('abrir, movimentar e fechar mandam o corpo certo', async () => {
    const { chamadas, c } = falso();
    await c.abrir({ id: 'a', dispositivoId: 'd', fundoCentavos: 0 });
    await c.movimentar({ id: 'm', sessaoId: 's1', tipo: 'SANGRIA', valorCentavos: 100, motivo: 'banco' });
    await c.fechar({ sessaoId: 's1', contadoCentavos: 500 });
    expect(chamadas.map((x) => [x.metodo, x.caminho, x.corpo])).toEqual([
      ['POST', '/api/caixa/abrir', { id: 'a', dispositivoId: 'd', fundoCentavos: 0 }],
      ['POST', '/api/caixa/movimentos', { id: 'm', sessaoId: 's1', tipo: 'SANGRIA', valorCentavos: 100, motivo: 'banco' }],
      ['POST', '/api/caixa/fechar', { sessaoId: 's1', contadoCentavos: 500 }],
    ]);
  });
});
