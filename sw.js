/* ============================================================
   WAR DESK Service Worker v4.48
   - v4.48: classifier-bridge + classifier-worker toegevoegd
   - v4.43: (Fase 2) worldmap-data v3.6
   ============================================================ */

const CACHE_VERSION = 'v4.44';
const CACHE_PREFIX = 'wardesk:' + new URL(self.registration.scope).pathname + ':';
const STATIC_CACHE = CACHE_PREFIX + 'static-' + CACHE_VERSION;
const MEDIA_CACHE = CACHE_PREFIX + 'media-v1';
const TILE_CACHE = CACHE_PREFIX + 'tiles-v1';

const NETWORK_TIMEOUT_MS = 3000;

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './offline.html',
  './styles.css',
  './icon.svg',
  './manifest.json',

  './icons/icon-144.png',
  './icons/icon-152.png',
  './icons/icon-180.png',

  /* Core */
  './error-reporter.js',
  './config.js',
  './utils.js',
  './storage.js',
  './store.js',

  /* WD modules */
  './wd-utils.js',
  './wd-geo.js',
  './wd-proxy.js',
  './cache-manager.js',
  './boot-check.js',

  /* Classifier + worker */
  './classifier.js',
  './classifier-bridge.js',
  './classifier-worker.js',

  /* Event logic */
  './city-actors.js',
  './event-detector.js',
  './event-dedup.js',

  /* AI */
  './ai-shared.js',
  './ai-trending.js',
  './ai-ranking.js',
  './ai-dedup.js',
  './ai-summary.js',
  './ai-map.js',
  './ai-stream.js',
  './ai-chat.js',
  './ai-ui.js',

  /* Worldmap */
  './worldmap-data.js',
  './baseline.js',
  './worldmap.js',
  './province-mapper.js',
  './province-consensus.js',
  './consensus-history.js',
  './city-status.js',
  './capture-tracker.js',
  './conflict-areas-data.js',
  './conflict-areas-fetch.js',
  './conflict-areas.js',
  './timeline.js',

  /* OSINT */
  './osint-feeds.js',
  './diagnostic.js',

  /* Map + UI */
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.markercluster.js',
  './vendor/leaflet/MarkerCluster.css',
  './vendor/leaflet/MarkerCluster.Default.css',
  './map-data/countries.geojson',
  './map-v11.10.js',
  './territory-history.js',
  './news-v27.js',
  './app-v12.js',
  './persist-v4.js',
  './refresh-v12.js',
  './world-status.js',
  './enhancements.js',
  './iptv-v8.js',
  './vod-v24.js',
  './admin.js',
  './debug-menu.js'
];

const KEEP_CACHES = [STATIC_CACHE, MEDIA_CACHE, TILE_CACHE];

const TILE_HOSTS = [
  'a.basemaps.cartocdn.com',
  'b.basemaps.cartocdn.com',
  'c.basemaps.cartocdn.com',
  'd.basemaps.cartocdn.com',
  'tiles.openfreemap.org',
  'tile.openstreetmap.org',
  'a.tile.openstreetmap.org',
  'b.tile.openstreetmap.org',
  'c.tile.openstreetmap.org'
];

function fetchWithTimeout(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

function isTileRequest(url){
  if(!url) return false;
  for(var i = 0; i < TILE_HOSTS.length; i++){
    if(url.hostname === TILE_HOSTS[i]) return true;
  }
  return false;
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(cache => cache.addAll(PRECACHE_ASSETS))
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(names => Promise.all(
      names
        .filter(name => name.startsWith(CACHE_PREFIX) && !KEEP_CACHES.includes(name))
        .map(name => caches.delete(name))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  if (isTileRequest(url)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(cache =>
        cache.match(req).then(cached => {
          if (cached) return cached;
          return fetch(req).then(res => {
            if (res && res.status === 200) {
              cache.put(req, res.clone()).catch(()=>{});
            }
            return res;
          }).catch(() => {
            return new Response('', { status: 503 });
          });
        })
      )
    );
    return;
  }

  if (!url.href.startsWith(self.registration.scope)) return;

  const isImage = /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i.test(url.pathname);
  const isFont  = /\.(woff2?|ttf|otf|eot)$/i.test(url.pathname);
  const isAsset = /\.(js|css)$/i.test(url.pathname);
  const isHtml  = /\.html$/i.test(url.pathname)
               || url.pathname === '/'
               || url.pathname.endsWith('/');
  const isJson  = /\.(?:geo)?json$/i.test(url.pathname);

  if (isImage || isFont) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(cache =>
        cache.match(req).then(cached => {
          if (cached) return cached;
          return fetch(req).then(res => {
            if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
              cache.put(req, res.clone()).catch(()=>{});
            }
            return res;
          });
        })
      )
    );
    return;
  }

  if (isAsset) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(req) || (url.searchParams.size === 1 && url.searchParams.has('v')
          ? await cache.match(url.origin + url.pathname)
          : undefined);

        try {
          const res = await fetchWithTimeout(req);
          if (res.ok) {
            await cache.put(req, res.clone()).catch(() => {});
          } else if (res.status >= 500 && cached) {
            return cached;
          }
          return res;
        } catch {
          return cached || new Response('', { status: 503, statusText: 'Offline' });
        }
      })()
    );
    return;
  }

  if (url.href === new URL('./map-data/countries.geojson', self.registration.scope).href) {
    event.respondWith(caches.open(STATIC_CACHE).then(async cache =>
      await cache.match(req) || fetchWithTimeout(req)
    ));
    return;
  }

  if (isHtml || isJson) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        let response;
        try {
          response = await fetchWithTimeout(req);
          if (response.ok) {
            await cache.put(req, response.clone()).catch(() => {});
          }
          if (response.status < 500) return response;
        } catch {
          // The precached app can still open while the network is unavailable.
        }
        const cached = await cache.match(req);
        if (cached) return cached;
        if (isHtml) {
          if (url.pathname === new URL(self.registration.scope).pathname) {
            const shell = await cache.match('./');
            if (shell) return shell;
          }
          return response || await cache.match('./offline.html') || new Response('', { status: 503 });
        }
        return response || new Response(JSON.stringify({ error: 'offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });
      })()
    );
    return;
  }
});