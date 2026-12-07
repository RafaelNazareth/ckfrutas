# Sistema Frutas — instruções para o Claude e agentes

Sistema da loja de frutas da cliente Ketlyn (sócio Cleiton): caixa offline (PWA), **atacado com fiado semanal** (maior público), estoque/compras, relatórios e loja virtual.

## Antes de mexer
- Análise e regras: `docs/analise/00_LEIA-ME.md` (índice). Respostas da cliente: doc 15. Pendências: doc 16. Fases: doc 14 §14.6. Fluxo de equipe: doc 17.
- **Nada está "aprovado"** formalmente. Regras ainda provisórias ficam centralizadas em `packages/dominio` com comentário apontando a pergunta pendente (Q-xxx).
- Ao receber resposta nova da cliente: registrar nos docs **sem apagar** texto anterior (regra do doc 00).

## Estrutura
- `packages/dominio` — regras puras (sem banco/rede): dinheiro (centavos), quantidade (milésimos), códigos do livrinho (PLU + EAN "29…"), fiado/extrato semanal (ciclo terça→terça), taxa de entrega, estoque, permissões.
- `apps/api` — Fastify + SQL explícito. PostgreSQL em produção (`DATABASE_URL`); **PGlite** em dev/testes. Migrações em `apps/api/migracoes/*.sql` (só acrescentar arquivos novos, nunca editar migração já aplicada em produção).
- `apps/web` — retaguarda + caixa (PWA). `apps/loja` — site de compras (consome a MESMA API e o MESMO estoque; sem `VITE_API_URL` roda em modo demonstração para o GitHub Pages; ver doc 21).
- `packages/api-navegador` — demonstração do GitHub Pages: a API real rodando no navegador (Fastify de bolso + shims + PGlite no IndexedDB), usada pelo site e pelo sistema quando `DEMO_NAVEGADOR=1`. Monta com `npm run demo:pages`; ver doc 29. Se a API passar a usar recurso novo do Fastify/Node, rodar `npm test -w @frutas/api-navegador`.
- `prototipos/` — spikes descartáveis (referência para sync offline e Pix); não importar.

## Convenções
- Código e mensagens em português; dinheiro sempre inteiro em centavos; quantidade inteira em milésimos (1 kg = 1000).
- Nunca apagar registros de negócio: `ativo=false` ou lançamento compensatório (estorno).
- Toda rota interna chama `exigir(req, '<acao>')` (ver `dominio/permissoes.ts`). Só ADMIN altera produto/preço (confirmado pela cliente).
- Erros de regra: `ErroValorInvalido` (vira HTTP 400). Nunca `throw new Error` em regra de negócio.
- TDD: teste falhando primeiro. Testes da API usam `test/ajuda.ts` (PGlite em memória + 3 perfis). Datas em testes de lançamento devem estar **no passado** (a API recusa futuro).

## Comandos
- `npm install` · `npm test` · `npm run typecheck` · `npm run dev:api`
- Primeiro admin: `ADMIN_LOGIN=... ADMIN_SENHA=... npm run dev:api` ou `SENHA=... npm run criar-usuario -w @frutas/api -- --nome "..." --login ... --perfil ADMIN`.

## Segurança
- Segredos só em `.env` (fora do git; leitura negada ao Claude em `.claude/settings.json`).
- Pagamento: dados de cartão nunca passam pelo servidor; webhook só é aviso — status confirmado consultando o gateway (ver spike-02).
