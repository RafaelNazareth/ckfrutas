import { ErroValorInvalido, type Centavos } from './dinheiro.ts';

/**
 * Taxa de entrega (RF-065, RN-PED-09/10; resposta da cliente em 05/11/2026, pergunta 8).
 * Varejo: taxa = base + R$/km × km de rota, com mínimo, arredondamento e raio máximo.
 * Atacado: grátis até 5 km; acima disso, "a combinar".
 * Os VALORES da fórmula ainda não foram definidos pela cliente (Q-040): ficam em configuração.
 */

export interface ConfigEntrega {
  taxaBase: Centavos;
  porKm: Centavos;
  taxaMinima: Centavos;
  /** Arredonda a taxa PARA CIMA ao múltiplo informado (ex.: 50 → R$ x,00 ou x,50). 1 = sem arredondar. */
  arredondarPara: Centavos;
  raioMaximoVarejoKm: number;
  raioGratisAtacadoKm: number;
}

export const CONFIG_ENTREGA_PADRAO: ConfigEntrega = {
  // Valores provisórios para desenvolvimento. Substituir pelos aprovados pela cliente.
  taxaBase: 500,
  porKm: 150,
  taxaMinima: 800,
  arredondarPara: 50,
  raioMaximoVarejoKm: 15,
  raioGratisAtacadoKm: 5,
};

export type ResultadoTaxa =
  | { situacao: 'COBRAR'; taxa: Centavos; distanciaKm: number }
  | { situacao: 'GRATIS'; taxa: 0; distanciaKm: number }
  | { situacao: 'A_COMBINAR'; distanciaKm: number }
  | { situacao: 'FORA_DA_AREA'; distanciaKm: number };

export function calcularTaxaEntrega(
  distanciaKm: number,
  tipoCliente: 'VAREJO' | 'ATACADO',
  config: ConfigEntrega = CONFIG_ENTREGA_PADRAO,
): ResultadoTaxa {
  if (!Number.isFinite(distanciaKm) || distanciaKm < 0) throw new ErroValorInvalido('distância inválida');
  if (tipoCliente === 'ATACADO') {
    return distanciaKm <= config.raioGratisAtacadoKm
      ? { situacao: 'GRATIS', taxa: 0, distanciaKm }
      : { situacao: 'A_COMBINAR', distanciaKm };
  }
  if (distanciaKm > config.raioMaximoVarejoKm) return { situacao: 'FORA_DA_AREA', distanciaKm };
  const bruta = config.taxaBase + Math.round(config.porKm * distanciaKm);
  const comMinimo = Math.max(bruta, config.taxaMinima);
  const passo = Math.max(1, config.arredondarPara);
  const taxa = Math.ceil(comMinimo / passo) * passo;
  return { situacao: 'COBRAR', taxa, distanciaKm };
}

export interface CustosVeiculo {
  /** Preço do litro de combustível. */
  combustivelPorLitro: Centavos;
  kmPorLitro: number;
  /** Pneus, óleo, manutenção, por km (estimativa). */
  desgastePorKm: Centavos;
  /** Quanto custa 1 hora do entregador (0 se for o próprio dono). */
  custoHoraEntregador: Centavos;
  velocidadeMediaKmh: number;
  /** Ida e volta: a entrega gera o dobro de km rodados. */
  idaEVolta: boolean;
}

/**
 * Ajuda a cliente a definir o "R$ por km" (ela pediu: "eu não sei fazer esse cálculo").
 * Devolve o custo por km DE DISTÂNCIA ATÉ O CLIENTE (já considerando a volta, se marcado).
 */
export function custoPorKm(c: CustosVeiculo): Centavos {
  const valores = [c.combustivelPorLitro, c.kmPorLitro, c.desgastePorKm, c.custoHoraEntregador, c.velocidadeMediaKmh];
  if (!valores.every(Number.isFinite) || valores.some((v) => v < 0)) {
    throw new ErroValorInvalido('os custos devem ser números válidos e não negativos');
  }
  if (c.kmPorLitro <= 0 || c.velocidadeMediaKmh <= 0) {
    throw new ErroValorInvalido('consumo (km/l) e velocidade média devem ser maiores que zero');
  }
  const combustivel = c.combustivelPorLitro / c.kmPorLitro;
  const tempo = c.custoHoraEntregador / c.velocidadeMediaKmh;
  const porKmRodado = combustivel + c.desgastePorKm + tempo;
  return Math.ceil(porKmRodado * (c.idaEVolta ? 2 : 1));
}
