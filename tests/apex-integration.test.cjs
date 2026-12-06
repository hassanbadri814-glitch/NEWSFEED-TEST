const { test }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createLibrary,formatReport}=require('../ai-memory.js');
const code=fs.readFileSync(path.join(__dirname,'../ai-chat.js'),'utf8');
const helpers=code.slice(code.indexOf('  function esc('),code.indexOf('  function safeUrl('))+
  code.slice(code.indexOf('  function normalizeResearch('),code.indexOf('  function renderSources('));
const {normalizeResearch,renderResearch}=vm.runInNewContext(helpers+';({normalizeResearch,renderResearch})',{URL});

const env={GEMINI_API_KEY:'fixture-only',GEMINI_WEB_MODEL:'gemini-test',AI_REVIEW_ENABLED:'true',AI_SPECIALISTS_ENABLED:'true'};
const question='Analyseer diplomatie en economische sancties';
const answer='Het fictieve verdrag werd gepubliceerd.';
function fixtureTransport(){
  const calls=[];
  const transport=async(_url,options)=>{
    const payload=JSON.parse(options.body);
    calls.push(payload);
    if(payload.tools)return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:answer}]},
      groundingMetadata:{groundingChunks:[{web:{uri:'https://example.org/document',title:'Fictief document'}}],
      groundingSupports:[{segment:{text:answer},groundingChunkIndices:[0]}]}}]});
    const instruction=payload.systemInstruction.parts[0].text;
    if(instruction.includes('invalshoek: economy'))throw Error('fixture outage');
    const issues=instruction.includes('invalshoek: diplomacy')?[{category:'source_dependence',passageIds:[1],note:'Onafhankelijkheid onbekend.'}]:[];
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({issues})}]}}]});
  };
  return {calls,transport};
}
test('research pipeline retains original evidence and specialist failure through archive and export',async()=>{
  const {searchWeb}=await import('../worker-web-search.mjs');
  const {calls,transport}=fixtureTransport();
  const result=await searchWeb(question,env,new AbortController().signal,transport);
  assert.equal(calls.length,4);
  assert.equal(calls.filter(p=>p.tools).length,1);
  assert.equal(result.response,answer);
  assert.equal(result.research.independentlyVerified,false);
  assert.equal(result.research.specialists[1].status,'review_incomplete');
  const report=normalizeResearch(result.research,result.sources,result.response);
  assert.equal(report.specialists[0].findings[0].sources[0].link,'https://example.org/document');
  assert.match(renderResearch(report),/Geen volledige AI-review beschikbaar/);
  const data=new Map();
  const library=createLibrary({getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},()=>10000,()=>'fixture-1');
  library.save({question,answer:result.response,sources:result.sources,review:report,researchedAt:9000});
  const restored=library.search('sanctions')[0];
  assert.equal(restored.answer,answer);
  assert.equal(restored.review.passages[0].passage,answer);
  assert.equal(restored.review.passages[0].sources[0].link,'https://example.org/document');
  assert.equal(restored.independentlyVerified,false);
  const output=formatReport(restored);
  assert.match(output,/Onafhankelijkheid onbekend\. \(bron \[1\]\)/);
  assert.match(output,/SPECIALIST — Economie/);
  assert.match(output,/BRONGEBONDEN ANTWOORDPASSAGES/);
  assert.match(output,/Geen volledige AI-review beschikbaar/);
});
test('production-default research stays at one model invocation',async()=>{
  const {searchWeb}=await import('../worker-web-search.mjs');
  const {calls,transport}=fixtureTransport();
  const result=await searchWeb(question,{GEMINI_API_KEY:env.GEMINI_API_KEY,GEMINI_WEB_MODEL:env.GEMINI_WEB_MODEL},new AbortController().signal,transport);
  assert.equal(calls.length,1);
  assert.equal(result.research.review.status,'disabled');
  assert.equal(result.research.specialists.length,0);
});
