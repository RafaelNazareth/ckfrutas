# Sistema Frutas

Caixa offline, atacado com fiado semanal, estoque/compras, relatórios e loja virtual.

## Rodar (Node 24+)
```bash
npm install
npm test                  # domínio + API (PGlite em memória, sem instalar banco)
ADMIN_LOGIN=ketlyn ADMIN_SENHA=troque-esta-senha npm run dev:api   # http://127.0.0.1:3333
```
Sem `DATABASE_URL`, a API grava num Postgres embutido (PGlite) em `apps/api/dados-dev/`.

## Situação (12/11/2026)
Tudo o que depende do desenvolvimento está pronto e testado. Para ir ao ar faltam só os dados e escolhas da cliente (doc 16 §16.14).

| Bloco (doc 14 §14.6) | Situação |
|---|---|
| 1. Base: monorepo, schema, login com perfis Admin/Operador/Consulta, freio de senha | ✅ |
| 2. Catálogo: produtos, categorias, unidades, código curto, livrinho, códigos de fábrica, fotos, **importação por planilha** (doc 23) | ✅ |
| 3. Caixa do balcão: modo operador, teclas rápidas, offline (PWA), sincronização, cancelamento, comprovante, **balança Web Serial** (Toledo/Filizola/texto + simulada; doc 18 §18.6), **tela de PDV com cupom em colunas, F5 quantidade, F6 desconto, F7 abertura/suprimento/sangria/fechamento** (docs 24 e 25) | ✅ (falta só confirmar o protocolo da balança real) |
| 4. Atacado + fiado: clientes, saldo inicial (importável, um por cliente), entregas, pagamentos, estornos, extrato semanal, quem deve | ✅ |
| 5. Estoque: compras, perdas/ajustes, histórico, esgotado, reserva do site | ✅ |
| 6. Relatórios: por canal, por dia, por produto, formas de pagamento, fiado, CSV e impressão (doc 22) | ✅ |
| 7. Site: vitrine, busca, carrinho, retirada/entrega, Pix e cartão **simulados** (QR real que não paga), acompanhamento, painel de pedidos, avisos no WhatsApp, aviso de pedido novo (docs 21) | ✅ (gateway real aguarda a escolha da cliente) |
| 8. Entrega: Docker + Caddy + Postgres, backup/restauração, guia `docs/DEPLOY.md`, suíte rodando em PostgreSQL 17 | ✅ (falta contratar servidor e domínio) |

Testes (12/11/2026, depois da revisão do caixa): domínio 482, API 194 (também em PostgreSQL 17 real), site 44, retaguarda 327; typecheck e builds limpos.

Painel inicial com números do dia; visual revisado em 06/11 (ver `apps/web/CONVENCOES.md`).

Dados de demonstração (API rodando): `ADMIN_LOGIN=... ADMIN_SENHA=... npm run semear-demo -w @frutas/api`.

**Demonstração online (GitHub Pages, 07/12/2026):** site + sistema juntos, sem servidor. A API de verdade roda dentro do navegador. Cada push na `main` publica, e o workflow republica todo dia. Logins `ketlyn`/`bruna`/`joana`, senha `demo-1234`. Para ver no computador: `npm run demo:pages -- /ck/` e `npm run demo:servir -- /ck/`. Detalhes e passo a passo: `docs/analise/29_DEMONSTRACAO_GITHUB_PAGES.md`.

Endpoints: ver `apps/api/src/rotas/*.ts`. Documentação de análise: `docs/analise/`.

**Produção:** passo a passo em `docs/DEPLOY.md` (VPS + Docker + Caddy, backup, PC da loja). Suíte da API num PostgreSQL 17 real, sem Docker: `npm run testar-postgres -w @frutas/api`.
