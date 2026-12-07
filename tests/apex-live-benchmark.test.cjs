const {test}=require('node:test');
const assert=require('node:assert/strict');
const revision='a'.repeat(40);
const token='fixture-secret-only';
async function fixture(options={}){
  const {runBenchmark}=await import('../scripts/apex-benchmark.mjs');
  const calls=[];
  const health={environment:'isolated-apex-preview',revision,aiEnabled:true,features:{webSearch:true,researchReview:false,researchSpecialists:false}};
  const transport=async(url,request)=>{
    calls.push({url,request});
    if(url.endsWith('/health'))return Response.json({...health,...options.health});
    if(options.fail)return new Response('private failure',{status:503});
    return Response.json({response:'Public answer '+token,webGrounded:true,provider:'fixture',model:'fixture-model',sources:[{link:'https://example.org/doc',title:'source'}]});
  };
  return {calls,run:overrides=>runBenchmark({revision,token,execute:true,transport,wait:async()=>{},...overrides})};
}
test('benchmark requires explicit execution and a fixed valid revision before network access',async()=>{
  const f=await fixture();
  await assert.rejects(f.run({execute:false}),/toestemming/);
  await assert.rejects(f.run({revision:'bad'}),/revisie/);
  await assert.rejects(f.run({token:''}),/toegangscode/);
  await assert.rejects(f.run({limit:4}),/limiet/);
  assert.equal(f.calls.length,0);
});
test('benchmark fails closed on wrong revision, disabled web mode or extra model reviews',async()=>{
  for(const health of [{revision:'b'.repeat(40)},{aiEnabled:false},{features:{webSearch:true,researchReview:true,researchSpecialists:false}}]){
    const f=await fixture({health});
    await assert.rejects(f.run({}),/niet gereed/);
    assert.equal(f.calls.length,1);
  }
});
test('benchmark uses only fixed preview URL and records redacted answers without claiming verification',async()=>{
  const f=await fixture();
  const result=await f.run({limit:2});
  assert.equal(f.calls.length,3);
  assert.equal(f.calls[0].request.headers['X-Auth-Token'],undefined);
  assert.ok(f.calls.slice(1).every(c=>c.url==='https://wardesk-apex-preview.hassanbadri814.workers.dev/ai'&&c.request.redirect==='error'));
  assert.equal(result.results.length,2);
  assert.ok(result.results.every(x=>x.humanScore===null&&x.status==='review_required'));
  assert.ok(!JSON.stringify(result).includes(token));
});
test('failed provider request stops the benchmark without retry or private error text',async()=>{
  const f=await fixture({fail:true});
  const result=await f.run({limit:3});
  assert.equal(f.calls.length,2);
  assert.equal(result.results[0].httpStatus,503);
  assert.equal(result.results[0].status,'http_error');
  assert.ok(!JSON.stringify(result).includes('private failure'));
});

test('numeric benchmark rubric checks signed changes and not only the first correct number',async()=>{
  const {CASES}=await import('../scripts/apex-benchmark.mjs');
  const c=CASES.find(x=>x.id==='purchasing-power');
  assert.match(c.criteria,/\+5%/);
  assert.match(c.criteria,/\+10%/);
  assert.match(c.criteria,/-4,55%/);
  assert.match(c.criteria,/9,55 procentpunt/);
  assert.match(c.criteria,/volledige uitleg/);
});
test('existing output prevents execution before any model request',async()=>{
  const {recordBenchmark}=await import('../scripts/apex-benchmark.mjs');
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wardesk-bench-'));
  try{
    const output=path.join(dir,'result.json');
    await fs.writeFile(output,'previous evidence');
    await assert.rejects(recordBenchmark(output,async()=>assert.fail('Must not execute')),{code:'EEXIST'});
    assert.equal(await fs.readFile(output,'utf8'),'previous evidence');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('reserved output records completed results and retains an interruption marker on error',async()=>{
  const {recordBenchmark}=await import('../scripts/apex-benchmark.mjs');
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wardesk-bench-'));
  try{
    const good=path.join(dir,'good.json'),bad=path.join(dir,'bad.json');
    const result={completedCases:1,results:[{status:'review_required',humanScore:null}]};
    assert.deepEqual(await recordBenchmark(good,async()=>result),result);
    assert.deepEqual(JSON.parse(await fs.readFile(good,'utf8')),result);
    await assert.rejects(recordBenchmark(bad,async()=>{throw Error('interrupted')}),/interrupted/);
    assert.equal(JSON.parse(await fs.readFile(bad,'utf8')).status,'started');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('current news benchmark freezes exactly 24 hours in UTC and requires human source review',async()=>{
  const f=await fixture();
  const result=await f.run({suite:'current-news',wallClock:()=>Date.parse('2026-12-07T14:00:00Z')});
  assert.equal(result.suite,'current-news');
  assert.equal(result.results.length,1);
  assert.deepEqual(result.results[0].window,{start:'2026-12-06T14:00:00.000Z',end:'2026-12-07T14:00:00.000Z'});
  const request=JSON.parse(f.calls[1].request.body);
  assert.match(request.message,/humanitaire, diplomatieke of economische/);
  assert.match(request.message,/gebeurtenisdatum van publicatiedatum/);
  assert.equal(result.results[0].humanScore,null);
});
