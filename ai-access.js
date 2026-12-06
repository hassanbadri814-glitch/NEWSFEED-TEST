(function () {
  "use strict";

  function withAbort(task, signal) {
    if (!signal) return Promise.resolve(task);
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason || new DOMException("Gestopt", "AbortError"));
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
      Promise.resolve(task).then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  function createAiRequest(endpoint, ask, transport = fetch, storage) {
    let accessCode = "";
    let restored = false;
    let pendingSave = false;
    return async function request(payload, signal) {
      if (!restored) {
        accessCode = await withAbort(storage?.read(), signal) || "";
        restored = true;
      }
      function send() {
        const headers = {
          "Content-Type": "application/json",
          Accept: "text/event-stream, application/x-ndjson"
        };
        if (accessCode) headers["X-Auth-Token"] = accessCode;
        return transport(endpoint, {
          method: "POST",
          body: JSON.stringify(payload),
          headers,
          signal,
          credentials: "omit",
          redirect: "error"
        });
      }

      function rememberAccepted(response) {
        if (response.ok && pendingSave) {
          storage?.save(accessCode);
          pendingSave = false;
        }
      }

      const first = await send();
      if (first.status !== 401) {
        rememberAccepted(first);
        return first;
      }
      const rejected = Boolean(accessCode);
      accessCode = "";
      pendingSave = false;
      storage?.clear();
      const code = await withAbort(ask(signal, { rejected }), signal);
      if (signal?.aborted) throw signal.reason || new DOMException("Gestopt", "AbortError");
      if (!code) return first;
      await first.body?.cancel().catch(() => {});
      accessCode = code;
      pendingSave = true;
      const retry = await send();
      if (retry.status === 401) {
        accessCode = "";
        pendingSave = false;
        storage?.clear();
      } else {
        rememberAccepted(retry);
      }
      return retry;
    };
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { createAiRequest, withAbort };
  else {
    let storage;
    if (navigator.userAgent.includes(" WAR-DESK-Android/")) {
      let port;
      const ready = new Promise(resolve => {
        function connect(event) {
          if (event.data !== "wardesk-ai-storage" || !event.ports?.length) return;
          window.removeEventListener("message", connect);
          port = event.ports[0];
          port.onmessage = message => resolve(typeof message.data === "string" ? message.data : "");
          port.postMessage("read");
        }
        window.addEventListener("message", connect);
      });
      storage = {
        read() {
          return new Promise(resolve => {
            const timeout = setTimeout(() => resolve(""), 1500);
            ready.then(code => { clearTimeout(timeout); resolve(code); });
          });
        },
        save(code) { ready.then(() => port.postMessage("save:" + code)); },
        clear() { ready.then(() => port.postMessage("clear")); }
      };
    }
    window.WDAIAccess = { createAiRequest, withAbort, storage };
  }
})();
