const test = require('node:test');
const assert = require('node:assert/strict');
const { createAiRequest } = require('../ai-access.js');
const endpoint = 'https://worker.example/ai';
const signal = new AbortController().signal;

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
