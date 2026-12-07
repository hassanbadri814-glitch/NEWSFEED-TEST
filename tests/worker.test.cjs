const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../worker-ai.js'), 'utf8');
function worker(fetch,grounding={}) {
  return vm.runInNewContext(source.replace(/^import .*?;\n/, '').replace('export default {', '({').replace(/};\s*$/, '})'), {
    fetch, URL, Response, TextDecoder, AbortSignal, ...grounding
  });
}

function request(path, options = {}) {
  return new Request('https://worker.example.org' + path, {
    ...options,
    headers: { Origin: 'https://wardesk.pages.dev', ...options.headers }
  });
}

const backend = 'https://ai.example.org';
const limiter = { async limit() { return { success: true }; } };

test('AI requires a working limiter and enforces the byte limit', async () => {
  const app = worker(() => assert.fail('No upstream fetch expected'));
  const post = body => request('/ai', { method: 'POST', body });
  assert.equal((await app.fetch(post('{}'), { AI_BACKEND_URL: backend })).status, 503);
  const denied = { async limit() { return { success: false }; } };
  const rejected = await app.fetch(post('{}'), { AI_BACKEND_URL: backend, AI_RATE_LIMITER: denied });
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get('Retry-After'), '60');
  const big = JSON.stringify({ message: 'é'.repeat(101_000) });
  const response = await app.fetch(post(big), { AI_BACKEND_URL: backend, AI_RATE_LIMITER: limiter });
  assert.equal(response.status, 413);
});

test('AI preserves streaming content and forwards the requested format', async () => {
  const app = worker((url, options) => {
    assert.equal(url, backend);
    assert.equal(options.headers.Accept, 'application/x-ndjson');
    assert.equal(JSON.parse(options.body).message, 'Hallo');
    return new Response('{"token":"Hoi"}\n', { headers: { 'Content-Type': 'application/x-ndjson' } });
  });
  const response = await app.fetch(request('/ai', { method: 'POST',
    headers: { Accept: 'application/x-ndjson' }, body: '{"message":"Hallo"}'
  }), { AI_BACKEND_URL: backend, AI_RATE_LIMITER: limiter });
  assert.equal(response.headers.get('Content-Type'), 'application/x-ndjson');
  assert.equal(await response.text(), '{"token":"Hoi"}\n');
});

test('proxy permits a configured host and validates a normal same-host redirect', async () => {
  const calls = [];
  const app = worker((url, options) => {
    calls.push(url.href);
    assert.equal(options.redirect, 'manual');
    if (url.pathname === '/feed') return new Response(null, { status: 302, headers: { Location: '/rss' } });
    return new Response('feed', { headers: { 'Content-Type': 'application/rss+xml' } });
  });
  const response = await app.fetch(request('/?url=https://feed.example.org/feed'),
    { PROXY_ALLOWED_HOSTS: 'feed.example.org', PROXY_RATE_LIMITER: limiter });
  assert.equal(await response.text(), 'feed');
  assert.deepEqual(calls, ['https://feed.example.org/feed', 'https://feed.example.org/rss']);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('proxy blocks an unconfigured hostname before fetching', async () => {
  const app = worker(() => assert.fail('No upstream fetch expected'));
  const response = await app.fetch(request('/?url=https://feed.example.org/feed'),
    { PROXY_ALLOWED_HOSTS: 'other.example.org', PROXY_RATE_LIMITER: limiter });
  assert.equal(response.status, 403);
});

test('forwards news over its fixed service binding and reports unavailable backends', async () => {
  const app = worker(() => assert.fail('No upstream fetch expected'));
  let hits = 0;
  const env = {
    NEWS_BACKEND: {
      async fetch(url, { signal, redirect }) {
        assert.equal(url, 'https://wardesk-news.internal/v1/feed');
        assert.equal(redirect, 'error');
        assert.equal(signal.aborted, false);
        hits++;
        return Response.json({ sources: [] });
      }
    }
  };
  assert.equal((await app.fetch(request('/news'), {})).status, 503);
  assert.equal((await app.fetch(request('/news', { method: 'POST' }), env)).status, 405);
  assert.equal((await app.fetch(request('/news', { headers: { Origin: 'https://other.example' } }), env)).status, 403);
  assert.equal(hits, 0);
  const response = await app.fetch(request('/news?url=https://other.example'), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sources: [] });
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://wardesk.pages.dev');
  assert.equal(hits, 1);
  const unavailable = await app.fetch(request('/news'), { NEWS_BACKEND: { fetch: () => new Response(null, { status: 503 }) } });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('Cache-Control'), 'no-store');
});

test('proxy and X refuse traffic without a working burst limiter', async () => {
  const app = worker(() => assert.fail('No upstream fetch expected'));
  for (const route of ['/?url=https://feed.example.org/feed', '/x?user=example']) {
    assert.equal((await app.fetch(request(route), {})).status, 503);
    assert.equal((await app.fetch(request(route), { PROXY_RATE_LIMITER: { async limit(){ throw Error('unavailable'); } } })).status, 503);
    const denied = await app.fetch(request(route), { PROXY_RATE_LIMITER: { async limit(){ return { success: false }; } } });
    assert.equal(denied.status, 429);
    assert.equal(denied.headers.get('Retry-After'), '60');
  }
});

test('health reports configured capabilities without invoking providers or returning secrets',async()=>{
  const app=worker(()=>assert.fail('No upstream request'));
  const ready={AI_RATE_LIMITER:limiter,AUTH_TOKEN:'fixture-secret',GEMINI_API_KEY:'fixture-key',GEMINI_WEB_MODEL:'gemini-test'};
  const off=await (await app.fetch(request('/health'),{})).json();
  assert.equal(off.features.webSearch,false);
  assert.equal(off.features.researchReview,false);
  assert.equal(off.features.researchSpecialists,false);
  const response=await app.fetch(request('/health'),{...ready,AI_REVIEW_ENABLED:'true',AI_SPECIALISTS_ENABLED:'true'});
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  const raw=await response.text();
  assert.ok(!raw.includes('fixture-secret')&&!raw.includes('fixture-key'));
  const status=JSON.parse(raw);
  assert.equal(status.features.webSearch,true);
  assert.equal(status.features.researchReview,true);
  assert.equal(status.features.researchSpecialists,true);
  const invalid=await (await app.fetch(request('/health'),{...ready,AI_REVIEW_ENABLED:'true',GEMINI_REVIEW_MODEL:'invalid'})).json();
  assert.equal(invalid.features.webSearch,true);
  assert.equal(invalid.features.researchReview,false);
});

test('provider authentication failure is not an end-user access challenge',async()=>{
  for(const status of [401,403]){
    let calls=0;
    const app=worker(()=>{calls++;return new Response('provider-only secret error',{status});});
    const env={AI_BACKEND_URL:backend,AI_RATE_LIMITER:limiter,AUTH_TOKEN:'fixture-token'};
    const wrong=await app.fetch(request('/ai',{method:'POST',body:'{"message":"Hallo"}'}),env);
    assert.equal(wrong.status,401);
    assert.equal((await wrong.json()).code,'AI_ACCESS_REQUIRED');
    assert.equal(calls,0);
    const valid=await app.fetch(request('/ai',{method:'POST',headers:{'X-Auth-Token':'fixture-token'},body:'{"message":"Hallo"}'}),env);
    assert.equal(valid.status,502);
    const text=await valid.text();
    assert.equal(JSON.parse(text).code,'AI_BACKEND_AUTH');
    assert.ok(!text.includes('provider-only secret error'));
    assert.equal(calls,1);
  }
});

test('optional legacy chat bridge uses an explicit server credential, never the incoming user credential',async()=>{
  const destination='https://newsfeed2.hassanbadri814.workers.dev/ai';
  let calls=0;
  const app=worker((url,options)=>{
    calls++;
    assert.equal(url,destination);
    assert.equal(options.headers['X-Auth-Token'],'fixture-server-only');
    assert.equal(options.headers.Origin,'https://wardesk.pages.dev');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Accept,'text/event-stream');
    assert.equal(JSON.parse(options.body).message,'Explain the Treaties of Rome.');
    return new Response('data: {"token":"Example"}\n\n',{headers:{'Content-Type':'text/event-stream'}});
  });
  const result=await app.fetch(request('/ai',{method:'POST',headers:{'X-Auth-Token':'fixture-user-only',Accept:'text/event-stream'},body:JSON.stringify({message:'Explain the Treaties of Rome.'})}),{
    AUTH_TOKEN:'fixture-user-only',AI_RATE_LIMITER:limiter,AI_BACKEND_URL:destination,AI_BACKEND_LEGACY_AUTH:'true',AI_BACKEND_AUTH_TOKEN:'fixture-server-only'
  });
  assert.equal(result.status,200);
  assert.match(result.headers.get('Content-Type'),/text\/event-stream/);
  assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.match(await result.text(),/Example/);
  assert.equal(calls,1);
});
test('legacy bridge fails closed for missing credential, wrong destination or recursive target',async()=>{
  const app=worker(()=>assert.fail('No upstream request'));
  const base={AUTH_TOKEN:'fixture-user',AI_RATE_LIMITER:limiter,AI_BACKEND_LEGACY_AUTH:'true',AI_BACKEND_AUTH_TOKEN:'fixture-server-only'};
  for(const env of [
    {...base,AI_BACKEND_URL:'https://newsfeed2.hassanbadri814.workers.dev/ai',AI_BACKEND_AUTH_TOKEN:''},
    {...base,AI_BACKEND_URL:'https://other.example/ai'},
    {...base,AI_BACKEND_URL:'https://newsfeed2.hassanbadri814.workers.dev/ai?other=1'},
    {...base,AI_BACKEND_URL:'https://newsfeed2.hassanbadri814.workers.dev/other'},
    {...base,AI_BACKEND_LEGACY_AUTH:'false',AI_BACKEND_URL:'http://ai.example.org'},
    {...base,AI_BACKEND_LEGACY_AUTH:'false',AI_BACKEND_URL:'https://worker.example.org/ai'}
  ]){
    const res=await app.fetch(request('/ai',{method:'POST',headers:{'X-Auth-Token':'fixture-user'},body:'{"message":"Hallo"}'}),env);
    assert.equal(res.status,503);
    assert.equal((await res.json()).code,'AI_BACKEND_CONFIG');
  }
});
test('generic backend never receives the Wardesk credential or optional legacy secret',async()=>{
  const app=worker((_url,options)=>{
    assert.equal(options.headers['X-Auth-Token'],undefined);
    assert.equal(options.headers.Origin,undefined);
    return Response.json({response:'Example'});
  });
  const result=await app.fetch(request('/ai',{method:'POST',headers:{'X-Auth-Token':'fixture-user'},body:'{"message":"Hallo"}'}),{
    AI_RATE_LIMITER:limiter,AUTH_TOKEN:'fixture-user',AI_BACKEND_URL:backend,AI_BACKEND_AUTH_TOKEN:'fixture-server'
  });
  assert.equal(result.status,200);
});

test('legacy adapter cannot be used without a configured preview access token',async()=>{
  const app=worker(()=>assert.fail('No upstream request'));
  const env={AI_RATE_LIMITER:limiter,AI_BACKEND_URL:'https://newsfeed2.hassanbadri814.workers.dev/ai',
    AI_BACKEND_LEGACY_AUTH:'true',AI_BACKEND_AUTH_TOKEN:'fixture-server'};
  const post=()=>request('/ai',{method:'POST',body:'{"message":"Hallo"}'});
  for(const token of [undefined,'','   ']){
    const res=await app.fetch(post(),{...env,AUTH_TOKEN:token});
    assert.equal(res.status,503);
    assert.equal((await res.json()).code,'AI_BACKEND_CONFIG');
  }
  const rejected=await app.fetch(post(),{...env,AUTH_TOKEN:'fixture-user'});
  assert.equal(rejected.status,401);
});

test('grounding failures produce separate sanitized user-readable messages without fallback',async()=>{
 const {GroundedProviderError}=await import('../worker-web-search.mjs');
 for(const reason of ['RESTRICTED','NO_SOURCES','TRUNCATED','EMPTY','NO_CANDIDATE','TIMEOUT']){
  let calls=0;
  const app=worker(()=>assert.fail('No legacy fallback'),{GroundedProviderError,searchWeb:async()=>{calls++;throw new GroundedProviderError(502,reason);}});
  const r=await app.fetch(request('/ai',{method:'POST',headers:{'X-Auth-Token':'fixture-token'},body:JSON.stringify({message:'Public question',webSearch:true})}),{AI_RATE_LIMITER:limiter,AUTH_TOKEN:'fixture-token',GEMINI_API_KEY:'fixture-key',GEMINI_WEB_MODEL:'gemini-test'});
  assert.equal(r.status,reason==='TIMEOUT'?504:502);
  const d=await r.json();assert.equal(d.code,'GROUNDING_'+reason);assert.ok(d.error.includes(d.code));assert.equal(calls,1);
 }
});

test('grounding can start on older Workers with no incoming Request.signal',async()=>{
 const {GroundedProviderError}=await import('../worker-web-search.mjs');
 let calls=0;
 const app=worker(()=>assert.fail('unexpected legacy fetch'),{GroundedProviderError,searchWeb:async(question,env,signal)=>{
  calls++;assert.equal(question,'Public test question');assert.equal(signal.aborted,false);
  return {response:'Synthetic test answer',webGrounded:true,sources:[{link:'https://example.org/'}]};
 }});
 const req=request('/ai',{method:'POST',headers:{'X-Auth-Token':'fixture-token'},body:JSON.stringify({message:'Public test question',webSearch:true})});
 Object.defineProperty(req,'signal',{value:undefined});
 const res=await app.fetch(req,{AI_RATE_LIMITER:limiter,AUTH_TOKEN:'fixture-token',GEMINI_API_KEY:'fixture-key',GEMINI_WEB_MODEL:'gemini-test'});
 assert.equal(res.status,200);assert.equal(calls,1);assert.equal((await res.json()).webGrounded,true);
});
test('resource deadline remains bounded when AbortSignal.any is unavailable',()=>{
 const start=source.indexOf('function resourceSignal('),end=source.indexOf('\n/*',start);
 const deadline=new AbortController(),incoming=new AbortController();
 const combined=vm.runInNewContext(source.slice(start,end)+';resourceSignal',{AbortController,AbortSignal:{timeout:ms=>{assert.equal(ms,35000);return deadline.signal;}}});
 assert.equal(combined({},35000),deadline.signal);
 const result=combined({signal:incoming.signal},35000);
 assert.equal(result.aborted,false);
 incoming.abort('client disconnected');assert.equal(result.aborted,true);assert.equal(result.reason,'client disconnected');
 const result2=combined({signal:new AbortController().signal},35000);
 deadline.abort('deadline');assert.equal(result2.aborted,true);assert.equal(result2.reason,'deadline');
});
