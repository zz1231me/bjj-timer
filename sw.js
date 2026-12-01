// Network-first for the app's own files (always the latest version when online, cache when
// offline or the network is too slow) and stale-while-revalidate for Google Fonts.
var CACHE_NAME = 'bjj-timer-v9';
var NETWORK_TIMEOUT_MS = 4000;
var ASSETS = [
    './',
    './index.html',
    './css/style.css',
    './js/settings.js',
    './js/sound.js',
    './js/bridge.js',
    './js/timer.js',
    './js/app.js',
    './manifest.json',
    './icon.svg'
];
var FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', function (e) {
    e.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            return cache.addAll(ASSETS.map(function (url) {
                return new Request(url, { cache: 'reload' });
            }));
        }).then(function () {
            return self.skipWaiting();
        })
    );
});

self.addEventListener('activate', function (e) {
    e.waitUntil(
        caches.keys().then(function (names) {
            return Promise.all(names.filter(function (n) { return n !== CACHE_NAME; })
                .map(function (n) { return caches.delete(n); }));
        }).then(function () {
            return self.clients.claim();
        })
    );
});

self.addEventListener('fetch', function (e) {
    var req = e.request;
    if (req.method !== 'GET') return;
    var url = new URL(req.url);
    if (url.origin === self.location.origin) {
        e.respondWith(networkFirst(req, url));
    } else if (FONT_HOSTS.indexOf(url.hostname) !== -1) {
        e.respondWith(staleWhileRevalidate(req));
    }
});

// Cache keys drop the query string, so "style.css?v=15" and "style.css" share one entry.
function cacheKey(url) {
    return url.origin + url.pathname;
}

function networkFirst(req, url) {
    var key = cacheKey(url);
    return caches.open(CACHE_NAME).then(function (cache) {
        function fromCache() {
            return cache.match(key).then(function (hit) {
                if (hit || req.mode !== 'navigate') return hit;
                return cache.match(cacheKey(new URL('./', self.location)));
            });
        }

        var network = fetch(req).then(function (res) {
            if (res && res.ok && res.type === 'basic') cache.put(key, res.clone());
            return res;
        });
        network.catch(function () {});

        var timeout = new Promise(function (resolve) {
            setTimeout(resolve, NETWORK_TIMEOUT_MS);
        }).then(fromCache);

        return Promise.race([network, timeout]).then(function (res) {
            if (!res) return network;
            if (res.ok || res.type === 'opaqueredirect') return res;
            return fromCache().then(function (hit) { return hit || res; });
        }).catch(function () {
            return fromCache().then(function (hit) { return hit || Response.error(); });
        });
    });
}

function staleWhileRevalidate(req) {
    return caches.open(CACHE_NAME).then(function (cache) {
        return cache.match(req).then(function (cached) {
            var network = fetch(req).then(function (res) {
                if (res && res.ok) cache.put(req, res.clone());
                return res;
            }).catch(function () { return cached || Response.error(); });
            return cached || network;
        });
    });
}

self.addEventListener('message', function (e) {
    if (e.data === 'skipWaiting') self.skipWaiting();
});
