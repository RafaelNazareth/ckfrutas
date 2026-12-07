import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ProvedorAvisos } from './componentes/Aviso.tsx';
import { AvisoAtualizacao } from './componentes/AvisoAtualizacao.tsx';
import { iniciarPwa } from './componentes/pwa.ts';
import { acompanharTema } from './tema/tema.ts';
import { ProvedorSessao } from './sessao/sessao.tsx';
import { Rotas } from './rotas.tsx';
import './estilos/tokens.css';
import './estilos/base.css';
import './estilos/componentes.css';
import './estilos/layout.css';

// Service worker: o app abre sem internet (só no build). Nova versão espera a fila do caixa esvaziar.
iniciarPwa();
acompanharTema();

/** BASE_URL sem a barra final ('' fora da demo; '/repositorio/sistema' no GitHub Pages). */
const basename = import.meta.env.BASE_URL.replace(/\/$/, '');

async function iniciar() {
  // Demonstração (GitHub Pages): a API passa a rodar nesta página ANTES de qualquer tela chamar /api.
  if (import.meta.env.VITE_DEMO_NAVEGADOR === '1') {
    const { instalarDemoNavegador } = await import('@frutas/api-navegador');
    const raizSite = new URL('../', location.origin + import.meta.env.BASE_URL).href;
    void instalarDemoNavegador({
      urlFotos: `${raizSite}fotos-demo/`,
      urlDados: `${raizSite}banco-demo.json`,
      links: [
        { rotulo: 'Abrir o site da loja (como o cliente vê)', href: `${raizSite}loja/` },
        { rotulo: 'Início da demonstração', href: raizSite },
      ],
    });
  }
  montar();
}

function montar() {
const raiz = document.getElementById('raiz');
if (raiz) {
  createRoot(raiz).render(
    <StrictMode>
      <BrowserRouter basename={basename}>
        <ProvedorAvisos>
          <ProvedorSessao>
            <Rotas />
          </ProvedorSessao>
          {/* Fora do Layout: aparece na retaguarda e no caixa em tela cheia. */}
          <AvisoAtualizacao />
        </ProvedorAvisos>
      </BrowserRouter>
    </StrictMode>,
  );
}
}

void iniciar();
