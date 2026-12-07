import core from "./worker-ai.js";

// Separate, explicitly enabled preview; production proxy and news routes are excluded.
export function previewEnabled(env) {
  return env?.APEX_PREVIEW_ENABLED === "true" &&
    typeof env.AUTH_TOKEN === "string" && !!env.AUTH_TOKEN.trim() &&
    typeof env.AI_RATE_LIMITER?.limit === "function";
}

// A device bearer is random and encrypted on Android. Only its SHA-256 is allowlisted.
// The server's existing internal AUTH_TOKEN never leaves the Worker.
export async function deviceApproved(token, expected) {
  if (!/^apex-device-v1:[a-f0-9]{64}$/.test(token || "") || !/^[a-f0-9]{64}$/.test(expected || "")) return false;
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
  let diff=0;
  for(let i=0;i<32;i++)diff|=bytes[i]^parseInt(expected.slice(i*2,i*2+2),16);
  return diff===0;
}
export function createPreviewHandler(worker = core) {
  function json(data, status, headers) {
    return new Response(JSON.stringify(data), {status, headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers
    }});
  }
  return {
    async fetch(request, env, ctx) {
      const path = new URL(request.url).pathname;
      if (path !== "/health" && path !== "/ai" && path !== "/device-status") {
        return json({error: "Route niet beschikbaar in APEX-preview"}, 404);
      }
      if(path==="/device-status"){
        const cors={"Access-Control-Allow-Origin":"https://wardesk.pages.dev","Vary":"Origin",
          "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"X-Auth-Token, Content-Type"};
        if(request.headers.get("Origin")!=="https://wardesk.pages.dev")return json({error:"Origin niet toegestaan"},403);
        if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
        if(request.method!=="POST")return json({error:"Method not allowed"},405,{...cors,Allow:"POST, OPTIONS"});
        if(!previewEnabled(env))return json({approved:false,code:"PREVIEW_DISABLED"},503,cors);
        const approved=await deviceApproved(request.headers.get("X-Auth-Token"),env.APEX_DEVICE_SHA256);
        // No provider invocation, no internal credential forwarded, no model usage.
        return json({approved,code:approved?"DEVICE_APPROVED":"DEVICE_APPROVAL_REQUIRED"},approved?200:401,cors);
      }
      if (request.method === "OPTIONS") return worker.fetch(request, env, ctx);
      if (path === "/health") {
        if (request.method !== "GET") return json({error: "Method not allowed"}, 405, {Allow:"GET, OPTIONS"});
        const response = await worker.fetch(request, env, ctx);
        if (!response.ok) return response;
        const data = await response.json();
        const enabled = previewEnabled(env);
        const features = data.features || {};
        const headers = {};
        for (const key of ["Access-Control-Allow-Origin", "Vary"]) {
          const value = response.headers.get(key);
          if (value) headers[key] = value;
        }
        return json({
          status: "ok",
          environment: "isolated-apex-preview",
          revision: /^[a-f0-9]{40}$/.test(env?.APEX_PREVIEW_REVISION || "") ? env.APEX_PREVIEW_REVISION : null,
          aiEnabled: enabled,
          deviceApprovalConfigured: enabled && /^[a-f0-9]{64}$/.test(env?.APEX_DEVICE_SHA256 || ""),
          model: enabled && env?.FREE_RESEARCH_ENABLED !== "true" && features.webSearch===true && /^gemini-[a-z0-9.-]+$/.test(env?.GEMINI_WEB_MODEL || "") ? env.GEMINI_WEB_MODEL : null,
          features: {
            aiBackend: enabled && features.aiBackend === true,
            webSearch: enabled && features.webSearch === true,
            freeResearch: enabled && features.freeResearch === true,
            freeClassification: enabled && features.freeClassification === true,
            researchReview: enabled && features.researchReview === true,
            researchSpecialists: enabled && features.researchSpecialists === true,
            proxy: false,
            newsBackend: false
          }
        }, 200, headers);
      }
      if (request.method !== "POST") return json({error:"Method not allowed"}, 405, {Allow:"POST, OPTIONS"});
      if (!previewEnabled(env)) {
        return json({error:"APEX-preview AI is nog niet geactiveerd", code:"PREVIEW_DISABLED"}, 503);
      }
      const token=request.headers.get("X-Auth-Token");
      if(token?.startsWith("apex-device-v1:")){
        const cors={"Access-Control-Allow-Origin":"https://wardesk.pages.dev","Vary":"Origin"};
        if(request.headers.get("Origin")!=="https://wardesk.pages.dev" || !(await deviceApproved(token,env.APEX_DEVICE_SHA256))) {
          return json({error:"APEX-apparaat niet goedgekeurd",code:"DEVICE_APPROVAL_REQUIRED"},401,cors);
        }
        const headers=new Headers(request.headers);
        headers.set("X-Auth-Token",env.AUTH_TOKEN);
        return worker.fetch(new Request(request,{headers}),env,ctx);
      }
      return worker.fetch(request, env, ctx);
    }
  };
}
export default createPreviewHandler();
