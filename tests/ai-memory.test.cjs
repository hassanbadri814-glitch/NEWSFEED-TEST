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