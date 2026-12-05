const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSource, planFeeds } = require('../news-central.js');
const network = require('../news-network.js');

const now = Date.parse('2026-12-05T12:00:00Z');
const feeds = ['Actueel', 'Oud', 'Leeg', 'Mislukt', 'Ongeldig', 'Nieuw'].map(n =>
  ({ n, lang: 'nl', cat: 'nl', url: 'https://publicatie.example/' + n }));

function source(name, articles, fields = {}) {
  return { name, language: 'nl', category: 'nl', last_result: 'ok', last_success_at: now, articles, ...fields };
}

test('uses healthy feeds centrally and keeps direct fallback for unavailable feeds', () => {
  const article = {
    title: 'Nieuwsupdate', url: 'https://publication.example/news',
    publisher: 'Oorspronkelijke redactie', published_at: now, summary: 'Toelichting'
  };
  const snapshot = [
    source('Actueel', [article, { ...article, url: article.url + '/b', published_at: null }]),
    source('Oud', [article], { last_success_at: now - 3 * 3600000 }),
    source('Leeg', [], { last_result: 'not_modified' }),
    source('Mislukt', [article], { last_result: 'http_429' }),
    source('Ongeldig', [{ title: 'Ongeldige link', url: 'javascript:alert(1)' }]),
    source('Onbekend', [article])
  ];
  const { articles, previousArticles, covered, fallback } = planFeeds(snapshot, feeds, network, now);
  assert.deepEqual([...covered].map(feed => feed.n), ['Actueel', 'Leeg']);
  assert.deepEqual(fallback.map(feed => feed.n), ['Oud', 'Mislukt', 'Ongeldig', 'Nieuw']);
  assert.equal(articles.length, 2);
  assert.deepEqual(previousArticles.map(item => item.source), ['Oud', 'Mislukt']);
  assert.deepEqual(articles[0].evidence, [{
    publisher: article.publisher, feed: 'Actueel', link: article.url, date: new Date(now).toISOString()
  }]);
  assert.equal(articles[1].date, '');
});

test('shares the request between News and AI and retries after a gateway failure', async () => {
  let time = now;
  let attempts = 0;
  const load = createSource('https://worker.example/news', async (url, timeout) => {
    assert.equal(url, 'https://worker.example/news');
    assert.equal(timeout, 3000);
    if (++attempts === 1) throw new Error('Uitgevallen');
    return JSON.stringify({ sources: [source('Leeg', [])] });
  }, () => time);

  const first = load();
  assert.equal(load(), first);
  assert.equal(await first, null);
  assert.equal(await load(), null);
  assert.equal(attempts, 1);
  time += 120000;
  assert.equal((await load())[0].name, 'Leeg');
  assert.equal((await load()).length, 1);
  assert.equal(attempts, 2);
  assert.deepEqual(planFeeds(null, feeds, network, now).fallback, feeds);
});
