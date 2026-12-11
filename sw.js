// Guarda o app no celular para abrir mesmo sem internet. Tenta a versão nova primeiro, mas com internet
// fraca não espera mais que 3 s: abre a que está guardada (e a nova chega para a próxima vez).
const CACHE = 'fk-falas-v6';
const ARQUIVOS = [
  './', './index.html', './estilo.css', './app.js', './manifest.webmanifest',
  './icones/icone-192.png', './icones/icone-512.png', './icones/icone-mascara-512.png',
];
const ESPERA_REDE_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const daRede = fetch(req).then((r) => {
    if (r.ok) {
      const copia = r.clone();
      return caches.open(CACHE).then((c) => c.put(req, copia)).then(() => r, () => r);
    }
    return r;
  });
  e.waitUntil(daRede.catch(() => {})); // a versão nova termina de chegar mesmo se abriu a guardada
  e.respondWith((async () => {
    const guardada = await caches.match(req);
    if (!guardada) return daRede.catch(() => caches.match('./index.html'));
    const prazo = new Promise((ok) => { setTimeout(() => ok(guardada), ESPERA_REDE_MS); });
    return Promise.race([daRede.catch(() => guardada), prazo]);
  })());
});
