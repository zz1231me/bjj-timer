// Network-first for the app's own files (always the latest version when online, cache when
// offline or the network is too slow) and stale-while-revalidate for Google Fonts.
// Anything else on the site (e.g. the APK download) is left to the browser.
var CACHE_NAME = 'bjj-timer-v10';
// Fonts live in their own cache that app updates don't wipe, so they never have to be re-downloaded.
var FONT_CACHE = 'bjj-fonts-v1';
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

var SCOPE_URL = new URL('./', self.location).href;
var APP_PATHS = ASSETS.map(function (a) { return new URL(a, self.location).pathname; });
var DOC_PATHS = [new URL('./', self.location).pathname, new URL('./index.html', self.location).pathname];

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
            return Promise.all(names.filter(function (n) { return n !== CACHE_NAME && n !== FONT_CACHE; })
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
        if (req.mode === 'navigate') {
            // Every visit to the app page (any query string) shares one cached document.
            if (DOC_PATHS.indexOf(url.pathname) !== -1) e.respondWith(networkFirst(req, SCOPE_URL));
        } else if (APP_PATHS.indexOf(url.pathname) !== -1) {
            // Keyed by the full URL: index.html asks for "app.js?v=N", so a page only ever gets
            // the files of its own version and HTML/JS from different releases can't mix.
            e.respondWith(networkFirst(req, url.href));
        }
    } else if (FONT_HOSTS.indexOf(url.hostname) !== -1) {
        e.respondWith(staleWhileRevalidate(req));
    }
});

// Stores a response and drops older versions of the same file (other query strings).
function store(cache, key, res) {
    var path = new URL(key).pathname;
    return cache.keys().then(function (reqs) {
        return Promise.all(reqs.filter(function (r) {
            return r.url !== key && new URL(r.url).pathname === path;
        }).map(function (r) { return cache.delete(r); }));
    }).then(function () {
        return cache.put(key, res);
    });
}

function networkFirst(req, key) {
    return caches.open(CACHE_NAME).then(function (cache) {
        var network = fetch(req).then(function (res) {
            if (res && res.ok && res.type === 'basic') store(cache, key, res.clone());
            return res;
        });
        network.catch(function () {});

        // Slow network: only an exact (same version) cached copy may stand in.
        var timeout = new Promise(function (resolve) {
            setTimeout(resolve, NETWORK_TIMEOUT_MS);
        }).then(function () { return cache.match(key); });

        // Offline: any cached copy of the file is better than nothing.
        function offlineCopy() {
            return cache.match(key).then(function (hit) {
                return hit || cache.match(req, { ignoreSearch: true });
            });
        }

        return Promise.race([network, timeout]).then(function (res) {
            if (!res) return network;
            if (res.ok || res.type === 'opaqueredirect') return res;
            return offlineCopy().then(function (hit) { return hit || res; });
        }).catch(function () {
            return offlineCopy().then(function (hit) { return hit || Response.error(); });
        });
    });
}

function staleWhileRevalidate(req) {
    return caches.open(FONT_CACHE).then(function (cache) {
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
