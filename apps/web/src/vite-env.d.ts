/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/vanillajs" />

interface ImportMetaEnv {
  /** '1' no build da demonstração do GitHub Pages (DEMO_NAVEGADOR=1): API dentro do navegador. */
  readonly VITE_DEMO_NAVEGADOR: string;
}
