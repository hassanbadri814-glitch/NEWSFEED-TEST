const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const code=read('ai-chat.js');
const esc=code.slice(code.indexOf('  function esc('),code.indexOf('  function safeUrl('));
const meta=code.slice(code.indexOf('  function renderAnswerMeta('),code.indexOf('  function renderMessages('));
const render=vm.runInNewContext(esc+meta+';renderAnswerMeta');
test('answer metadata distinguishes measured cache and network durations and escapes provider labels',()=>{
  const text=render({role:'ai',delivery:'network',durationMs:1234,provider:'<img>',model:'test'});
  assert.match(text,/AI-aanvraag/);assert.match(text,/1.2 s/);assert.match(text,/&lt;img&gt;/);
  assert.doesNotMatch(text,/<img>/);
  assert.match(render({role:'ai',delivery:'cache',durationMs:12}),/Cache/);
  assert.equal(render({role:'ai',error:true,durationMs:12}),'');
  assert.equal(render({role:'ai',durationMs:-1}),'');
  assert.equal(render({role:'ai'}),'');
});
test('release metadata and default APK output use the same version',()=>{
  const manifest=read('android/AndroidManifest.xml');
  const name=manifest.match(/android:versionName="([^"]+)"/)[1];
  assert.equal(name,'1.2.0');
  assert.match(manifest,/android:versionCode="12"/);
  assert.ok(read('android/build-apk.sh').includes('WAR-DESK-'+name+'-test.apk'));
  assert.ok(read('android/README.md').includes('WAR-DESK-'+name+'-test.apk'));
});
test('build script requires explicit opt-in to create a test key and includes signer mismatch gate',()=>{
  const shell=read('android/build-apk.sh');
  assert.match(shell,/APK_ALLOW_NEW_TEST_KEY/);
  assert.match(shell,/APK_EXPECTED_SIGNER_SHA256/);
  assert.match(shell,/ondertekenaar wijkt af/);
  assert.match(shell,/Bestaande testsleutel ontbreekt/);
});
