/**
 * Ajuste do Vite para quem embute a API no navegador (apps/web e apps/loja com DEMO_NAVEGADOR=1, e os testes
 * desta pasta): troca o Fastify e os módulos do Node usados pela API por versões de navegador (src/shims).
 * Roda no Node (vite.config.ts), não no navegador.
 */
import { fileURLToPath } from 'node:url';

const aqui = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export function aliasesApiNavegador(): Record<string, string> {
  const vazio = aqui('./shims/vazio.ts');
  return {
    fastify: aqui('./fastify.ts'),
    'node:crypto': aqui('./shims/crypto.ts'),
    'node:util': aqui('./shims/util.ts'),
    'node:fs/promises': vazio,
    'node:path': vazio,
    'node:url': vazio,
    'node:os': vazio,
    'node:net': vazio,
    'node:child_process': vazio,
    pg: vazio,
    'embedded-postgres': vazio,
  };
}

/** Pedaço de configuração do Vite para a demonstração no navegador (mesclar no defineConfig do app). */
export function configApiNavegador() {
  return {
    resolve: { alias: aliasesApiNavegador() },
    // A API lê process.env (gateway, proxy): no navegador fica vazio (gateway simulado é passado direto).
    define: { 'process.env': '{}' },
    // PGlite carrega o próprio WASM; o pré-empacotamento do Vite em dev quebraria os caminhos.
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
    worker: { format: 'es' as const },
  };
}

/** Liga a demonstração no navegador? (`DEMO_NAVEGADOR=1 npm run build -w @frutas/web`) */
export const demoNavegadorLigada = () => process.env.DEMO_NAVEGADOR === '1';
