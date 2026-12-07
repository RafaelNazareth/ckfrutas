import { parseArgs } from 'node:util';
import { PERFIS, ehPerfil } from '@frutas/dominio';
import { abrirPGlite, abrirPostgres, migrar } from '../banco.ts';
import { criarUsuario } from '../rotas/usuarios.ts';

/**
 * Cria um usuário pela linha de comando.
 *   npm run criar-usuario -w @frutas/api -- --nome "Ketlyn" --login ketlyn --perfil ADMIN
 * A senha vem da variável SENHA (para não ficar no histórico do terminal).
 */
const { values } = parseArgs({
  options: {
    nome: { type: 'string' },
    login: { type: 'string' },
    perfil: { type: 'string', default: 'OPERADOR' },
  },
});

const senha = process.env.SENHA;
if (!values.nome || !values.login || !senha) {
  console.error('uso: SENHA=... npm run criar-usuario -- --nome "Nome" --login login [--perfil ADMIN|OPERADOR|CONSULTA]');
  process.exit(1);
}
if (!ehPerfil(values.perfil)) {
  console.error(`perfil deve ser um de: ${PERFIS.join(', ')}`);
  process.exit(1);
}
if (senha.length < 8) {
  console.error('a senha deve ter pelo menos 8 caracteres');
  process.exit(1);
}

const banco = process.env.DATABASE_URL
  ? await abrirPostgres(process.env.DATABASE_URL)
  : await abrirPGlite(process.env.PGLITE_DIR ?? './dados-dev');
await migrar(banco);
await criarUsuario(banco, { nome: values.nome, login: values.login, senha, perfil: values.perfil });
console.log(`usuário ${values.login} (${values.perfil}) criado`);
await banco.fechar();
