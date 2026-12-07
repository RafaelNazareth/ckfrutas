/** Ícones que só esta tela usa (mesmo traço do componentes/Icone.tsx, que é compartilhado). */
const CAMINHOS = {
  imprimir: 'M7 8.5V3.5h10v5M7 17.5H4.5a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1H17M7 14h10v6.5H7zM17 11.5h.01',
  baixar: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15',
} as const;

export function IconeExtra({ nome, tamanho = 20 }: { nome: keyof typeof CAMINHOS; tamanho?: number }) {
  return (
    <svg
      width={tamanho}
      height={tamanho}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ flex: 'none', marginInlineEnd: '0.5rem', verticalAlign: '-0.3em' }}
    >
      <path d={CAMINHOS[nome]} />
    </svg>
  );
}
