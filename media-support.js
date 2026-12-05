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

  const api = { channelMetadata, providerUrl, streamUrl, catalogPath };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDMedia = api;
})();
