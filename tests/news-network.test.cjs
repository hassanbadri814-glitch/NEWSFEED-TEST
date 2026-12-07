const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const { singleFlight, articleUrl, runFeedQueue } = require('../news-network.js');
const source = readFileSync(join(__dirname, '../news-network.js'), 'utf8');

function stubNetwork(fetch) {
  const window = {};
  vm.runInNewContext(source, { window, fetch, AbortController, TextDecoder, setTimeout, clearTimeout });
  return window.WDNewsNetwork.fetchFeedText;
}

test('coalesces concurrent refreshes and can retry after failure', async () => {
  let calls = 0;
  let fail;
  const refresh = singleFlight(() => {
    if (++calls === 1) return new Promise((_, reject) => { fail = reject; });
    return 'updated';
  });
  const first = refresh();
  assert.equal(refresh(), first);
  const failure = assert.rejects(first, /temporarily unavailable/);
  await Promise.resolve();
  fail(new Error('temporarily unavailable'));
  await failure;
  assert.equal(await refresh(), 'updated');
  assert.equal(calls, 2);
});

test('validates article destinations and resolves site-relative URLs', () => {
  assert.equal(articleUrl('/article/1', 'https://feed.example.org/rss'), 'https://feed.example.org/article/1');
  for (const value of ['#', 'data:text/plain,example', 'https://user:password@feed.example.org/', {}]) {
    assert.equal(articleUrl(value), '');
  }
});

test('applies the deadline while the response body is pending', async () => {
  const fetchFeed = stubNetwork(async (_, { signal }) => new Response(new ReadableStream({
    start(controller) {
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    }
  })));
  await assert.rejects(fetchFeed('https://feed.example.org', 20), { name: 'AbortError' });
});

test('reads UTF-8 and rejects a feed above the byte limit', async () => {
  const encoder = new TextEncoder();
  const payload = encoder.encode('één');
  const fetchSmall = stubNetwork(async () => new Response(new ReadableStream({
    start(controller) {
      for (const byte of payload) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    }
  })));
  assert.equal(await fetchSmall('https://feed.example.org', 1000), 'één');

  let canceled = false;
  const fetchLarge = stubNetwork(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1)); },
    cancel() { canceled = true; }
  })));
  await assert.rejects(fetchLarge('https://feed.example.org', 1000), /te groot/);
  assert.equal(canceled, true);
});

function createNews({ online = true, feeds = [], fetchFeedText }) {
  const cached = { link: 'https://feed.example.org/cached', title: 'Opgeslagen artikel', source: 'Archief' };
  const state = { items: [cached], currentCat: 'all', disabled: {}, health: {}, loadSession: 0 };
  const emitted = [];
  const WarDesk = { events: { emit(type, detail) { emitted.push({ type, detail }); } } };
  const window = { State: state, WarDesk };
  window.WDNewsProvenance = require("../news-provenance.js");
  vm.runInNewContext(readFileSync(join(__dirname, '../news-v27.js'), 'utf8'), {
    window, WarDesk, URL, navigator: { onLine: online }, document: { getElementById: () => null },
    IntersectionObserver: class {}, setInterval: (...args) => setInterval(...args).unref(), clearInterval,
    WDNewsNetwork: { singleFlight, articleUrl, runFeedQueue, fetchFeedText },
    FEEDS: feeds,
    CONFIG: { proxies: ['https://proxy.example.org/?url='], parallelWorkers: 1, perFeed: 10, failThreshold: 5 },
    wdLog: { info() {}, warn() {} }
  });
  return { state, emitted, reload: window.NewsAPI.reload };
}

test('offline reload retains cached news and does not mark sources as failed', async () => {
  const { state, emitted, reload } = createNews({
    online: false,
    fetchFeedText() { assert.fail('Offline should not initiate requests'); }
  });
  assert.equal((await reload()).status, 'offline');
  assert.equal(state.items[0].title, 'Opgeslagen artikel');
  assert.deepEqual(state.health, {});
  assert.equal(emitted.some(event => event.type === 'news:reload:done'), false);
});

test('a run of empty feeds does not shut off the proxy for a healthy feed', async () => {
  const feeds = Array.from({ length: 7 }, (_, index) => ({
    n: 'Bron ' + index, url: 'https://feed.example.org/' + index, cat: 'nl'
  }));
  const { state, reload } = createNews({
    feeds,
    async fetchFeedText(url) {
      if (url !== 'https://proxy.example.org/?url=' + encodeURIComponent(feeds.at(-1).url)) return '[]';
      return JSON.stringify([{ title: 'Actueel artikel', link: '/artikel' }]);
    }
  });
  assert.equal((await reload()).status, 'updated');
  assert.equal(state.failedSources.length, 6);
  assert.equal(state.loadedSources, 1);
  assert.ok(state.items.some(item => item.link === 'https://feed.example.org/artikel'));
  assert.ok(state.items.some(item => item.title === 'Opgeslagen artikel'));
});

test('a shared transport failure does not put individual feeds into cooldown', async () => {
  const { state, reload } = createNews({
    feeds: [{ n: 'Bron', url: 'https://feed.example.org/feed', cat: 'nl' }],
    async fetchFeedText() { throw Object.assign(new Error('Bad gateway'), { httpStatus: 502 }); }
  });
  assert.equal((await reload()).status, 'unavailable');
  assert.equal(state.health.Bron, undefined);
  assert.equal(state.items[0].title, 'Opgeslagen artikel');
});

test('busy domains leave room for other feeds and all configured feeds are processed', async () => {
  const feeds = [
    { url: 'https://busy.example/1' }, { url: 'https://busy.example/2' },
    { url: 'https://busy.example/3' }, { url: 'https://other.example/1' }
  ];
  const started = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const result = runFeedQueue(feeds, async feed => {
    started.push(feed.url);
    if (feed.url.startsWith('https://busy.example')) await gate;
  }, { limit: 3, perHost: 2 });
  await Promise.resolve();
  assert.deepEqual(started, [feeds[0].url, feeds[1].url, feeds[3].url]);
  release();
  await result;
  assert.equal(started[3], feeds[2].url);
  assert.equal(started.length, feeds.length);
});

test('news reset cancels outstanding rendering and releases old image observers',()=>{
  const s=readFileSync(join(__dirname,'../news-v27.js'),'utf8');
  const start=s.indexOf('  let _renderChunkTimer = null;');
  const end=s.indexOf('  const renderNewsChunked',start);
  assert.ok(start>=0&&end>start);
  const cancelled=[],grid={innerHTML:'old cards'};
  let disconnected=0;
  const ctx={imageObserver:{disconnect(){disconnected++;}},cancelAnimationFrame:id=>cancelled.push(id),grid};
  vm.runInNewContext(s.slice(start,end)+';_renderChunkTimer=0;resetNewsRender(grid);resetNewsRender(grid);',ctx);
  assert.deepEqual(cancelled,[0]);assert.equal(disconnected,2);assert.equal(grid.innerHTML,'');
});
test('news cards receive their original handlers before progressive insertion',()=>{
  const s=readFileSync(join(__dirname,'../news-v27.js'),'utf8');
  const start=s.indexOf('const renderNewsChunked');
  const end=s.indexOf('const bindCardEvents',start);
  const render=s.slice(start,end);
  assert.ok(render.indexOf('bindCardEvents(article,it)')>=0);
  assert.ok(render.indexOf('bindCardEvents(article,it)')<render.indexOf('fragment.appendChild(article)'));
  assert.ok(!render.includes('bindCardEvents(list)'));
});
