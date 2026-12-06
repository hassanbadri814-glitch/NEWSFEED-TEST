const {test}=require('node:test');
const assert=require('node:assert/strict');
const {pageStart,repeatDraft,restoreHistory}=require('../ai-history.js');
test('initial view is bounded and keeps question-answer pairs intact',()=>{
  const history=Array.from({length:39},(_,i)=>({role:i%2?'user':'ai',text:String(i)}));
  assert.equal(pageStart(history),27);
  assert.equal(pageStart(history,24),15);
  assert.equal(pageStart(history,48),0);
  assert.equal(pageStart(history.slice(0,5)),0);
  assert.equal(pageStart([{role:'user'},{role:'ai'},...history.slice(0,11)]),0);
});
test('repeat prepares the original complete question without modifying history',()=>{
  const history=[{role:'user',text:'Question with explicit context',webSearch:true},{role:'ai',text:'Old answer'}];
  const before=JSON.stringify(history);
  assert.deepEqual(repeatDraft(history,1),{text:history[0].text,webSearch:true});
  assert.equal(JSON.stringify(history),before);
  assert.equal(repeatDraft(history,0),null);
});
test('old web responses retain their mode and unknown modes are not guessed',()=>{
  const user={role:'user',text:'Question'};
  assert.equal(repeatDraft([user,{role:'ai',research:{}}],1).webSearch,true);
  assert.equal(repeatDraft([user,{role:'ai',text:'Old'}],1).webSearch,null);
  assert.equal(repeatDraft([{...user,webSearch:false},{role:'ai',text:'Old'}],1).webSearch,false);
});
test('restore ignores malformed rows without touching valid research data',()=>{
  const record={role:'ai',text:'answer',research:{passages:[{passage:'answer'}]}};
  assert.deepEqual(restoreHistory([null,{role:'system',text:'invalid'},record]),{messages:[record],invalid:2});
  assert.throws(()=>restoreHistory({}),/Ongeldige/);
});
