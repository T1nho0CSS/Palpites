/* Apito Inicial — service worker: abre mesmo sem sinal.
   Estratégia: rede primeiro (dados sempre frescos); se estiver offline, usa a última cópia guardada. */
const CACHE = 'apito-v3', IMG = 'apito-img-v1';   // IMG: escudos dos times (ficam guardados no aparelho)
const SHELL = ['./', 'index.html', 'style.css', 'script.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  // guarda cada arquivo separado: se um ícone faltar, os outros continuam sendo guardados
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== IMG).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method === 'GET' && req.destination === 'image' && url.origin !== location.origin) {   // escudos: mostra o guardado na hora e atualiza por trás
    e.respondWith(caches.open(IMG).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit || Response.error());
      return hit || net;
    })));
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin) return;       // Firebase e fontes vão direto à rede
  const key = new Request(url.origin + url.pathname);                          // ignora ?v= e ?timestamp para não acumular cópias
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error())))
  );
});
