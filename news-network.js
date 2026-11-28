(function () {
  "use strict";

  const MAX_FEED_BYTES = 2 * 1024 * 1024;

  function singleFlight(run) {
    let pending;
    return function (...args) {
      if (!pending) {
        pending = Promise.resolve().then(() => run.apply(this, args)).finally(() => { pending = undefined; });
      }
      return pending;
    };
  }

  function articleUrl(value, base) {
    if (typeof value !== "string" || !/^(?:https?:\/\/|\/)/i.test(value.trim())) return "";
    try {
      const url = new URL(value, base);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
      return url.href;
    } catch {
      return "";
    }
  }

  async function fetchFeedText(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal, credentials: "omit" });
      if (!response.ok) {
        throw Object.assign(new Error("HTTP " + response.status), { httpStatus: response.status });
      }
      if (!response.body) return "";
      if (Number(response.headers.get("Content-Length")) > MAX_FEED_BYTES) {
        await response.body.cancel();
        throw new Error("Nieuwsfeed is te groot");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0;
      let text = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) return text + decoder.decode();
          bytes += value.byteLength;
          if (bytes > MAX_FEED_BYTES) {
            await reader.cancel();
            throw new Error("Nieuwsfeed is te groot");
          }
          text += decoder.decode(value, { stream: true });
        }
      } finally {
        reader.releaseLock();
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const api = { singleFlight, articleUrl, fetchFeedText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDNewsNetwork = api;
})();
