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

test('classifies multilingual headline topics without relying on geographical feed labels',()=>{
  const {classifyTopic}=require('../news-provenance.js');
  const cases=[['Museum opent tentoonstelling','culture'],['Central bank announces policy','economy'],['مفاوضات وقف إطلاق النار','diplomacy'],['Élection du parlement','politics'],['Hospital abre nueva unidad','health'],['Famine and humanitarian aid','humanitarian'],['Football final','sport']];
  for(const [title,expected] of cases)assert.equal(classifyTopic({title,cat:'war'}).id,expected,title);
  assert.equal(classifyTopic({title:'Museum opent ziekenhuis',cat:'war'}).id,'other');
  assert.equal(classifyTopic({title:'Onbekend',desc:'Museum'}).id,'other');
});
test('topic groups keep all items and sort verified publication times before missing or future dates',()=>{
  const {groupTopics,publicationTime}=require('../news-provenance.js');
  const now=Date.parse('2026-12-07T12:00:00Z');
  const row=(link,title,date)=>({link,title,date});
  const rows=[row('old','Museum opent zaal','2026-12-06'),row('new','Museum opent tentoonstelling','2026-12-07'),row('future','Museum opent gebouw','2026-12-08'),row('none','Museum sluit',''),row('bank','Central bank announces policy','2026-12-07T11:00:00Z'),row('other','Onbekend','2026-12-07T11:50:00Z')];
  const groups=groupTopics(rows,now);
  assert.deepEqual(groups.map(g=>g.id),['economy','culture','other']);
  assert.deepEqual(groups[1].items.map(x=>x.link),['new','old','future','none']);
  assert.equal(groups.flatMap(g=>g.items).length,rows.length);
  assert.equal(publicationTime(rows[2],now),null);
});

test('chronological sort reads each publication date once and preserves existing ordering and input',()=>{
  const {sortNewest,publicationTime}=require('../news-provenance.js');
  const now=Date.parse('2026-12-07T12:00:00Z');
  let reads=0;
  const rows=Array.from({length:2000},(_,i)=>({link:'article-'+String(i).padStart(4,'0'),get date(){reads++;return i%7===0?'':i%11===0?'2026-12-08':new Date(now-(i%73)*1000).toISOString();}}));
  const result=sortNewest(rows,now);
  assert.equal(reads,rows.length);
  const old=[...rows].sort((a,b)=>(publicationTime(b,now)??-Infinity)-(publicationTime(a,now)??-Infinity)||a.link.localeCompare(b.link));
  assert.deepEqual(result.map(x=>x.link),old.map(x=>x.link));
  assert.equal(rows[0].link,'article-0000');
});

test('SI publication audit separates link counts, domains, dates and unknown reliability',()=>{
  const {auditPublication}=require('../news-provenance.js');
  const now=Date.parse('2026-12-07T12:00:00Z');
  const article={date:'2026-12-07T09:00:00Z',evidence:[
    {publisher:'A',link:'https://example.org/a',date:'2026-12-07T09:00:00Z'},
    {publisher:'A mirror',link:'https://example.org/a?utm_source=rss',date:'2026-12-07T09:00:00Z'},
    {publisher:'B',link:'https://www.example.org/b',date:'2026-12-08'},
    {publisher:'Invalid',link:'javascript:alert(1)',date:'2026-12-07'}
  ]};
  const result=auditPublication(article,now);
  assert.equal(result.linkCount,2);
  assert.equal(result.domainCount,1);
  assert.equal(result.datedCount,1);
  assert.equal(result.publicationDate,'2026-12-07T09:00:00.000Z');
  assert.ok(result.gaps.includes('Bronlinks verwijzen naar hetzelfde domein'));
  assert.ok(result.gaps.includes('Inhoud en brononafhankelijkheid niet onafhankelijk vastgesteld'));
  assert.equal(auditPublication({date:'2026-12-08'},now).publicationDate,null);
  assert.equal(auditPublication(null,now).linkCount,0);
});

test('publication dates reject ambiguous local timestamps and impossible calendar days',()=>{
  const {publicationTime,auditPublication}=require('../news-provenance.js');
  const now=Date.parse('2026-12-07T12:00:00Z');
  for(const date of ['2026-02-30','2026-04-31T12:00:00Z','2026-12-07T09:00:00','12/07/2026','2026-12-07T24:00:00Z',42]){
    assert.equal(publicationTime({date},now),null,String(date));
  }
  for(const date of ['2026-12-07','2026-12-07T09:00:00+01:00','Mon, 07 Dec 2026 09:00:00 GMT']){
    assert.notEqual(publicationTime({date},now),null,date);
  }
  const audit=auditPublication({source:'Redactie',link:'https://example.org/original',date:'2026-12-07',evidence:[{publisher:'Other',link:'javascript:bad'}]},now);
  assert.equal(audit.linkCount,1);
  assert.equal(audit.datedCount,1);
});

test('audit retains unique original source links with explicit unknown timestamps',()=>{
  const {auditPublication}=require('../news-provenance.js');
  const result=auditPublication({date:'2026-12-07',evidence:[
    {publisher:'A',link:'https://example.org/a?utm_source=x',date:'2026-12-07'},
    {publisher:'A mirror',link:'https://example.org/a',date:'2026-12-07'},
    {publisher:'B',link:'https://example.net/b',date:'2026-12-08'},
    {publisher:'Invalid',link:'https://user:pass@example.com/private'}
  ]},Date.parse('2026-12-07T12:00:00Z'));
  assert.deepEqual(result.references,[
    {publisher:'A',link:'https://example.org/a',host:'example.org',publishedAt:'2026-12-07T00:00:00.000Z'},
    {publisher:'B',link:'https://example.net/b',host:'example.net',publishedAt:null}
  ]);
  assert.equal(result.references.length,result.linkCount);
  assert.deepEqual(auditPublication(null).references,[]);
});
