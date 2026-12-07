# Loja online CK Frutas (`apps/loja`)

Site de compras para o cliente final: vitrine, carrinho, finalizar pedido (retirada ou entrega, Pix ou cartão) e acompanhamento do pedido. Feito primeiro para celular.

**Situação (11/11/2026): demonstração.** Serve para mostrar à cliente. Está documentado em `docs/analise/21_LOJA_ONLINE_DEMONSTRACAO.md`.
- Catálogo de exemplo em `public/dados/catalogo.json`, copiado dos produtos da demonstração do sistema.
- Os pedidos ficam só no navegador de quem testa. Nada é cobrado: o QR Code do Pix é um desenho.
- Uma faixa no topo avisa que é demonstração.

## Rodar no computador

```bash
npm install                      # na raiz do projeto
npm run dev -w @frutas/loja      # abre em http://localhost:5180
npm test -w @frutas/loja
npm run build -w @frutas/loja    # gera apps/loja/dist
```

## Mostrar online pelo GitHub Pages

O endereço fica `https://<seu-usuario>.github.io/<nome-do-repositorio>/`. O site usa endereços com `#` (ex.: `#/carrinho`), então recarregar a página funciona no Pages sem configuração extra.

**Opção 1: repositório do projeto inteiro (automático).** O arquivo `.github/workflows/loja-github-pages.yml` já está pronto.
1. Crie o repositório no GitHub e envie o projeto (`git init`, `git add .`, `git commit`, `git push`).
   O `.env` está fora do git; confira antes de enviar.
2. No GitHub, abra Settings → Pages → Source e escolha **GitHub Actions**.
3. Cada push na `main` publica o site. A aba **Actions** mostra o andamento e o link.

Atenção: o Pages em repositório **privado** só funciona em plano pago. Num repositório público, todo o código do sistema fica visível.

**Opção 2: só o site, num repositório público separado (sem expor o sistema).**
1. Rode `npm run build -w @frutas/loja`.
2. Crie um repositório público (ex.: `ckfrutas-loja`) e envie **o conteúdo** de `apps/loja/dist` (o `index.html` fica na raiz).
3. Abra Settings → Pages → Source: **Deploy from a branch**, branch `main`, pasta `/ (root)`.

## Atualizar os produtos da demonstração

Com a API rodando, a rota pública é `GET /api/loja/catalogo` e não precisa de login:

```bash
API_URL=http://127.0.0.1:3400 npm run exportar-catalogo -w @frutas/loja
```

## Ligar na API de verdade (depois)

Gere o site com `VITE_API_URL=https://endereco-da-api npm run build -w @frutas/loja`. O catálogo passa a vir da API, com preço e "Esgotado no momento" reais.
O pedido real ainda não existe. Ele precisa de pedido no servidor, reserva de estoque, cobrança Pix ou cartão e painel de pedidos na loja, e depende das decisões listadas no doc 20 §3.9.

## Fotos dos produtos

- **Integrado:** a foto vem da API. É a mesma que a loja envia em Produtos, na retaguarda, e a mesma usada no caixa.
- **Demonstração (GitHub Pages):** `npm run exportar-catalogo` copia as fotos de `img/produtos/fotos/` para `public/fotos/` e gera `public/dados/creditos-fotos.json`. Os créditos aparecem em "Como funciona".
- **Contatos da loja** (WhatsApp, endereço, horário, CNPJ) ficam em `src/loja.ts` e só aparecem no site depois de preenchidos.
