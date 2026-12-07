import { searchWeb, GroundedProviderError } from "./worker-web-search.mjs";

/* ============================================================
   WAR DESK — Cloudflare Worker v2.1
   - v2.1: Origin whitelist + KV rate limiting + CORS
           Geen client-side AUTH_TOKEN meer nodig.
   - Routes:
     POST /ai         → AI proxy (beveiligd)
     GET  /x?user=X   → X/Twitter proxy
     GET  /?url=X     → Algemene CORS proxy
     GET  /health     → Health check
   ============================================================ */

const ALLOWED_ORIGINS = [
  "https://wardesk.pages.dev",
  "https://wardesk.hassanbadri814.workers.dev",
  "https://hassanbadri814.github.io",
  "http://localhost:5173",
  "http://localhost:8080",
  "http://127.0.0.1:5500",
  "http://localhost:3000"
];

const MAX_BODY_BYTES = 200_000;
const RESOURCE_TIMEOUT_MS = 20_000;
const AI_STREAM_TIMEOUT_MS = 120_000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const RATE_LIMIT = {
  AI_PER_HOUR: 40,
  PROXY_PER_HOUR: 200,
  X_PER_HOUR: 60
};

const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, X-Auth-Token",
  "Access-Control-Max-Age": "86400"
};

/* ============================================================
   Helpers
   ============================================================ */
function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function isOriginAllowed(origin, referer) {
  if (!origin && !referer) return false;

  var check = origin || "";
  if (!check && referer) {
    try {
      var u = new URL(referer);
      check = u.origin;
    } catch (e) { return false; }
  }

  /* Exacte match */
  for (var i = 0; i < ALLOWED_ORIGINS.length; i++) {
    if (check === ALLOWED_ORIGINS[i]) return true;
  }

  /* Subdomein van pages.dev / workers.dev (voor preview deployments) */
  try {
    var url = new URL(check);
    if (url.protocol !== "https:" || url.port || check !== url.origin) return false;
    if (url.hostname.endsWith(".wardesk.pages.dev")) return true;
    if (url.hostname === "wardesk.pages.dev") return true;
    if (url.hostname.endsWith(".hassanbadri814.workers.dev")) return true;
  } catch (e) {}

  return false;
}

function buildCorsHeaders(origin) {
  var headers = Object.assign({}, CORS_HEADERS);
  if (origin && isOriginAllowed(origin, null)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  headers["Vary"] = "Origin";
  return headers;
}

function jsonResponse(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }, extraHeaders || {})
  });
}

async function readRequestBody(request) {
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return body + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function parseProxyDestination(value, allowedHosts, base) {
  const url = new URL(value, base);
  const hostname = url.hostname.replace(/\.$/, "");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.port || !hostname.includes(".") || /^[0-9.]+$/.test(hostname) ||
      /\.(localhost|local|internal|test|invalid)$/.test(hostname) ||
      (allowedHosts.size && !allowedHosts.has(hostname))) {
    return null;
  }
  return url;
}

function resourceSignal(request, timeout = RESOURCE_TIMEOUT_MS) {
  const deadline = AbortSignal.timeout(timeout);
  // Incoming Request.signal is compatibility-gated on older Cloudflare Workers.
  const incoming = request.signal;
  if (!incoming) return deadline;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([incoming, deadline]);
  const controller = new AbortController();
  const abort = signal => { if (!controller.signal.aborted) controller.abort(signal.reason); };
  for (const signal of [incoming, deadline]) {
    if (signal.aborted) abort(signal);
    else signal.addEventListener("abort", () => abort(signal), { once: true });
  }
  return controller.signal;
}

/* ============================================================
   Rate limiting via KV
   ============================================================ */
async function checkRateLimit(env, ip, bucket, limit) {
  if (!env || !env.RATE_LIMIT_KV) {
    /* Geen KV beschikbaar — skip rate limiting (development) */
    return { allowed: true, remaining: -1, resetAt: 0 };
  }

  var now = Date.now();
  var windowStart = now - (now % 3600000); /* 1 uur venster */
  var key = "rl:" + bucket + ":" + ip + ":" + windowStart;

  var raw;
  try {
    raw = await env.RATE_LIMIT_KV.get(key);
  } catch (e) {
    return { allowed: true, remaining: -1, resetAt: 0 };
  }

  var count = raw ? parseInt(raw, 10) : 0;
  if (isNaN(count)) count = 0;

  if (count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: windowStart + 3600000
    };
  }

  /* Increment (KV is eventually consistent, dus kan wat afwijken
     bij gelijktijdige requests, maar dat is acceptabel) */
  try {
    await env.RATE_LIMIT_KV.put(key, String(count + 1), {
      expirationTtl: 3700
    });
  } catch (e) {}

  return {
    allowed: true,
    remaining: Math.max(0, limit - count - 1),
    resetAt: windowStart + 3600000
  };
}

/* ============================================================
   AI proxy — de hoofdfunctie
   ============================================================ */
async function handleAi(request, env) {
  var origin = request.headers.get("Origin");
  var referer = request.headers.get("Referer");
  var corsHeaders = buildCorsHeaders(origin);

  /* CORS preflight */
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  /* Alleen POST */
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, corsHeaders);
  }

  /* Origin check */
  if (!isOriginAllowed(origin, referer)) {
    return jsonResponse({
      error: "Origin niet toegestaan",
      hint: "Deze API accepteert alleen requests vanaf het WAR DESK domein."
    }, 403, corsHeaders);
  }

  if (!env) return jsonResponse({ error: "AI tijdelijk niet beschikbaar" }, 503, corsHeaders);
  if (env.AI_BACKEND_LEGACY_AUTH === "true" &&
      (typeof env.AUTH_TOKEN !== "string" || !env.AUTH_TOKEN.trim())) {
    return jsonResponse({ error: "AI toegang niet geconfigureerd", code: "AI_BACKEND_CONFIG" }, 503, corsHeaders);
  }
  if (env.AUTH_TOKEN && request.headers.get("X-Auth-Token") !== env.AUTH_TOKEN) {
    return jsonResponse({ error: "Er is een geldige Wardesk AI-toegangscode nodig.", code: "AI_ACCESS_REQUIRED" }, 401, corsHeaders);
  }

  if (env.AI_RATE_LIMITER) {
    try {
      const { success } = await env.AI_RATE_LIMITER.limit({ key: getClientIp(request) });
      if (!success) {
        return jsonResponse({ error: "Rate limit bereikt" }, 429, {
          ...corsHeaders, "Retry-After": "60"
        });
      }
    } catch {
      return jsonResponse({ error: "AI tijdelijk niet beschikbaar" }, 503, corsHeaders);
    }
  } else {
    return jsonResponse({ error: "AI tijdelijk niet beschikbaar" }, 503, corsHeaders);
  }

  /* Rate limit */
  var ip = getClientIp(request);
  var rl = await checkRateLimit(env, ip, "ai", RATE_LIMIT.AI_PER_HOUR);
  if (!rl.allowed) {
    var resetIn = Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 60000));
    return jsonResponse({
      error: "Rate limit bereikt",
      hint: "Probeer het over " + resetIn + " minuten opnieuw.",
      resetAt: rl.resetAt
    }, 429, Object.assign({}, corsHeaders, {
      "X-RateLimit-Remaining": "0",
      "X-RateLimit-Reset": String(Math.floor(rl.resetAt / 1000))
    }));
  }

  /* Body lezen en limiteren */
  var body;
  try {
    body = await readRequestBody(request);
  } catch (e) {
    return jsonResponse({ error: "Kon request body niet lezen" }, 400, corsHeaders);
  }

  if (body === null) {
    return jsonResponse({ error: "Request te groot (max 200KB)" }, 413, corsHeaders);
  }

  /* Payload valideren */
  var payload;
  try {
    payload = JSON.parse(body);
  } catch (e) {
    return jsonResponse({ error: "Ongeldige JSON" }, 400, corsHeaders);
  }

  if (!payload || typeof payload.message !== "string" || !payload.message.trim()) {
    return jsonResponse({ error: "Geen geldige 'message' in payload" }, 400, corsHeaders);
  }

  if (payload.message.length > 4000) {
    payload.message = payload.message.slice(0, 4000);
  }

  if (payload.webSearch === true) {
    if (!env.AUTH_TOKEN || (env.FREE_RESEARCH_ENABLED !== "true" && (!env.GEMINI_API_KEY || !env.GEMINI_WEB_MODEL))) {
      return jsonResponse({ error: "Internetzoeken is nog niet ingesteld." }, 503, corsHeaders);
    }
    try {
      const result = await searchWeb(payload.message, env, resourceSignal(request, 35000));
      if (result) return jsonResponse(result, 200, corsHeaders);
    } catch(error) {
      // Only fixed messages; never expose upstream bodies, request headers, or secrets.
      if(error instanceof GroundedProviderError){
        const messages={
          TIMEOUT:["GROUNDING_TIMEOUT","Internetonderzoek heeft de maximale zoektijd bereikt."],
          RESTRICTED:["GROUNDING_RESTRICTED","De zoekprovider heeft deze aanvraag of het antwoord geblokkeerd. Er is geen antwoord vrijgegeven."],
          TRUNCATED:["GROUNDING_TRUNCATED","Het modelantwoord is afgekapt voordat het onderzoek was afgerond."],
          NO_CANDIDATE:["GROUNDING_NO_CANDIDATE","De zoekprovider heeft geen antwoordkandidaat teruggestuurd."],
          INCOMPLETE:["GROUNDING_INCOMPLETE","De zoekprovider heeft het antwoord niet volledig afgerond."],
          EMPTY:["GROUNDING_EMPTY","De zoekprovider heeft geen antwoordtekst teruggestuurd."],
          OVERSIZE:["GROUNDING_OVERSIZE","Het antwoord overschrijdt de maximale lengte voor broncontrole."],
          NO_SOURCES:["GROUNDING_NO_SOURCES","De zoekprovider leverde geen bruikbare bronlinks in de bronmetadata. Er is geen ongegrond antwoord vrijgegeven."],
          FREE_QUERY:["FREE_QUERY","Deze vraag of periode wordt niet ondersteund door gratis bronnenonderzoek. Kies een algemeen openbaar onderwerp en een periode van maximaal zeven dagen."],
          FREE_LIMITED:["FREE_LIMITED","De gratis nieuwsindex heeft zijn tijdelijke limiet bereikt. Er wordt niet overgeschakeld op betaalde diensten."],
          FREE_NO_SOURCES:["FREE_NO_SOURCES","Geen passende bronlinks binnen de gevraagde periode. Er wordt geen antwoord of bron verzonnen."],
          FREE_UNAVAILABLE:["FREE_UNAVAILABLE","De gratis zoekbronnen zijn momenteel niet bereikbaar of geven ongeldige gegevens. Geen betaalde terugval."]
        };
        if(Object.hasOwn(messages,error.reason)){
          const [code,message]=messages[error.reason];
          const allowedProviders=["GDELT","BBC World","Al Jazeera","NOS","Google Nieuws RSS EN","Google Nieuws RSS NL","The Guardian World","UN News","Wikipedia"];
          const allowedStatuses={ok:"bereikbaar",limited:"limiet",unavailable:"niet bereikbaar",invalid:"ongeldig",timeout:"time-out"};
          const details=Array.isArray(error.sourceStatus)?error.sourceStatus.filter(x=>allowedProviders.includes(x?.provider)&&Object.hasOwn(allowedStatuses,x?.status)).slice(0,9).map(x=>x.provider+": "+allowedStatuses[x.status]+(Number.isInteger(x.matches)&&x.matches>=0&&x.matches<=12?" ("+x.matches+" treffers)":"")):[];
          return jsonResponse({error:message+(details.length?" Bronstatus: "+details.join(" · ")+".":"")+" ("+code+")",code},error.reason==="TIMEOUT"?504:502,corsHeaders);
        }
        if(error.status===429)return jsonResponse({error:"De zoekprovider heeft zijn aanvraaglimiet bereikt. Probeer later opnieuw.",code:"GROUNDING_QUOTA"},429,corsHeaders);
        if([400,401,403,404].includes(error.status))return jsonResponse({error:"Het ingestelde zoekmodel of de providerconfiguratie is niet beschikbaar.",code:"GROUNDING_CONFIG"},503,corsHeaders);
        return jsonResponse({error:"De zoekprovider is tijdelijk niet beschikbaar.",code:"GROUNDING_UPSTREAM"},502,corsHeaders);
      }
      if(error?.name==="TimeoutError"||error?.name==="AbortError")return jsonResponse({error:"Internetonderzoek onderbroken of verlopen. (GROUNDING_TIMEOUT)",code:"GROUNDING_TIMEOUT"},504,corsHeaders);
      return jsonResponse({error:"De zoekdienst kon het antwoord niet verwerken. (GROUNDING_PROCESSING)",code:"GROUNDING_PROCESSING"},502,corsHeaders);
    }
    return jsonResponse({error:"De zoekdienst heeft geen bruikbaar antwoord geleverd. (GROUNDING_UNAVAILABLE)",code:"GROUNDING_UNAVAILABLE"},502,corsHeaders);
  }

  const backendUrl = env.AI_BACKEND_URL;
  if (!backendUrl) {
    return jsonResponse({ error: "AI backend niet geconfigureerd" }, 503, corsHeaders);
  }

  // Validate a fixed administrator-configured destination, never a client URL.
  // The legacy adapter is optional; do not forward the user's access credential.
  let destination;
  try {
    destination = new URL(backendUrl);
    const incoming = new URL(request.url);
    if (destination.protocol !== "https:" || destination.username || destination.password ||
        destination.hash || destination.search || destination.origin === incoming.origin) throw Error("invalid backend");
  } catch {
    return jsonResponse({ error: "AI backend ongeldige configuratie", code: "AI_BACKEND_CONFIG" }, 503, corsHeaders);
  }
  const headers = {
    "Content-Type": "application/json",
    "User-Agent": "WAR-DESK/1.0",
    Accept: request.headers.get("Accept") || "application/json"
  };
  if (env.AI_BACKEND_LEGACY_AUTH === "true") {
    if (typeof env.AI_BACKEND_AUTH_TOKEN !== "string" || !env.AI_BACKEND_AUTH_TOKEN.trim()) {
      return jsonResponse({ error: "AI backend toegang niet geconfigureerd", code: "AI_BACKEND_CONFIG" }, 503, corsHeaders);
    }
    // Only the explicitly selected legacy route may receive this server credential.
    if (destination.hostname !== "newsfeed2.hassanbadri814.workers.dev" || destination.port ||
        destination.pathname !== "/ai") {
      return jsonResponse({ error: "AI backend ongeldige configuratie", code: "AI_BACKEND_CONFIG" }, 503, corsHeaders);
    }
    headers["X-Auth-Token"] = env.AI_BACKEND_AUTH_TOKEN;
    headers.Origin = "https://wardesk.pages.dev";
  }

  try {
    var aiResponse = await fetch(backendUrl, {
      signal: resourceSignal(request, AI_STREAM_TIMEOUT_MS),
      redirect: "error",
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });

    // A provider authentication error must never be treated as a rejected Wardesk code.
    if (aiResponse.status === 401 || aiResponse.status === 403) {
      try { await aiResponse.body?.cancel(); } catch {}
      return jsonResponse({ error: "De achterliggende AI-dienst weigert toegang. Controleer de serverconfiguratie.", code: "AI_BACKEND_AUTH" }, 502, corsHeaders);
    }

    /* Stream doorgeven aan de client */
    var responseHeaders = Object.assign({}, corsHeaders, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    var contentType = aiResponse.headers.get("Content-Type");
    if (contentType) responseHeaders["Content-Type"] = contentType;
    responseHeaders["X-RateLimit-Remaining"] = String(rl.remaining);
    responseHeaders["X-RateLimit-Reset"] = String(Math.floor(rl.resetAt / 1000));

    return new Response(aiResponse.body, {
      status: aiResponse.status,
      headers: responseHeaders
    });

  } catch (e) {
    return jsonResponse({
      error: "AI backend onbereikbaar"
    }, e.name === "TimeoutError" ? 504 : 502, corsHeaders);
  }
}

/* ============================================================
   X/Twitter proxy
   ============================================================ */
// Enforce a separate burst limit even if optional hourly KV is absent.
async function checkProxyBurst(request, env, bucket, headers) {
  try {
    if (!env?.PROXY_RATE_LIMITER) throw new Error("missing limiter");
    const result = await env.PROXY_RATE_LIMITER.limit({ key: bucket + ":" + (request.headers.get("CF-Connecting-IP") || "unknown") });
    if (result?.success === true) return null;
    if (result?.success === false) return jsonResponse({ error: "Rate limit bereikt" }, 429, { ...headers, "Retry-After": "60" });
  } catch {}
  return jsonResponse({ error: "Proxy tijdelijk niet beschikbaar" }, 503, headers);
}

async function handleX(request, env) {
  var origin = request.headers.get("Origin");
  var referer = request.headers.get("Referer");
  var corsHeaders = buildCorsHeaders(origin);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (!isOriginAllowed(origin, referer)) {
    return jsonResponse({ error: "Origin niet toegestaan" }, 403, corsHeaders);
  }

  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405, { ...corsHeaders, Allow: "GET, OPTIONS" });
  }

  const burst = await checkProxyBurst(request, env, "x", corsHeaders);
  if (burst) return burst;
  var ip = getClientIp(request);
  var rl = await checkRateLimit(env, ip, "x", RATE_LIMIT.X_PER_HOUR);
  if (!rl.allowed) {
    return jsonResponse({ error: "Rate limit bereikt" }, 429, corsHeaders);
  }

  var url = new URL(request.url);
  var user = url.searchParams.get("user");
  if (!user || !/^[A-Za-z0-9_]{1,15}$/.test(user)) {
    return jsonResponse({ error: "Ongeldige user parameter" }, 400, corsHeaders);
  }

  try {
    var r = await fetch("https://nitter.net/" + user + "/rss", {
      signal: resourceSignal(request),
      redirect: "error",
      headers: { "User-Agent": "Mozilla/5.0 WAR-DESK" }
    });
    if (!r.ok) {
      return jsonResponse({ error: "Bron gaf HTTP " + r.status }, r.status, corsHeaders);
    }
    return new Response(r.body, {
      status: 200,
      headers: Object.assign({}, corsHeaders, {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "Cache-Control": "public, max-age=300"
      })
    });
  } catch (e) {
    return jsonResponse({ error: "Kon X feed niet ophalen" }, e.name === "TimeoutError" ? 504 : 502, corsHeaders);
  }
}

/* ============================================================
   Algemene proxy
   ============================================================ */
async function handleProxy(request, env) {
  var origin = request.headers.get("Origin");
  var referer = request.headers.get("Referer");
  var corsHeaders = buildCorsHeaders(origin);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (!isOriginAllowed(origin, referer)) {
    return jsonResponse({ error: "Origin niet toegestaan" }, 403, corsHeaders);
  }

  const burst = await checkProxyBurst(request, env, "proxy", corsHeaders);
  if (burst) return burst;
  var ip = getClientIp(request);
  var rl = await checkRateLimit(env, ip, "proxy", RATE_LIMIT.PROXY_PER_HOUR);
  if (!rl.allowed) {
    return jsonResponse({ error: "Rate limit bereikt" }, 429, corsHeaders);
  }

  var url = new URL(request.url);
  var target = url.searchParams.get("url");
  if (!target) {
    return jsonResponse({ error: "Geen url parameter" }, 400, corsHeaders);
  }

  if (!["GET", "HEAD", "POST"].includes(request.method)) {
    return jsonResponse({ error: "Method not allowed" }, 405, {
      ...corsHeaders, Allow: "GET, HEAD, POST, OPTIONS"
    });
  }

  const allowedHosts = new Set((env?.PROXY_ALLOWED_HOSTS || "").toLowerCase()
    .split(",").map(host => host.trim()).filter(Boolean));

  let destination;
  try {
    destination = parseProxyDestination(target, allowedHosts);
  } catch {
    return jsonResponse({ error: "Ongeldige URL" }, 400, corsHeaders);
  }
  if (!destination) return jsonResponse({ error: "URL niet toegestaan" }, 403, corsHeaders);

  const options = {
    method: request.method,
    redirect: "manual",
    signal: resourceSignal(request),
    headers: { "User-Agent": "Mozilla/5.0 WAR-DESK", Accept: "*/*" }
  };
  if (request.method === "POST") {
    try {
      options.body = await readRequestBody(request);
    } catch {
      return jsonResponse({ error: "Kon request body niet lezen" }, 400, corsHeaders);
    }
    if (options.body === null) {
      return jsonResponse({ error: "Request te groot (max 200KB)" }, 413, corsHeaders);
    }
    options.headers["Content-Type"] = request.headers.get("Content-Type") || "application/json";
  }

  try {
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const response = await fetch(destination, options);
      if (!REDIRECT_STATUSES.has(response.status)) {
        const headers = {
          ...corsHeaders,
          "Cache-Control": "no-store",
          "Content-Security-Policy": "sandbox; default-src 'none'",
          "X-Content-Type-Options": "nosniff"
        };
        const contentType = response.headers.get("Content-Type");
        if (contentType) headers["Content-Type"] = contentType;
        return new Response(response.body, { status: response.status, headers });
      }

      await response.body?.cancel().catch(() => {});
      const location = response.headers.get("Location");
      if (!location || redirects === MAX_REDIRECTS) break;
      const next = parseProxyDestination(location, allowedHosts, destination);
      if (!next || (destination.protocol === "https:" && next.protocol !== "https:")) break;
      if (options.method === "POST") {
        // A POST body must never be forwarded to a different origin.
        if (next.origin !== destination.origin) break;
        if ([301, 302, 303].includes(response.status)) {
          options.method = "GET";
          delete options.body;
          delete options.headers["Content-Type"];
        }
      }
      destination = next;
    }
    return jsonResponse({ error: "Redirect niet toegestaan" }, 502, corsHeaders);
  } catch (e) {
    return jsonResponse({ error: "Proxy fout" }, e.name === "TimeoutError" ? 504 : 502, corsHeaders);
  }
}

/* ============================================================
   Health check
   ============================================================ */
async function handleHealth(request, env) {
  var hasKv = !!(env && env.RATE_LIMIT_KV);
  var hasBackend = !!(env && env.AI_BACKEND_URL);
  var freeResearch = env?.FREE_RESEARCH_ENABLED === "true";
  var webConfigured = Boolean(env?.AI_RATE_LIMITER && env?.AUTH_TOKEN && (freeResearch || (env?.GEMINI_API_KEY &&
    /^gemini-[a-z0-9.-]+$/.test(env?.GEMINI_WEB_MODEL || ""))));
  var reviewModelConfigured = /^gemini-[a-z0-9.-]+$/.test(env?.GEMINI_REVIEW_MODEL || env?.GEMINI_WEB_MODEL || "");

  return jsonResponse({
    status: "ok",
    version: "v2.1",
    timestamp: new Date().toISOString(),
    features: {
      kv: hasKv,
      aiRateLimiter: !!env?.AI_RATE_LIMITER,
      proxyRateLimiter: !!env?.PROXY_RATE_LIMITER,
      newsBackend: !!env?.NEWS_BACKEND,
      webSearch: webConfigured,
      freeResearch: freeResearch && webConfigured,
      freeClassification: freeResearch && webConfigured && env?.FREE_AI_ENABLED === "true" && typeof env?.FREE_AI?.run === "function",
      researchReview: !freeResearch && webConfigured && reviewModelConfigured && env?.AI_REVIEW_ENABLED === "true",
      researchSpecialists: !freeResearch && webConfigured && reviewModelConfigured && env?.AI_SPECIALISTS_ENABLED === "true",
      proxyHostAllowlist: !!env?.PROXY_ALLOWED_HOSTS?.trim(),
      aiBackend: hasBackend,
      originWhitelist: ALLOWED_ORIGINS.length
    }
  }, 200, buildCorsHeaders(request.headers.get("Origin")));
}

async function handleNews(request, env) {
  const origin = request.headers.get("Origin");
  const corsHeaders = buildCorsHeaders(origin);
  if (!isOriginAllowed(origin, request.headers.get("Referer"))) {
    return jsonResponse({ error: "Origin niet toegestaan" }, 403, corsHeaders);
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405, { ...corsHeaders, Allow: "GET, OPTIONS" });
  }
  if (env?.NEWS_BACKEND) {
    try {
      const response = await env.NEWS_BACKEND.fetch("https://wardesk-news.internal/v1/feed", {
        signal: resourceSignal(request, 3000), redirect: "error"
      });
      if (response.ok && response.headers.get("Content-Type")?.includes("application/json")) {
        return new Response(response.body, {
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=30",
            "X-Content-Type-Options": "nosniff"
          }
        });
      }
      await response.body?.cancel();
      console.warn(JSON.stringify({ event: "news_backend_response_error", status: response.status }));
    } catch (error) {
      console.warn(JSON.stringify({ event: "news_backend_request_error", type: error.name }));
    }
  }
  return jsonResponse({ error: "Nieuwsbackend tijdelijk niet beschikbaar" }, 503, corsHeaders);
}

/* ============================================================
   Main handler
   ============================================================ */
export default {
  async fetch(request, env, ctx) {
    var url = new URL(request.url);
    var path = url.pathname;

    /* Preflight voor alle routes */
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request.headers.get("Origin"))
      });
    }

    if (path === "/ai") {
      return handleAi(request, env);
    }

    if (path === "/x") {
      return handleX(request, env);
    }

    if (path === "/health") {
      return handleHealth(request, env);
    }

    if (path === "/news") {
      return handleNews(request, env);
    }

    if (path === "/" || path === "") {
      if (url.searchParams.has("url")) {
        return handleProxy(request, env);
      }
      return jsonResponse({
        name: "WAR DESK Worker",
        version: "v2.1",
        routes: ["/ai", "/x", "/health", "/news", "/?url=..."]
      }, 200, buildCorsHeaders(request.headers.get("Origin")));
    }

    return jsonResponse({ error: "Route niet gevonden: " + path }, 404);
  }
};
