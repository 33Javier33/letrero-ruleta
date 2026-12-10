const CACHE = 'pantalla-ruleta-v195';
const FILES = [
    '/',
    '/index.html',
    '/letrero.html',
    '/index2.html',
    '/letrero2.html',
    '/manifest.json',
    '/dreams-logo.png',
    '/casino-bg.jpg',
    '/roulette-pie.png',
    '/chile-flag.jpg',
    '/chile-flag-wood.jpg',
    '/wc26-logo.jpg',
    '/wc26-ball.jpg',
    '/chile18-bg.jpg',
    '/navidad-bg.jpg',
    '/navidad-logo.png',
    '/anonuevo-bg.jpg',
    '/anonuevo-logo.png',
    '/lim-navidad.jpg',
    '/lim-anonuevo.jpg'
];

self.addEventListener('install', function(e) {
    e.waitUntil(
        caches.open(CACHE).then(function(cache) {
            return cache.addAll(FILES);
        })
    );
    self.skipWaiting();
});

self.addEventListener('activate', function(e) {
    e.waitUntil(
        caches.keys().then(function(keys) {
            return Promise.all(
                keys.filter(function(k) { return k !== CACHE; })
                    .map(function(k) { return caches.delete(k); })
            );
        })
    );
    self.clients.claim();
});

self.addEventListener('fetch', function(e) {
    if (e.request.method !== 'GET') return;
    var url = new URL(e.request.url);
    if (url.origin !== self.location.origin) return;

    // version.json siempre desde la red: así el marco detecta las actualizaciones al momento
    if (url.pathname === '/version.json') {
        e.respondWith(fetch(e.request, { cache: 'no-store' }));
        return;
    }

    // Primero la red (siempre lo más nuevo); sin internet, lo guardado
    e.respondWith(
        fetch(e.request).then(function(response) {
            if (response && response.status === 200 && response.type === 'basic') {
                var clone = response.clone();
                caches.open(CACHE).then(function(cache) { cache.put(e.request, clone); });
            }
            return response;
        }).catch(function() {
            return caches.match(e.request, { ignoreSearch: true }).then(function(r) {
                return r || Response.error();
            });
        })
    );
});
