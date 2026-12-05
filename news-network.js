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

  async function runFeedQueue(feeds, run, { limit = 5, perHost = 2, shouldContinue = () => true } = {}) {
    const queue = feeds.map(feed => {
      let host;
      try { host = new URL(feed.url).hostname; } catch { host = ""; }
      return { feed, host };
    });
    const running = new Set();
    const counts = new Map();
    const max = Math.max(1, Math.floor(limit) || 1);
    const maxHost = Math.max(1, Math.floor(perHost) || 1);

    function start(item) {
      counts.set(item.host, (counts.get(item.host) || 0) + 1);
      const task = Promise.resolve().then(() => run(item.feed));
      running.add(task);
      function cleanup() {
        running.delete(task);
        counts.set(item.host, counts.get(item.host) - 1);
      }
      task.then(cleanup, cleanup);
    }

    try {
      while (queue.length && shouldContinue()) {
        const index = running.size < max
          ? queue.findIndex(({ host }) => (counts.get(host) || 0) < maxHost)
          : -1;
        if (index >= 0) start(queue.splice(index, 1)[0]);
        else await Promise.race(running);
      }
    } finally {
      await Promise.all(running);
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

  const api = { singleFlight, articleUrl, runFeedQueue, fetchFeedText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDNewsNetwork = api;
})();
