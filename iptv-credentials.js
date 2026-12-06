(function () {
  "use strict";

  function createCredentialStore(ready, timeoutMs = 1800) {
    let tail = Promise.resolve();
    let disconnected = false;

    function send(command) {
      const request = tail.then(async () => {
        if (disconnected) return "";
        let connectTimer;
        const port = await Promise.race([ready, new Promise(resolve => {
          connectTimer = setTimeout(() => resolve(null), timeoutMs);
        })]).finally(() => clearTimeout(connectTimer));
        if (!port) return "";

        return new Promise(resolve => {
          const timer = setTimeout(() => {
            disconnected = true;
            port.close();
            resolve("");
          }, timeoutMs);
          port.onmessage = event => {
            clearTimeout(timer);
            port.onmessage = null;
            resolve(typeof event.data === "string" ? event.data : "");
          };
          try {
            port.postMessage(command);
          } catch {
            clearTimeout(timer);
            disconnected = true;
            resolve("");
          }
        });
      });
      tail = request.catch(() => "");
      return tail;
    }

    return {
      async read() {
        try {
          const { server, user, pass } = JSON.parse(await send("read"));
          return [server, user, pass].every(value => typeof value === "string") ? { server, user, pass } : null;
        } catch {
          return null;
        }
      },
      async save(credential) { return await send("save:" + JSON.stringify(credential)) === "ok"; },
      async clear() { return await send("clear") === "ok"; }
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createCredentialStore };
  } else if (navigator.userAgent.includes(" WAR-DESK-Android/")) {
    const ready = new Promise(resolve => {
      function connect(event) {
        if (event.data !== "wardesk-iptv-storage" || !event.ports?.length) return;
        window.removeEventListener("message", connect);
        resolve(event.ports[0]);
      }
      window.addEventListener("message", connect);
    });
    window.WDIptvCredentials = createCredentialStore(ready);
  }
})();
