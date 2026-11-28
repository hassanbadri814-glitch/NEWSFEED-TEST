(function () {
  "use strict";

  function createAiRequest(endpoint, ask, transport = fetch) {
    let accessCode = "";
    return async function request(payload, signal) {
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

      const first = await send();
      if (first.status !== 401) return first;
      accessCode = "";
      const code = await ask(signal);
      if (!code) return first;
      await first.body?.cancel().catch(() => {});
      accessCode = code;
      const retry = await send();
      if (retry.status === 401) accessCode = "";
      return retry;
    };
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { createAiRequest };
  else window.WDAIAccess = { createAiRequest };
})();
