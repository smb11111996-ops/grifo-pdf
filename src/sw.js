// Modo offline: guarda o app e as bibliotecas no aparelho na primeira vez que são usados.
// O build de publicação troca __VERSAO__ por um identificador novo a cada geração,
// assim um novo deploy substitui o cache antigo.
const CACHE = 'grifo-ipad-mx6cmer8';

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
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.status === 200) cache.put(request, response.clone());
        return response;
      } catch {
        return new Response('Sem conexão e este arquivo ainda não foi guardado no aparelho.', { status: 503 });
      }
    })(),
  );
});
