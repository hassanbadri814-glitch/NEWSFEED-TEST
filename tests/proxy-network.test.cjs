const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../wd-proxy.js'), 'utf8');
function load(fetch, setTimeout, clearTimeout) {
  const window = {};
  vm.runInNewContext(source, { window, fetch, setTimeout, clearTimeout, AbortController, DOMException });
  return window.WDProxy;
}
function harness(fetch) {
  const timers = new Map(); let id = 0;
  const api = load(fetch, fn => { timers.set(++id, fn); return id; }, key => timers.delete(key));
  return { api, timers, tick(){ for(const fn of [...timers.values()]) fn(); } };
}
test('timeout stays active until response body completes', async () => {
  let reading;
  const started = new Promise(resolve => { reading=resolve; });
  const h = harness(async (_url, opts) => {
    return { ok:true, text: () => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new DOMException('aborted','AbortError')), {once:true});
      reading();
    }) };
  });
  const result = h.api.fetchRaw('https://example.org/feed', 3000);
  await started;
  assert.equal(h.timers.size, 1);
  h.tick();
  await assert.rejects(result, { name:'AbortError' });
  assert.equal(h.timers.size, 0);
});
test('external cancellation stops proxy fallback', async () => {
  const external = new AbortController(); let calls = 0, reading;
  const started = new Promise(resolve => { reading=resolve; });
  const h = harness(async (_url, opts) => {
    calls++;
    return { ok:true, text: () => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new DOMException('aborted','AbortError')), {once:true});
      reading();
    }) };
  });
  const result = h.api.fetchText('https://example.org/feed', { signal: external.signal });
  await started;
  external.abort();
  await assert.rejects(result, { name:'AbortError' });
  assert.equal(calls, 1);
  assert.equal(h.timers.size, 0);
});
test('normal fallback still returns successful text', async () => {
  let calls = 0;
  const h = harness(async () => ++calls === 1 ? { ok:false, status:503 } : { ok:true, text:async () => 'feed' });
  assert.equal(await h.api.fetchText('https://example.org/feed'), 'feed');
  assert.equal(calls, 2);
  assert.equal(h.timers.size, 0);
});

test('cancellation before body read is rejected without reading or falling back',async()=>{
  const external=new AbortController();
  let resolveHeaders,reads=0,calls=0;
  const h=harness(()=>{calls++;return new Promise(resolve=>{resolveHeaders=resolve;});});
  const result=h.api.fetchText('https://example.org/feed',{signal:external.signal});
  external.abort();
  resolveHeaders({ok:true,text:async()=>{reads++;return 'stale';}});
  await assert.rejects(result,{name:'AbortError'});
  assert.equal(reads,0);
  assert.equal(calls,1);
  assert.equal(h.timers.size,0);
});
test('a late successful body cannot override cancellation',async()=>{
  const external=new AbortController();let started,complete;
  const reading=new Promise(resolve=>{started=resolve;});
  const h=harness(async()=>({ok:true,text:()=>new Promise(resolve=>{complete=resolve;started();})}));
  const result=h.api.fetchRaw('https://example.org/feed',3000,{signal:external.signal});
  await reading;
  external.abort();
  complete('stale result');
  await assert.rejects(result,{name:'AbortError'});
  assert.equal(h.timers.size,0);
});
