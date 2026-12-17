/** Imprime uma página HTML pronta num iframe escondido (sem janela nova, que o navegador pode bloquear). */
export function imprimirHtml(html: string): void {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  f.onload = () => {
    f.contentWindow?.focus();
    f.contentWindow?.print();
    setTimeout(() => f.remove(), 60_000);
  };
  f.srcdoc = html;
  document.body.appendChild(f);
}
