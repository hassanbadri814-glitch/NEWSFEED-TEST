const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'../ai-chat.js'),'utf8');
const retry=code.slice(code.indexOf('  async function streamWithRetry('),code.indexOf('  function initVoiceInput('));
function fixture(){
  let calls=0;
  const context={AI:{streaming:null},RETRY_MAX_ATTEMPTS:3,RETRY_BASE_DELAY_MS:1,RETRY_JITTER_RATIO:0,
    tryStreamingFetch:async()=>{calls++;throw Error('offline');},LOG:()=>{},isAbortError:()=>false,
    hasReceivedTokens:()=>false,isNonRetryableError:()=>false,sleep:async()=>{},updateStreamingDom:()=>{}};
  return {run:vm.runInNewContext(retry+';streamWithRetry',context),calls:()=>calls};
}
test('paid web research never automatically retries a lost response',async()=>{
  const f=fixture();
  await assert.rejects(f.run({webSearch:true},null,{aborted:false}),/offline/);
  assert.equal(f.calls(),1);
});
test('existing ordinary chat retry behavior is preserved',async()=>{
  const f=fixture();
  await assert.rejects(f.run({webSearch:false},null,{aborted:false}),/offline/);
  assert.equal(f.calls(),3);
});
