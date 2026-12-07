(function () {
  "use strict";

  const day = 86400000;

  function platform(link) {
    const host = new URL(link).hostname.toLowerCase().replace(/^(www|mobile|m)\./, "");
    if (host === "t.me" || host === "telegram.me") return "Telegram";
    if (host === "x.com" || host === "twitter.com") return "X";
    if (host === "nitter.net") return "Nitter";
    if (host.endsWith(".workers.dev")) return "Feed";
    return "Website";
  }

  function selectArticles(items, provenance, now = Date.now(), options = {}) {
    const language = ["ar","nl","en","all"].includes(options.language) ? options.language : "ar";
    const sorted = items.filter(item => item && (language === "all" || item.lang === language) && item.title && item.link)
      .map(article => ({article, time: provenance.publicationTime(article, now)}))
      .filter(row => row.time !== null && row.time >= now - 7 * day)
      .sort((a,b) => b.time - a.time).map(row => row.article);
    const publishers = new Map();
    const articles = [];
    for (const article of provenance.mergeArticles(sorted)) {
      const link = provenance.articleKey(article.link);
      const publisher = String(article.publisher || article.source || "").trim();
      if (!link || !publisher) continue;
      const key = publisher.toLowerCase().replace(/(?:\s+(?:ar|tg|rss))+$/, "");
      const count = publishers.get(key) || 0;
      if (count >= 2) continue;
      publishers.set(key, count + 1);
      articles.push({ ...article, link, publisher, platform: platform(link) });
      if (articles.length === 5) break;
    }
    return articles;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { platform, selectArticles };
    return;
  }

  const list = document.getElementById("mapSourceList");
  if (!list) return;
  const dateFormat = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  let items = [];
  let translationFrame;
  const languageSelect = document.getElementById("mapSourceLanguage");
  const sourceStatus = document.getElementById("mapSourceStatus");

  function render() {
    const expanded = new Set([...list.querySelectorAll("details[open][data-article]")].map(el=>el.dataset.article));
    list.replaceChildren();
    if (sourceStatus) sourceStatus.textContent = items.length + " artikelen · afgelopen 7 dagen · geen onafhankelijke verificatie";
    if (!items.length) {
      const empty = document.createElement("li");
      empty.className = "atlas-source-empty";
      empty.textContent = "Geen recente artikelen beschikbaar voor deze taal.";
      list.append(empty);
      return;
    }
    for (const article of items) {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = article.link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const meta = document.createElement("span");
      meta.className = "atlas-source-meta";
      meta.textContent = [article.publisher, article.platform, dateFormat.format(new Date(article.date))].join(" · ");
      const headline = document.createElement("strong");
      if (typeof article.lang === "string" && /^[a-z]{2}(?:-[a-zA-Z]{2})?$/.test(article.lang)) headline.lang = article.lang;
      headline.dir = "auto";
      headline.textContent = article.title;
      link.append(meta, headline);
      const translated = window.NewsAPI?.getTranslatedTitle(article);
      if (translated && translated !== article.title) {
        const subtitle = document.createElement("span");
        subtitle.lang = "nl";
        subtitle.className = "atlas-source-translation";
        subtitle.textContent = translated;
        link.append(subtitle);
      }
      row.append(link);
      const audit = window.WDNewsProvenance.auditPublication(article);
      const details = document.createElement("details");
      details.className = "atlas-publication-audit";
      details.dataset.article = article.link;
      details.open = expanded.has(article.link);
      const summary = document.createElement("summary");
      summary.textContent = "SI · " + audit.status;
      const stats = document.createElement("p");
      stats.textContent = audit.linkCount + " bronlinks · " + audit.domainCount + " domeinen · " +
        audit.datedCount + " gedateerde verwijzingen";
      details.append(summary, stats);
      for (const gap of audit.gaps) {
        const note = document.createElement("p");
        note.textContent = gap;
        details.append(note);
      }
      if (audit.references.length) {
        const heading = document.createElement("strong");
        heading.textContent = "Oorspronkelijke verwijzingen";
        const refs = document.createElement("ol");
        refs.className = "atlas-audit-references";
        for (const ref of audit.references) {
          const entry = document.createElement("li");
          const original = document.createElement("a");
          original.href = ref.link;
          original.target = "_blank";
          original.rel = "noopener noreferrer";
          original.textContent = ref.publisher + " · " + ref.host;
          const timestamp = document.createElement("span");
          timestamp.textContent = ref.publishedAt ? dateFormat.format(new Date(ref.publishedAt)) : "Publicatiedatum onbekend";
          entry.append(original, timestamp);
          refs.append(entry);
        }
        details.append(heading, refs);
      }
      row.append(details);
      list.append(row);
    }
  }

  function update() {
    if (!window.WDNewsProvenance) return;
    items = selectArticles(window.State?.items || [], window.WDNewsProvenance, Date.now(), {language: languageSelect?.value});
    render();
    window.NewsAPI?.ensureTranslations(items);
  }

  languageSelect?.addEventListener("change", update);
  window.WarDesk?.events?.on("news:loaded", () => { if (!document.getElementById("viewMap")?.hidden) update(); });
  for (const event of ["translation:added", "translation:toggle"]) {
    window.WarDesk?.events?.on(event, () => {
      if (document.getElementById("viewMap")?.hidden || translationFrame) return;
      translationFrame = requestAnimationFrame(() => { translationFrame = undefined; render(); });
    });
  }
  window.WarDesk?.events?.on("map:ready", update);
  document.getElementById("tabMap")?.addEventListener("click", () => requestAnimationFrame(update));
})();
