/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Endereço da API (ex.: https://api.ckfrutas.com.br). Vazio = demonstração com catálogo de exemplo. */
  readonly VITE_API_URL?: string;
  /** '1' na demonstração do GitHub Pages com a API dentro do navegador (DEMO_NAVEGADOR=1 no build). */
  readonly VITE_DEMO_NAVEGADOR: string;
}
