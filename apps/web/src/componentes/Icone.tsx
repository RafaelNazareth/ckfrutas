/** Ícones de traço simples (24×24), herdam a cor do texto. Uso: <Icone nome="caderno" /> */

const CAMINHOS = {
  casa: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M10 20v-5.5h4V20',
  caderno: 'M6 3.5h11a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6zM6 3.5v17M9.5 8h5.5M9.5 11.5h5.5',
  pessoas: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.1 2.5 3.5 5.2',
  maca: 'M12 7.5c-1.5-1.2-3.5-1.5-5.2-.6C4.4 8.2 4 11.5 5 14.5c1 3 3 5.5 5 5.5 1 0 1.3-.5 2-.5s1 .5 2 .5c2 0 4-2.5 5-5.5 1-3 .6-6.3-1.8-7.6-1.7-.9-3.7-.6-5.2.6zM12 7.5c0-2 1-3.5 3-4',
  etiqueta: 'M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1 1 0 0 1 0 1.4l-7.3 7.3a1 1 0 0 1-1.4 0zM8 8h.01',
  caixa: 'M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9',
  chave: 'M14.5 9.5a4.5 4.5 0 1 1-1.3-3.2M13.2 6.3 20.5 3M17 4.6l1.5 3M10 14l-6.5 6.5M6 18l2 2',
  caminhao: 'M2.5 6h11v10h-11zM13.5 9.5h4l3 3.5V16h-7M6.5 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM17 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  dinheiro: 'M2.5 6.5h19v11h-19zM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6zM5.5 9.5v5M18.5 9.5v5',
  lista: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  carrinho: 'M2.5 3.5h2.5l2.3 11h11l2-8H6.2M9 20a1.3 1.3 0 1 0 0-2.6A1.3 1.3 0 0 0 9 20zM17.5 20a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z',
  menu: 'M4 6.5h16M4 12h16M4 17.5h16',
  fechar: 'M6 6l12 12M18 6 6 18',
  sair: 'M14.5 4.5h4a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-4M9.5 16.5 5 12l4.5-4.5M5 12h10.5',
  voltar: 'M14.5 5.5 8 12l6.5 6.5',
  mais: 'M12 5v14M5 12h14',
  busca: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM15.5 15.5 20.5 20.5',
  certo: 'M5 12.5 10 17.5 19.5 7',
  alerta: 'M12 4 2.8 19.5h18.4zM12 10v4.5M12 17h.01',
  painel: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  seta: 'M9.5 5.5 16 12l-6.5 6.5',
  calendario: 'M4 6h16v14H4zM4 10h16M8.5 3.5v4M15.5 3.5v4',
  nuvem: 'M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.7 4.7 0 0 0 7 18.5z',
  semNuvem: 'M7 18.5h10.5M20.8 15.8a4 4 0 0 0-2.7-5.25A6 6 0 0 0 9.3 6.3M6.6 9.1A4.7 4.7 0 0 0 7 18.5M3.5 3.5l17 17',
  grafico: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6',
  camera: 'M3.5 8.5A1.5 1.5 0 0 1 5 7h2.5L9 4.5h6L16.5 7H19a1.5 1.5 0 0 1 1.5 1.5V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  imagem: 'M4 4.5h16v15H4zM4 16l4.5-4.5 4 4 2.5-2.5L20 18M15.5 9h.01',
  sol: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4',
  lua: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  lixeira: 'M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l1 13h9l1-13M10 10.5v6M14 10.5v6',
} as const;

export type NomeIcone = keyof typeof CAMINHOS;

export function Icone({ nome, tamanho = 24, className }: { nome: NomeIcone; tamanho?: number; className?: string }) {
  return (
    <svg
      className={className}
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
    >
      <path d={CAMINHOS[nome]} />
    </svg>
  );
}
