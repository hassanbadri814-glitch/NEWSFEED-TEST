const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const quiet = {log(){},warn(){},error(){}};
function store(entries = [], fail = false) {
  const values = new Map(entries);
  return { values, getItem: k => values.has(k) ? values.get(k) : null,
    setItem(k, v) { if(fail) throw Error('quota'); values.set(k, String(v)); },
    removeItem: k => values.delete(k) };
}
function loadStorage(localStorage, sessionStorage) {
  const window = {};
  vm.runInNewContext(source('storage.js'), {window, localStorage, sessionStorage, location:{search:''}, console:quiet});
  return window.WDStorage;
}
test('storage verification preserves populated and absent settings', () => {
  const local = store([['wardesk_theme','dark'],['wardesk_iptv_volume','0'],['other','keep']]);
  const session = store([['wardesk_active_tab','map']]);
  const before = [...local.values], beforeSession = [...session.values];
  const result = loadStorage(local, session).verify();
  assert.equal(result.okCount, result.total);
  assert.equal(result.failCount, 0);
  assert.deepEqual([...local.values], before);
  assert.deepEqual([...session.values], beforeSession);
});
test('storage verification reports session failure without deleting preferences', () => {
  const local = store([['wardesk_theme','dark']]);
  const session = store([['wardesk_active_tab','map']], true);
  const result = loadStorage(local, session).verify();
  assert.equal(result.failCount, 1);
  assert.equal(result.okCount, result.total - 1);
  assert.equal(result.fail[0].key, 'active_tab (session)');
  assert.deepEqual([...local.values], [['wardesk_theme','dark']]);
  assert.deepEqual([...session.values], [['wardesk_active_tab','map']]);
});
test('storage verification cleans a probe on read-back failure', () => {
  const local = store([['wardesk_theme','dark']]);
  const read = local.getItem;
  local.getItem = k => k.startsWith('wardesk_verify_probe_') && local.values.has(k) ? 'wrong' : read(k);
  const result = loadStorage(local, store()).verify();
  assert.equal(result.failCount, result.total);
  assert.deepEqual([...local.values], [['wardesk_theme','dark']]);
});
for(const name of ['config.js', 'index.html']) {
  test(name + ' bounds diagnostic fallback and preserves listener delivery', () => {
    const content = source(name);
    const start = content.indexOf('window.__wdLogBuffer =');
    const end = content.indexOf(name === 'config.js' ? 'window.CONFIG =' : 'window.__wdUpdateThemeColor =', start);
    const window = {};
    vm.runInNewContext(content.slice(start,end), {window, localStorage:store(), location:{search:''}, console:quiet});
    for(let i=0;i<600;i++) window.wdLog.info(String(i));
    assert.equal(window.__wdLogBuffer.length,500);
    assert.equal(window.__wdLogBuffer[0].msg,'100');
    window.wdLog.warn('x'.repeat(10000));
    assert.equal(window.__wdLogBuffer.at(-1).msg.length,4096);
    let received;
    window.__wdLogListener = (type,args) => {received = [type,args[0]];};
    window.wdLog.err('delivered');
    assert.equal(received[0],'err');
    assert.equal(received[1],'delivered');
    assert.equal(window.__wdLogBuffer.length,500);
  });
}

test('debug panel coalesces rendering and skips hidden views',()=>{
 const html=source('index.html');
 const start=html.indexOf('  var MAX_ENTRIES = 500;\n  var debugFrame');
 const end=html.indexOf('  function fmtTime()',start);
 assert.ok(start>=0&&end>start);
 let visible=false,renders=0;
 const queue=[];
 const ctx={logEl:{},panel:{classList:{contains:()=>visible}},document:{hidden:false},requestAnimationFrame:fn=>{queue.push(fn);return queue.length;},render:()=>renders++};
 vm.runInNewContext(html.slice(start,end),ctx);
 for(let i=0;i<100;i++)ctx.scheduleDebugRender();
 assert.equal(queue.length,0);
 visible=true;
 for(let i=0;i<100;i++)ctx.scheduleDebugRender();
 assert.equal(queue.length,1);
 queue.shift()();assert.equal(renders,1);
 ctx.scheduleDebugRender();visible=false;queue.shift()();assert.equal(renders,1);
});
