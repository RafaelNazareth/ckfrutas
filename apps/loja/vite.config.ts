import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { configApiNavegador, demoNavegadorLigada } from '@frutas/api-navegador/vite';

// DEMO_NAVEGADOR=1 (GitHub Pages): a API REAL roda dentro do navegador (packages/api-navegador), com o MESMO banco
// do sistema (caixa/retaguarda) publicado ao lado — pedido feito aqui aparece no painel de pedidos de lá.
const demo = demoNavegadorLigada();
const extraDemo = demo ? configApiNavegador() : null;

// base './': funciona em qualquer subpasta (GitHub Pages publica em https://<usuario>.github.io/<repositorio>/).
// As páginas usam #/rota, então não há 404 ao recarregar no Pages.
export default defineConfig({
  base: './',
  ...(extraDemo && {
    resolve: extraDemo.resolve,
    optimizeDeps: extraDemo.optimizeDeps,
    worker: extraDemo.worker,
  }),
  define: {
    ...extraDemo?.define,
    'import.meta.env.VITE_DEMO_NAVEGADOR': JSON.stringify(demo ? '1' : ''),
  },
  plugins: [react()],
  server: {
    port: Number(process.env.LOJA_PORT ?? 5180),
    // Em dev, /api vai para a API local (opcional: só quando VITE_API_URL não estiver definido e a API estiver rodando).
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 3333}`, changeOrigin: true } },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
