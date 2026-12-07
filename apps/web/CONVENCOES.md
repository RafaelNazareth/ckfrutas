# Retaguarda web (`@frutas/web`): convenções

Vite + React 19 + TypeScript + react-router 8. Sem biblioteca de UI. Tudo em português.

```bash
npm run dev:api   # na raiz, API em 127.0.0.1:3333 (ADMIN_LOGIN/ADMIN_SENHA no 1º uso)
npm run dev:web   # na raiz, http://localhost:5173 (o Vite repassa /api para a API)
npm test -w @frutas/web · npm run typecheck -w @frutas/web · npm run build -w @frutas/web
```

**PWA (abre sem internet).** O service worker (vite-plugin-pwa/Workbox, config em `vite.config.ts`) só existe no
build; em `dev:web` fica desligado. Ele pré-carrega HTML/JS/CSS/ícones, manda qualquer rota da SPA para o
`index.html` em cache e **nunca** responde `/api/**` (o caixa usa o próprio catálogo no IndexedDB) — exceto
`/api/loja/fotos/*` (fotos de produto, públicas e imutáveis: cache `fotos-produtos`, CacheFirst; o caixa pré-baixa
as fotos do catálogo em segundo plano para os botões abrirem com foto sem internet). Nova versão
**não ativa sozinha**: aparece "Nova versão disponível — Atualizar" (`componentes/AvisoAtualizacao.tsx`), que só
atualiza com a fila do caixa sem vendas pendentes (doc 11). Testar offline:
`npm run build -w @frutas/web` e, em `apps/web`, `API_PORT=3333 npx vite preview --port 4175` → abra, entre, abra
o Caixa uma vez com internet → DevTools › Network › Offline → recarregue (deve abrir com "Sem internet").
Limpar: DevTools › Application › Storage › *Clear site data*.

## Regra de ouro (trabalho em paralelo)
**Cada módulo só edita a própria pasta `src/paginas/<modulo>/`.** Se precisar de um componente novo, crie-o
dentro da sua pasta (ex.: `src/paginas/fiado/SeletorCliente.tsx`). Não edite `src/componentes/`, `src/estilos/`,
`src/api/`, `src/layout/` nem `src/rotas.tsx` sem combinar. Rota nova: exporte a página no `index.tsx` do
módulo e peça para incluir a linha em `src/rotas.tsx`.

## Pastas
```
src/
  api/cliente.ts      api(), ErroApi, mensagemDeErro(), comQuery()
  api/tipos.ts        formatos de resposta da API (Cliente, Produto, SaldoCliente, Lancamento…)
  sessao/             useSessao() (usuário + pode(acao)), guardas de rota
  ganchos/useConsulta.ts
  componentes/        compartilhados (importe de 'src/componentes/index.ts')
  estilos/            tokens.css (cores, fontes, espaços), base, componentes, layout
  formatos.ts         dinheiro, quantidade, data/hora (fuso da loja)
  layout/Layout.tsx   menu lateral (no celular: barra no topo + menu ☰)
  rotas.tsx           roteamento central
  paginas/<modulo>/index.tsx   inicio, fiado, clientes, produtos, livrinho, estoque, usuarios, login
```

Rotas já ligadas: `/`, `/fiado` (quem deve), `/fiado/entrega`, `/fiado/pagamento`, `/clientes`, `/clientes/novo`,
`/clientes/:id`, `/produtos`, `/produtos/novo`, `/produtos/:id`, `/livrinho`, `/estoque`, `/estoque/compra`, `/usuarios`.
Os nomes exportados (ex.: `PaginaFiado`, `PaginaLancarEntrega`) precisam continuar os mesmos.

## Foto do produto
Produto não tem mais emoji na tela: use `<FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} />` (`componentes/`),
tamanhos `p` (lista, 40px), `m` (64px) e `g` (largura do pai). Sem foto, ou se a imagem não carregar, mostra as
iniciais (`iniciaisProduto` do domínio). A foto é cadastrada em Produtos (campo no topo do formulário): o navegador
corrige a orientação, recorta o quadrado central, reduz para 1000×1000 e manda WebP (`paginas/produtos/foto.ts`,
`prepararFoto.ts`) via `enviarArquivo()` → `POST /api/produtos/:id/foto`. A mesma foto aparece no site.

## Chamar a API
```ts
import { api, comQuery, mensagemDeErro, ErroApi } from '../../api/cliente.ts';
import type { Cliente } from '../../api/tipos.ts';

const { id } = await api<{ id: string }>('POST', '/api/clientes', { nome, tipo: 'ATACADO' });
const lista = await api<Cliente[]>('GET', comQuery('/api/clientes', { busca, tipo }));
```
- O token vai sozinho. Em 401 a sessão é limpa e a tela volta para /login.
- Erro HTTP vira `ErroApi` (`status`, `message` = campo `erro` do servidor, `detalhes`).
  `mensagemDeErro(e)` devolve o texto pronto (primeira letra maiúscula).
- 400 "dados inválidos": `e.porCampo()` → `{ nome: 'mensagem' }` para marcar o campo.
- Leitura em tela: `const { dados, erro, carregando, recarregar } = useConsulta<Cliente[]>(caminho)`
  (passe `null` para não buscar ainda).
- Dinheiro vai e volta em **centavos inteiros**; quantidade em **milésimos** (1 kg = 1000, 1 un = 1000).
- Datas de lançamento: a API recusa futuro. Para "hoje" não mande `ocorridoEm`.

## Permissões
`const { usuario, pode } = useSessao(); pode('fiado.estornar')` usa a mesma matriz da API
(`packages/dominio/src/permissoes.ts`). Esconda botões que o perfil não pode usar; a API recusa de todo jeito (403).
Rotas já são protegidas em `rotas.tsx` com `<ExigirPermissao acao="…">`.

## Componentes (`src/componentes`)
| Componente | Para quê |
|---|---|
| `Botao` / `BotaoLink` | `variante` primario/secundario/perigo/discreto, `tamanho="grande"`, `icone`, `cheio`, `carregando` |
| `Campo`, `Selecao`, `AreaTexto` | rótulo + `erro` + `dica`; repassam props do input |
| `CampoDinheiro` | `valor` (centavos ou null) / `aoMudar(centavos \| null)`; digita "12,50" |
| `CampoQuantidade` | `unidade` (KG, UN…), `valor` em milésimos / `aoMudar`; kg aceita "1,350", demais só inteiro |
| `Tabela` | `colunas=[{ titulo, celula, alinhar:'direita', esconderNoCelular }]`, `linhas`, `chave`, `aoClicarLinha`, `vazio`; vira cartões no celular |
| `Modal` | `aberto`, `titulo`, `aoFechar`, `rodape` (usa `<dialog>`) |
| `Aviso` | aviso fixo na página: `tipo` erro/sucesso/info |
| `useAvisos()` | toast: `avisos.sucesso('Entrega lançada')`, `avisos.erro(mensagemDeErro(e))` |
| `Carregando` | indicador; `texto` opcional |
| `CabecalhoPagina` | `titulo`, `subtitulo`, `voltarPara`, `acoes` (toda página começa com ele) |
| `Icone` | `nome` (casa, caderno, pessoas, maca, etiqueta, caixa, caminhao, dinheiro, lista, carrinho, busca, mais…) |

Classes CSS prontas: `.formulario` (grade com espaço), `.formulario__linha` (campos lado a lado que quebram no
celular), `.botoes`, `.cartao`, `.numero` (algarismos alinhados), `.texto-divida` (vermelho), `.texto-ok`,
`.texto-suave`, `.so-tela-grande`. CSS próprio do módulo: `Algo.module.css` na pasta do módulo, usando as
variáveis de `estilos/tokens.css` (nunca cor solta).

## Visual (revisão 06/11/2026 — "mais profissional")
A cliente achou a 1ª versão "simples e nada profissional". Padrão atual:
- **Densidade de sistema de gestão**: base 16px, botão/campo 44px (48px em tela de toque, automático). Nada de
  tamanhos fixos grandes nas páginas; use os tokens (`--texto-*`, `--esp-*`, `--altura-toque`).
- **Blocos de informação em `.painel`** (cartão com cabeçalho): `.painel > .painel__cabecalho (h2.painel__titulo +
  a.painel__link) + .painel__corpo`. Tabela dentro de `.painel` perde a borda própria sozinha.
- **Formulários dentro de um `.painel`/`.cartao`** (fundo branco), largura máxima ~44rem, ação principal no rodapé.
- **Estados curtos em `.selo`** (`selo--ok`, `selo--alerta`, `selo--perigo`, `selo--uva`): Ativo, Esgotado, Atacado…
- **Números de destaque** (totais): `font-family: var(--fonte-titulo)`, peso 700, `.numero`. Vermelho (tomate) só
  para dívida/perigo e só quando o valor é > 0.
- Sem CAIXA ALTA em rótulos, sem bordas grossas coloridas decorativas, sem botões de largura total no PC
  (só no celular). Ações da página ficam em `CabecalhoPagina acoes`.
- A barra do topo já mostra data, conexão e "Abrir caixa"; as páginas não repetem isso.
- Painel de referência: `src/paginas/inicio/` (faixa de indicadores + painéis).
- **Modo caixa (09/11/2026):** `/caixa` fica **fora** do Layout (tela cheia, barra própria). O perfil OPERADOR cai direto no caixa
  (`sessao/destino.ts`). Teclas rápidas: produtos com `botaoCaixa`/`icone`, agrupados por categoria. Peso da balança:
  `paginas/caixa/balanca.ts`, que usa a pasta `paginas/caixa/balanca/` (Web Serial, protocolos Toledo/Filizola/texto, balança simulada; F9 digita o peso à mão; ver doc 18 §18.6).
- **Caixa com cara de PDV (12/11/2026, doc 25):** à direita fica o *cupom* (visor do último item, colunas # · Produto · Qtd. · Valor,
  totalizador). Teclas: F2 pagar, F3 preço, F4 fiado, **F5 quantidade/peso do item escolhido** (ou duplo clique), **F6 desconto**
  (só quem tem `venda.desconto`), **F7 caixa** (abrir com fundo de troco, suprimento, sangria, fechar; doc 24), F8 imprimir, F9 peso, Del tirar item, Esc cancelar, ↑↓ escolher, **+/− somar ou tirar 1**.
  F5 nunca recarrega a página do caixa.

## Formatos (`src/formatos.ts`)
`formatarDinheiro(123456)` → "R$ 1.234,56" · `formatarQuantidade(1350, 'KG')` → "1,350 kg" ·
`formatarData(iso)` → "05/11/2026" · `formatarDataHora(iso)` → "05/11/2026 14:30" (fuso America/Sao_Paulo) ·
`hojeNaLoja()` → "2026-11-05" · `textoParaCentavos`, `centavosParaTexto`, `textoParaMilesimos`, `milesimosParaTexto`.

## Padrão de formulário
```tsx
const [valor, setValor] = useState<number | null>(null);
const [erros, setErros] = useState<Record<string, string>>({});
const [salvando, setSalvando] = useState(false);
const avisos = useAvisos();

async function salvar(e: FormEvent) {
  e.preventDefault();
  if (valor === null || valor <= 0) return setErros({ valorCentavos: 'Informe o valor' });
  setSalvando(true);
  try {
    await api('POST', `/api/clientes/${id}/lancamentos`, { tipo: 'DEBITO', valorCentavos: valor });
    avisos.sucesso('Entrega lançada');
    navegar(`/clientes/${id}`);
  } catch (x) {
    if (x instanceof ErroApi) setErros(x.porCampo());
    avisos.erro(mensagemDeErro(x));
  } finally {
    setSalvando(false);
  }
}
// <form className="formulario" onSubmit={salvar} noValidate> … <Botao type="submit" tamanho="grande" carregando={salvando}>Lançar entrega</Botao>
```
Textos: poucas palavras, verbo no botão ("Lançar entrega", "Receber pagamento"), aviso de sucesso com o mesmo verbo
("Entrega lançada"). Erros dizem o que fazer ("Informe o valor"). Validação de regra fica no servidor/`@frutas/dominio`;
na tela só o básico (vazio, formato).

## Testes
Vitest em ambiente `node` (`src/**/*.test.ts`), sem DOM. Teste a lógica pura do módulo (cálculos, montagem de corpo).
