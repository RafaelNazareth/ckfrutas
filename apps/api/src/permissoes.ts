import { ehPerfil, ehAcao, type AjustesPermissao, type PerfilAjustavel } from '@frutas/dominio';
import type { Executor } from './banco.ts';

/**
 * Ajustes de permissão feitos pela ADMIN (migração 014; doc 32 item G), guardados em memória para o `exigir`
 * continuar síncrono. Recarregados ao subir a API e a cada alteração (a API roda num processo só).
 * Linha com ação que não existe mais no código é ignorada.
 */
export class Permissoes {
  ajustes: AjustesPermissao = {};

  async carregar(db: Executor): Promise<void> {
    const linhas = await db.query<{ perfil: string; acao: string; permitido: boolean }>(
      'SELECT perfil, acao, permitido FROM permissao_ajuste',
    );
    const novos: AjustesPermissao = {};
    for (const l of linhas) {
      if (!ehPerfil(l.perfil) || l.perfil === 'ADMIN' || !ehAcao(l.acao)) continue;
      const perfil = l.perfil as PerfilAjustavel;
      (novos[perfil] ??= {})[l.acao] = l.permitido;
    }
    this.ajustes = novos;
  }
}
