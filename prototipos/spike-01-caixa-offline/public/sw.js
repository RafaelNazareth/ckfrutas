// Service worker: guarda a "casca" do app para abrir sem servidor. A API nunca é cacheada.
const VERSAO = 'caixa-spike-v1';
const ARQUIVOS = ['/', '/index.html', '/style.css', '/app.mjs', '/manifest.webmanifest',
  '/lib/ids.mjs', '/lib/balanca.mjs', '/lib/outbox.mjs', '/lib/db.mjs'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((chaves) => Promise.all(chaves.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/') || e.request.method !== 'GET') return;
  // Rede primeiro (para pegar atualizações no spike); cache se a rede falhar.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copia = res.clone();
        caches.open(VERSAO).then((c) => c.put(e.request, copia));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
