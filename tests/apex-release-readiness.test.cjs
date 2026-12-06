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

test('signing preflight checks a real disposable certificate without building an APK',()=>{
  const {spawnSync}=require('node:child_process');
  const os=require('node:os');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'wardesk-signing-'));
  try{
    const key=path.join(temp,'fixture.p12');
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('APK_')));
    Object.assign(env,{APK_KEYSTORE:key,APK_KEY_ALIAS:'fixture',APK_KEYSTORE_PASS:'fixture-pass',APK_KEY_PASS:'fixture-pass'});
    const made=spawnSync('keytool',['-genkeypair','-keystore',key,'-storetype','PKCS12','-alias','fixture','-storepass:env','APK_KEYSTORE_PASS','-keyalg','RSA','-keysize','2048','-validity','2','-dname','CN=Ephemeral CI fixture'],{env,encoding:'utf8'});
    assert.equal(made.status,0,made.stderr);
    const run=extra=>spawnSync('bash',[path.join(__dirname,'../android/build-apk.sh'),'--check-signing'],{env:{...env,...extra},encoding:'utf8'});
    const checked=run({});
    assert.equal(checked.status,0,checked.stderr);
    assert.match(checked.stdout,/SIGNING PREFLIGHT PASSED/);
    const digest=checked.stdout.match(/SHA-256: ([a-f0-9]{64})/)[1];
    assert.equal(run({APK_EXPECTED_SIGNER_SHA256:digest}).status,0);
    const bad=run({APK_EXPECTED_SIGNER_SHA256:'0'.repeat(64)});
    assert.notEqual(bad.status,0);
    assert.match(bad.stderr,/ondertekenaar wijkt af/);
    const missing=run({APK_KEYSTORE:path.join(temp,'missing.p12'),APK_ALLOW_NEW_TEST_KEY:'1'});
    assert.notEqual(missing.status,0);
    assert.equal(fs.existsSync(path.join(temp,'missing.p12')),false);
    assert.notEqual(run({APK_KEY_ALIAS:'wrong'}).status,0);
    assert.notEqual(run({APK_EXPECTED_SIGNER_SHA256:'invalid'}).status,0);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});

test('update preflight refuses wrong package, downgrade, invalid signatures and multiple signers before key access',()=>{
  const {spawnSync}=require('node:child_process');
  const os=require('node:os');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'wardesk-update-'));
  try{
    const tools=path.join(temp,'tools');fs.mkdirSync(tools);
    const apk=path.join(temp,'base.apk');fs.writeFileSync(apk,'fixture only');
    fs.writeFileSync(path.join(tools,'aapt2'),`#!/bin/bash
printf "package: name='%s' versionCode='%s' versionName='1.1.6'\\n" "$FIXTURE_PACKAGE" "$FIXTURE_VERSION"
`,{mode:0o755});
    fs.writeFileSync(path.join(tools,'apksigner'),`#!/bin/bash
[[ "$FIXTURE_VERIFY" != fail ]] || exit 1
printf 'Signer #1 certificate SHA-256 digest: %s\\n' "$FIXTURE_DIGEST"
if [[ "$FIXTURE_MULTI" == yes ]]; then printf 'Signer #2 certificate SHA-256 digest: %s\\n' "$FIXTURE_DIGEST"; fi
exit 0
`,{mode:0o755});
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('APK_')));
    Object.assign(env,{ANDROID_BUILD_TOOLS_DIR:tools,FIXTURE_PACKAGE:'nl.wardesk.app',FIXTURE_VERSION:'11',FIXTURE_DIGEST:'a'.repeat(64),APK_KEYSTORE:path.join(temp,'missing.p12')});
    const run=extra=>spawnSync('bash',[path.join(__dirname,'../android/check-update.sh'),apk],{env:{...env,...extra},encoding:'utf8'});
    for(const [extra,message] of [
      [{FIXTURE_PACKAGE:'example.other'},/niet nl.wardesk.app/],
      [{FIXTURE_VERSION:'12'},/niet nieuwer/],
      [{FIXTURE_VERIFY:'fail'},/niet worden geverifieerd/],
      [{FIXTURE_MULTI:'yes'},/één APK-ondertekenaar/],
      [{FIXTURE_DIGEST:'wrong'},/ongeldig/],
      [{APK_EXPECTED_SIGNER_SHA256:'b'.repeat(64)},/wijkt af van referentie/]
    ]){
      const r=run(extra);assert.notEqual(r.status,0);assert.match(r.stderr,message);
    }
    const missing=run({APK_ALLOW_NEW_TEST_KEY:'1'});
    assert.notEqual(missing.status,0);assert.match(missing.stdout,/versieCode 11 -> 12/);
    assert.match(missing.stderr,/ondertekeningssleutel ontbreekt/);
    assert.equal(fs.existsSync(env.APK_KEYSTORE),false);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
