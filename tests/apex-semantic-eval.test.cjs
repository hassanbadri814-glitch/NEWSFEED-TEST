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
