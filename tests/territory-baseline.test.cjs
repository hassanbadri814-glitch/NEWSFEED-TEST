const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function load(file, context) {
  vm.runInNewContext(readFileSync(join(__dirname, '..', file), 'utf8'), context);
}

function storage(values = {}) {
  const localStorage = { ...values };
  Object.defineProperties(localStorage, {
    getItem: { value: key => localStorage[key] || null },
    setItem: { value: (key, value) => { localStorage[key] = value; } }
  });
  return localStorage;
}

test('capture events are retained as reports and cannot write to the control baseline', () => {
  const localStorage = storage();
  const window = {
    WDBaseline: { set() { assert.fail('Unexpected baseline mutation'); } },
    WarDesk: { events: { on() {} } }
  };
  load('capture-tracker.js', { window, localStorage, document: { readyState: 'complete' } });
  const report = { city: 'Voorbeeldregio', actor: 'Partij A', conflict: 'ZZZ', source: 'Publicatie' };
  window.WDCaptureTracker.record(report);
  window.WDCaptureTracker.record(report);
  const history = window.WDCaptureTracker.getHistory();
  assert.equal(history.length, 1);
  assert.equal(history[0].status, 'reported');
});

test('legacy automatic overrides cannot replace a previous manual baseline', () => {
  const key = 'ZZZ|Voorbeeldregio';
  const manual = { controller: 'Redactionele schatting', source: 'handmatig', since: '2025-01-01' };
  const automated = { controller: 'Automatische claim', source: 'capture (1 bron)', since: '2025-03-01' };
  const localStorage = storage({
    ['baseline_' + key]: JSON.stringify(automated),
    wardesk_baseline_changelog: JSON.stringify([{ t: Date.parse('2025-03-01T10:00:00Z'),
      key, old: manual, new: automated }]),
    'baseline_ZZZ|Zonder bron': JSON.stringify(automated)
  });
  const window = { WDStorage: {} };
  load('baseline.js', { window, localStorage });
  assert.equal(window.WDBaseline.get('ZZZ', 'Voorbeeldregio', null).controller, manual.controller);
  assert.equal(window.WDBaseline.get('ZZZ', 'Zonder bron', null), null);
  window.WDBaseline.setActiveDate('2025-02-01');
  assert.equal(window.WDBaseline.get('ZZZ', 'Voorbeeldregio', null).controller, manual.controller);
});
