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

  const DEVICE_ENDPOINT = "https://wardesk-apex-preview.hassanbadri814.workers.dev/ai";
  async function deviceIdentity(storage, signal) {
    const token = await withAbort(storage?.read(), signal);
    if (!/^apex-device-v1:[a-f0-9]{64}$/.test(token || "")) {
      throw Error("Beveiligde APEX-apparaatsleutel niet beschikbaar.");
    }
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const fingerprint = Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,"0")).join("");
    return {token,fingerprint};
  }
  async function deviceFingerprint(storage, signal) {
    return (await deviceIdentity(storage,signal)).fingerprint;
  }
  async function checkDeviceApproval(storage, signal, transport=fetch) {
    const {token}=await deviceIdentity(storage,signal);
    if(signal?.aborted)throw signal.reason;
    const response=await transport(new URL("/device-status",DEVICE_ENDPOINT).href,{
      method:"POST",headers:{"X-Auth-Token":token},signal,credentials:"omit",redirect:"error",cache:"no-store"
    });
    if(![200,401,503].includes(response.status))return "unknown";
    const data=await response.json();
    if(response.status===200&&data.approved===true&&data.code==="DEVICE_APPROVED")return "approved";
    if(response.status===401&&data.approved===false&&data.code==="DEVICE_APPROVAL_REQUIRED")return "pending";
    if(response.status===503&&data.code==="PREVIEW_DISABLED")return "disabled";
    return "unknown";
  }
  function createDeviceRequest(storage, transport=fetch) {
    return async function request(payload, signal) {
      const {token}=await deviceIdentity(storage,signal);
      if (signal?.aborted) throw signal.reason;
      if(typeof payload?.message!=="string"||!payload.message.trim())throw Error("Geen onderzoeksvraag.");
      return transport(DEVICE_ENDPOINT,{
        method:"POST",headers:{"Content-Type":"application/json","X-Auth-Token":token},
        body:JSON.stringify({message:payload.message.slice(0,4000),webSearch:true,stream:false}),
        signal,credentials:"omit",redirect:"error",cache:"no-store"
      });
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { createAiRequest, withAbort, createDeviceRequest, deviceFingerprint, checkDeviceApproval };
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
    window.WDAIAccess = { createAiRequest, withAbort, storage, createDeviceRequest, deviceFingerprint, checkDeviceApproval };
  }
})();
