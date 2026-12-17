/**
 * Freio contra adivinhação de senha (achado do preparo para produção, 12/11/2026).
 * - 5 erros no mesmo login VINDOS DO MESMO endereço em 15 min → esse par (login, endereço) fica bloqueado por 15 min.
 *   Antes era o login de qualquer endereço: um anônimo trancava a dona fora com 5 tentativas (achados auth-02/infra-02,
 *   17/12/2026). A API em PHP (produção) também atrasa ~1 s cada tentativa num login com 10+ erros (Limites.php).
 * - 20 erros do mesmo endereço IP em 15 min → o endereço fica bloqueado por 15 min (robô testando vários logins).
 * Acerto zera a contagem do par. Fica em memória: reiniciar a API zera tudo (aceitável para uma loja,
 * com uma API só; com várias instâncias, mover para o banco).
 */
const JANELA_MS = 15 * 60_000;
const BLOQUEIO_MS = 15 * 60_000;
const MAX_POR_LOGIN = 5;
const MAX_POR_IP = 20;

interface Registro {
  erros: number[];
  bloqueadoAte: number | null;
}

export class LimiteLogin {
  private readonly porLogin = new Map<string, Registro>();
  private readonly porIp = new Map<string, Registro>();
  private readonly agora: () => number;

  constructor(opcoes: { agora?: () => number } = {}) {
    this.agora = opcoes.agora ?? Date.now;
  }

  /** Instante (ms) até quando está bloqueado, ou null se pode tentar. */
  bloqueadoAte(login: string, ip: string): number | null {
    const t = this.agora();
    const ate = Math.max(this.ativo(this.porLogin, par(login, ip), t), this.ativo(this.porIp, ip, t));
    return ate > t ? ate : null;
  }

  falhou(login: string, ip: string): void {
    const t = this.agora();
    this.contar(this.porLogin, par(login, ip), t, MAX_POR_LOGIN);
    this.contar(this.porIp, ip, t, MAX_POR_IP);
    if (this.porLogin.size + this.porIp.size > 10_000) this.limpar(t);
  }

  acertou(login: string, ip: string): void {
    this.porLogin.delete(par(login, ip));
  }

  private ativo(mapa: Map<string, Registro>, k: string, t: number): number {
    const r = mapa.get(k);
    if (!r?.bloqueadoAte) return 0;
    if (r.bloqueadoAte <= t) {
      mapa.delete(k);
      return 0;
    }
    return r.bloqueadoAte;
  }

  private contar(mapa: Map<string, Registro>, k: string, t: number, maximo: number): void {
    const r = mapa.get(k) ?? { erros: [], bloqueadoAte: null };
    r.erros = r.erros.filter((e) => t - e < JANELA_MS);
    r.erros.push(t);
    if (r.erros.length >= maximo) {
      r.bloqueadoAte = t + BLOQUEIO_MS;
      r.erros = [];
    }
    mapa.set(k, r);
  }

  /** Evita crescer sem limite: tira registros vencidos. */
  private limpar(t: number): void {
    for (const mapa of [this.porLogin, this.porIp]) {
      for (const [k, r] of mapa) {
        if ((!r.bloqueadoAte || r.bloqueadoAte <= t) && r.erros.every((e) => t - e >= JANELA_MS)) mapa.delete(k);
      }
    }
  }
}

function chave(login: string): string {
  return login.trim().toLowerCase();
}

function par(login: string, ip: string): string {
  return `${chave(login)}|${ip}`;
}
