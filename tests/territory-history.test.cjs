const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { availableSnapshots, reviewedSnapshots, compare, changeType } = require('../territory-history.js');

function snapshot(date, byGid = { region: {} }, time = '12:00:00') {
  return { date, byGid, timestamp: Date.parse(date + 'T' + time + 'Z') };
}

function estimate(actor, marker, date, details = {}) {
  return {
    dominantActor: actor,
    confidence: 0.85,
    evidence: [
      { publisher: 'Publicatie A', link: 'https://one.example/' + marker, date },
      { publisher: 'Publicatie B', link: 'https://two.example/' + marker, date }
    ],
    ...details
  };
}

const provinces = new Map([['region', { properties: { name: 'Voorbeeld' } }]]);

test('lists only complete historical snapshots in date order', () => {
  const now = Date.parse('2026-10-20T10:00:00Z');
  const first = snapshot('2026-10-10');
  const second = snapshot('2026-10-13', { region: {} }, '09:00:00');
  assert.deepEqual(availableSnapshots([second, snapshot('2026-10-13'), snapshot('2026-10-19'),
    snapshot('2026-10-09', {}), first], now), [first, second]);
});

test('counts a documented estimate as gain or loss for the selected party', () => {
  const a = estimate('A', 'before', '2026-10-01');
  const b = estimate('B', 'after', '2026-10-05');
  const before = snapshot('2026-10-01', { region: a });
  const result = compare(before, snapshot('2026-10-05', { region: b }), provinces);
  assert.equal(result.documented, 1);
  const [change] = result.changes;
  assert.equal(change.fromEvidence.length, 2);
  assert.equal(change.toEvidence.length, 2);
  assert.equal(changeType(change, 'A'), 'loss');
  assert.equal(changeType(change, 'B'), 'gain');
  assert.equal(changeType(change, ''), 'switch');
  assert.equal(compare(before, snapshot('2026-10-05', {}), provinces).documented, 0);
});

test('shares only reviewed regional snapshots with independent origin records', () => {
  const now = Date.parse('2026-12-06T00:00:00Z');
  const old = '2025-08-03';
  const source = estimate('Gemeente A', 'archive', old);
  const evidence = source.evidence.map((ref, index) => ({ ...ref, origin: 'redactie ' + index }));
  const admitted = { ...snapshot(old, { 'ZZZ|Voorbeeldregio': { ...source, evidence } }),
    reviewedOn: '2025-12-01', periodClosed: true };
  const rejected = [
    { ...admitted, periodClosed: false },
    { ...admitted, reviewedOn: '2027-01-01' },
    { ...admitted, byGid: { 'ZZZ|Voorbeeldregio': {
      ...source, evidence: evidence.map(ref => ({ ...ref, origin: 'dezelfde uitgever' }))
    } } },
    { ...admitted, ...snapshot('2026-10-01', admitted.byGid), reviewedOn: '2026-10-02' }
  ];
  assert.deepEqual(reviewedSnapshots({ version: 1, snapshots: [admitted, ...rejected] }, now), [admitted]);
  assert.deepEqual(reviewedSnapshots({ version: 2, snapshots: [admitted] }, now), []);
});

test('bundles a documented historical gain and loss that can be drawn on the offline atlas', () => {
  const archive = require('../map-data/territory-archive.json');
  const [before, after] = reviewedSnapshots(archive, Date.parse('2026-12-07T00:00:00Z'));
  assert.equal(before.date, '1990-09-06');
  assert.equal(after.date, '1991-04-03');
  const geo = JSON.parse(fs.readFileSync(path.join(__dirname, '../map-data/countries.geojson'), 'utf8'));
  const kuwait = geo.features.find(feature => feature.properties.ADM0_A3 === 'KWT');
  assert.ok(['Polygon', 'MultiPolygon'].includes(kuwait.geometry.type));
  const { changes, documented } = compare(before, after, new Map([['KWT|@country', kuwait]]));
  assert.equal(documented, 1);
  assert.equal(changes.length, 1);
  const [change] = changes;
  assert.equal(change.feature, kuwait);
  assert.equal(changeType(change, 'Koeweitse regering'), 'gain');
  assert.equal(changeType(change, 'Iraaks bezettingsbestuur'), 'loss');
  assert.equal(change.fromEvidence.length, 2);
  assert.equal(change.toEvidence.length, 2);
});

test('does not classify a contested estimate as a territorial gain', () => {
  const before = snapshot('2026-10-01', { region: estimate('A', 'before', '2026-10-01') });
  const after = snapshot('2026-10-05', { region: estimate('B', 'after', '2026-10-05', { contested: true }) });
  const [change] = compare(before, after, provinces).changes;
  assert.equal(change.isDisputed, true);
  assert.equal(changeType(change, 'B'), 'disputed');
});

test('ignores legacy snapshots, future publications, repeat coverage and low confidence', () => {
  const a = estimate('A', 'before', '2026-10-01');
  const before = snapshot('2026-10-01', { region: a });
  const newEstimate = estimate('B', 'after', '2026-10-05');
  for (const unsupported of [
    { ...newEstimate, evidence: undefined },
    { ...newEstimate, confidence: 0.60 },
    estimate('B', 'future', '2026-10-06'),
    { ...newEstimate, evidence: [newEstimate.evidence[0], { ...newEstimate.evidence[0], publisher: 'Spiegel' }] },
    { ...newEstimate, evidence: a.evidence },
    { ...newEstimate, evidence: [a.evidence[0], newEstimate.evidence[1]] }
  ]) {
    assert.deepEqual(compare(before, snapshot('2026-10-05', { region: unsupported }), provinces).changes, []);
  }
});

test('reviewed archive rejects ambiguous dates and impossible calendar dates',()=>{
  const now=Date.parse('2026-12-07T00:00:00Z');
  const date='2025-08-03';
  const base=estimate('Historische administratie','archived',date);
  const admitted={...snapshot(date,{'ZZZ|Voorbeeldregio':{...base,evidence:base.evidence.map((ref,i)=>({...ref,origin:'Publicatie '+i}))}}),
    reviewedOn:'2025-12-01',periodClosed:true};
  assert.equal(reviewedSnapshots({version:1,snapshots:[admitted]},now).length,1);
  assert.deepEqual(reviewedSnapshots({version:1,snapshots:[admitted,{...admitted,reviewedOn:'2025-12-02'}]},now),[]);
  assert.deepEqual(reviewedSnapshots({version:1,snapshots:[{...admitted,reviewedOn:'2025-11-31'}]},now),[]);
});
test('historical comparison preserves declared provenance for inspection',()=>{
  const old=estimate('A','old','2025-08-03');
  const newer=estimate('B','new','2025-08-05');
  for(const item of [old,newer])item.evidence=item.evidence.map((ref,i)=>({...ref,origin:'Archief '+i}));
  const change=compare(snapshot('2025-08-03',{region:old}),snapshot('2025-08-05',{region:newer}),provinces).changes[0];
  assert.equal(change.fromEvidence[0].origin,'Archief 0');
  assert.equal(change.toEvidence[1].origin,'Archief 1');
});

test('reviewed historical map palette distinguishes gain blue, loss red and disputed amber',()=>{
  const {archiveColors}=require('../territory-history.js');
  assert.equal(archiveColors.gain,'#2878f0');assert.equal(archiveColors.loss,'#e33345');
  assert.notEqual(archiveColors.disputed,archiveColors.gain);assert.notEqual(archiveColors.disputed,archiveColors.loss);
});

test('reviewed map coverage reports only documented countries and distinct valid dates',()=>{
  const {archiveCoverage}=require('../territory-history.js');
  const records=[{date:'1990-09-06',byGid:{'KWT|@country':{},'KWT|Region':{},'invalid':{}}},
    {date:'1991-04-03',byGid:{'KWT|@country':{}}},
    {date:'1991-02-31',byGid:{'ZZZ|@country':{}}}];
  assert.deepEqual(archiveCoverage(records),[{iso:'KWT',dates:['1990-09-06','1991-04-03']}]);
  assert.deepEqual(archiveCoverage(null),[]);
  assert.deepEqual(archiveCoverage([{date:'1990-09-06',byGid:{}}]),[]);
});
test('historical view does not automatically choose a party or reposition the world map',()=>{
  const code=fs.readFileSync(path.join(__dirname,'../territory-history.js'),'utf8');
  assert.doesNotMatch(code,/actor\.value\s*=\s*actors\[0\]/);
  assert.doesNotMatch(code,/focusMap\(map,\s*overlay\.getBounds\(\)\)/);
  assert.match(code,/ontbrekende gegevens betekenen niet dat er geen verandering was/);
});

test('historical coverage distinguishes absent observations, missing boundaries and documented comparisons',()=>{
  const {archiveComparisonCoverage}=require('../territory-history.js');
  const before={byGid:{A:{},B:{},C:{},D:{}}};
  const after={byGid:{A:{},B:{},C:{},E:{}}};
  const boundaries=new Map([['A',{}],['B',{}]]);
  assert.deepEqual(archiveComparisonCoverage(before,after,boundaries,1),{
    firstOnly:1,lastOnly:1,shared:3,unmatched:1,documented:1
  });
  assert.equal(archiveComparisonCoverage(before,after,boundaries,99).documented,2);
  assert.deepEqual(archiveComparisonCoverage(null,null,new Map(),0),{
    firstOnly:0,lastOnly:0,shared:0,unmatched:0,documented:0
  });
  const code=fs.readFileSync(path.join(__dirname,'../territory-history.js'),'utf8');
  assert.match(code,/Geen getoonde wijziging is geen bewijs/);
});

test('historical governance context is separate from territorial records and includes source links',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const section=html.match(/<details class="territory-civic-archive">([\s\S]*?)<\/details>/)[1];
  assert.match(section,/Oost-Timor · 20 mei 2002/);
  assert.match(section,/niet als gebiedswijziging op de kaart ingekleurd/);
  assert.match(section,/timor-leste\.gov\.tl/);
  assert.match(section,/unny\.embassy\.gov\.au/);
  assert.match(section,/peacekeeping\.un\.org/);
  const archive=require('../map-data/territory-archive.json');
  assert.ok(archive.snapshots.every(record=>!Object.keys(record.byGid).some(key=>key.startsWith('TLS|'))));
});

test('historical archive shading stays above land but below place labels',()=>{
  const atlas=fs.readFileSync(path.join(__dirname,'../map-atlas.js'),'utf8');
  const history=fs.readFileSync(path.join(__dirname,'../territory-history.js'),'utf8');
  const land=Number(atlas.match(/land\.style\.zIndex = "(\d+)"/)[1]);
  const labels=Number(atlas.match(/const pane = map\.createPane\("atlasLabels"\);\s*pane\.style\.zIndex = "(\d+)"/)[1]);
  const overlay=Number(history.match(/pane\.style\.zIndex = "(\d+)"/)[1]);
  assert.ok(land<overlay && overlay<labels);
});

test('historical storage failure or malformed records do not block archive loading',async()=>{
  const {boundedRead,availableSnapshots}=require('../territory-history.js');
  const now=Date.parse('2026-12-07T00:00:00Z');
  for(const records of [null,undefined,{},'invalid'])assert.deepEqual(availableSnapshots(records,now),[]);
  assert.deepEqual(availableSnapshots([snapshot('2026-02-30'),snapshot('2026-10-01',[])],now),[]);
  assert.equal(await boundedRead(()=>Promise.resolve('archive'),1000),'archive');
  await assert.rejects(boundedRead(()=>{throw Error('storage offline');},1000),/storage offline/);
  const results=await Promise.allSettled([
    boundedRead(()=>Promise.resolve('archive'),1000),
    boundedRead(()=>new Promise(()=>{}),10)
  ]);
  assert.equal(results[0].value,'archive');
  assert.equal(results[1].status,'rejected');
  assert.match(results[1].reason.message,/duurde te lang/);
});
