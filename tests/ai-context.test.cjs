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

test('optional web follow-up includes only the previous user question and preserves both questions',()=>{
  const {previousQuestion,composeResearchQuestion}=require('../ai-context.js');
  const previous=previousQuestion([{role:'user',text:'Oude vraag'},{role:'ai',text:'Onbewezen bewering'},
    {role:'user',text:'Samengestelde vraag',originalQuestion:'Energiebeleid'},{role:'ai',text:'Geen bewijs'}]);
  assert.equal(previous,'Energiebeleid');
  const combined=composeResearchQuestion('Welke publieke bronnen zijn er?',previous);
  assert.equal(combined.usedContext,true);
  assert.ok(combined.message.includes('Energiebeleid'));
  assert.ok(combined.message.endsWith('Welke publieke bronnen zijn er?'));
  assert.ok(!combined.message.includes('Onbewezen bewering'));
  assert.ok(!combined.message.includes('Samengestelde vraag'));
});
test('web follow-up avoids partial or hidden context and leaves full-sized questions intact',()=>{
  const {previousQuestion,composeResearchQuestion}=require('../ai-context.js');
  assert.equal(previousQuestion([{role:'ai',text:'Nooit hergebruiken'}]),'');
  assert.deepEqual(composeResearchQuestion('Nieuwe vraag',''),{message:'Nieuwe vraag',usedContext:false});
  const long='x'.repeat(4000);
  assert.deepEqual(composeResearchQuestion(long,'Vorige vraag'),{message:long,usedContext:false});
});

test('rolling 24-hour news window rejects older, undated and future articles',()=>{
  const {temporalWindow}=require('../ai-context.js');
  const current=article('recent','Museum opent tentoonstelling',recent);
  const items=[current,article('old','Museum opent zaal',older),article('undated','Museum nieuws',''),article('future','Museum opent gebouw',new Date(now+10000).toISOString()),article('irrelevant','Sport vandaag',recent)];
  for(const question of ['Wat is er afgelopen 24 uur in het museum gebeurd?','What happened in the museum in the past 24 hours?']){
    assert.deepEqual(temporalWindow(question,now),{kind:'rolling',start:now-86400000,end:now});
    assert.deepEqual(selectArticles(items,question,{now}).map(x=>x.link),[current.link]);
  }
});
test('explicit time windows reject unsupported or contradictory requests',()=>{
  const {temporalWindow}=require('../ai-context.js');
  assert.equal(temporalWindow('Museum afgelopen 99 dagen',now).kind,'unsupported');
  assert.equal(temporalWindow('Museum vandaag en gisteren',now).kind,'unsupported');
  assert.deepEqual(selectArticles([art],'Museum afgelopen 24 uur en afgelopen 2 dagen',{now}),[]);
  assert.equal(temporalWindow('Hoe werkt een museum?',now),null);
});
