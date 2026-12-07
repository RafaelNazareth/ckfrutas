/**
 * A balança deste computador (uma só, viva enquanto a aba estiver aberta): configuração + motor + simulador.
 * O caixa e a janela de configuração usam isto pelo gancho `useBalanca` (useBalanca.ts).
 */
import { gravarConfig, lerConfig, type ConfigBalanca } from './config.ts';
import { ESTADO_DESLIGADO, MotorBalanca, type EstadoBalanca } from './motor.ts';
import { BalancaSimulada } from './simulador.ts';
import { procurarVelocidade, type ResultadoSondagem } from './sondagem.ts';
import { abrirPortaSerial, aoMudarPortas, temWebSerial } from './webSerial.ts';

function armazenamento(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let config: ConfigBalanca = lerConfig(armazenamento());
let motor: MotorBalanca | null = null;
let soltarMotor: (() => void) | null = null;
let estado: EstadoBalanca = ESTADO_DESLIGADO;
const ouvintes = new Set<() => void>();
/** O "aparelho" simulado (fica o mesmo entre reconexões, como uma balança de verdade). */
export const simulador = new BalancaSimulada();

function avisar() {
  for (const fn of ouvintes) fn();
}

export function ouvirBalanca(fn: () => void): () => void {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}
export const estadoBalanca = (): EstadoBalanca => estado;
export const configBalanca = (): ConfigBalanca => config;

/** O modo SERIAL só vale com Web Serial; sem ela, a configuração guardada vira "sem balança" na prática. */
export function modoEfetivo(c: ConfigBalanca = config): ConfigBalanca['modo'] {
  return c.modo === 'SERIAL' && !temWebSerial() ? 'NENHUMA' : c.modo;
}

function criarMotor(c: ConfigBalanca): MotorBalanca | null {
  const modo = modoEfetivo(c);
  if (modo === 'NENHUMA') return null;
  const simulada = modo === 'SIMULADA';
  return new MotorBalanca({
    // A simulada sempre fala Toledo Prix (é o que ela imita), com qualquer protocolo escolhido para a real.
    config: simulada
      ? { protocolo: 'TOLEDO', intervaloMs: c.intervaloMs, leiturasEstaveis: c.leiturasEstaveis, casasDecimais: 3, enviarPedido: true }
      : c,
    abrir: simulada ? () => simulador.abrir() : () => abrirPortaSerial(config),
  });
}

async function trocarMotor(c: ConfigBalanca) {
  soltarMotor?.();
  soltarMotor = null;
  const velho = motor;
  motor = null;
  if (velho) await velho.desligar();
  motor = criarMotor(c);
  estado = motor ? motor.obter() : ESTADO_DESLIGADO;
  avisar();
  if (!motor) return;
  const m = motor;
  const parar = m.ouvir((e) => {
    estado = e;
    avisar();
  });
  // Aparelho USB ligado de novo: tenta já (sem esperar a próxima tentativa automática).
  const pararUsb = aoMudarPortas(() => {
    if (m === motor && m.obter().conexao !== 'CONECTADA') void m.conectar();
  });
  soltarMotor = () => {
    parar();
    pararUsb();
  };
  await m.conectar();
}

let iniciada = false;
/** Ao abrir o caixa: liga a balança configurada (porta já autorizada; nunca abre a janela de escolher porta). */
export function iniciarBalanca(): void {
  if (iniciada) return;
  iniciada = true;
  void trocarMotor(config);
}

/** Salva a configuração neste computador e reconecta com ela. */
export async function aplicarConfig(nova: ConfigBalanca): Promise<void> {
  config = nova;
  gravarConfig(armazenamento(), nova);
  iniciada = true;
  await trocarMotor(nova);
}

/**
 * "Procurar velocidade" (doc 26): solta a porta, testa cada velocidade com a configuração `base` e, achando,
 * salva a velocidade que respondeu e reconecta. Não achando, volta a ligar com a configuração que já estava.
 */
export async function procurarVelocidadeDaBalanca(base: ConfigBalanca, aoTentar?: (baud: number) => void): Promise<ResultadoSondagem> {
  // A porta só abre uma vez: o motor precisa largar antes.
  soltarMotor?.();
  soltarMotor = null;
  const velho = motor;
  motor = null;
  if (velho) await velho.desligar();
  estado = { ...ESTADO_DESLIGADO, mensagem: 'Procurando a velocidade da balança…' };
  avisar();
  const r = await procurarVelocidade({
    abrir: (baudRate) => abrirPortaSerial({ ...base, baudRate: baudRate as ConfigBalanca['baudRate'] }),
    protocolo: base.protocolo,
    casasDecimais: base.casasDecimais,
    aoTentar,
  });
  if (r.achou) await aplicarConfig({ ...base, modo: 'SERIAL', baudRate: r.baudRate as ConfigBalanca['baudRate'] });
  else await trocarMotor(config);
  return r;
}

/** Tentar de novo agora (botão "Reconectar"). */
export async function reconectarBalanca(): Promise<void> {
  if (motor) await motor.conectar();
  else await trocarMotor(config);
}

/** Na simulada: o operador "põe o produto no prato" quando o caixa passa a esperar o peso. */
export function produtoNoPrato(): void {
  if (modoEfetivo() === 'SIMULADA' && !simulador.prato) simulador.colocar();
}
/** Na simulada: tira o produto quando o item entra na venda (ou o operador desiste). */
export function pratoLivre(): void {
  if (modoEfetivo() === 'SIMULADA') simulador.retirar();
}
