/**
 * Aviso de pedido novo do site (doc 14: "painel de pedidos + aviso de pedido novo").
 * O menu já confere a cada 30 s quantos pedidos pagos estão para separar; quando o número SOBE, a tela toca um
 * som curto e mostra um aviso. A primeira leitura não avisa (os pedidos já estavam lá).
 */
export function textoNovosPedidos(anterior: number | null, atual: number): string | null {
  if (anterior === null || atual <= anterior) return null;
  const novos = atual - anterior;
  const inicio = novos === 1 ? 'Novo pedido pago no site.' : `${novos} novos pedidos pagos no site.`;
  return `${inicio} ${atual} para separar.`;
}

/** Dois toques curtos (Web Audio, sem arquivo de som). Se o navegador bloquear o som, só o aviso aparece. */
export function tocarSomDePedido(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.22].forEach((atraso, i) => {
      const osc = ctx.createOscillator();
      const vol = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = i === 0 ? 880 : 1175;
      const t = ctx.currentTime + atraso;
      vol.gain.setValueAtTime(0.0001, t);
      vol.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      vol.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(vol).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    /* sem som: o aviso na tela basta */
  }
}
