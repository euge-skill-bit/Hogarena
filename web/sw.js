// Service worker: guarda la app en el dispositivo para que abra rápido y sin conexión.
// Al cambiar cualquier archivo de la app, subí este número para que se actualice.
const CACHE = 'hogarena-v210';
// La misma VERSION de app.js: el botón Actualizar la compara para saber si hay una nueva.
const VERSION_APP = '2.77.0';
const ARCHIVOS = [
  './',
  'index.html',
  'styles.css',
  'tema.js',
  'app.js',
  'completa.js',
  'importar.js',
  'relacionados.js',
  'atras.js',
  'actualizar.js',
  'detalle.js',
  'lista.js',
  'instructivo.js',
  'ayudas.js',
  'contable.js',
  'ticket.js',
  'voz.js',
  'xlsx.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' para no guardar una copia vieja que el navegador tenga de antes (GitHub Pages cachea 10 minutos).
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS.map((a) => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Solo archivos propios; los pedidos a la planilla van siempre por la red.
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Red primero (para recibir actualizaciones), y si no hay conexión, lo guardado.
  e.respondWith(
    // no-cache: el navegador pregunta siempre si hay versión nueva (si no cambió, la respuesta es mínima).
    fetch(e.request, { cache: 'no-cache' })
      .then((r) => {
        if (r.ok) {
          const copia = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copia));
        }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
