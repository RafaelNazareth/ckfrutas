/**
 * Ponto de extensão da balança do caixa.
 *
 * ETAPA C do doc 18 (§18.1 e §18.4) — FEITA em 12/11/2026 com simulador; o modelo real ainda aguarda a foto
 * (Q-004b / Q-042). Leitura pela Web Serial API (Chrome/Edge de computador) com protocolo configurável
 * (Toledo Prix, Toledo P03, Filizola, texto Urano/Elgin/genérico) ou balança SIMULADA. Tudo em `./balanca/`:
 *  - protocolos.ts (puro, testado): bytes → peso/estado; estabilidade (N leituras iguais);
 *  - motor.ts: pede o peso, junta bytes, tempo limite, religa sozinho; simulador.ts; webSerial.ts;
 *  - servico.ts + useBalanca.ts: a balança deste computador para o caixa; JanelaBalanca.tsx: configurar e testar.
 *
 * Contrato (mantido): o caixa chama aqui e, se vier um número, inclui o item com `origemPeso: 'BALANCA'`.
 * Com balança conectada o caixa mostra o peso ao vivo e chama esta função no Enter (peso já estável).
 *
 * @returns peso em milésimos de kg (1 kg = 1000), ou null quando não há balança ou ela não mandou peso estável.
 */
import { balancaPronta, pesoConfirmavel } from './balanca/apresentacao.ts';
import { estadoBalanca, modoEfetivo } from './balanca/servico.ts';

export async function obterPesoDaBalanca(): Promise<number | null> {
  const e = estadoBalanca();
  if (!balancaPronta(modoEfetivo(), e)) return null;
  return pesoConfirmavel(e.situacao);
}
