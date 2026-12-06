/* ============================================================
   WAR DESK — wd-proxy.js v1.1
   - v1.1: publieke proxies verwijderd (security + reliability)
           Alleen eigen Cloudflare Workers
   ============================================================ */

(function(){
  "use strict";

  var VERSION = "v1.3";

  var PROXIES = [
    { url: "https://newsfeed2.hassanbadri814.workers.dev/?url=", name: "worker1" },
    { url: "https://nieuwsproxy.hassanbadri814.workers.dev/?url=", name: "worker2" }
  ];

  var DEFAULT_TIMEOUT = 25000;
  var PROXY_TIMEOUT = 50000;

  function logProxy(name, ok, err){
    try {
      if (ok) wdLog.info("[WD-Proxy] " + name + " OK");
      else wdLog.warn("[WD-Proxy] " + name + " faalde: " + (err && err.message ? err.message : "?"));
    } catch(e){}
  }

  // Keep the timeout active until the response body has been consumed.
  async function fetchWithTimeout(url, timeoutMs, options){
    var ctrl = new AbortController();
    var external = options && options.signal;
    function cancel(){ ctrl.abort(); }
    if (external && external.aborted) cancel();
    else if (external) external.addEventListener("abort", cancel, { once: true });
    var timer = setTimeout(cancel, timeoutMs);
    try {
      if (ctrl.signal.aborted) throw new DOMException("Afgebroken", "AbortError");
      var res = await fetch(url, Object.assign({}, options || {}, { signal: ctrl.signal }));
      if (ctrl.signal.aborted) throw new DOMException("Afgebroken", "AbortError");
      if (!res.ok) {
        if (res.body) await res.body.cancel().catch(function(){});
        throw new Error("HTTP " + res.status);
      }
      var text = await res.text();
      if (ctrl.signal.aborted) throw new DOMException("Afgebroken", "AbortError");
      return text;
    } finally {
      clearTimeout(timer);
      if (external) external.removeEventListener("abort", cancel);
    }
  }

  function fetchText(url, options){
    if (!url) return Promise.reject(new Error("Geen URL"));

    var idx = 0;
    function tryNext(){
      if (options && options.signal && options.signal.aborted) return Promise.reject(new DOMException("Afgebroken", "AbortError"));
      if (idx >= PROXIES.length){
        return Promise.reject(new Error("Alle proxies faalden"));
      }
      var proxy = PROXIES[idx++];
      var full = proxy.url + encodeURIComponent(url);

      return fetchWithTimeout(full, PROXY_TIMEOUT, options)
        .then(function(text){
          logProxy(proxy.name, true);
          return text;
        })
        .catch(function(e){
          if (options && options.signal && options.signal.aborted) throw e;
          logProxy(proxy.name, false, e);
          return tryNext();
        });
    }
    return tryNext();
  }

  function fetchJSON(url, options){
    return fetchText(url, options).then(function(text){
      var trimmed = String(text).replace(/^\uFEFF/, "").replace(/^\s+/, "");
      if (trimmed.charAt(0) !== "{" && trimmed.charAt(0) !== "["){
        throw new Error("Geen JSON response");
      }
      try { return JSON.parse(text); }
      catch(e){ throw new Error("JSON parse fout: " + e.message); }
    });
  }

  function fetchRaw(url, timeoutMs, options){
    return fetchWithTimeout(url, timeoutMs || DEFAULT_TIMEOUT, options);
  }

  function fetchRawJSON(url, timeoutMs, options){
    return fetchRaw(url, timeoutMs, options).then(function(text){
      return JSON.parse(text);
    });
  }

  function setProxies(list){
    if (Array.isArray(list) && list.length) PROXIES = list;
  }

  function getProxies(){
    return PROXIES.slice();
  }

  window.WDProxy = {
    version: VERSION,
    fetchText: fetchText,
    fetchJSON: fetchJSON,
    fetchRaw: fetchRaw,
    fetchRawJSON: fetchRawJSON,
    setProxies: setProxies,
    getProxies: getProxies
  };

  try { wdLog.info("[WD-Proxy] " + VERSION + " geladen — " + PROXIES.length + " eigen workers"); } catch(e){}

})();