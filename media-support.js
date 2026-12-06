(function () {
  "use strict";

  function channelMetadata(channel) {
    if (channel?.id == null || !/^\d+$/.test(String(channel.id))) return null;
    return {
      id: String(channel.id),
      name: String(channel.name || "Kanaal " + channel.id),
      logo: /^https:\/\//i.test(channel.logo || "") ? String(channel.logo) : "",
      group: String(channel.group || "Overig")
    };
  }

  function providerUrl(server) {
    try {
      const url = new URL(server);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
          url.search || url.hash) return null;
      return url;
    } catch {
      return null;
    }
  }

  function streamUrl(server, user, password, channel) {
    const provider = providerUrl(server);
    if (!provider || !user || !password || !channelMetadata(channel)) return "";
    const base = provider.href.replace(/\/$/, "");
    return base + "/live/" + encodeURIComponent(user) + "/" + encodeURIComponent(password) +
      "/" + channel.id + ".m3u8";
  }

  function catalogPath(category, search, skip) {
    const [type, id, extra] = category.split("/");
    const filters = search ? ["search=" + encodeURIComponent(search)] : extra ? [extra] : [];
    if (skip > 0) filters.push("skip=" + skip);
    return "/catalog/" + type + "/" + id + (filters.length ? "/" + filters.join("&") : "") + ".json";
  }

  async function readJson(response, maxBytes) {
    const tooLarge = () => Object.assign(new Error("Het antwoord van de aanbieder is te groot."), { code: "response_too_large" });
    if (Number(response.headers.get("Content-Length")) > maxBytes) {
      await response.body?.cancel();
      throw tooLarge();
    }
    if (!response.body) throw new Error("De aanbieder stuurde geen gegevens.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let body = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return JSON.parse(body + decoder.decode());
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel();
          throw tooLarge();
        }
        body += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }

  const api = { channelMetadata, providerUrl, streamUrl, catalogPath, readJson };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDMedia = api;
})();
