/**
 * Liga a demonstração no navegador num app (chamar ANTES de montar o React):
 * - toda chamada `fetch` para /api/… desta origem é atendida pela API real rodando na página (navegador.ts);
 * - as fotos (/api/loja/fotos/<id>) viram endereços blob: (a tag <img> não passa pelo fetch);
 * - na primeira visita mostra "Preparando a demonstração…" enquanto semeia (só uma vez por aparelho);
 * - um selo "Demonstração" no canto dá o botão "Recomeçar" e os links entre site e sistema.
 */
// PRIMEIRO import: a API usa Buffer no topo de alguns arquivos (fotos.ts).
import './shims/buffer-global.ts';
import { abrirServidor, type ServidorDemo } from './navegador.ts';
import { LOGINS_DEMO } from './nucleo.ts';
import type { RespostaBruta } from './fastify.ts';

export { LOGINS_DEMO };

export interface LinkDemo {
  rotulo: string;
  href: string;
}

export interface OpcoesDemo {
  /** Pasta com fotos.json e fotos/ (com barra no fim). */
  urlFotos: string;
  /** banco-demo.json (dados já semeados, gerado no build). */
  urlDados: string;
  /** Links no selo (ex.: "Abrir o site da loja"). */
  links?: LinkDemo[];
}

const CANAL = 'ck-frutas-demo';
const PREFIXO_FOTO = '/api/loja/fotos/';
const ehCaminhoFoto = (s: string) => s.startsWith(PREFIXO_FOTO) && /^[0-9a-f-]{36}$/i.test(s.slice(PREFIXO_FOTO.length));

let servidor: Promise<ServidorDemo> | null = null;

export function instalarDemoNavegador(o: OpcoesDemo): Promise<void> {
  if (servidor) return servidor.then(() => undefined);
  const tela = telaPreparando();
  servidor = abrirServidor({ urlFotos: o.urlFotos, urlDados: o.urlDados, aoProgresso: tela.etapa });
  void servidor.then(
    () => tela.fechar(),
    (e: unknown) => tela.erro(e),
  );

  const fetchOriginal = globalThis.fetch.bind(globalThis);
  const fotos = new Map<string, Promise<string>>();

  async function urlBlobDaFoto(s: ServidorDemo, caminho: string): Promise<string> {
    let p = fotos.get(caminho);
    if (!p) {
      p = s.processar({ metodo: 'GET', url: caminho, cabecalhos: {} }).then((r) => {
        if (r.status !== 200 || !(r.corpo instanceof Uint8Array)) return caminho;
        return URL.createObjectURL(new Blob([r.corpo as BlobPart], { type: r.cabecalhos['content-type'] }));
      });
      fotos.set(caminho, p);
    }
    return p;
  }

  async function trocarFotos(s: ServidorDemo, v: unknown): Promise<unknown> {
    if (typeof v === 'string') return ehCaminhoFoto(v) ? urlBlobDaFoto(s, v) : v;
    if (Array.isArray(v)) return Promise.all(v.map((x) => trocarFotos(s, x)));
    if (v && typeof v === 'object') {
      const r: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) r[k] = await trocarFotos(s, x);
      return r;
    }
    return v;
  }

  async function responder(s: ServidorDemo, req: Request): Promise<Response> {
    const url = new URL(req.url);
    const cabecalhos: Record<string, string> = {};
    req.headers.forEach((v, k) => (cabecalhos[k] = v));
    const corpo = req.body ? new Uint8Array(await req.arrayBuffer()) : undefined;
    const r: RespostaBruta = await s.processar({ metodo: req.method, url: url.pathname + url.search, cabecalhos, corpo });
    let saida = r.corpo;
    if (typeof saida === 'string' && r.cabecalhos['content-type']?.startsWith('application/json') && saida.includes(PREFIXO_FOTO)) {
      saida = JSON.stringify(await trocarFotos(s, JSON.parse(saida)));
    }
    return new Response(saida as BodyInit | null, { status: r.status, headers: r.cabecalhos });
  }

  globalThis.fetch = async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(entrada instanceof URL ? entrada.href : entrada, init);
    const url = new URL(req.url);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return fetchOriginal(entrada, init);
    try {
      return await responder(await servidor!, req);
    } catch (e) {
      console.error('[demo] falha ao atender', req.method, url.pathname, e);
      return new Response(JSON.stringify({ erro: 'erro interno da demonstração' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }
  };

  // Outra aba recomeçou a demonstração: dados mudaram por baixo; recarrega limpo.
  try {
    new BroadcastChannel(CANAL).onmessage = (ev) => {
      if (ev.data === 'recomecou') location.reload();
    };
  } catch {
    /* navegador sem BroadcastChannel: cada aba recarrega quando a pessoa der F5 */
  }

  seloDemo(o.links ?? []);
  return servidor.then(() => undefined);
}

/** Apaga o que foi feito na demonstração (vendas, pedidos, fiado…) e volta aos dados de exemplo. */
export async function recomecarDemonstracao(): Promise<void> {
  if (!servidor) return;
  const s = await servidor;
  const tela = telaPreparando(true);
  try {
    await s.recomecar(tela.etapa);
  } catch (e) {
    tela.erro(e);
    return;
  }
  // Guardados do aparelho que apontam para os dados antigos: sessão, fila/catálogo do caixa, carrinho do site.
  try {
    const tema = localStorage.getItem('ckfrutas.tema'); // modo claro/escuro é preferência, não dado da demonstração
    localStorage.clear();
    if (tema) localStorage.setItem('ckfrutas.tema', tema);
    sessionStorage.clear();
  } catch {
    /* sem armazenamento */
  }
  try {
    const bancos = (await indexedDB.databases?.()) ?? [];
    for (const b of bancos) if (b.name && !b.name.startsWith('/pglite/')) indexedDB.deleteDatabase(b.name);
  } catch {
    /* navegador sem indexedDB.databases(): o caixa refaz o catálogo ao abrir */
  }
  try {
    const canal = new BroadcastChannel(CANAL);
    canal.postMessage('recomecou');
    canal.close();
  } catch {
    /* só esta aba */
  }
  location.reload();
}

// ---------------------------------------------------------------- telas (DOM puro: serve aos dois apps)

const ESTILO = `
.ckdemo-veu{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:#f4f4f3;
  font:16px/1.45 Archivo,system-ui,-apple-system,"Segoe UI",sans-serif;color:#161616;opacity:0;transition:opacity .2s}
.ckdemo-veu--ver{opacity:1}
.ckdemo-caixa{max-width:22rem;padding:2rem 1.5rem;text-align:center}
.ckdemo-caixa h1{font-size:1.25rem;margin:0 0 .5rem;font-weight:700}
.ckdemo-caixa p{margin:.25rem 0;color:#555}
.ckdemo-etapa{margin-top:1.25rem!important;font-weight:600;color:#161616!important}
.ckdemo-barra{height:4px;border-radius:2px;background:#ddd;overflow:hidden;margin-top:.75rem}
.ckdemo-barra i{display:block;height:100%;width:30%;background:#b8913a;animation:ckdemo 1.2s ease-in-out infinite}
@keyframes ckdemo{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}
.ckdemo-selo{position:fixed;right:0;top:50%;transform:translateY(-50%);z-index:2147482000;font:13px/1.3 Archivo,system-ui,sans-serif}
.ckdemo-selo>button{writing-mode:vertical-rl;transform:rotate(180deg);border:1px solid #c9c9c6;border-left:0;background:#fff;color:#161616;
  border-radius:0 .5rem .5rem 0;padding:.7rem .3rem;font:inherit;font-weight:600;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.12)}
.ckdemo-selo>button::before{content:"";display:inline-block;width:.5rem;height:.5rem;border-radius:50%;background:#b8913a;margin-bottom:.4rem}
.ckdemo-menu{position:absolute;right:calc(100% + .4rem);top:50%;transform:translateY(-50%);width:16.5rem;background:#fff;border:1px solid #d6d6d3;
  border-radius:.6rem;padding:.75rem;box-shadow:0 8px 24px rgba(0,0,0,.12)}
.ckdemo-menu p{margin:0 0 .6rem;color:#555}
.ckdemo-menu a,.ckdemo-menu button{display:block;width:100%;text-align:left;margin-top:.35rem;padding:.5rem .6rem;border-radius:.4rem;
  border:1px solid #d6d6d3;background:#fafaf9;color:#161616;font:inherit;text-decoration:none;cursor:pointer}
.ckdemo-menu button.ckdemo-perigo{color:#9b2c1f}
@media print{.ckdemo-selo{display:none}}
[data-tema=escuro] .ckdemo-veu{background:#121211;color:#ececea}
[data-tema=escuro] .ckdemo-caixa p,[data-tema=escuro] .ckdemo-menu p{color:#a8a8a4}
[data-tema=escuro] .ckdemo-etapa{color:#ececea!important}
[data-tema=escuro] .ckdemo-barra{background:#333}
[data-tema=escuro] .ckdemo-selo>button,[data-tema=escuro] .ckdemo-menu{background:#1c1c1b;color:#ececea;border-color:#3a3a37}
[data-tema=escuro] .ckdemo-menu a,[data-tema=escuro] .ckdemo-menu button{background:#232322;color:#ececea;border-color:#3a3a37}
[data-tema=escuro] .ckdemo-menu button.ckdemo-perigo{color:#ef6a5f}
`;

function garantirEstilo() {
  if (document.getElementById('ckdemo-estilo')) return;
  const s = document.createElement('style');
  s.id = 'ckdemo-estilo';
  s.textContent = ESTILO;
  document.head.append(s);
}

function telaPreparando(imediata = false) {
  garantirEstilo();
  const veu = document.createElement('div');
  veu.className = 'ckdemo-veu';
  veu.setAttribute('role', 'status');
  veu.innerHTML = `<div class="ckdemo-caixa">
    <h1>Preparando a demonstração</h1>
    <p>Montando a loja de exemplo neste aparelho: produtos, clientes do fiado, vendas e pedidos do site.</p>
    <p>Acontece só na primeira vez.</p>
    <p class="ckdemo-etapa">Abrindo o banco de dados…</p>
    <div class="ckdemo-barra"><i></i></div></div>`;
  const etapaEl = veu.querySelector('.ckdemo-etapa')!;
  let visivel = false;
  const mostrar = () => {
    if (visivel) return;
    visivel = true;
    document.body.append(veu);
    requestAnimationFrame(() => veu.classList.add('ckdemo-veu--ver'));
  };
  // Banco já pronto abre em menos de 1 s: só mostra a tela se demorar (evita piscar).
  const timer = setTimeout(mostrar, imediata ? 0 : 600);
  return {
    etapa(e: string) {
      etapaEl.textContent = `${e}…`;
      mostrar();
    },
    fechar() {
      clearTimeout(timer);
      veu.remove();
    },
    erro(e: unknown) {
      clearTimeout(timer);
      mostrar();
      console.error('[demo] não foi possível preparar a demonstração', e);
      veu.querySelector('h1')!.textContent = 'Não deu para abrir a demonstração';
      etapaEl.textContent = 'Use o Chrome, Edge, Safari ou Firefox atualizado, fora da janela anônima, e recarregue a página.';
      veu.querySelector('.ckdemo-barra')?.remove();
    },
  };
}

function seloDemo(links: LinkDemo[]) {
  const montar = () => {
    garantirEstilo();
    const selo = document.createElement('div');
    selo.className = 'ckdemo-selo';
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.textContent = 'Demonstração';
    botao.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('div');
    menu.className = 'ckdemo-menu';
    menu.hidden = true;
    const texto = document.createElement('p');
    texto.textContent = 'Dados de exemplo, guardados só neste aparelho. Nada é cobrado e nenhum pedido é real.';
    menu.append(texto);
    for (const l of links) {
      const a = document.createElement('a');
      a.href = l.href;
      a.textContent = l.rotulo;
      menu.append(a);
    }
    const recomecar = document.createElement('button');
    recomecar.type = 'button';
    recomecar.className = 'ckdemo-perigo';
    recomecar.textContent = 'Recomeçar demonstração';
    recomecar.onclick = () => {
      if (confirm('Apagar tudo o que foi feito na demonstração (vendas, pedidos, fiado…) e voltar aos dados de exemplo?')) {
        menu.hidden = true;
        void recomecarDemonstracao();
      }
    };
    menu.append(recomecar);
    botao.onclick = () => {
      menu.hidden = !menu.hidden;
      botao.setAttribute('aria-expanded', String(!menu.hidden));
    };
    document.addEventListener('click', (ev) => {
      if (!selo.contains(ev.target as Node)) menu.hidden = true;
    });
    selo.append(menu, botao);
    document.body.append(selo);
  };
  if (document.body) montar();
  else document.addEventListener('DOMContentLoaded', montar, { once: true });
}
