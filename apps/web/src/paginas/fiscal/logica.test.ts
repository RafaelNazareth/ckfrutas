import { describe, expect, it } from 'vitest';
import { avisoAmbiente, montarDanfe, temDanfe } from './danfe.ts';
import { classeSelo, corpoConfig, corpoFiscal, formFiscal, inicioDoMes, mesDe, podeCancelar, podeReemitir, textoFaltando } from './logica.ts';
import { caminhoQr, matrizQr } from './qr.ts';
import type { NotaFiscal } from './tipos.ts';

const nota: NotaFiscal = {
  id: 'n1',
  vendaId: 'v1',
  vendaNumero: 12,
  vendaCancelada: false,
  vendaEm: '2026-12-07T15:00:00Z',
  ambiente: 'TESTE',
  semValorFiscal: true,
  emissor: 'teste',
  serie: 1,
  numero: 7,
  status: 'AUTORIZADA',
  statusRotulo: 'Autorizada',
  consumidor: '529.982.247-25',
  totalCentavos: 2200,
  chave: '35261211222333000181650010000001231123456780',
  protocolo: 'TESTE-7',
  codigoRetorno: null,
  mensagem: null,
  tentativas: 1,
  criadaEm: '2026-12-07T15:01:00Z',
  criadaPorNome: 'Ana',
  autorizadaEm: '2026-12-07T15:01:00Z',
  atualizadaEm: '2026-12-07T15:01:00Z',
  canceladaEm: null,
  canceladaPorNome: null,
  justificativaCancelamento: null,
  cancelamentoForaDoPrazo: false,
  qrCode: 'CK FRUTAS - NFC-E DE TESTE - SEM VALOR FISCAL',
  urlConsulta: null,
  emitente: { razaoSocial: null, cnpj: null, inscricaoEstadual: null },
  temXml: true,
  pedido: {
    vendaId: 'v1',
    consumidor: { tipo: 'CPF', numero: '52998224725' },
    itens: [
      {
        numero: 1,
        codigo: '12',
        descricao: 'Banana prata',
        ncm: null,
        cfop: null,
        situacaoTributaria: null,
        origem: null,
        unidadeComercial: 'KG',
        quantidadeMilesimos: 1235,
        quantidadeComercial: '1.2350',
        valorUnitarioCentavos: 699,
        valorBrutoCentavos: 863,
        descontoCentavos: 0,
        valorLiquidoCentavos: 863,
      },
    ],
    pagamentos: [{ tPag: '01', forma: 'DINHEIRO', valorCentavos: 1000, cartaoNaoIntegrado: false }],
    totalProdutosCentavos: 863,
    descontoCentavos: 0,
    totalCentavos: 863,
    trocoCentavos: 137,
    pendencias: [],
  },
};

describe('DANFE NFC-e', () => {
  it('modo de teste: aviso SEM VALOR FISCAL, consumidor, chave em grupos, itens', () => {
    const d = montarDanfe(nota);
    expect(d.aviso).toMatch(/SEM VALOR FISCAL/);
    expect(d.consumidor).toBe('CONSUMIDOR CPF: 529.982.247-25');
    expect(d.chave.split(' ')).toHaveLength(11);
    expect(d.itens[0]!.detalhe).toMatch(/^Cód\. 12 · 1,235 KG x R\$\s6,99$/);
    expect(d.identificacao).toMatch(/^NFC-e nº 000000007  Série 001 /);
    expect(d.consulta).toMatch(/não consulte/);
    expect(d.emitente[0]).toMatch(/não cadastrada/);
    expect(d.pagamentos).toEqual([{ rotulo: 'Dinheiro', valorCentavos: 1000 }]);
  });
  it('sem CPF e em produção', () => {
    const d = montarDanfe({ ...nota, consumidor: null, ambiente: 'PRODUCAO', semValorFiscal: false });
    expect(d.consumidor).toBe('CONSUMIDOR NÃO IDENTIFICADO');
    expect(d.aviso).toBeNull();
    expect(d.consulta).toMatch(/www\.nfce\.fazenda\.sp\.gov\.br\/consulta/);
    expect(avisoAmbiente('HOMOLOGACAO')).toMatch(/HOMOLOGAÇÃO/);
  });
  it('só tem DANFE com chave', () => {
    expect(temDanfe(nota)).toBe(true);
    expect(temDanfe({ status: 'REJEITADA', chave: null })).toBe(false);
  });
});

describe('telas fiscais', () => {
  it('ações por status', () => {
    expect(podeReemitir({ status: 'REJEITADA' })).toBe(true);
    expect(podeReemitir({ status: 'AUTORIZADA' })).toBe(false);
    expect(podeCancelar({ status: 'AUTORIZADA' })).toBe(true);
    expect(podeCancelar({ status: 'CANCELADA' })).toBe(false);
    expect(classeSelo('REJEITADA')).toContain('perigo');
  });
  it('mês e período', () => {
    expect(mesDe('2026-12-08')).toBe('2026-12');
    expect(inicioDoMes('2026-12-08')).toBe('2026-12-01');
  });
  it('formulário fiscal: vazio vira null (herdar da categoria); origem 0 é valor', () => {
    expect(corpoFiscal(formFiscal(null))).toEqual({ ncm: null, cfop: null, situacaoTributaria: null, origem: null });
    expect(corpoFiscal({ ncm: ' 0803.90.00 ', cfop: '5102', situacaoTributaria: '102', origem: '0' })).toEqual({
      ncm: '0803.90.00',
      cfop: '5102',
      situacaoTributaria: '102',
      origem: 0,
    });
    expect(formFiscal({ ncm: null, cfop: null, situacaoTributaria: null, origem: 0 }).origem).toBe('0');
    expect(textoFaltando([])).toBe('');
    expect(textoFaltando(['NCM', 'CFOP'])).toBe('Falta: NCM, CFOP');
  });
  it('formulário da configuração', () => {
    const c = corpoConfig({ ambiente: 'TESTE', cnpj: '', inscricaoEstadual: ' ', razaoSocial: 'CK', crt: '1', serie: '1', proximoNumero: '1.000', cscId: '' });
    expect(c).toEqual({ ambiente: 'TESTE', cnpj: null, inscricaoEstadual: null, razaoSocial: 'CK', crt: 1, serie: 1, proximoNumero: 1000, cscId: null });
  });
});

describe('QR Code', () => {
  it('matriz quadrada e caminho SVG', () => {
    const m = matrizQr('NFC-E DE TESTE');
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((l) => l.length === m.length)).toBe(true);
    expect(caminhoQr(m)).toMatch(/^M\d+ \d+h1v1h-1z/);
  });
});
