/**
 * Worker do PGlite (um por aba). As abas do site e do sistema elegem UMA líder, que abre o banco guardado no
 * aparelho (IndexedDB); as outras mandam as consultas para ela. Assim as duas telas veem o MESMO estoque.
 */
import { PGlite } from '@electric-sql/pglite';
import { worker } from '@electric-sql/pglite/worker';

void worker({
  async init(opcoes) {
    // relaxedDurability: grava no IndexedDB logo depois de responder (bem mais rápido na semeadura).
    return new PGlite({ dataDir: opcoes.dataDir, relaxedDurability: true });
  },
});
