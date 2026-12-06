const assert = require('node:assert/strict');
const { test } = require('node:test');
const { articleKey, mergeArticles, mergeReferences } = require('../news-provenance.js');

test('discards tracking without collapsing article IDs or changing saved article links', () => {
  const first = 'https://news.example/read?id=3&utm_source=rss#top';
  const second = 'https://news.example/read?id=3';
  assert.equal(articleKey(first), second);
  assert.notEqual(articleKey(first), articleKey('https://news.example/read?id=4'));
  const [article] = mergeArticles([{ link: first, source: 'Redactie' }, { link: second, source: 'Verzamelaar' }]);
  assert.equal(article.link, first);
  assert.deepEqual(article.sources, ['Redactie', 'Verzamelaar']);
  assert.equal(article.evidence.length, 1);
});

test('retains the links and publisher names behind exact recent headlines', () => {
  const title = 'Gemeente publiceert een nieuw rapport over waterkwaliteit';
  const news = (id, value, date) => ({ title: value, source: 'Feed ' + id, publisher: 'Redactie ' + id,
    link: 'https://news.example/' + id, date });
  const groups = mergeArticles([
    news('a', title, '2026-10-01'), news('b', title, '2026-10-01T22:00:00Z'),
    news('c', title, '2026-10-06'),
    news('d', 'Over de waterkwaliteit publiceert een gemeente nieuw rapport', '2026-10-01')
  ]);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].evidence.map(ref => ref.publisher), ['Redactie a', 'Redactie b']);
  assert.deepEqual(groups[0].evidence.map(ref => ref.link), ['https://news.example/a', 'https://news.example/b']);
  assert.deepEqual(mergeReferences([{ publisher: 'Ongeldig', link: 'javascript:example' }]), []);
});

test('later duplicate references fill missing dates even when reference capacity is reached', () => {
  const refs = Array.from({length:12}, (_,i) => ({publisher:'Original '+i, link:'https://publication.example/'+i, date:''}));
  const output = mergeReferences(refs, [
    {publisher:'Other', link:'https://publication.example/99', date:'2026-12-05'},
    {publisher:'Aggregator', link:'https://publication.example/0?utm_source=rss', date:'2026-12-05'},
    {publisher:'Later', link:'https://publication.example/0', date:'2026-12-06'}
  ]);
  assert.equal(output.length,12);
  assert.equal(output[0].publisher,'Original 0');
  assert.equal(output[0].date,'2026-12-05T00:00:00.000Z');
  assert.equal(output.some(ref => ref.link.endsWith('/99')),false);
});
