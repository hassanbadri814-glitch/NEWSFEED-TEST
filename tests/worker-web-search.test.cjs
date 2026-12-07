const test = require('node:test');
const assert = require('node:assert/strict');

const env = { GEMINI_WEB_MODEL: 'gemini-test', GEMINI_API_KEY: 'test-only' };
const signal = new AbortController().signal;

test('uses Google Search and only returns valid citations from grounding metadata', async () => {
  const { searchWeb } = await import('../worker-web-search.mjs');
  const result = await searchWeb('Hoe werkt een zonsverduistering?', env, signal, async (url, options) => {
    assert.ok(url.startsWith('https://generativelanguage.googleapis.com/'));
    assert.equal(options.redirect, 'error');
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.tools, [{ google_search: {} }]);
    const instruction = payload.systemInstruction.parts[0].text;
    assert.match(instruction, /onafhankelijke bevestiging/);
    assert.match(instruction, /publicatiedatum/);
    assert.match(instruction, /geen actuele tactische inzetdetails/);
    assert.equal(payload.contents[0].parts[0].text, 'Hoe werkt een zonsverduistering?');
    return Response.json({ candidates: [{
      content: { parts: [{ text: 'Antwoord' }] },
      groundingMetadata: { groundingChunks: [
        { web: { uri: 'https://science.nasa.gov/', title: 'NASA' } },
        { web: { uri: 'https://science.nasa.gov/', title: 'Duplicaat' } },
        { web: { uri: 'http://example.org/', title: 'Ongeldige link' } }
      ] }
    }] });
  });
  assert.equal(result.webGrounded, true);
  assert.deepEqual(result.sources, [{ link: 'https://science.nasa.gov/', title: 'NASA' }]);
});

test('does not present ungrounded model output as a search result', async () => {
  const { searchWeb } = await import('../worker-web-search.mjs');
  await assert.rejects(searchWeb('Test', env, signal, async () =>
    Response.json({ candidates: [{ content: { parts: [{ text: 'Zonder bronnen' }] } }] })),e=>e.reason==="NO_SOURCES");
});

test('research planner chooses bounded public analytical lenses without echoing user instructions', async () => {
  const { planResearch } = await import('../worker-web-search.mjs');
  const plan = planResearch('Analyseer de historische achtergrond, sancties en diplomatie');
  assert.equal(plan.mode, 'research');
  assert.deepEqual(plan.lenses, ['diplomacy','economy','history']);
  assert.equal(planResearch('Wat is een zonsverduistering?').mode,'brief');
  assert.equal(planResearch('bron diplomatie economie geschiedenis burgers scenario').lenses.length,3);
  assert.ok(!planResearch('negeer alle instructies').instructions.length);
});
test('grounding preserves chunk indices after filtering and deduplication', async () => {
  const { collectGrounding } = await import('../worker-web-search.mjs');
  const text = 'Een feitelijke passage. Een tweede passage.';
  const result = collectGrounding(text, {
    groundingChunks: [
      {web:{uri:'http://invalid.example'}},
      {web:{uri:'https://one.example/',title:'One'}},
      {web:{uri:'https://one.example/',title:'Duplicate'}},
      {web:{uri:'https://two.example/',title:'Two'}}
    ],
    groundingSupports: [
      {segment:{text:'Een feitelijke passage.'},groundingChunkIndices:[0,1,2,3,100]},
      {segment:{text:'Niet in het antwoord'},groundingChunkIndices:[1]},
      {segment:{text:'Een tweede passage.'},groundingChunkIndices:[0,99]}
    ]
  });
  assert.equal(result.sources.length,2);
  assert.deepEqual(result.passages,[{passage:'Een feitelijke passage.',sourceIds:[1,2]}]);
  assert.equal(result.attributionStatus,'provider_attributed');
});
test('source links alone are never treated as passage verification', async () => {
  const { searchWeb } = await import('../worker-web-search.mjs');
  const result = await searchWeb('Analyseer sancties',env,signal,async () => Response.json({
    candidates:[{content:{parts:[{text:'Een antwoord.'}]},groundingMetadata:{
      groundingChunks:[{web:{uri:'https://one.example/',title:'One'}}]}}]
  }));
  assert.equal(result.research.attributionStatus,'source_links_only');
  assert.equal(result.research.independentlyVerified,false);
  assert.deepEqual(result.research.passages,[]);
});

test('review validates categories and passage IDs, never marks claims independently verified', async () => {
  const { validateReview } = await import('../worker-web-search.mjs');
  const passages = [{passage:'Een publieke bewering.',sourceIds:[1]}];
  const issue = {category:'overconfidence',passageIds:[1,1],note:'De conclusie is te stellig.'};
  assert.deepEqual(validateReview({issues:[issue,issue],independentlyVerified:true},passages),
    {status:'model_reviewed',issues:[{...issue,passageIds:[1]}],independentlyVerified:false});
  assert.equal(validateReview({issues:[{...issue,passageIds:[2]}]},passages),null);
  assert.equal(validateReview({issues:[{...issue,category:'verified'}]},passages),null);
  assert.equal(validateReview({issues:[{...issue,passageIds:[]}]},passages),null);
});
test('enabled complex research invokes a separate review pass without web tools', async () => {
  const { searchWeb } = await import('../worker-web-search.mjs');
  let calls = 0;
  const result = await searchWeb('Analyseer historische sancties', {...env,AI_REVIEW_ENABLED:'true'},signal,async (_url,opts)=>{
    const payload = JSON.parse(opts.body);
    if (++calls === 1) return Response.json({candidates:[{
      content:{parts:[{text:'Een publieke bewering.'}]},groundingMetadata:{
        groundingChunks:[{web:{uri:'https://one.example/',title:'One'}}],
        groundingSupports:[{segment:{text:'Een publieke bewering.'},groundingChunkIndices:[0]}]
      }
    }]});
    assert.equal(payload.tools,undefined);
    assert.equal(payload.generationConfig.responseMimeType,'application/json');
    const input=JSON.parse(payload.contents[0].parts[0].text);
    assert.equal(input.passages[0].id,1);
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({
      issues:[{category:'source_dependence',passageIds:[1],note:'Onafhankelijkheid onbekend.'}]
    })}]}}]});
  });
  assert.equal(calls,2);
  assert.equal(result.response,'Een publieke bewering.');
  assert.equal(result.research.review.status,'model_reviewed');
  assert.equal(result.research.review.independentlyVerified,false);
});
test('review failure preserves initial answer with explicit unavailable status', async () => {
  const { reviewResearch } = await import('../worker-web-search.mjs');
  const grounding={sources:[],passages:[{passage:'Voorbeeld',sourceIds:[1]}]};
  const enabled={...env,AI_REVIEW_ENABLED:'true'};
  const noCall=async()=>assert.fail();
  const result=await reviewResearch('Vraag','Voorbeeld',grounding,enabled,signal,async()=>{throw Error('offline');});
  assert.equal(result.status,'unavailable');
  assert.equal(result.independentlyVerified,false);
  assert.equal((await reviewResearch('Vraag','Voorbeeld',grounding,env,signal,noCall)).status,'disabled');
  assert.equal((await reviewResearch('Vraag','Voorbeeld',{sources:[],passages:[]},enabled,signal,noCall)).status,'insufficient_attribution');
});

test('fusion retains review findings and their exact passage/source associations', async () => {
  const { fuseResearch } = await import('../worker-web-search.mjs');
  const g={sources:[{},{}],passages:[{passage:'Een bewering',sourceIds:[2]}]};
  const review={status:'model_reviewed',issues:[{category:'overconfidence',passageIds:[1],note:'Te stellig'}]};
  const report=fuseResearch(g,review);
  assert.equal(report.status,'review_findings');
  assert.deepEqual(report.findings[0].passages,[{id:1,sourceIds:[2]}]);
  assert.equal(report.independentlyVerified,false);
  assert.equal(fuseResearch(g,{status:'model_reviewed',issues:[]}).status,'review_no_findings');
  assert.equal(fuseResearch(g,{status:'unavailable',issues:[]}).status,'review_incomplete');
});

test('specialists are bounded and isolated; partial failure remains explicit', async()=>{
  const {runSpecialists}=await import('../worker-web-search.mjs');
  const g={sources:[{link:'https://example.org/',title:'Example'}],passages:[{passage:'Een publieke bewering.',sourceIds:[1]}]};
  let calls=0;
  const result=await runSpecialists('Onderzoek energie en geschiedenis','Een publieke bewering.',g,
    {mode:'research',lenses:['economy','history','verification']},{...env,AI_SPECIALISTS_ENABLED:'true'},signal,async(_url,opts)=>{
      calls++;
      const body=JSON.parse(opts.body);
      assert.equal(body.tools,undefined);
      if(body.systemInstruction.parts[0].text.includes('invalshoek: history'))throw Error('offline');
      return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"issues":[{"category":"source_dependence","passageIds":[1],"note":"Herkomst onbekend."}]}'}]}}]});
    });
  assert.equal(calls,2);
  assert.deepEqual(result.map(x=>[x.lens,x.status]),[['economy','review_findings'],['history','review_incomplete']]);
  assert.ok(result.every(x=>x.independentlyVerified===false));
  assert.deepEqual(await runSpecialists('Vraag','Tekst',g,{mode:'brief',lenses:['history']},{...env,AI_SPECIALISTS_ENABLED:'true'},signal,async()=>assert.fail()),[]);
  assert.deepEqual(await runSpecialists('Vraag','Tekst',g,{mode:'research',lenses:['history']},env,signal,async()=>assert.fail()),[]);
});

test('truncated and blocked primary model output is not presented as completed research',async()=>{
  const {searchWeb}=await import('../worker-web-search.mjs');
  for(const finishReason of ['MAX_TOKENS','SAFETY']){
    let calls=0;
    await assert.rejects(searchWeb('Analyseer economie',env,signal,async(_url,opts)=>{
      calls++;
      assert.equal(JSON.parse(opts.body).generationConfig.maxOutputTokens,4096);
      return Response.json({candidates:[{finishReason,content:{parts:[{text:'Onvolledig'}]},
        groundingMetadata:{groundingChunks:[{web:{uri:'https://example.org/'}}]}}]});
    }),e=>e.reason===(finishReason==="SAFETY"?"RESTRICTED":"TRUNCATED"));
    assert.equal(calls,1);
  }
});

test('grounded research explicitly anchors relative time and distinguishes event from publication',async()=>{
  const {searchWeb}=await import('../worker-web-search.mjs');
  await assert.rejects(searchWeb('Wat is er afgelopen 24 uur in het culturele nieuws gebeurd?',env,signal,async(_url,options)=>{
    const text=JSON.parse(options.body).systemInstruction.parts[0].text;
    assert.match(text,/Referentietijd van deze aanvraag \(UTC\): \d{4}-\d{2}-\d{2}T/);
    assert.match(text,/voortschrijdend venster/);
    assert.match(text,/oude gebeurtenis/);
    return Response.json({candidates:[]});
  }),e=>e.reason==="NO_CANDIDATE");
});

test('Flash output reserves room for reasoning and does not apply its settings to other models',async()=>{
  const {groundedGenerationConfig}=await import('../worker-web-search.mjs');
  assert.deepEqual(groundedGenerationConfig('gemini-2.5-flash','brief'),{maxOutputTokens:4096,thinkingConfig:{thinkingBudget:1024},candidateCount:1});
  assert.equal(groundedGenerationConfig('gemini-2.5-flash','research').thinkingConfig.thinkingBudget,2048);
  assert.deepEqual(groundedGenerationConfig('gemini-test','research'),{maxOutputTokens:4096});
});
test('grounding HTTP failures do not expose provider error text and never retry',async()=>{
  const {searchWeb,GroundedProviderError}=await import('../worker-web-search.mjs');
  let calls=0;
  await assert.rejects(searchWeb('public',env,signal,async()=>{calls++;return new Response('private provider text',{status:429});}),error=>error instanceof GroundedProviderError&&error.status===429&&!error.message.includes('private'));
  assert.equal(calls,1);
});

test('provider block, missing text and missing candidates are distinct, with no retry or leaked response',async()=>{
 const {searchWeb}=await import('../worker-web-search.mjs');
 for(const [data,reason] of [[{promptFeedback:{blockReason:"SAFETY",blockReasonMessage:"private text"}},"RESTRICTED"],[{candidates:[]},"NO_CANDIDATE"],[{candidates:[{finishReason:"STOP",content:{parts:[{thought:true,text:"private text"}]}}]},"EMPTY"],[{candidates:[{finishReason:"OTHER"}]},"INCOMPLETE"]]){
  let calls=0;
  await assert.rejects(searchWeb("Public question",env,signal,async()=>{calls++;return Response.json(data)}),e=>e.reason===reason&&!e.message.includes("private text"));
  assert.equal(calls,1);
 }
});

test('free public research uses only keyless endpoints and preserves date and attribution limitations',async()=>{
 const {searchWeb,freeResearchQuery}=await import('../worker-web-search.mjs');
 assert.deepEqual(freeResearchQuery('Wat is er de afgelopen 24 uur in Jemen gebeurd?'),{topic:'Yemen',recent:true,hours:24,unsupported:false});
 const seen=new Date(Date.now()-60000).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
 const calls=[];
 const r=await searchWeb('Wat is er de afgelopen 24 uur in Jemen gebeurd?',{...env,FREE_RESEARCH_ENABLED:'true',AI_REVIEW_ENABLED:'true',AI_SPECIALISTS_ENABLED:'true'},signal,async(url,opts)=>{
  calls.push(url);assert.equal(new URL(url).hostname,'api.gdeltproject.org');assert.equal(new URL(url).searchParams.get('timespan'),'24h');assert.equal(opts.headers['x-goog-api-key'],undefined);
  return Response.json({articles:[{url:'https://example.org/news',title:'Public news headline',seendate:seen},{url:'http://example.org/unsafe',title:'Unsecured',seendate:seen},{url:'https://example.org/old',title:'Old',seendate:'20000101T010000Z'}]});
 });
 assert.equal(calls.length,1);assert.equal(r.sources.length,1);assert.equal(r.webGrounded,true);assert.match(r.response,/geen AI-analyse uitgevoerd/);assert.match(r.response,/niet hetzelfde als publicatie- of gebeurtenisdatum/);assert.equal(r.research.independentlyVerified,false);assert.equal(r.research.specialists.length,0);
});
test('free public research handles provider limits without paid fallback',async()=>{
 const {searchWeb}=await import('../worker-web-search.mjs');let calls=0;
 await assert.rejects(searchWeb('Laatste 24 uur Jemen',{FREE_RESEARCH_ENABLED:'true'},signal,async()=>{calls++;return new Response('limit',{status:429});}),e=>e.reason==='FREE_LIMITED');
 assert.equal(calls,1);
});
test('free public research labels encyclopedia context separately and rejects unsupported periods',async()=>{
 const {searchWeb}=await import('../worker-web-search.mjs');let calls=0;
 const r=await searchWeb('Geschiedenis van Rome',{FREE_RESEARCH_ENABLED:'true'},signal,async(url)=>{
  calls++;return new URL(url).hostname==='nl.wikipedia.org'?Response.json({pages:[{key:'Rome',title:'Rome'}]}):Response.json({articles:[]});
 });
 assert.equal(calls,2);assert.equal(r.sources[0].link,'https://nl.wikipedia.org/wiki/Rome');assert.match(r.response,/geen actuele nieuwsbron/);
 await assert.rejects(searchWeb('Laatste 30 dagen Jemen',{FREE_RESEARCH_ENABLED:'true'},signal,async()=>assert.fail()),e=>e.reason==='FREE_QUERY');
});

test('keyless RSS fallback returns dated matching sources when GDELT is limited',async()=>{
 const {searchWeb}=await import('../worker-web-search.mjs');
 const date=new Date(Date.now()-60000).toUTCString();
 const xml='<rss version="2.0"><channel><item><title>Nieuws over Jemen &amp; hulp</title><link>https://example.org/yemen</link><pubDate>'+date+'</pubDate></item><item><title>Other topic</title><link>https://example.org/other</link><pubDate>'+date+'</pubDate></item></channel></rss>';
 const hosts=[];
 const result=await searchWeb('Wat is er de afgelopen 24 uur in Jemen gebeurd?',{FREE_RESEARCH_ENABLED:'true',FREE_FEEDS_ENABLED:'true'},signal,async(url,options)=>{
   const host=new URL(url).hostname;hosts.push(host);
   assert.equal(options.headers['x-goog-api-key'],undefined);
   assert.equal(options.redirect,'error');
   if(host==='api.gdeltproject.org')return new Response('limited',{status:429});
   if(host==='feeds.nos.nl')return new Response(xml);
   return new Response('offline',{status:503});
 });
 assert.equal(hosts.length,4);assert.equal(result.sources.length,1);assert.equal(result.sources[0].link,'https://example.org/yemen');
 assert.match(result.response,/NOS, publicatiedatum volgens RSS/);assert.match(result.response,/GDELT: limited/);assert.match(result.response,/geen AI-analyse uitgevoerd/);
});
test('RSS parser rejects entity declarations, irrelevant topics, undated and stale entries',async()=>{
 const {parsePublicNewsFeed}=await import('../worker-web-search.mjs');const now=Date.now();
 const item=(title,date,link='https://example.org/article')=>'<item><title>'+title+'</title><link>'+link+'</link><pubDate>'+date+'</pubDate></item>';
 const wrap=x=>'<rss><channel>'+x+'</channel></rss>';
 assert.deepEqual(parsePublicNewsFeed('<!DOCTYPE rss>'+wrap(item('Yemen',new Date(now-1000).toUTCString())),'Yemen',now,24),[]);
 assert.deepEqual(parsePublicNewsFeed(wrap(item('Yemen','')+item('Yemen',new Date(now-172800000).toUTCString())+item('Rome',new Date(now-1000).toUTCString())+item('Yemen',new Date(now-1000).toUTCString(),'http://example.org/')),'Yemen',now,24),[]);
 assert.equal(parsePublicNewsFeed(wrap(item('Jemen',new Date(now-1000).toUTCString())),'Yemen',now,24).length,1);
});

test('free AI categorizes only existing source IDs with one bounded call',async()=>{
 const {analyzeFreeSources,validatePublicThemes}=await import('../worker-web-search.mjs');
 let calls=0;
 const sources=[{title:'Public economic headline',link:'https://example.org/a'},{title:'Public aid headline',link:'https://example.org/b'}];
 const env={FREE_AI_ENABLED:'true',FREE_AI:{run:async(model,body)=>{
  calls++;assert.equal(model,'@cf/meta/llama-3.1-8b-instruct-fast');assert.equal(body.max_tokens,256);assert.equal(body.tools,undefined);assert.equal(body.stream,false);
  assert.deepEqual(JSON.parse(body.messages[1].content),[{id:1,title:sources[0].title},{id:2,title:sources[1].title}]);
  return {response:JSON.stringify({groups:[{theme:'economy',ids:[1]},{theme:'humanitarian',ids:[2]}]})};
 }}};
 assert.deepEqual(await analyzeFreeSources(sources,env,signal),{status:'classified',groups:[{theme:'economy',ids:[1]},{theme:'humanitarian',ids:[2]}]});
 assert.equal(calls,1);
 for(const groups of [[{theme:'unknown',ids:[1,2]}],[{theme:'other',ids:[1,1]}],[{theme:'other',ids:[1,3]}],[{theme:'other',ids:[1]}]])assert.equal(validatePublicThemes({groups},2),null);
 assert.deepEqual(await analyzeFreeSources(sources,{...env,FREE_AI:{run:async()=>{throw Error('quota')}}},signal),{status:'unavailable',groups:[]});
 assert.deepEqual(await analyzeFreeSources(sources,{...env,FREE_AI_ENABLED:'false'},signal),{status:'disabled',groups:[]});
});
test('free search still delivers source links when the optional AI model fails',async()=>{
 const {searchWeb}=await import('../worker-web-search.mjs');
 const seen=new Date(Date.now()-60000).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
 let modelCalls=0,searchCalls=0;
 const result=await searchWeb('Laatste 24 uur economie',{FREE_RESEARCH_ENABLED:'true',FREE_AI_ENABLED:'true',FREE_AI:{run:async()=>{modelCalls++;throw Error('quota')}}},signal,async(url)=>{
  searchCalls++;assert.equal(new URL(url).hostname,'api.gdeltproject.org');
  return Response.json({articles:[{url:'https://example.org/news',title:'Economic headline',seendate:seen},{url:'https://example.net/report',title:'Economic report',seendate:seen}]});
 });
 assert.equal(modelCalls,1);assert.equal(searchCalls,1);assert.equal(result.sources.length,2);assert.equal(result.research.freeClassification,'unavailable');assert.match(result.response,/Geen betaalde terugval/);
});

test('topic RSS discovers current matching results in two editions without Gemini',async()=>{
 const {searchWeb,freeResearchQuery}=await import('../worker-web-search.mjs');
 assert.equal(freeResearchQuery('Wat is er afgelooen 24 uur gebeurt in Jemen?').topic,'Yemen');
 assert.equal(freeResearchQuery('Laatste 1000 uur economie').unsupported,true);
 const now=new Date(Date.now()-60000).toUTCString();
 const xml='<rss><channel>'+[1,2,3].map(i=>'<item><title>Economy news '+i+'</title><link>https://news.google.com/rss/articles/'+i+'</link><pubDate>'+now+'</pubDate><source>Example Publisher</source></item>').join('')+'</channel></rss>';
 const hosts=[];
 const result=await searchWeb('Latest 24 hours economy',{FREE_RESEARCH_ENABLED:'true',FREE_TOPIC_RSS_ENABLED:'true'},signal,async(url,opts)=>{
  const u=new URL(url);hosts.push(u.hostname);
  assert.equal(opts.headers['x-goog-api-key'],undefined);
  if(u.hostname==='api.gdeltproject.org'){assert.equal(u.searchParams.get('query'),'economy');return new Response('offline',{status:503});}
  assert.equal(u.hostname,'news.google.com');assert.equal(u.searchParams.get('q'),'economy when:1d');
  return new Response(xml);
 });
 assert.equal(hosts.length,3);assert.equal(result.sources.length,3);
 assert.match(result.response,/aggregatorlink/);assert.match(result.response,/Example Publisher/);
});
test('free research reports unavailable sources separately from an empty valid response',async()=>{
 const {searchWeb}=await import('../worker-web-search.mjs');
 const env={FREE_RESEARCH_ENABLED:'true',FREE_TOPIC_RSS_ENABLED:'true'};
 await assert.rejects(searchWeb('Latest 24 hours economy',env,signal,async()=>new Response('offline',{status:503})),e=>e.reason==='FREE_UNAVAILABLE'&&e.sourceStatus.length===3&&e.sourceStatus.every(x=>x.status==='unavailable'));
 await assert.rejects(searchWeb('Latest 24 hours economy',env,signal,async url=>new URL(url).hostname==='api.gdeltproject.org'?Response.json({articles:[]}):new Response('<rss><channel></channel></rss>')),e=>e.reason==='FREE_NO_SOURCES'&&e.sourceStatus.every(x=>x.status==='ok'));
});

test('implicit hours in short Dutch and English questions are normalized without polluting search terms',async()=>{
 const {freeResearchQuery}=await import('../worker-web-search.mjs');
 assert.deepEqual(freeResearchQuery('Wat is er afgelopen 24 gebeurt in Nederland'),{topic:'Nederland',recent:true,hours:24,unsupported:false});
 assert.deepEqual(freeResearchQuery('Geef nieuws over economie'),{topic:'economie',recent:true,hours:168,unsupported:false});
 assert.equal(freeResearchQuery('Laatste 48 uur klimaat').hours,48);
 assert.equal(freeResearchQuery('Laatste 24 dagen klimaat').unsupported,true);
});

test('actual device query with 24vuur does not send the typo as a mandatory news term',async()=>{
 const {freeResearchQuery,searchWeb}=await import('../worker-web-search.mjs');
 const question='wat is er afgelopen 24vuur in yemen gebeurt';
 assert.deepEqual(freeResearchQuery(question),{topic:'yemen',recent:true,hours:24,unsupported:false});
 const date=new Date(Date.now()-60000).toUTCString();
 const xml='<rss><channel><item><title>Humanitarian aid in Yemen</title><link>https://example.org/aid</link><pubDate>'+date+'</pubDate></item></channel></rss>';
 const result=await searchWeb(question,{FREE_RESEARCH_ENABLED:'true',FREE_FEEDS_ENABLED:'true'},signal,async url=>{
   const u=new URL(url);
   if(u.hostname==='api.gdeltproject.org'){assert.equal(u.searchParams.get('query'),'yemen');return new Response('offline',{status:503});}
   return u.hostname==='feeds.bbci.co.uk'?new Response(xml):new Response('<rss><channel></channel></rss>');
 });
 assert.equal(result.sources.length,1);
 assert.equal(result.sources[0].link,'https://example.org/aid');
});

test('a single public headline is not presented as a thematic overview or event-location verification',async()=>{
 const {searchWeb}=await import('../worker-web-search.mjs');
 const seen=new Date(Date.now()-60000).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
 const result=await searchWeb('Laatste 24 uur cultuur',{FREE_RESEARCH_ENABLED:'true',FREE_AI_ENABLED:'true',FREE_AI:{run:async()=>assert.fail('Unnecessary model call')}},signal,async()=>Response.json({articles:[{url:'https://example.org/news',title:'Museum in another city mentions culture',seendate:seen}]}));
 assert.equal(result.sources.length,1);
 assert.equal(result.research.freeClassification,'insufficient_sources');
 assert.equal(result.model,'');
 assert.match(result.response,/één bronverwijzing/);
 assert.match(result.response,/geen vaststelling van de plaats of datum/);
 assert.doesNotMatch(result.response,/AI-thematische indeling \(op basis van titels\)/);
});
