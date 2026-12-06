const {test}=require('node:test');
const assert=require('node:assert/strict');

async function fixture(){
  const {createPreviewHandler}=await import('../worker-apex-preview.mjs');
  const hits=[];
  const preview=createPreviewHandler({async fetch(request){
    hits.push({path:new URL(request.url).pathname,method:request.method});
    return Response.json({status:'ok',features:{aiBackend:true,webSearch:true,researchReview:true,researchSpecialists:true,proxyRateLimiter:true}});
  }});
  return {preview,hits};
}
const req=(path,method='GET')=>new Request('https://preview.example.org'+path,{method});
const configured={APEX_PREVIEW_ENABLED:'true',AUTH_TOKEN:'fixture-token',AI_RATE_LIMITER:{limit:async()=>({success:true})}};
test('preview blocks all proxy, feed and unknown routes even when AI is enabled',async()=>{
  const {preview,hits}=await fixture();
  for(const path of ['/','/?url=https://example.org','/x?user=example','/news','/other']){
    for(const method of ['GET','OPTIONS']){
      assert.equal((await preview.fetch(req(path,method),configured)).status,404);
    }
  }
  assert.equal(hits.length,0);
});
test('preview AI fails closed without explicit activation, authentication configuration and limiter',async()=>{
  const {preview,hits}=await fixture();
  for(const env of [{},{...configured,APEX_PREVIEW_ENABLED:'false'},{...configured,AUTH_TOKEN:''},{...configured,AI_RATE_LIMITER:undefined}]){
    const res=await preview.fetch(req('/ai','POST'),env);
    assert.equal(res.status,503);
    assert.equal((await res.json()).code,'PREVIEW_DISABLED');
  }
  assert.equal(hits.length,0);
});
test('disabled preview health reports no usable AI, never proxy capabilities or secret values',async()=>{
  const {preview,hits}=await fixture();
  const res=await preview.fetch(req('/health'),{...configured,APEX_PREVIEW_ENABLED:'false',APEX_PREVIEW_REVISION:'a'.repeat(40)});
  assert.equal(res.status,200);
  assert.equal(res.headers.get('Cache-Control'),'no-store');
  const data=await res.json();
  assert.equal(data.environment,'isolated-apex-preview');
  assert.equal(data.revision,'a'.repeat(40));
  assert.equal(data.aiEnabled,false);
  assert.ok(Object.values(data.features).every(x=>x===false));
  assert.ok(!JSON.stringify(data).includes('fixture-token'));
  assert.deepEqual(hits,[{path:'/health',method:'GET'}]);
});
test('enabled preview forwards only permitted AI and health requests to the existing protected core',async()=>{
  const {preview,hits}=await fixture();
  assert.equal((await preview.fetch(req('/ai'),configured)).status,405);
  assert.equal((await preview.fetch(req('/health','POST'),configured)).status,405);
  const health=await (await preview.fetch(req('/health'),configured)).json();
  assert.equal(health.aiEnabled,true);
  assert.equal(health.features.webSearch,true);
  assert.equal(health.features.proxy,false);
  assert.equal((await preview.fetch(req('/ai','POST'),configured)).status,200);
  assert.deepEqual(hits,[{path:'/health',method:'GET'},{path:'/ai',method:'POST'}]);
});
test('actual preview core rejects disabled requests before any AI authentication or provider access',async()=>{
  const {default:preview}=await import('../worker-apex-preview.mjs');
  const data=await (await preview.fetch(req('/health'),{})).json();
  assert.equal(data.features.webSearch,false);
  assert.equal(data.aiEnabled,false);
  assert.equal((await preview.fetch(req('/ai','POST'),{})).status,503);
});
