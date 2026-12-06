(function () {
  "use strict";

  const MAX_SOURCE_AGE = 2 * 60 * 60 * 1000;
  const SUCCESS_TTL = 30000;
  const FAILURE_TTL = 120000;

  function createSource(url, fetchText, clock = Date.now) {
    let snapshot = null;
    let refreshAt = 0;
    let pending;
    return function load() {
      if (pending) return pending;
      if (!url || clock() < refreshAt) return Promise.resolve(snapshot);
      pending = Promise.resolve().then(async () => {
        try {
          const response = JSON.parse(await fetchText(url, 3000));
          if (!Array.isArray(response?.sources) || !response.sources.length) {
            throw new Error("Ongeldige nieuwsrespons");
          }
          snapshot = response.sources;
          refreshAt = clock() + SUCCESS_TTL;
        } catch {
          snapshot = null;
          refreshAt = clock() + FAILURE_TTL;
        } finally {
          pending = undefined;
        }
        return snapshot;
      });
      return pending;
    };
  }

  function planFeeds(snapshot, feeds, network, now = Date.now()) {
    const key = (name, language, category) => JSON.stringify([name, language, category]);
    const registered = new Map(feeds.map(feed => [key(feed.n, feed.lang, feed.cat), feed]));
    const covered = new Set();
    const articles = [];
    const previousArticles = [];

    for (const source of snapshot || []) {
      const feed = registered.get(key(source?.name, source?.language, source?.category));
      if (!feed || !Array.isArray(source.articles)) continue;
      const successful = source.last_success_at;
      const healthy = Number.isSafeInteger(successful) && successful > 0 &&
        successful <= now + 5 * 60000 && now - successful <= MAX_SOURCE_AGE &&
        ["ok", "not_modified"].includes(source.last_result);
      const entries = [];
      for (const row of source.articles.slice(0, 6)) {
        const link = network.articleUrl(row?.url);
        const title = typeof row?.title === "string" ? row.title.trim().slice(0, 400) : "";
        if (!link || !title) continue;
        const time = row.published_at;
        const date = Number.isSafeInteger(time) && time > 0 && time <= now + 5 * 60000
          ? new Date(time).toISOString()
          : "";
        const image = network.articleUrl(row.image_url);
        const publisher = typeof row.publisher === "string" && row.publisher.trim()
          ? row.publisher.trim().slice(0, 100)
          : feed.n;
        entries.push({
          title, link, date, publisher,
          desc: typeof row.summary === "string" ? row.summary.slice(0, 300) : "",
          img: image.startsWith("https:") ? image : "",
          source: feed.n, sources: [feed.n], cat: feed.cat, lang: feed.lang,
          evidence: [{ publisher, feed: feed.n, link, date }]
        });
      }
      if (healthy && entries.length === source.articles.length) {
        covered.add(feed);
        articles.push(...entries);
      } else {
        previousArticles.push(...entries);
      }
    }

    return { articles, previousArticles, covered, fallback: feeds.filter(feed => !covered.has(feed)) };
  }

  const api = { createSource, planFeeds };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDNewsCentral = api;
})();
