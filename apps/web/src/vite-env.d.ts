/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/vanillajs" />

interface ImportMetaEnv {
  /** '1' no build da demonstração do GitHub Pages (DEMO_NAVEGADOR=1): API dentro do navegador. */
  readonly VITE_DEMO_NAVEGADOR: string;
  /** Endereço do site da loja (mensagem do "Avise-me quando chegar"). Vazio = deduzido (paginas/avise-me/logica.ts). */
  readonly VITE_SITE_URL?: string;
}
