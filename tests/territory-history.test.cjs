const assert = require('node:assert/strict');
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
