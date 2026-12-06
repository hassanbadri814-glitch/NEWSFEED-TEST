const test = require('node:test');
const assert = require('node:assert/strict');

const env = { GEMINI_WEB_MODEL: 'gemini-test', GEMINI_API_KEY: 'test-only' };
const signal = new AbortController().signal;

test('uses Google Search and only returns valid citations from grounding metadata', async () => {
  const { searchWeb } = await import('../worker-web-search.mjs');
  const result = await searchWeb('Hoe werkt een zonsverduistering?', env, signal, async (url, options) => {
    assert.ok(url.startsWith('https://generativelanguage.googleapis.com/'));
    assert.equal(options.redirect, 'error');
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.tools, [{ google_search: {} }]);
    const instruction = payload.systemInstruction.parts[0].text;
    assert.match(instruction, /onafhankelijke bevestiging/);
    assert.match(instruction, /publicatiedatum/);
    assert.match(instruction, /geen actuele tactische inzetdetails/);
    assert.equal(payload.contents[0].parts[0].text, 'Hoe werkt een zonsverduistering?');
    return Response.json({ candidates: [{
      content: { parts: [{ text: 'Antwoord' }] },
      groundingMetadata: { groundingChunks: [
        { web: { uri: 'https://science.nasa.gov/', title: 'NASA' } },
        { web: { uri: 'https://science.nasa.gov/', title: 'Duplicaat' } },
        { web: { uri: 'http://example.org/', title: 'Ongeldige link' } }
      ] }
    }] });
  });
  assert.equal(result.webGrounded, true);
  assert.deepEqual(result.sources, [{ link: 'https://science.nasa.gov/', title: 'NASA' }]);
});

test('does not present ungrounded model output as a search result', async () => {
  const { searchWeb } = await import('../worker-web-search.mjs');
  assert.equal(await searchWeb('Test', env, signal, async () =>
    Response.json({ candidates: [{ content: { parts: [{ text: 'Zonder bronnen' }] } }] })), null);
});
