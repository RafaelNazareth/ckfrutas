/**
 * Motor da balança: pede o peso de tempos em tempos, junta os bytes, decodifica e avisa quem estiver ouvindo.
 * Não sabe de React nem de Web Serial: recebe um `Transporte` (porta serial de verdade ou balança simulada).
 *
 * Regras para nunca travar o caixa:
 *  - nada aqui lança erro para fora; falhas viram `conexao` + `mensagem`;
 *  - sem resposta por alguns pedidos → SEM_RESPOSTA (o caixa volta ao peso digitado);
 *  - leitura que cai (cabo solto, adaptador USB tirado) → PERDIDA e tenta religar sozinho a cada poucos segundos.
 */
import { tempoSemResposta } from './config.ts';
import {
  avaliarEstabilidade,
  bytesParaHex,
  bytesParaTextoVisivel,
  decodificarQuadro,
  estabilidadeInicial,
  extrairQuadros,
  pedidoDoProtocolo,
  type Leitura,
  type ProtocoloBalanca,
  type SituacaoPeso,
} from './protocolos.ts';

export interface Transporte {
  /** Texto curto para a tela ("Balança simulada", "USB 067B:2303"). */
  descricao: string;
  escrever(bytes: Uint8Array): Promise<void>;
  /** Fica lendo até `fechar()` (resolve) ou até a porta cair (rejeita). */
  ler(aoReceber: (bytes: Uint8Array) => void): Promise<void>;
  fechar(): Promise<void>;
}

/** Erro ao abrir: `tentarDeNovo=false` quando não adianta insistir sozinho (ex.: nenhuma porta autorizada). */
export class ErroAbrirBalanca extends Error {
  constructor(
    message: string,
    readonly tentarDeNovo: boolean,
  ) {
    super(message);
  }
}

export type ConexaoBalanca = 'DESLIGADA' | 'CONECTANDO' | 'CONECTADA' | 'SEM_RESPOSTA' | 'PERDIDA';

export interface RegistroBytes {
  direcao: 'TX' | 'RX';
  em: number;
  hex: string;
  texto: string;
}

export interface EstadoBalanca {
  conexao: ConexaoBalanca;
  descricao: string | null;
  /** Peso como o caixa deve mostrar (null quando não está conectada). */
  situacao: SituacaoPeso | null;
  /** Último problema, em português, para a tela. */
  mensagem: string | null;
  ultimoQuadro: { hex: string; texto: string; leitura: Leitura } | null;
  /** Últimos bytes enviados/recebidos (Testar leitura). */
  registro: RegistroBytes[];
}

export interface ConfigMotor {
  protocolo: ProtocoloBalanca;
  intervaloMs: number;
  leiturasEstaveis: number;
  casasDecimais: number;
  enviarPedido: boolean;
}

export interface OpcoesMotor {
  abrir: () => Promise<Transporte>;
  config: ConfigMotor;
  /** Espera entre tentativas de religar (ms). */
  tentarDeNovoMs?: number;
  agora?: () => number;
}

export const ESTADO_DESLIGADO: EstadoBalanca = {
  conexao: 'DESLIGADA',
  descricao: null,
  situacao: null,
  mensagem: null,
  ultimoQuadro: null,
  registro: [],
};

const MAX_REGISTRO = 40;

export class MotorBalanca {
  private estado: EstadoBalanca = ESTADO_DESLIGADO;
  private readonly ouvintes = new Set<(e: EstadoBalanca) => void>();
  private transporte: Transporte | null = null;
  /** Muda a cada conexão: callbacks de uma conexão velha são ignorados. */
  private geracao = 0;
  private tique: ReturnType<typeof setInterval> | null = null;
  private religar: ReturnType<typeof setTimeout> | null = null;
  private resto: Uint8Array = new Uint8Array(0);
  private estab = estabilidadeInicial();
  private ultimoQuadroEm = 0;
  private readonly agora: () => number;

  constructor(private readonly opcoes: OpcoesMotor) {
    this.agora = opcoes.agora ?? (() => Date.now());
  }

  obter = (): EstadoBalanca => this.estado;

  ouvir = (fn: (e: EstadoBalanca) => void): (() => void) => {
    this.ouvintes.add(fn);
    return () => this.ouvintes.delete(fn);
  };

  /** Abre o transporte e começa a pedir peso. Devolve true se conectou. */
  async conectar(): Promise<boolean> {
    this.pararTimers();
    const geracao = ++this.geracao;
    await this.fecharTransporte();
    this.mudar({ conexao: 'CONECTANDO', situacao: null, mensagem: null });
    let t: Transporte;
    try {
      t = await this.opcoes.abrir();
    } catch (e) {
      if (geracao !== this.geracao) return false;
      const insistir = !(e instanceof ErroAbrirBalanca) || e.tentarDeNovo;
      this.mudar({ conexao: insistir ? 'PERDIDA' : 'DESLIGADA', mensagem: textoErro(e) });
      if (insistir) this.agendarReligar();
      return false;
    }
    if (geracao !== this.geracao) {
      void t.fechar().catch(() => {});
      return false;
    }
    this.transporte = t;
    this.resto = new Uint8Array(0);
    this.estab = estabilidadeInicial();
    this.ultimoQuadroEm = this.agora();
    this.mudar({ conexao: 'CONECTADA', descricao: t.descricao, mensagem: null });
    t.ler((b) => geracao === this.geracao && this.receber(b)).then(
      () => geracao === this.geracao && this.perdeu('A balança fechou a conexão'),
      (e) => geracao === this.geracao && this.perdeu(textoErro(e)),
    );
    this.tique = setInterval(() => this.aCadaTique(geracao), this.opcoes.config.intervaloMs);
    this.aCadaTique(geracao);
    return true;
  }

  /** Desliga de vez (não tenta religar). */
  async desligar(): Promise<void> {
    this.geracao++;
    this.pararTimers();
    await this.fecharTransporte();
    this.mudar({ ...ESTADO_DESLIGADO, registro: this.estado.registro });
  }

  private aCadaTique(geracao: number) {
    if (geracao !== this.geracao || !this.transporte) return;
    const { config } = this.opcoes;
    const pedido = config.enviarPedido ? pedidoDoProtocolo(config.protocolo) : null;
    if (pedido) {
      this.registrar('TX', pedido);
      this.transporte.escrever(pedido).catch((e) => geracao === this.geracao && this.perdeu(textoErro(e)));
    }
    if (this.estado.conexao === 'CONECTADA' && this.agora() - this.ultimoQuadroEm > tempoSemResposta(config)) {
      this.estab = estabilidadeInicial();
      this.mudar({
        conexao: 'SEM_RESPOSTA',
        situacao: null,
        mensagem: 'A balança não responde. Confira se está ligada, o cabo e o protocolo/velocidade na configuração.',
      });
    }
  }

  private receber(bytes: Uint8Array) {
    this.registrar('RX', bytes);
    const junto = new Uint8Array(this.resto.length + bytes.length);
    junto.set(this.resto);
    junto.set(bytes, this.resto.length);
    const { quadros, resto } = extrairQuadros(junto, this.opcoes.config.protocolo);
    this.resto = resto;
    if (quadros.length === 0) return;
    let situacao: SituacaoPeso | null = this.estado.situacao;
    let ultimo: EstadoBalanca['ultimoQuadro'] = null;
    for (const q of quadros) {
      const leitura = decodificarQuadro(this.opcoes.config.protocolo, q, { casasDecimais: this.opcoes.config.casasDecimais });
      const r = avaliarEstabilidade(this.estab, leitura, this.opcoes.config.leiturasEstaveis);
      this.estab = r.estado;
      situacao = r.situacao;
      ultimo = { hex: bytesParaHex(q), texto: bytesParaTextoVisivel(q), leitura };
    }
    this.ultimoQuadroEm = this.agora();
    this.mudar({ conexao: 'CONECTADA', situacao, ultimoQuadro: ultimo, mensagem: null });
  }

  private perdeu(mensagem: string) {
    this.geracao++;
    this.pararTimers();
    void this.fecharTransporte();
    this.mudar({ conexao: 'PERDIDA', situacao: null, mensagem: `Balança desconectada: ${mensagem}` });
    this.agendarReligar();
  }

  private agendarReligar() {
    if (this.religar) clearTimeout(this.religar);
    this.religar = setTimeout(() => {
      this.religar = null;
      void this.conectar();
    }, this.opcoes.tentarDeNovoMs ?? 3000);
  }

  private pararTimers() {
    if (this.tique) clearInterval(this.tique);
    if (this.religar) clearTimeout(this.religar);
    this.tique = null;
    this.religar = null;
  }

  private async fecharTransporte() {
    const t = this.transporte;
    this.transporte = null;
    if (t) await t.fechar().catch(() => {});
  }

  private registrar(direcao: 'TX' | 'RX', bytes: Uint8Array) {
    const item = { direcao, em: this.agora(), hex: bytesParaHex(bytes), texto: bytesParaTextoVisivel(bytes) };
    this.mudar({ registro: [...this.estado.registro, item].slice(-MAX_REGISTRO) });
  }

  private mudar(parte: Partial<EstadoBalanca>) {
    this.estado = { ...this.estado, ...parte };
    for (const fn of this.ouvintes) fn(this.estado);
  }
}

function textoErro(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return 'erro desconhecido';
}
