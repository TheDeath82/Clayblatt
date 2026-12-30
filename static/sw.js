/* Kleeblatt Service Worker: App-Hülle für Offline, API immer aus dem Netz. */
var CACHE_NAME = 'kleeblatt-shell-v7';
var ZROK_BYPASS_HEADER = 'skip_zrok_interstitial';
var CORE_FILES = [
  '/',
  '/index.html',
  '/theme.js',
  '/styles.css',
  '/themes.css',
  '/hub.css',
  '/app.js',
  '/hub.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-192-salmon.png',
  '/icons/icon-192-rose.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png'
];

// Leitet Anfragen an Kleeblatt weiter. Der Header verhindert, dass die
// zrok-Hinweisseite (alle 7 Tage) die App oder ihre Dateien blockiert.
// Auf eigenen Servern und im WLAN wird der Header einfach ignoriert.
function networkRequest(request) {
  var headers = new Headers(request.headers);
  headers.set(ZROK_BYPASS_HEADER, '1');
  var cacheMode = request.cache === 'only-if-cached' ? 'default' : request.cache;
  return new Request(request.url, {
    method: 'GET',
    headers: headers,
    credentials: 'same-origin',
    cache: cacheMode,
    redirect: 'follow'
  });
}

function coreRequest(url) {
  var headers = new Headers();
  headers.set(ZROK_BYPASS_HEADER, '1');
  return new Request(url, { headers: headers, credentials: 'same-origin' });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_FILES.map(coreRequest));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE_NAME) {
          return caches.delete(key);
        }
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') {
    return;
  }
  var url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) {
    return;
  }
  // API und Kalender-Abos nie cachen. Die API-Aufrufe in app.js setzen den
  // zrok-Header selbst.
  if (url.pathname.indexOf('/api/') === 0 || url.pathname.indexOf('/calendar/') === 0) {
    return;
  }
  var outgoing;
  try {
    outgoing = networkRequest(request);
  } catch (err) {
    outgoing = request;
  }
  // Netz zuerst (immer aktuelle App), Cache als Offline-Rückfall.
  event.respondWith(
    fetch(outgoing).then(function (response) {
      if (response && response.ok) {
        var copy = response.clone();
        caches.open(CACHE_NAME).then(function (cache) {
          cache.put(request, copy);
        });
      }
      return response;
    }).catch(function () {
      return caches.match(request).then(function (cached) {
        if (cached) {
          return cached;
        }
        if (request.mode === 'navigate') {
          return caches.match('/');
        }
        return Response.error();
      });
    })
  );
});
