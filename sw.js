// The app page is network-first (latest version when online; the cached one when offline or slow).
// The cache holds exactly one complete release, written only at install: the page, plus the css/js it
// asks for by "?v=N". So a cached page always finds its own files and releases can't mix.
// On every release bump VERSION here and every "?v=" in index.html together.
// Anything else on the site (e.g. the APK download) is left to the browser.
var VERSION = '24';
var CACHE_NAME = 'bjj-timer-r' + VERSION;
// Fonts live in their own cache that app updates don't wipe, so they never have to be re-downloaded.
var FONT_CACHE = 'bjj-fonts-v2';
var NETWORK_TIMEOUT_MS = 4000;
var ASSETS = [
    './',
    './index.html',
    './css/style.css?v=' + VERSION,
    './js/settings.js?v=' + VERSION,
    './js/sound.js?v=' + VERSION,
    './js/bridge.js?v=' + VERSION,
    './js/timer.js?v=' + VERSION,
    './js/app.js?v=' + VERSION,
    './manifest.json',
    './icon.svg'
];
var FONTS = ['Medium', 'SemiBold', 'Bold', 'ExtraBold'].map(function (w) {
    return './fonts/Pretendard-' + w + '.subset.woff2';
});

var SCOPE_URL = new URL('./', self.location).href;
var APP_URLS = ASSETS.map(function (a) { return new URL(a, self.location).href; });
var FONT_PATHS = FONTS.map(function (f) { return new URL(f, self.location).pathname; });
var DOC_PATHS = [new URL('./', self.location).pathname, new URL('./index.html', self.location).pathname];

self.addEventListener('install', function (e) {
    e.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            return cache.addAll(ASSETS.map(function (url) {
                return new Request(url, { cache: 'reload' });
            }));
        }).then(cacheFonts).then(function () {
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
            if (DOC_PATHS.indexOf(url.pathname) !== -1) e.respondWith(pageNetworkFirst(req));
        } else if (APP_URLS.indexOf(url.href) !== -1) {
            e.respondWith(releaseFile(req, url.href));
        } else if (FONT_PATHS.indexOf(url.pathname) !== -1) {
            e.respondWith(cacheFirst(req, url.href));
        }
    }
});

function pageNetworkFirst(req) {
    return caches.open(CACHE_NAME).then(function (cache) {
        function cached() { return cache.match(SCOPE_URL); }

        var network = fetch(req);
        network.catch(function () {});
        var timeout = new Promise(function (resolve) {
            setTimeout(resolve, NETWORK_TIMEOUT_MS);
        }).then(cached);

        return Promise.race([network, timeout]).then(function (res) {
            if (!res) return network;
            if (res.ok || res.type === 'opaqueredirect') return res;
            return cached().then(function (hit) { return hit || res; });
        }).catch(function () {
            return cached().then(function (hit) { return hit || Response.error(); });
        });
    });
}

// A file of this release never changes under the same URL, so the installed copy is always right.
function releaseFile(req, key) {
    return caches.open(CACHE_NAME).then(function (cache) {
        return cache.match(key).then(function (hit) { return hit || fetch(req); });
    });
}

// Fonts already cached are kept; a font that fails to download must not block an app update.
function cacheFonts() {
    return caches.open(FONT_CACHE).then(function (cache) {
        return Promise.all(FONTS.map(function (f) {
            return cache.match(f).then(function (hit) { return hit || cache.add(f); }).catch(function () {});
        }));
    });
}

function cacheFirst(req, key) {
    return caches.open(FONT_CACHE).then(function (cache) {
        return cache.match(key).then(function (hit) {
            return hit || fetch(req).then(function (res) {
                if (res && res.ok) cache.put(key, res.clone());
                return res;
            });
        });
    });
}

self.addEventListener('message', function (e) {
    if (e.data === 'skipWaiting') self.skipWaiting();
});
