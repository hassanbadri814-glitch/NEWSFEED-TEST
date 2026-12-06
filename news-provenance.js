(function () {
  "use strict";

  const MAX_REFERENCES = 12;
  const TITLE_WINDOW = 36 * 3600000;
  const tracking = /^(utm_.+|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;

  function articleKey(value) {
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) {
        if (tracking.test(key)) url.searchParams.delete(key);
      }
      return url.href;
    } catch {
      return "";
    }
  }

  function dateValue(value) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? time : null;
  }

  function references(article) {
    if (Array.isArray(article.evidence) && article.evidence.length) return article.evidence;
    return [{ publisher: article.publisher || article.source, feed: article.source,
      link: article.link, date: article.date }];
  }

  function mergeReferences(...groups) {
    const output = new Map();
    for (const item of groups.flat()) {
      if (!item || typeof item.publisher !== "string" || !item.publisher.trim()) continue;
      const key = articleKey(item.link);
      if (!key) continue;
      const date = dateValue(item.date);
      const existing = output.get(key);
      if (existing) {
        // A later reference may supply a missing date, but cannot rewrite known provenance.
        if (!existing.date && date !== null) existing.date = new Date(date).toISOString();
        continue;
      }
      if (output.size >= MAX_REFERENCES) continue;
      output.set(key, {
        publisher: item.publisher.trim().slice(0, 100),
        feed: String(item.feed || item.publisher).trim().slice(0, 100),
        link: key,
        date: date === null ? "" : new Date(date).toISOString()
      });
    }
    return [...output.values()];
  }

  function headlineKey(value) {
    const normalized = String(value || "").normalize("NFKC").toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
    return normalized.length >= 32 && normalized.split(" ").length >= 5 ? normalized : "";
  }

  function mergeArticles(items) {
    const byLink = new Map();
    const byTitle = new Map();
    const groups = [];

    for (const item of items) {
      const key = articleKey(item.link);
      if (!key) continue;
      const title = headlineKey(item.title);
      const time = dateValue(item.date);
      let group = byLink.get(key);
      if (!group && title && time !== null) {
        group = byTitle.get(title)?.find(entry => Math.abs(entry.time - time) <= TITLE_WINDOW);
      }
      const sources = [item.source, ...(Array.isArray(item.sources) ? item.sources : [])].filter(Boolean);
      if (!group) {
        group = { time, article: { ...item, sources: [...new Set(sources)],
          tags: [...(Array.isArray(item.tags) ? item.tags : [])], evidence: mergeReferences(references(item)) } };
        groups.push(group);
        if (title && time !== null) {
          if (!byTitle.has(title)) byTitle.set(title, []);
          byTitle.get(title).push(group);
        }
      } else {
        const article = group.article;
        article.sources = [...new Set([...article.sources, ...sources])];
        article.tags = [...new Set([...article.tags, ...(Array.isArray(item.tags) ? item.tags : [])])];
        article.evidence = mergeReferences(article.evidence, references(item));
      }
      byLink.set(key, group);
    }
    return groups.map(group => group.article);
  }

  const api = { articleKey, mergeArticles, mergeReferences };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDNewsProvenance = api;
})();
