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

test('workspace keeps existing navigation and menu controls while exposing direct news controls',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  for(const id of ['tabNews','tabMap','tabAi','tabIptv','tabVod','searchInput','sortNewest','sortImportance','viewCards','viewList','wdNewsRegion','wdNewsTopic','wdNewsSort','wdNewsLayout','apexCheckServices','iptvSetup','vodGrid']){
    assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
  }
  for(const view of ['news','map','ai','iptv','vod'])assert.ok(html.includes('data-open-view="'+view+'"'));
  assert.ok(html.indexOf('id="tabAi"')<html.indexOf('id="tabIptv"'));
  assert.match(html,/class="sheet" id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle" inert/);
  assert.match(html,/<details class="sheet-section wd-settings-group"/);
  assert.match(fs.readFileSync(path.join(__dirname,'../store.js'),'utf8'),/currentSort: "newest"/);
});

test('menu disclosure sections close before the next section and shortcuts use the existing tab handlers',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const menu=html.slice(html.indexOf('<div class="sheet-content">'),html.indexOf('<div class="iptv-player"'));
  const sections=[...menu.matchAll(/<details class="sheet-section wd-settings-group"[^>]*>[\s\S]*?<\/details>/g)];
  assert.equal(sections.length,9);
  assert.ok(sections.every(x=>!x[0].slice(1).includes('<details class="sheet-section')));
  assert.equal((menu.match(/<\/details>/g)||[]).length,9);
  assert.match(fs.readFileSync(path.join(__dirname,'../app-v12.js'),'utf8'),/activateTab\(button.dataset.openView\)/);
});

test('media and AI workspace keep all existing controls with compact accessible disclosures',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  for(const id of ['wdVodCategories','vodSidebar','wdVodCurrentCategory','vodGrid','iptvServer','iptvUser','iptvPass','iptvTestBtn','iptvLoadBtn','iptvClearBtn','wdApexConsole','wdApexConnection','wdCopyFingerprint','aiClearBtn','apexCheckServices']){
    assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
  }
  assert.match(html,/<details class="wd-vod-categories" id="wdVodCategories"><summary>/);
  assert.match(html,/id="wdCopyFingerprint" disabled/);
  const css=fs.readFileSync(path.join(__dirname,'../styles.css'),'utf8');
  assert.match(css,/#viewVod \.vod-page\{display:block;padding-left:0\}/);
  const vod=fs.readFileSync(path.join(__dirname,'../vod-v24.js'),'utf8');
  assert.match(vod,/categories.open=false/);
  const ai=fs.readFileSync(path.join(__dirname,'../ai-chat.js'),'utf8');
  assert.match(ai,/approval==="pending"/);
  assert.match(ai,/navigator.clipboard.writeText\(value\)/);
});

test('three new material palettes are available at startup and in settings without removing original choices',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../styles.css'),'utf8');
 for(const color of ['goud','saffier','smaragd','kobalt','koraal','parel','titanium','crimson','aurora']){
   assert.match(html,new RegExp('class="accent-dot" data-color="'+color+'"'));
   assert.ok(css.includes('html[data-accent="'+color+'"]'));
 }
 for(const color of ['titanium','crimson','aurora'])assert.ok(css.includes('html.light[data-accent="'+color+'"]'));
 assert.equal(html.split('["goud","saffier","smaragd","kobalt","koraal","parel","titanium","crimson","aurora"]').length,3);
 assert.ok(html.includes('aria-expanded="false" aria-controls="accentDotsGrid"'));
 assert.ok(html.includes('pickerRow.addEventListener("keydown"'));
});

test('free preview health labels keyless search without claiming an active Gemini model',()=>{
 const state=snapshot({status:'ok',environment:'isolated-apex-preview',model:null,features:{aiBackend:false,webSearch:true,freeResearch:true,freeClassification:true,researchReview:false,researchSpecialists:false}});
 assert.equal(state.web,true);assert.equal(state.freeResearch,true);assert.equal(state.freeClassification,true);
 assert.equal(state.model,null);assert.equal(state.review,false);assert.equal(state.specialists,false);
 assert.equal(snapshot({status:'ok',features:{webSearch:true}}).freeResearch,null);
});
