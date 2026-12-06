const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname,'../ai-chat.js'),'utf8');
const esc = code.slice(code.indexOf('  function esc('),code.indexOf('  function safeUrl('));
const helpers = code.slice(code.indexOf('  function normalizeResearch('),code.indexOf('  function renderSources('));
const {normalizeResearch,renderResearch} = vm.runInNewContext(esc+helpers+';({normalizeResearch,renderResearch})',{URL});
test('review notes are escaped and source indices cannot create unsafe links',()=>{
  const report=normalizeResearch({mode:'research',fusion:{status:'review_findings',attributedPassageCount:1,
    findings:[{category:'overconfidence',note:'<img src=x onerror=alert(1)>',passages:[{sourceIds:[1,2,99]}]}]}},
    [{link:'https://example.org/',title:'Example'},{link:'javascript:alert(1)',title:'Bad'}]);
  const html=renderResearch(report);
  assert.equal(report.findings[0].sources.length,1);
  assert.match(html,/&lt;img/);
  assert.doesNotMatch(html,/<img|href="javascript:/);
  assert.match(html,/Geen onafhankelijke feitenverificatie/);
});
test('incomplete review remains visible and brief questions remain compact',()=>{
  const report=normalizeResearch({mode:'research',fusion:{status:'review_incomplete'}},[]);
  assert.match(renderResearch(report),/Geen volledige AI-review beschikbaar/);
  assert.equal(normalizeResearch({mode:'brief'},[]),null);
});

test('specialist reviews remain individually collapsible and retain full escaped notes',()=>{
  const report=normalizeResearch({mode:'research',fusion:{status:'review_no_findings',attributedPassageCount:2},specialists:[
    {lens:'economy',status:'review_findings',findings:[{category:'source_dependence',note:'<b>Herkomst onbekend</b>',passages:[{sourceIds:[1]}]}]},
    {lens:'history',status:'review_incomplete'}
  ]},[{link:'https://example.org/',title:'Bron'}]);
  const html=renderResearch(report);
  assert.match(html,/apex-metrics/);
  assert.match(html,/<details class="apex-specialist"><summary>Economie/);
  assert.match(html,/&lt;b&gt;Herkomst onbekend&lt;\/b&gt;/);
  assert.match(html,/Geen volledige AI-review beschikbaar/);
  assert.doesNotMatch(html,/<b>Herkomst/);
});
test('APEX workspace keeps existing controls and scopes chat actions',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  for(const id of ['aiInput','aiSendBtn','aiClearBtn','aiWebSearch','aiWebSearchControl','aiMessages','apexLibraryOpen','apexLibraryDialog','apexRequestStatus','apexModeStatus']){
    assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
  }
  assert.match(code,/#aiMessages \.ai-action-btn\[data-action\]/);
});

test('provider-attributed excerpts must occur in the answer and keep valid source references',()=>{
  const text='Een <b>publieke</b> bewering.';
  const report=normalizeResearch({mode:'research',fusion:{status:'review_no_findings',attributedPassageCount:9},passages:[
    {passage:text,sourceIds:[1,2,99]},{passage:'Verzonnen passage',sourceIds:[1]},
    {passage:text,sourceIds:[1]}]},[{link:'https://example.org/',title:'Bron'},{link:'javascript:alert(1)'}],text);
  assert.equal(report.attributedPassageCount,1);
  assert.equal(report.passages[0].sources.length,1);
  const html=renderResearch(report);
  assert.ok(html.includes('&lt;b&gt;publieke&lt;/b&gt;'));
  assert.ok(!html.includes('<b>publieke')&&!html.includes('Verzonnen passage'));
  assert.ok(html.includes('geen citaten uit de originele bronnen'));
});
