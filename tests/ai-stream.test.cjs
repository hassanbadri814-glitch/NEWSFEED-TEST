const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const window = {};
vm.runInNewContext(readFileSync(join(__dirname, '../ai-stream.js'), 'utf8'), { window, TextDecoder });
const { events } = window.WDAIStream;

test('decodes split UTF-8 and SSE records and stops at the done marker', async () => {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(': keepalive\r\ndata: {"text":\r\ndata: "één"}\r\n\r\ndata: [DONE]\r\n\r\n');
  let canceled = false;
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    },
    cancel() { canceled = true; }
  });
  const output = [];
  for await (const event of events(stream, 'text/event-stream')) output.push(event.text);
  assert.deepEqual(output, ['één']);
  assert.equal(canceled, true);
  assert.equal(stream.locked, false);
});

test('accepts NDJSON and legacy SSE without a trailing newline', async () => {
  for (const [type, body] of [
    ['application/x-ndjson', '{"token":"eerste"}\n{"token":"laatste"}'],
    ['text/event-stream', 'data: {"token":"eerste"}\ndata: {"token":"laatste"}']
  ]) {
    const output = [];
    for await (const event of events(new Response(body).body, type)) output.push(event.token);
    assert.deepEqual(output, ['eerste', 'laatste']);
  }
});
