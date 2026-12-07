import assert from "node:assert/strict";
const base="https://wardesk-apex-preview.hassanbadri814.workers.dev";
const expected=process.argv[2];
const mode=process.argv[3]||"disabled";
assert.ok(["disabled","configured"].includes(mode),"Explicit smoke mode required");
assert.match(expected||"",/^[a-f0-9]{40}$/,"Exact deployed revision required");
async function request(path,method="GET"){
  const res=await fetch(base+path,{method,redirect:"error",cache:"no-store",
    signal:AbortSignal.timeout(10000),headers:{Origin:"https://wardesk.pages.dev"},
    ...(method==="POST"?{body:"{}"}:{})});
  const data=await res.json();
  return {res,data};
}
const {res,data}=await request("/health");
assert.equal(res.status,200);
assert.match(res.headers.get("Cache-Control")||"",/no-store/);
assert.equal(data.environment,"isolated-apex-preview");
assert.equal(data.revision,expected);
assert.equal(data.aiEnabled,mode==="configured");
assert.ok(["aiBackend","researchReview","researchSpecialists","proxy","newsBackend"].every(key=>data.features?.[key]===false));
assert.equal(data.features?.webSearch,mode==="configured");
if(mode==="configured"){
  assert.equal(data.model,"gemini-2.5-flash");
  assert.equal(typeof data.deviceApprovalConfigured,"boolean");
}
console.log("PASS health: exact revision and expected configuration (not a model test)");
const ai=await request("/ai","POST");
assert.equal(ai.res.status,mode==="configured"?401:503);
assert.equal(ai.data.code,mode==="configured"?"AI_ACCESS_REQUIRED":"PREVIEW_DISABLED");
console.log("PASS AI rejects unauthenticated or disabled request");
if(mode==="configured"){
  const device=await request("/device-status","POST");
  assert.equal(device.res.status,401);
  assert.deepEqual(device.data,{approved:false,code:"DEVICE_APPROVAL_REQUIRED"});
  assert.equal(device.res.headers.get("Access-Control-Allow-Origin"),"https://wardesk.pages.dev");
  console.log("PASS device status rejects missing device credential");
  const preflight=await fetch(base+"/device-status",{method:"OPTIONS",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000),headers:{Origin:"https://wardesk.pages.dev","Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"x-auth-token"}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"),"https://wardesk.pages.dev");
  assert.match(preflight.headers.get("Access-Control-Allow-Headers")||"",/x-auth-token/i);
  console.log("PASS device status CORS preflight");
}
for(const path of ["/","/?url=https://example.invalid","/x?user=example","/news","/other"]){
  const r=await request(path);
  assert.equal(r.res.status,404,path);
  console.log("PASS isolated route:",path);
}
console.log("PREVIEW HTTP SMOKE PASSED (no provider calls)");
