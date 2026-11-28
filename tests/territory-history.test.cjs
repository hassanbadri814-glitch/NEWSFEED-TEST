const assert = require('node:assert/strict');
const { test } = require('node:test');
const { availableSnapshots, compare, changeType } = require('../territory-history.js');

function snapshot(date, byGid = { region: {} }, time = '12:00:00') {
  return { date, byGid, timestamp: Date.parse(date + 'T' + time + 'Z') };
}

test('lists only complete historical snapshots in date order', () => {
  const now = Date.parse('2026-10-20T10:00:00Z');
  const first = snapshot('2026-10-10');
  const second = snapshot('2026-10-13', { region: {} }, '09:00:00');
  assert.deepEqual(availableSnapshots([second, snapshot('2026-10-13'), snapshot('2026-10-19'),
    snapshot('2026-10-09', {}), first], now), [first, second]);
});

test('counts a credible switch as a gain or loss from the selected party', () => {
  const provinces = new Map([['region', { properties: { name: 'Voorbeeld' } }]]);
  const a = { dominantActor: 'A', confidence: 0.85 };
  const b = { dominantActor: 'B', confidence: 0.70 };
  const before = snapshot('2026-10-01', { region: a });
  const [change] = compare(before, snapshot('2026-10-05', { region: b }), provinces);
  assert.equal(change.confidence, 0.70);
  assert.equal(changeType(change, 'A'), 'loss');
  assert.equal(changeType(change, 'B'), 'gain');
  assert.equal(changeType(change, ''), 'switch');
  assert.deepEqual(compare(before, snapshot('2026-10-05', {}), provinces), []);
  assert.deepEqual(compare(before, snapshot('2026-10-05', { region: { ...b, confidence: 0.60 } }), provinces), []);
});

test('does not classify a contested estimate as a territorial gain', () => {
  const provinces = new Map([['region', { properties: { name: 'Voorbeeld' } }]]);
  const before = snapshot('2026-10-01', { region: { dominantActor: 'A', confidence: 0.85 } });
  const after = snapshot('2026-10-05', { region: { dominantActor: 'B', confidence: 0.85, contested: true } });
  const [change] = compare(before, after, provinces);
  assert.equal(change.isDisputed, true);
  assert.equal(changeType(change, 'B'), 'disputed');
});
