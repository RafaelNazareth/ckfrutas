import { describe, expect, it } from 'vitest';
import { CONFIG_ENTREGA_PADRAO, calcularTaxaEntrega, custoPorKm, type ConfigEntrega, type CustosVeiculo } from '../src/index.ts';

const cfg: ConfigEntrega = {
  taxaBase: 500, // R$ 5,00
  porKm: 150, // R$ 1,50/km
  taxaMinima: 800, // R$ 8,00
  arredondarPara: 50, // R$ 0,50
  raioMaximoVarejoKm: 15,
  raioGratisAtacadoKm: 5,
};

function taxa(km: number, c: ConfigEntrega = cfg): number {
  const r = calcularTaxaEntrega(km, 'VAREJO', c);
  if (r.situacao !== 'COBRAR') throw new Error(`esperado COBRAR, veio ${r.situacao}`);
  return r.taxa;
}

describe('taxa de entrega — varejo (RN-PED-09)', () => {
  it('base + R$/km × km: 10 km → 5,00 + 15,00 = R$ 20,00', () => {
    expect(taxa(10)).toBe(2000);
  });

  it('aplica a taxa mínima em distâncias curtas', () => {
    expect(taxa(0)).toBe(800);
    expect(taxa(1)).toBe(800); // 6,50 → mínimo 8,00
    expect(taxa(2)).toBe(800); // 8,00
  });

  it('arredonda PARA CIMA ao múltiplo de R$ 0,50', () => {
    expect(taxa(2.1)).toBe(850); // 8,15 → 8,50
    expect(taxa(3.3)).toBe(1000); // 9,95 → 10,00
    expect(taxa(4)).toBe(1100); // 11,00 exato não sobe
    expect(taxa(7.35)).toBe(1650); // 5 + 11,025 = 16,025 → 16,50
  });

  it('resultado sempre múltiplo do passo, ≥ mínimo e ≥ fórmula bruta', () => {
    for (let km = 0; km <= 15; km += 0.37) {
      const t = taxa(km);
      expect(t % 50).toBe(0);
      expect(t).toBeGreaterThanOrEqual(800);
      expect(t).toBeGreaterThanOrEqual(500 + 150 * km - 0.5);
      expect(t - Math.max(800, 500 + 150 * km)).toBeLessThan(50 + 0.5);
    }
  });

  it('taxa não diminui quando a distância aumenta', () => {
    let anterior = 0;
    for (let km = 0; km <= 15; km += 0.1) {
      const t = taxa(km);
      expect(t).toBeGreaterThanOrEqual(anterior);
      anterior = t;
    }
  });

  it('mínimo que não é múltiplo do passo também é arredondado para cima', () => {
    expect(taxa(0, { ...cfg, taxaMinima: 820 })).toBe(850);
  });

  it('arredondarPara 1 (ou 0) = sem arredondar', () => {
    expect(taxa(2.1, { ...cfg, arredondarPara: 1 })).toBe(815);
    expect(taxa(2.1, { ...cfg, arredondarPara: 0 })).toBe(815);
  });

  it('no limite do raio máximo ainda cobra; acima é FORA_DA_AREA', () => {
    expect(calcularTaxaEntrega(15, 'VAREJO', cfg)).toEqual({ situacao: 'COBRAR', taxa: 2750, distanciaKm: 15 });
    expect(calcularTaxaEntrega(15.01, 'VAREJO', cfg)).toEqual({ situacao: 'FORA_DA_AREA', distanciaKm: 15.01 });
    expect(calcularTaxaEntrega(40, 'VAREJO', cfg).situacao).toBe('FORA_DA_AREA');
  });

  it('taxa é sempre inteiro em centavos', () => {
    for (const km of [0.1, 1.234, 3.333, 9.99, 12.345]) {
      expect(Number.isInteger(taxa(km, { ...cfg, arredondarPara: 1, porKm: 133 }))).toBe(true);
    }
  });

  it('distância inválida é recusada', () => {
    expect(() => calcularTaxaEntrega(-1, 'VAREJO', cfg)).toThrow();
    expect(() => calcularTaxaEntrega(Number.NaN, 'VAREJO', cfg)).toThrow();
    expect(() => calcularTaxaEntrega(Number.POSITIVE_INFINITY, 'ATACADO', cfg)).toThrow();
  });

  it('usa a config padrão quando nenhuma é passada', () => {
    expect(calcularTaxaEntrega(10, 'VAREJO')).toEqual(calcularTaxaEntrega(10, 'VAREJO', CONFIG_ENTREGA_PADRAO));
  });

  it('config padrão: atacado grátis até 5 km (regra confirmada pela cliente)', () => {
    expect(CONFIG_ENTREGA_PADRAO.raioGratisAtacadoKm).toBe(5);
  });
});

describe('taxa de entrega — atacado (RN-PED-10)', () => {
  it.each([0, 1, 4.99, 5])('%s km → GRÁTIS', (km) => {
    expect(calcularTaxaEntrega(km, 'ATACADO', cfg)).toEqual({ situacao: 'GRATIS', taxa: 0, distanciaKm: km });
  });

  it.each([5.01, 6, 15, 80, 400])('%s km → A_COMBINAR (nunca FORA_DA_AREA: vão para SP toda e além)', (km) => {
    expect(calcularTaxaEntrega(km, 'ATACADO', cfg)).toEqual({ situacao: 'A_COMBINAR', distanciaKm: km });
  });
});

describe('custoPorKm (ajuda a definir o R$/km)', () => {
  const base: CustosVeiculo = {
    combustivelPorLitro: 600, // R$ 6,00/l
    kmPorLitro: 10,
    desgastePorKm: 0,
    custoHoraEntregador: 0,
    velocidadeMediaKmh: 30,
    idaEVolta: false,
  };

  it('só combustível: R$ 6/l ÷ 10 km/l = R$ 0,60 por km', () => {
    expect(custoPorKm(base)).toBe(60);
  });

  it('ida e volta dobra: R$ 1,20 por km de distância até o cliente', () => {
    expect(custoPorKm({ ...base, idaEVolta: true })).toBe(120);
  });

  it('soma desgaste e tempo do entregador', () => {
    // 60 + 20 + (R$ 30/h ÷ 30 km/h = 100) = 180; ida e volta = 360
    expect(custoPorKm({ ...base, desgastePorKm: 20, custoHoraEntregador: 3000, idaEVolta: true })).toBe(360);
  });

  it('arredonda para cima ao centavo (nunca subestima o custo)', () => {
    // 599 / 10 = 59,9 → 60
    expect(custoPorKm({ ...base, combustivelPorLitro: 599 })).toBe(60);
    // 600 / 11 = 54,54… → 55
    expect(custoPorKm({ ...base, kmPorLitro: 11 })).toBe(55);
  });

  it('exemplo completo usado como R$/km gera taxa coerente', () => {
    const porKm = custoPorKm({ ...base, idaEVolta: true }); // 120
    const r = calcularTaxaEntrega(10, 'VAREJO', { ...cfg, porKm });
    expect(r).toEqual({ situacao: 'COBRAR', taxa: 1700, distanciaKm: 10 }); // 5 + 12 = 17
  });

  it('recusa consumo ou velocidade zero/negativos', () => {
    expect(() => custoPorKm({ ...base, kmPorLitro: 0 })).toThrow();
    expect(() => custoPorKm({ ...base, kmPorLitro: -5 })).toThrow();
    expect(() => custoPorKm({ ...base, velocidadeMediaKmh: 0 })).toThrow();
  });

  // BUG: NaN passa pela validação (NaN <= 0 é false) e o resultado é NaN, que vira "R$ NaN" na tela.
  it('BUG: recusa consumo/velocidade não numéricos (NaN)', () => {
    expect(() => custoPorKm({ ...base, kmPorLitro: Number.NaN })).toThrow();
    expect(() => custoPorKm({ ...base, velocidadeMediaKmh: Number.NaN })).toThrow();
  });
});
