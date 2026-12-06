const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const root = resolve(__dirname, '..');
const scope = 'https://example.test/newsfeed/';
const prefix = 'wardesk:/newsfeed/:';
const source = readFileSync(resolve(root, 'sw.js'), 'utf8');

function createWorker() {
  const listeners = new Map();
  const cacheNames = new Map();
  let claimed = false;
  let skipped = false;
  let precached = [];
  const caches = {
    async keys() { return [...cacheNames.keys()]; },
    async delete(name) { return cacheNames.delete(name); },
    async open(name) {
      if (!cacheNames.has(name)) cacheNames.set(name, new Map());
      const entries = cacheNames.get(name);
      const key = request => new URL(request.url || request, scope).href;
      return {
        async addAll(urls) {
          precached = [...urls];
          for (const url of urls) entries.set(key(url), url);
        },
        async match(request) {
          const body = entries.get(key(request));
          return body === undefined ? undefined : new Response(body);
        }
      };
    }
  };
  vm.runInNewContext(source, {
    self: {
      registration: { scope },
      addEventListener: (type, listener) => listeners.set(type, listener),
      clients: { async claim() { claimed = true; } },
      async skipWaiting() { skipped = true; }
    },
    caches, URL, Response, AbortController, setTimeout, clearTimeout,
    async fetch() { throw new Error('Offline'); }
  });
  return {
    caches,
    get precached() { return precached; },
    get claimed() { return claimed; },
    get skipped() { return skipped; },
    dispatch(type, fields = {}) {
      let result;
      const capture = value => { result = value; };
      listeners.get(type)({ ...fields, waitUntil: capture, respondWith: capture });
      return result;
    }
  };
}

test('precaches existing local assets and waits for the update message', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  assert.ok(worker.precached.length > 0);
  for (const path of worker.precached) assert.ok(existsSync(resolve(root, path)), path);
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  for (const [, path] of html.matchAll(/<script src="([^:"?]+\.js)(?:\?[^"]*)?"/g)) {
    assert.ok(worker.precached.includes('./' + path), path);
  }
  assert.equal(worker.skipped, false);
  await worker.dispatch('message', { data: { type: 'SKIP_WAITING' } });
  assert.equal(worker.skipped, true);
});

test('activates and deletes only caches owned by this scope', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const [activeCache] = await worker.caches.keys();
  const otherCaches = ['other-app', 'wardesk:/other/:static-old', 'wardesk-static-v4.44'];
  for (const name of [prefix + 'static-old', ...otherCaches]) await worker.caches.open(name);
  await worker.dispatch('activate');
  assert.deepEqual(await worker.caches.keys(), [activeCache, ...otherCaches]);
  assert.equal(worker.claimed, true);
});

test('serves versioned scripts and shortcut URLs from the offline app shell', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const get = path => worker.dispatch('fetch', { request: { url: new URL(path, scope).href, method: 'GET' } });
  assert.equal(await (await get('classifier-bridge.js?v=1.1')).text(), './classifier-bridge.js');
  assert.equal(await (await get('?tab=ai')).text(), './');
  assert.equal(await (await get('missing.html')).text(), './offline.html');
  assert.equal(await get('/different-app/index.html'), undefined);
});

test('keeps the map runtime and country data available without external requests', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  for (const path of [
    'vendor/leaflet/leaflet.js',
    'vendor/leaflet/leaflet.css',
    'vendor/leaflet/leaflet.markercluster.js',
    'vendor/leaflet/MarkerCluster.css',
    'vendor/leaflet/MarkerCluster.Default.css',
    'map-data/countries.geojson',
    'map-data/atlas-places.json',
    'map-data/atlas-towns.json'
  ]) {
    const response = await worker.dispatch('fetch', {
      request: { url: new URL(path, scope).href, method: 'GET' }
    });
    assert.equal(await response.text(), './' + path);
  }

  const geometry = JSON.parse(readFileSync(resolve(root, 'map-data/countries.geojson'), 'utf8'));
  assert.equal(geometry.type, 'FeatureCollection');
  assert.equal(geometry.features.length, 177);
  for (const feature of geometry.features) {
    assert.ok(['Polygon', 'MultiPolygon'].includes(feature.geometry.type));
    assert.ok(feature.geometry.coordinates.length > 0);
    assert.ok(feature.properties.NAME);
  }
});

test('lets the browser request OpenStreetMap tiles directly', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const response = worker.dispatch('fetch', { request: {
    url: 'https://tile.openstreetmap.org/4/9/6.png', method: 'GET'
  } });
  assert.equal(response, undefined);
});
