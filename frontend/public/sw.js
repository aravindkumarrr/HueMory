const shellCache = 'huemory-shell-v1';

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(shellCache);
  const response = await fetch('/', { cache: 'reload' });
  if (!response.ok) throw new Error('Could not cache the journal shell.');
  const links = [...(await response.clone().text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]);
  await cache.addAll(links);
  await cache.put('/', response);
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(shellCache);
      try {
        const response = await fetch(event.request);
        if (response.ok && url.pathname === '/') await cache.put('/', response.clone());
        return response;
      } catch {
        return cache.match('/');
      }
    })());
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(shellCache);
      const saved = await cache.match(event.request);
      if (saved) return saved;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    })());
  }
});
