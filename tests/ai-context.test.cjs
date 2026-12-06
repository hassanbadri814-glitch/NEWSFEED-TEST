const assert = require('node:assert/strict');
const { test } = require('node:test');
const { selectArticles, matchCitations } = require('../ai-context.js');

const now = new Date(2026, 9, 20, 13).getTime();
const recent = new Date(now - 3600000).toISOString();
const older = new Date(now - 7 * 86400000).toISOString();
const article = (id, title, date = recent, source = 'Nieuws A') => ({
  title, source, date, link: 'https://news.example.org/' + id
});
const chip = article('chips', 'Nieuwe chipfabriek in Eindhoven');
const art = article('kunst', 'Museum opent tentoonstelling');

test('skips unrelated sources and keeps topic across a follow-up question', () => {
  const items = [chip, art];
  assert.deepEqual(selectArticles(items, 'Wat weet je over Eindhoven?', { now }).map(x => x.link), [chip.link]);
  assert.deepEqual(selectArticles(items, 'Vertel meer daarover', {
    now, history: [{ role: 'user', text: 'Wat weet je over Eindhoven?' }]
  }).map(x => x.link), [chip.link]);
  assert.deepEqual(selectArticles(items, 'Brood bakken', { now }), []);
});

test('a day overview excludes older articles and caps repeated sources', () => {
  const recentItems = [chip, art, article('third', 'Derde titel'), article('other', 'Algemene actualiteit', recent, 'Nieuws B')];
  const selected = selectArticles([article('old', 'Archief', older), ...recentItems],
    'Geef het belangrijkste nieuws van vandaag', { now });
  assert.equal(selected.length, 3);
  assert.equal(selected.filter(x => x.source === 'Nieuws A').length, 2);
  assert.ok(selected.every(x => x.date === recent));
});

test('matches backend citations against selected articles only', () => {
  const sources = matchCitations([
    { link: 'https://unknown.example.org/claim', title: 'Onbekend' },
    { link: chip.link + '#fragment', title: 'Onjuiste kop' },
    { link: chip.link }
  ], [chip]);
  assert.deepEqual(sources, [{ title: chip.title, link: chip.link, source: chip.source, date: recent }]);
});

test('gisteren uses published dates and attribution survives aggregation', () => {
  const yesterday = new Date(now - 86400000).toISOString();
  const first = { ...article('a', 'Museum opent nieuwe zaal', yesterday), publisher: 'Redactie', source: 'Feed A' };
  const second = { ...article('b', 'Museum toont nieuw werk', yesterday), publisher: 'Redactie' };
  const third = { ...article('c', 'Museum kondigt expositie aan', yesterday), publisher: 'redactie' };
  const selected = selectArticles([art, first, second, third, article('nodate', art.title, '')],
    'Wat is er gisteren gebeurd bij het museum?', { now });
  assert.equal(selected.length, 2);
  assert.equal(selected[0].publisher, 'Redactie');
  assert.equal(selected[0].source, 'Feed A');
  assert.deepEqual(matchCitations([{ link: first.link }], selected),
    [{ title: first.title, link: first.link, source: 'Redactie', date: yesterday }]);
});

test('keeps bounded corroborating source links and only accepts supplied citations', () => {
  const alternate = 'https://other.example.org/report';
  const item = { ...chip, publisher:'Original', evidence:[
    {link:chip.link+'?utm_source=rss',publisher:'Aggregator',date:recent},
    {link:alternate,publisher:'Second publisher',date:recent},
    {link:'javascript:alert(1)',publisher:'Invalid'},
    {link:'https://third.example.org/report',publisher:'Third',date:new Date(now+10000).toISOString()},
    {link:'https://fourth.example.org/report',publisher:'Fourth',date:recent},
    {link:'https://fifth.example.org/report',publisher:'Fifth',date:recent}
  ]};
  const [selected] = selectArticles([item], 'Eindhoven', {now});
  assert.equal(selected.evidence.length,4);
  assert.equal(selected.evidence[0].publisher,'Original');
  assert.equal(selected.evidence[2].date,'');
  assert.deepEqual(matchCitations([{link:alternate},{link:'https://fifth.example.org/report'}],[selected]),
    [{title:chip.title,link:alternate,source:'Second publisher',date:recent}]);
});
test('future-dated articles never enter research context', () => {
  const future = {...chip,date:new Date(now+60000).toISOString()};
  assert.deepEqual(selectArticles([future], 'Eindhoven', {now}), []);
});
