const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'../ai-chat.js'),'utf8');
const source=code.slice(code.indexOf('  function serviceSnapshot('),code.indexOf('  var serviceCheckRunning='));
const snapshot=vm.runInNewContext(source+';serviceSnapshot');
test('older workers leave newly introduced capabilities unknown rather than inventing readiness',()=>{
  const state=snapshot({status:'ok',features:{aiBackend:true,webSearch:false}});
  assert.equal(state.chat,true);assert.equal(state.web,false);assert.equal(state.review,null);assert.equal(state.specialists,null);
});
test('malformed or unsuccessful health data cannot mark a service configured',()=>{
  for(const payload of [null,{status:'error',features:{webSearch:true}},{status:'ok',features:{webSearch:'true'}}]){
    assert.equal(snapshot(payload).web,null);
  }
  assert.equal(snapshot({status:'ok',features:{researchReview:true}}).review,true);
});

test('grounded-only preview accurately reports a configured chat path without inventing a model test',()=>{
  const state=snapshot({status:'ok',environment:'isolated-apex-preview',model:'gemini-2.5-flash',features:{aiBackend:false,webSearch:true}});
  assert.equal(state.chat,true);assert.equal(state.model,'gemini-2.5-flash');
  assert.equal(snapshot({status:'ok',model:'gemini-2.5-flash',features:{webSearch:true}}).model,null);
});
test('CSP allows the fixed APEX host without opening arbitrary connection origins',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const policy=html.match(/connect-src ([^;]+);/)[1].split(/\s+/);
  assert.ok(policy.includes('https://wardesk-apex-preview.hassanbadri814.workers.dev'));
  assert.ok(policy.includes('https://newsfeed2.hassanbadri814.workers.dev'));
  assert.ok(!policy.includes('*')&&!policy.includes('https:'));
});
