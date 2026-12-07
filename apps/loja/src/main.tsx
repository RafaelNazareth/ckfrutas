import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ProvedorLoja } from './estado.tsx';
import './estilos.css';
import { acompanharTema } from './tema.ts';

acompanharTema();

async function iniciar() {
  // Demonstração integrada (GitHub Pages): a API passa a rodar nesta página ANTES do primeiro pedido ao /api.
  if (import.meta.env.VITE_DEMO_NAVEGADOR === '1') {
    const { instalarDemoNavegador } = await import('@frutas/api-navegador');
    const raizSite = new URL('../', location.href.split('#')[0]).href;
    void instalarDemoNavegador({
      urlFotos: `${raizSite}fotos-demo/`,
      urlDados: `${raizSite}banco-demo.json`,
      links: [
        { rotulo: 'Abrir o sistema da loja (caixa e retaguarda)', href: `${raizSite}sistema/` },
        { rotulo: 'Início da demonstração', href: raizSite },
      ],
    });
  }
  createRoot(document.getElementById('raiz')!).render(
    <StrictMode>
      <ProvedorLoja>
        <App />
      </ProvedorLoja>
    </StrictMode>,
  );
}

void iniciar();
