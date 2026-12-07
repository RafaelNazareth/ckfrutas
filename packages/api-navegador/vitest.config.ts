import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { aliasesApiNavegador } from './src/vite.ts';

// Os testes rodam a API REAL pelo Fastify de bolso e pelos shims do navegador (mesmos aliases do build da demo),
// com PGlite em memória no lugar do PGlite guardado no aparelho.
export default defineConfig({
  resolve: {
    alias: {
      ...aliasesApiNavegador(),
      // O pacote npm `buffer` (o do navegador), não o módulo nativo do Node: pega diferenças como 'base64url'.
      buffer: fileURLToPath(new URL('../../node_modules/buffer/index.js', import.meta.url)),
    },
  },
  test: { environment: 'node', setupFiles: ['test/comoNavegador.ts'], include: ['test/**/*.test.ts'], testTimeout: 180_000, hookTimeout: 180_000 },
});
