const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createLibrary}=require('../ai-memory.js');
function fixture(){
  const data=new Map();let id=0;
  const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const library=createLibrary(storage,()=>10000,()=>String(++id));
  const report={question:'Historische energiepolitiek',answer:'Oude analyse',researchedAt:9000,
    sources:[{link:'https://example.org/',title:'Bron'},{link:'javascript:alert(1)'}],
    review:{status:'review_no_findings'},independentlyVerified:true};
  return {library,storage,report};
}
test('archives an explicit snapshot without claiming verification',()=>{
  const {library,report}=fixture();
  const saved=library.save(report);
  assert.equal(saved.independentlyVerified,false);
  assert.equal(saved.researchedAt,9000);
  assert.equal(saved.sources.length,1);
  assert.equal(library.save(report).id,saved.id);
  assert.equal(library.search('energiepolitiek').length,1);
  assert.equal(library.search('onbekend').length,0);
  library.remove(saved.id);
  assert.equal(library.list().length,0);
});
test('rejects future dates, unsafe source lists and oversized drafts',()=>{
  const {library,report}=fixture();
  assert.throws(()=>library.save({...report,researchedAt:11000}));
  assert.throws(()=>library.save({...report,sources:[{link:'http://example.org'}]}));
  assert.throws(()=>library.save({...report,answer:'a'.repeat(12001)}));
});
test('capacity never silently deletes an existing archive and clear is explicit',()=>{
  const {library,report}=fixture();
  for(let i=0;i<30;i++)library.save({...report,question:'Onderzoek '+i});
  assert.throws(()=>library.save({...report,question:'Extra'}));
  assert.equal(library.list().length,30);
  library.clear();
  assert.equal(library.list().length,0);
});
test('storage failure does not report a successful save',()=>{
  const {library,report,storage}=fixture();
  storage.setItem=()=>{throw Error('quota');};
  assert.throws(()=>library.save(report),/quota/);
  assert.equal(library.list().length,0);
});
test('cross-language terms rank question matches above body matches',()=>{
  const {library,report}=fixture();
  const exact=library.save({...report,question:'Sancties en énergie'});
  library.save({...report,question:'Algemene politiek',answer:'Sanctions and energy'});
  assert.equal(library.search('sanctions energy')[0].id,exact.id);
  assert.equal(library.search('sancties energie')[0].id,exact.id);
  assert.equal(library.search('sanktionen energia').length,2);
  assert.equal(library.search('onbekend energy').length,0);
});
test('report retains original sources, review findings and honest verification status',()=>{
  const {formatReport}=require('../ai-memory.js');
  const {library,report}=fixture();
  const record=library.save({...report,review:{status:'review_findings',attributedPassageCount:2,
    findings:[{label:'Bronafhankelijkheid',note:'Herkomst onbekend',sources:[{link:'https://example.org/',title:'Bron'}]}],
    specialists:[{lens:'Economie',status:'review_incomplete',findings:[]}]}});
  const output=formatReport(record);
  assert.ok(output.includes('1970-01-01T00:00:09.000Z'));
  assert.ok(output.includes('https://example.org/'));
  assert.ok(output.includes('Herkomst onbekend (bron [1])'));
  assert.ok(output.includes('SPECIALIST — Economie'));
  assert.ok(output.includes('niet onafhankelijk geverifieerd'));
  assert.ok(!output.includes('javascript:'));
});

test('corrupt archives are never silently overwritten during save or remove',()=>{
  const {library,storage,report}=fixture();
  const saved=library.save(report);
  const key='wardesk_apex_library_v1';
  const corrupt=JSON.stringify([saved,{id:'broken'}]);
  storage.setItem(key,corrupt);
  assert.throws(()=>library.save({...report,question:'New'}),/ongeldige records/);
  assert.throws(()=>library.remove(saved.id),/ongeldige records/);
  assert.equal(storage.getItem(key),corrupt);
});

test('related policy topics are opt-in, explainable and distinct from exact matches',()=>{
  const {library,report}=fixture();
  const exact=library.save({...report,question:'Sancties'});
  const related=library.save({...report,question:'Internationale handel'});
  library.save({...report,question:'Museum',answer:'handel en economie'});
  assert.equal(library.search('sanctions')[0].id,exact.id);
  const items=library.related('sanctions');
  assert.equal(items.length,1);
  assert.equal(items[0].record.id,related.id);
  assert.equal(items[0].reasons[0],'handel');
  assert.equal(library.related('onbekend').length,0);
});

test('refresh draft uses the original question and date, never prior answer or review text',()=>{
  const {prepareRefresh}=require('../ai-memory.js');
  const {library,report}=fixture();
  const record=library.save({...report,question:'Onderzoek sancties',answer:'Oude onbetrouwbare conclusie',review:{status:'review_findings',findings:[{label:'Review',note:'Geheime fixturetekst'}]}});
  const draft=prepareRefresh(record);
  assert.ok(draft.includes('1970-01-01'));
  assert.ok(draft.endsWith(record.question));
  assert.ok(!draft.includes(record.answer));
  assert.ok(!draft.includes('Geheime fixturetekst'));
  const long=library.save({...report,question:'x'.repeat(4000)});
  assert.equal(prepareRefresh(long),long.question);
});
test('combined search uses a single archive read and keeps related results separate',()=>{
  const {library,report,storage}=fixture();
  const exact=library.save({...report,question:'Sancties'});
  const related=library.save({...report,question:'Handel'});
  const read=storage.getItem;let reads=0;
  storage.getItem=k=>{reads++;return read(k);};
  const results=library.lookup('sanctions',true);
  assert.equal(reads,1);
  assert.equal(results.exact[0].id,exact.id);
  assert.equal(results.related[0].record.id,related.id);
  assert.equal(library.lookup('sanctions',false).related.length,0);
});

test('archive preserves only answer excerpts and links from its own source list',()=>{
  const {library,report}=fixture();
  const saved=library.save({...report,review:{status:'review_no_findings',attributedPassageCount:7,passages:[
    {passage:report.answer,sources:[{link:'https://example.org/'},{link:'https://other.example/'}]},
    {passage:'Niet in antwoord',sources:[{link:'https://example.org/'}]}
  ]}});
  assert.equal(saved.review.attributedPassageCount,1);
  assert.equal(saved.review.passages[0].sources.length,1);
  assert.equal(library.list()[0].review.passages[0].passage,report.answer);
});

test('multiword policy concepts survive stop words and cross-language lookup',()=>{
  const {library,report}=fixture();
  const law=library.save({...report,question:'Internationaal recht'});
  const education=library.save({...report,question:'Recht op onderwijs'});
  assert.equal(library.lookup('international law').exact[0].id,law.id);
  assert.equal(library.lookup('derecho internacional').exact[0].id,law.id);
  assert.equal(library.lookup('right to education').exact[0].id,education.id);
  assert.equal(library.lookup('recht op onderwijs').exact[0].id,education.id);
});
test('index follows external archive changes and never returns stale or mutated records',()=>{
  const {library,report,storage}=fixture();
  const first=library.save({...report,question:'Sancties'});
  const result=library.lookup('sanctions');
  result.exact[0].question='Changed outside library';
  assert.equal(library.lookup('sanctions').exact[0].question,'Sancties');
  const key='wardesk_apex_library_v1';
  const records=JSON.parse(storage.getItem(key));
  records[0].question='Klimaat';
  storage.setItem(key,JSON.stringify(records));
  assert.equal(library.lookup('sanctions').exact.length,0);
  assert.equal(library.lookup('climate').exact[0].id,first.id);
  library.releaseIndex();
  assert.equal(library.lookup('climate').exact.length,1);
  library.clear();
  assert.equal(library.lookup('climate').exact.length,0);
});

test('optional partial matches explain matched and missing terms without changing exact results',()=>{
  const {library,report}=fixture();
  const found=library.save({...report,question:'Inflatie en koopkracht',answer:'Ontwikkeling van lonen'});
  const distractor=library.save({...report,question:'Inflatie',answer:'Een algemeen overzicht'});
  const query='inflation koopkracht onderzoek';
  assert.equal(library.lookup(query,false).exact.length,0);
  assert.equal(library.lookup(query,false).partial,undefined);
  const result=library.lookup(query,false,true);
  assert.equal(result.exact.length,0);
  assert.equal(result.partial.length,1);
  assert.equal(result.partial[0].record.id,found.id);
  assert.deepEqual(result.partial[0].matched,['inflation','koopkracht']);
  assert.deepEqual(result.partial[0].missing,['onderzoek']);
  assert.ok(!result.partial.some(x=>x.record.id===distractor.id));
});
test('partial matches exclude exact and related results, incidental body hits and weak coverage',()=>{
  const {library,report}=fixture();
  const exact=library.save({...report,question:'Inflatie energie koopkracht'});
  const related=library.save({...report,question:'Economie en energie',answer:'Koopkracht'});
  library.save({...report,question:'Onverwant onderwerp',answer:'Inflatie en energie'});
  const result=library.lookup('inflatie energie koopkracht',true,true);
  assert.ok(result.exact.some(x=>x.id===exact.id));
  assert.ok(result.related.some(x=>x.record.id===related.id));
  assert.equal(result.partial.length,0);
  assert.equal(library.lookup('inflatie energie abc def ghi jkl',false,true).partial.length,0);
});
test('partial suggestions are bounded and reflect archive removal without storing new data',()=>{
  const {library,report,storage}=fixture();
  const saved=[];
  for(let i=0;i<8;i++)saved.push(library.save({...report,question:'Inflatie koopkracht '+i}));
  const query='inflatie koopkracht onderzoek';
  const before=storage.getItem('wardesk_apex_library_v1');
  assert.equal(library.lookup(query,false,true).partial.length,5);
  assert.equal(storage.getItem('wardesk_apex_library_v1'),before);
  const first=library.lookup(query,false,true).partial[0].record.id;
  library.remove(first);
  assert.ok(!library.lookup(query,false,true).partial.some(x=>x.record.id===first));
});
