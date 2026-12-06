const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const data=JSON.parse(fs.readFileSync(path.join(__dirname,'../benchmarks/semantic-baseline-2026-12-06.json'),'utf8'));
const thresholds={minSimilarity:0.45,minMargin:0.10};
test('recorded public embedding baseline ranks all seven relevant synthetic questions first',async()=>{
  const {evaluateCorpus}=await import('../scripts/apex-semantic-eval.mjs');
  const result=evaluateCorpus(data,thresholds);
  assert.equal(data.dimensions,1024);assert.equal(data.vectorCount,14);
  assert.equal(result.relevantCount,7);assert.equal(result.unrelatedCount,1);
  assert.equal(result.rawTop1Correct,7);assert.equal(result.acceptedTop1Correct,7);
  assert.equal(result.unrelatedRejected,1);
  assert.equal(result.lexicalTop1Correct,1);
  assert.equal(result.lexicalUnrelatedRejected,1);
});
test('high score alone is insufficient when first and second are ambiguous',async()=>{
  const {rankCosineRows}=await import('../scripts/apex-semantic-eval.mjs');
  assert.equal(rankCosineRows([{doc:'a',score:.80},{doc:'b',score:.79}],['a','b'],thresholds).accepted,null);
  assert.equal(rankCosineRows([{doc:'a',score:.20},{doc:'b',score:.01}],['a','b'],thresholds).accepted,null);
  assert.equal(rankCosineRows([{doc:'a',score:.80},{doc:'b',score:.40}],['a','b'],thresholds).accepted,'a');
});
test('missing, duplicate, nonfinite and out-of-range scores are rejected',async()=>{
  const {rankCosineRows}=await import('../scripts/apex-semantic-eval.mjs');
  for(const rows of [[],[{doc:'a',score:.8},{doc:'a',score:.7}],[{doc:'a',score:NaN},{doc:'b',score:.7}],[{doc:'a',score:2},{doc:'b',score:.7}],[{doc:'a',score:.8},{doc:'x',score:.7}]]){
    assert.throws(()=>rankCosineRows(rows,['a','b'],thresholds),/Invalid score matrix/);
  }
  assert.throws(()=>rankCosineRows([{doc:'a',score:.8}],['a'],{}),/thresholds/);
});

test('frozen cutoffs on unseen examples preserve precision but lose coverage',async()=>{
  const {evaluateCorpus}=await import('../scripts/apex-semantic-eval.mjs');
  const held=JSON.parse(fs.readFileSync(path.join(__dirname,'../benchmarks/semantic-holdout-2026-12-06.json'),'utf8'));
  assert.deepEqual(held.thresholds,thresholds);
  const r=evaluateCorpus(held,thresholds);
  assert.equal(held.vectorCount,24);
  assert.equal(r.relevantCount,10);
  assert.equal(r.rawTop1Correct,10);
  assert.equal(r.acceptedTop1Correct,5);
  assert.equal(r.relevantAbstained,5);
  assert.equal(r.wrongAccepted,0);
  assert.equal(r.unrelatedCount,4);
  assert.equal(r.unrelatedRejected,4);
  assert.equal(r.ambiguousCount,1);
  assert.equal(r.relevantReviewHit,5);
  assert.equal(r.cases.find(x=>x.id==='h14').disposition,'ambiguous');
  for(const x of r.cases.filter(x=>x.expected===null&&!x.ambiguous)){
    assert.equal(x.disposition,'low_similarity');
    assert.deepEqual(x.reviewCandidates,[]);
  }
});
test('review candidates are bounded, never auto-accepted, and omit low scores',async()=>{
  const {rankCosineRows}=await import('../scripts/apex-semantic-eval.mjs');
  const ids=['a','b','c','d','e'];
  const r=rankCosineRows(ids.map((doc,i)=>({doc,score:[.70,.69,.68,.67,.40][i]})),ids,thresholds);
  assert.equal(r.accepted,null);
  assert.equal(r.disposition,'ambiguous');
  assert.deepEqual(r.reviewCandidates.map(x=>x.doc),['a','b','c']);
  const weak=rankCosineRows([{doc:'a',score:.44},{doc:'b',score:.43}],['a','b'],thresholds);
  assert.equal(weak.disposition,'low_similarity');
  assert.deepEqual(weak.reviewCandidates,[]);
});
