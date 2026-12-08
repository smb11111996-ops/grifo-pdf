// Modo offline: guarda o app no aparelho. Quando há internet, busca a versão mais nova primeiro,
// então as correções chegam ao iPad sem precisar apagar o app. Sem internet, usa a cópia guardada.
// O build de publicação troca __VERSAO__ por um identificador novo a cada geração.
const CACHE = 'grifo-ipad-mxeyl5af';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.status === 200) cache.put(request, response.clone());
        return response;
      } catch {
        const cached = await cache.match(request);
        return cached ?? new Response('Sem conexão e este arquivo ainda não foi guardado no aparelho.', { status: 503 });
      }
    })(),
  );
});
