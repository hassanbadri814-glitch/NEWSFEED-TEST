const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiRequest, withAbort } = require('../ai-access.js');
const endpoint = 'https://worker.example/ai';
const signal = new AbortController().signal;

test('cancels the preparation and waits from a single request signal', async () => {
  const controller = new AbortController();
  const preparation = new Promise(() => {});
  const request = createAiRequest(endpoint, async () => assert.fail('Unexpected prompt'),
    async () => assert.fail('Unexpected request'), { read: () => preparation });
  const pending = request({}, controller.signal);
  const wait = withAbort(preparation, controller.signal);
  controller.abort();
  await Promise.all([
    assert.rejects(pending, { name: 'AbortError' }),
    assert.rejects(wait, { name: 'AbortError' })
  ]);
});

test('prompts after 401 and repeats the same request once', async () => {
  const calls = [];
  let prompts = 0;
  const send = createAiRequest(endpoint, async () => { prompts++; return 'example'; }, async (url, options) => {
    calls.push(options);
    assert.equal(url, endpoint);
    assert.equal(options.redirect, 'error');
    return new Response(null, { status: options.headers['X-Auth-Token'] ? 200 : 401 });
  });
  assert.equal((await send({ message: 'Hallo' }, signal)).status, 200);
  assert.equal((await send({ message: 'Nog een vraag' }, signal)).status, 200);
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(prompts, 1);
});

test('clears a rejected code and does not retry if the dialog was dismissed', async () => {
  const headers = [];
  const answers = ['incorrect', ''];
  const send = createAiRequest(endpoint, async () => answers.shift(), async (_, options) => {
    headers.push(options.headers['X-Auth-Token']);
    return new Response(null, { status: 401 });
  });
  await send({}, signal);
  await send({}, signal);
  assert.deepEqual(headers, [undefined, 'incorrect', undefined]);
});

test('restores an accepted code and erases it after rotation', async () => {
  let saved = 'expired';
  const storage = {
    read: async () => saved,
    save: code => { saved = code; },
    clear: () => { saved = ''; }
  };
  const transport = async (_, options) => new Response(null, {
    status: options.headers['X-Auth-Token'] === 'replacement' ? 200 : 401
  });
  const first = createAiRequest(endpoint, async () => {
    assert.equal(saved, '');
    return 'replacement';
  }, transport, storage);
  assert.equal((await first({}, signal)).status, 200);
  assert.equal(saved, 'replacement');

  const restarted = createAiRequest(endpoint, async () => assert.fail('Valid stored code should be reused'),
    transport, storage);
  assert.equal((await restarted({}, signal)).status, 200);
});

test('does not persist a code when the Worker fails', async () => {
  const storage = { read: async () => '', clear() {}, save: () => assert.fail('Unexpected persistence') };
  const send = createAiRequest(endpoint, async () => 'candidate', async (_, options) =>
    new Response(null, { status: options.headers['X-Auth-Token'] ? 503 : 401 }), storage);
  assert.equal((await send({}, signal)).status, 503);
});

test('prompt distinguishes missing and previously rejected credentials',async()=>{
  let saved='old-code';const contexts=[];
  const storage={read:async()=>saved,clear:()=>{saved='';},save:code=>{saved=code;}};
  const request=createAiRequest(endpoint,async(_signal,context)=>{contexts.push(context);return 'new-code';},async(_,opts)=>
    new Response(null,{status:opts.headers['X-Auth-Token']==='new-code'?200:401}),storage);
  assert.equal((await request({},signal)).status,200);
  assert.deepEqual(contexts,[{rejected:true}]);
  assert.equal(saved,'new-code');
});
test('aborting during the access prompt prevents a second request',async()=>{
  const controller=new AbortController();let calls=0,started;
  const waiting=new Promise(resolve=>{started=resolve;});
  const request=createAiRequest(endpoint,async()=>{started();return new Promise(()=>{});},async()=>{calls++;return new Response(null,{status:401});});
  const result=request({},controller.signal);
  await waiting;controller.abort();
  await assert.rejects(result,{name:'AbortError'});
  assert.equal(calls,1);
});
