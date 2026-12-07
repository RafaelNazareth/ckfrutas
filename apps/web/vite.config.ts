import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { configApiNavegador, demoNavegadorLigada } from '@frutas/api-navegador/vite';

// DEMONSTRAÇÃO no GitHub Pages (DEMO_NAVEGADOR=1): a API roda dentro do navegador (packages/api-navegador),
// o app fica numa subpasta (BASE_DEMO, ex.: /repositorio/sistema/) e sem service worker (nada de cache antigo
// na frente da cliente). Fora da demo, nada muda.
const demo = demoNavegadorLigada();
const extraDemo = demo ? configApiNavegador() : null;

// A API (apps/api) roda em 127.0.0.1:3333 (ou API_PORT); o navegador só fala com o Vite (dev e preview).
const proxyApi = {
  '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 3333}`, changeOrigin: true },
};

export default defineConfig({
  base: demo ? (process.env.BASE_DEMO ?? '/sistema/') : '/',
  ...(extraDemo && {
    resolve: extraDemo.resolve,
    optimizeDeps: extraDemo.optimizeDeps,
    worker: extraDemo.worker,
  }),
  define: {
    ...extraDemo?.define,
    'import.meta.env.VITE_DEMO_NAVEGADOR': JSON.stringify(demo ? '1' : ''),
  },
  plugins: [
    react(),
    // PWA: o app (HTML/JS/CSS/ícones) fica pré-carregado no service worker e abre sem internet.
    // Só no build (`npm run build` + `vite preview`); em `npm run dev` o SW fica desligado.
    VitePWA({
      disable: demo,
      registerType: 'prompt', // nova versão NÃO ativa sozinha: ver componentes/AvisoAtualizacao.tsx (doc 11)
      injectRegister: false, // registro feito em componentes/pwa.ts
      includeAssets: ['icone.svg', 'apple-touch-icon.png', 'marca-ck-simples.svg', 'logo-ck-frutas.svg'],
      manifest: {
        name: 'CK Frutas — Caixa e retaguarda',
        short_name: 'CK Frutas',
        description: 'Caixa (funciona sem internet), fiado, estoque e cadastros da loja.',
        lang: 'pt-BR',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#161616',
        background_color: '#f4f4f3',
        icons: [
          { src: '/icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icone-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icone-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icone.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff,woff2,webmanifest}'],
        // Navegação de SPA (/caixa, /fiado…) cai no index.html do cache. A API nunca vem do SW (exceção: fotos, abaixo).
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api(\/|$)/],
        cleanupOutdatedCaches: true,
        // O JS do app passa de 500 kB; sem isto, acima de 2 MiB o arquivo ficaria FORA do cache (e o caixa não abriria offline).
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        clientsClaim: false,
        skipWaiting: false,
        // Fontes do Google: guardadas na 1ª visita com internet (não dá para pré-carregar de outro domínio).
        // As chamadas da API vão sempre direto à rede (dados mudam; o caixa usa o próprio catálogo no IndexedDB).
        // ÚNICA exceção: /api/loja/fotos/ — fotos de produto são públicas e IMUTÁVEIS (foto nova = id novo), então
        // CacheFirst é seguro e faz os botões do caixa abrirem com foto sem internet (o caixa pré-baixa as fotos do
        // catálogo em segundo plano: paginas/caixa/fotosOffline.ts).
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/api/loja/fotos/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'fotos-produtos',
              expiration: { maxEntries: 400, maxAgeSeconds: 180 * 24 * 60 * 60, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com',
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'fontes-css', expiration: { maxEntries: 10 } },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'fontes-arquivos',
              expiration: { maxEntries: 30, maxAgeSeconds: 365 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: proxyApi,
  },
  preview: {
    port: Number(process.env.WEB_PORT ?? 4173),
    proxy: proxyApi,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
