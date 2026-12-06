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
