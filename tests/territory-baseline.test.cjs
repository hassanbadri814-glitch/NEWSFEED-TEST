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

test('an unknown province never inherits a country fallback', () => {
  const window = {};
  load('baseline.js', { window, localStorage: storage() });
  for (const country of ['YEM', 'UKR', 'SYR']) {
    assert.ok(window.WDBaseline.get(country), country);
    assert.equal(window.WDBaseline.get(country, 'Onbekende voorbeeldprovincie'), null, country);
  }
});

test('province rendering stays neutral across countries and refreshes', async () => {
  const countries = ['ZZZ', 'XXY'];
  const configs = Object.fromEntries(countries.map(country => [country, {
    parties: { Test: { fill: '#2a6fdb' } }
  }]));
  const fixtures = new Map(countries.map(iso => [iso, {
    type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { id: iso + '|Voorbeeld', name: 'Voorbeeld' } }
    ]
  }]));
  const handlers = new Map();
  const incidentLayers = [];
  const element = () => ({ appendChild() {}, classList: { add() {}, remove() {} }, style: {} });
  const panes = new Map();
  const window = {
    WDBaseline: { get() { assert.fail('Default province fills must not look up a party'); } },
    WDCAData: {
      conflicts: configs, activeConflicts: countries, panes: {
        province: { name: 'provinces', z: 420 }
      }, colors: { provinceBorder: '#666666' }, thresholds: { attackRing: .4, attackRingHigh: .7 },
      getConflict: iso => configs[iso], provinceWeight: () => 1, provinceOpacity: () => .5
    },
    WDCAFetch: { openDB: async () => true, loadOblasts: async iso => fixtures.get(iso), loadCountry: async () => null },
    WarDesk: { events: { on: (name, fn) => handlers.set(name, fn), emit() {} } }
  };
  load('conflict-areas.js', {
    window, wdLog: { info() {} },
    document: { querySelector: element, createElement: element, getElementById: () => null, head: element() },
    setTimeout: fn => queueMicrotask(fn), clearTimeout() {},
    L: {
      geoJSON(data, options) {
        const layers = data.features.map(feature => ({
          feature, style: options.style(feature),
          setStyle(style) { this.style = style; }
        }));
        incidentLayers.push(...layers);
        return { addTo() {}, eachLayer: callback => layers.forEach(callback) };
      }
    }
  });
  await window.ConflictAreas.init({
    getZoom: () => 6, getPane: name => panes.get(name), createPane: name => panes.set(name, element())
  });
  assert.equal(incidentLayers.length, 2);
  assert.ok(incidentLayers.every(layer => layer.style.fillOpacity === 0));
  handlers.get('map:military-events')();
  await Promise.resolve();
  assert.ok(incidentLayers.every(layer => layer.style.fillOpacity === 0 && !layer.style.fillColor));
});
