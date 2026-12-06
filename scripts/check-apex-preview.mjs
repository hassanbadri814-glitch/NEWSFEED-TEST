import assert from "node:assert/strict";
const base="https://wardesk-apex-preview.hassanbadri814.workers.dev";
const expected=process.argv[2];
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
assert.equal(data.aiEnabled,false,"Disabled-only smoke test: no model calls");
assert.ok(["aiBackend","webSearch","researchReview","researchSpecialists","proxy","newsBackend"].every(key=>data.features?.[key]===false));
console.log("PASS health: exact revision, AI disabled, capabilities disabled");
const ai=await request("/ai","POST");
assert.equal(ai.res.status,503);
assert.equal(ai.data.code,"PREVIEW_DISABLED");
console.log("PASS AI route rejects disabled requests");
for(const path of ["/","/?url=https://example.invalid","/x?user=example","/news","/other"]){
  const r=await request(path);
  assert.equal(r.res.status,404,path);
  console.log("PASS isolated route:",path);
}
console.log("PREVIEW HTTP SMOKE PASSED (no provider calls)");
