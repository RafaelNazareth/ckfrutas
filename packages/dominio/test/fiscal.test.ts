import { describe, expect, it } from 'vitest';
import {
  cancelamentoForaDoPrazo,
  chaveAcessoValida,
  checklistFiscal,
  cnpjValido,
  cpfValido,
  dadosFiscaisEfetivos,
  digitoChaveAcesso,
  ErroValorInvalido,
  faltandoDadosFiscais,
  formatarChaveAcesso,
  formatarDocumento,
  ieSpValida,
  montarChaveAcesso,
  montarPedidoNota,
  motivoNaoPodeEmitir,
  normalizarCfop,
  normalizarDadosFiscais,
  normalizarDocumentoConsumidor,
  normalizarNcm,
  normalizarSituacaoTributaria,
  pode,
  prontoParaEmitirDeVerdade,
  produtosSemDadosFiscais,
  quantidadeComercial,
  ratearDesconto,
  unidadeComercial,
  validarConfiguracaoFiscal,
  validarJustificativaCancelamento,
  validarMes,
  type ConfiguracaoFiscal,
  type DadosFiscais,
  type VendaParaNota,
} from '../src/index.ts';

const COMPLETO: DadosFiscais = { ncm: '08039000', cfop: '5102', situacaoTributaria: '102', origem: 0 };
const VAZIO: DadosFiscais = { ncm: null, cfop: null, situacaoTributaria: null, origem: null };

describe('códigos fiscais do produto', () => {
  it('NCM: 8 dígitos, aceita pontos', () => {
    expect(normalizarNcm('0803.90.00')).toBe('08039000');
    expect(normalizarNcm(' 08039000 ')).toBe('08039000');
    for (const r of ['0803900', '080390001', 'abcdefgh', '']) expect(() => normalizarNcm(r)).toThrow(ErroValorInvalido);
  });

  it('CFOP: 4 dígitos e só 5xxx (saída dentro do estado)', () => {
    expect(normalizarCfop('5.102')).toBe('5102');
    expect(() => normalizarCfop('6102')).toThrow(/começa com 5/);
    expect(() => normalizarCfop('510')).toThrow(ErroValorInvalido);
  });

  it('CSOSN/CST: aceita os da tabela e confere com o CRT', () => {
    expect(normalizarSituacaoTributaria('102')).toBe('102');
    expect(normalizarSituacaoTributaria('40')).toBe('40');
    expect(normalizarSituacaoTributaria('102', 1)).toBe('102');
    expect(() => normalizarSituacaoTributaria('40', 1)).toThrow(/CSOSN/);
    expect(() => normalizarSituacaoTributaria('102', 3)).toThrow(/CST/);
    expect(() => normalizarSituacaoTributaria('999')).toThrow(ErroValorInvalido);
  });

  it('normalizarDadosFiscais: vazio = usar o da categoria (null); origem 0 a 8', () => {
    expect(normalizarDadosFiscais({ ncm: '', cfop: ' ', situacaoTributaria: null }, null)).toEqual(VAZIO);
    expect(normalizarDadosFiscais({ ncm: '0803.90.00', cfop: '5102', situacaoTributaria: '102', origem: 0 }, 1)).toEqual(COMPLETO);
    expect(() => normalizarDadosFiscais({ origem: 9 }, null)).toThrow(/origem/);
  });

  it('produto sobrescreve categoria campo a campo', () => {
    const cat = { ncm: '08039000', cfop: '5102', situacaoTributaria: '102', origem: 0 };
    expect(dadosFiscaisEfetivos({ ncm: '08081000', cfop: null }, cat)).toEqual({ ...cat, ncm: '08081000' });
    expect(dadosFiscaisEfetivos(null, null)).toEqual(VAZIO);
    // origem 0 é valor, não "vazio"
    expect(dadosFiscaisEfetivos({ origem: 0 }, { origem: 1 }).origem).toBe(0);
  });

  it('aviso "produto sem dados fiscais"', () => {
    expect(faltandoDadosFiscais(COMPLETO, 1)).toEqual([]);
    expect(faltandoDadosFiscais(VAZIO, null)).toEqual(['NCM', 'CFOP', 'CSOSN/CST', 'origem']);
    expect(faltandoDadosFiscais(COMPLETO, 3)).toEqual(['CST (está com CSOSN)']);
    const lista = produtosSemDadosFiscais(
      [
        { id: 'a', nome: 'Banana', codigoCurto: 1, fiscal: COMPLETO },
        { id: 'b', nome: 'Maçã', codigoCurto: 2, fiscal: { ...COMPLETO, ncm: null } },
      ],
      1,
    );
    expect(lista).toEqual([{ id: 'b', nome: 'Maçã', codigoCurto: 2, faltando: ['NCM'] }]);
  });
});

describe('CPF/CNPJ do consumidor', () => {
  it('CPF com dígito', () => {
    expect(cpfValido('529.982.247-25')).toBe(true);
    expect(cpfValido('529.982.247-24')).toBe(false);
    expect(cpfValido('111.111.111-11')).toBe(false);
  });

  it('CNPJ numérico e alfanumérico (2026)', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('11.222.333/0001-80')).toBe(false);
    expect(cnpjValido('12.ABC.345/01DE-35')).toBe(true);
    expect(cnpjValido('12.abc.345/01de-35')).toBe(true);
    expect(cnpjValido('12.ABC.345/01DE-36')).toBe(false);
    expect(cnpjValido('00000000000000')).toBe(false);
  });

  it('opcional: vazio = sem identificação', () => {
    expect(normalizarDocumentoConsumidor('')).toBeNull();
    expect(normalizarDocumentoConsumidor(null)).toBeNull();
    expect(normalizarDocumentoConsumidor('529.982.247-25')).toEqual({ tipo: 'CPF', numero: '52998224725' });
    expect(normalizarDocumentoConsumidor('11222333000181')).toEqual({ tipo: 'CNPJ', numero: '11222333000181' });
    expect(() => normalizarDocumentoConsumidor('52998224724')).toThrow(/CPF inválido/);
    expect(() => normalizarDocumentoConsumidor('11222333000180')).toThrow(/CNPJ inválido/);
    expect(() => normalizarDocumentoConsumidor('123')).toThrow(ErroValorInvalido);
  });

  it('formata', () => {
    expect(formatarDocumento({ tipo: 'CPF', numero: '52998224725' })).toBe('529.982.247-25');
    expect(formatarDocumento({ tipo: 'CNPJ', numero: '11222333000181' })).toBe('11.222.333/0001-81');
  });
});

describe('configuração da loja', () => {
  const base: ConfiguracaoFiscal = {
    ambiente: 'TESTE',
    cnpj: null,
    inscricaoEstadual: null,
    razaoSocial: null,
    crt: null,
    serie: 1,
    proximoNumero: 1,
    cscId: null,
  };

  it('IE de SP com os dois dígitos', () => {
    expect(ieSpValida('110.042.490.114')).toBe(true);
    expect(ieSpValida('110.042.491.114')).toBe(false);
    expect(ieSpValida('11004249011')).toBe(false);
  });

  it('valida e normaliza', () => {
    const c = validarConfiguracaoFiscal({ ...base, cnpj: '11.222.333/0001-81', inscricaoEstadual: '110.042.490.114', crt: 1, cscId: ' 000001 ' });
    expect(c.cnpj).toBe('11222333000181');
    expect(c.inscricaoEstadual).toBe('110042490114');
    expect(c.cscId).toBe('000001');
    expect(() => validarConfiguracaoFiscal({ ...base, serie: 890 })).toThrow(/série/);
    expect(() => validarConfiguracaoFiscal({ ...base, proximoNumero: 0 })).toThrow(ErroValorInvalido);
    expect(() => validarConfiguracaoFiscal({ ...base, cnpj: '123' })).toThrow(/CNPJ/);
    expect(() => validarConfiguracaoFiscal({ ...base, inscricaoEstadual: '110042490115' })).toThrow(/inscrição/);
  });

  it('checklist: hoje nada está pronto; com tudo preenchido fica pronto', () => {
    const hoje = { config: base, emissorSimulado: true, cscConfigurado: false, certificadoConfigurado: false, produtosSemDadosFiscais: 3 };
    expect(checklistFiscal(hoje).every((i) => !i.ok)).toBe(true);
    expect(prontoParaEmitirDeVerdade(hoje)).toBe(false);
    const pronto = {
      config: { ...base, ambiente: 'HOMOLOGACAO' as const, cnpj: '11222333000181', razaoSocial: 'CK', inscricaoEstadual: '110042490114', crt: 1 as const, cscId: '1' },
      emissorSimulado: false,
      cscConfigurado: true,
      certificadoConfigurado: true,
      produtosSemDadosFiscais: 0,
    };
    expect(prontoParaEmitirDeVerdade(pronto)).toBe(true);
    expect(prontoParaEmitirDeVerdade({ ...pronto, cscConfigurado: false })).toBe(false);
  });
});

describe('quais vendas podem emitir', () => {
  const venda = { status: 'CONCLUIDA', totalCentavos: 1000, quantidadeItens: 1 };
  it('concluída, com valor e sem nota emitida no ambiente', () => {
    expect(motivoNaoPodeEmitir(venda, [], 'TESTE')).toBeNull();
    expect(motivoNaoPodeEmitir({ ...venda, status: 'CANCELADA' }, [], 'TESTE')).toMatch(/cancelada/);
    expect(motivoNaoPodeEmitir({ ...venda, totalCentavos: 0 }, [], 'TESTE')).toMatch(/sem valor/);
    expect(motivoNaoPodeEmitir(venda, [{ status: 'AUTORIZADA', ambiente: 'TESTE', numero: 7 }], 'TESTE')).toMatch(/nº 7/);
    expect(motivoNaoPodeEmitir(venda, [{ status: 'CONTINGENCIA', ambiente: 'TESTE', numero: 7 }], 'TESTE')).not.toBeNull();
  });
  it('rejeitada, pendente ou cancelada não impedem; nota de teste não impede a de produção', () => {
    for (const status of ['REJEITADA', 'PENDENTE', 'CANCELADA'] as const) {
      expect(motivoNaoPodeEmitir(venda, [{ status, ambiente: 'TESTE', numero: 1 }], 'TESTE')).toBeNull();
    }
    expect(motivoNaoPodeEmitir(venda, [{ status: 'AUTORIZADA', ambiente: 'TESTE', numero: 1 }], 'PRODUCAO')).toBeNull();
  });
});

describe('rateio do desconto', () => {
  it('proporcional e com soma exata', () => {
    expect(ratearDesconto([1000, 1000, 1000], 100)).toEqual([34, 33, 33]);
    expect(ratearDesconto([863, 1398], 261)).toEqual([100, 161]);
    expect(ratearDesconto([500], 0)).toEqual([0]);
    const r = ratearDesconto([1, 2, 3, 4, 5], 7);
    expect(r.reduce((a, b) => a + b, 0)).toBe(7);
    expect(() => ratearDesconto([100], 101)).toThrow(ErroValorInvalido);
  });
});

describe('pedido de nota a partir da venda', () => {
  const venda: VendaParaNota = {
    id: 'v1',
    status: 'CONCLUIDA',
    quantidadeItens: 2,
    descontoCentavos: 61,
    totalCentavos: 2200,
    itens: [
      { produtoId: 'p1', codigoCurto: 12, nome: 'Banana prata', unidade: 'KG', quantidadeMilesimos: 1235, precoUnitarioCentavos: 699, subtotalCentavos: 863, fiscal: COMPLETO },
      { produtoId: 'p2', codigoCurto: 7, nome: 'Maçã gala', unidade: 'UN', quantidadeMilesimos: 2000, precoUnitarioCentavos: 699, subtotalCentavos: 1398, fiscal: VAZIO },
    ],
    pagamentos: [
      { forma: 'DINHEIRO', valorCentavos: 1200, recebidoCentavos: 2000 },
      { forma: 'CARTAO_DEBITO', valorCentavos: 1000 },
    ],
  };

  it('itens, unidade comercial, desconto rateado, tPag e troco', () => {
    const p = montarPedidoNota(venda, { tipo: 'CPF', numero: '52998224725' }, 1);
    expect(p.itens.map((i) => [i.numero, i.codigo, i.unidadeComercial, i.quantidadeComercial])).toEqual([
      [1, '12', 'KG', '1.2350'],
      [2, '7', 'UN', '2.0000'],
    ]);
    expect(p.itens.map((i) => i.descontoCentavos)).toEqual([23, 38]);
    expect(p.itens.reduce((s, i) => s + i.valorLiquidoCentavos, 0)).toBe(2200);
    expect(p.totalProdutosCentavos).toBe(2261);
    expect(p.pagamentos).toEqual([
      { tPag: '01', forma: 'DINHEIRO', valorCentavos: 2000, cartaoNaoIntegrado: false },
      { tPag: '04', forma: 'CARTAO_DEBITO', valorCentavos: 1000, cartaoNaoIntegrado: true },
    ]);
    expect(p.trocoCentavos).toBe(800);
    expect(p.consumidor?.numero).toBe('52998224725');
  });

  it('não inventa código fiscal: item sem dados vira pendência', () => {
    const p = montarPedidoNota(venda, null, 1);
    expect(p.itens[1]!.ncm).toBeNull();
    expect(p.pendencias).toEqual([{ numero: 2, descricao: 'Maçã gala', faltando: ['NCM', 'CFOP', 'CSOSN/CST', 'origem'] }]);
  });

  it('confere o total da venda', () => {
    expect(() => montarPedidoNota({ ...venda, totalCentavos: 2201 }, null, null)).toThrow(/não confere/);
  });

  it('unidade e quantidade comercial', () => {
    expect(unidadeComercial('BANDEJA')).toBe('BDJ');
    expect(unidadeComercial('XPTO')).toBe('XPTO');
    expect(quantidadeComercial(1)).toBe('0.0010');
  });
});

describe('chave de acesso', () => {
  it('44 caracteres com dígito módulo 11', () => {
    const chave = montarChaveAcesso({
      uf: '35',
      anoMes: '2612',
      cnpj: '11222333000181',
      modelo: '65',
      serie: 1,
      numero: 123,
      tipoEmissao: 1,
      codigoNumerico: '12345678',
    });
    expect(chave).toHaveLength(44);
    expect(chave.slice(0, 43)).toBe('3526121122233300018165001000000123112345678');
    expect(chaveAcessoValida(chave)).toBe(true);
    expect(chaveAcessoValida(chave.slice(0, 43) + String((Number(chave[43]) + 1) % 10))).toBe(false);
    expect(formatarChaveAcesso(chave).split(' ')).toHaveLength(11);
  });
  it('dígito: resto 0 ou 1 vira 0', () => {
    expect(digitoChaveAcesso('0'.repeat(43))).toBe(0);
  });
});

describe('cancelamento', () => {
  it('justificativa de 15 a 255 caracteres', () => {
    expect(() => validarJustificativaCancelamento('erro no valor')).toThrow(/15/);
    expect(validarJustificativaCancelamento('  cliente desistiu da compra  ')).toBe('cliente desistiu da compra');
    expect(() => validarJustificativaCancelamento('x'.repeat(256))).toThrow(/255/);
  });
  it('aviso de prazo (30 min)', () => {
    const agora = new Date('2026-12-08T15:00:00Z');
    expect(cancelamentoForaDoPrazo('2026-12-08T14:40:00Z', agora)).toBe(false);
    expect(cancelamentoForaDoPrazo('2026-12-08T14:29:00Z', agora)).toBe(true);
  });
});

describe('outros', () => {
  it('mês da exportação', () => {
    expect(validarMes('2026-02')).toEqual({ de: '2026-02-01', ate: '2026-02-28' });
    expect(validarMes('2026-12').ate).toBe('2026-12-31');
    expect(() => validarMes('2026-13')).toThrow(ErroValorInvalido);
  });
  it('permissões fiscais', () => {
    expect(pode('ADMIN', 'fiscal.configurar')).toBe(true);
    expect(pode('OPERADOR', 'fiscal.configurar')).toBe(false);
    expect(pode('OPERADOR', 'fiscal.emitir')).toBe(true);
    expect(pode('CONSULTA', 'fiscal.emitir')).toBe(false);
    expect(pode('CONSULTA', 'fiscal.consultar')).toBe(true);
    expect(pode('OPERADOR', 'fiscal.cancelar')).toBe(false);
  });
});
