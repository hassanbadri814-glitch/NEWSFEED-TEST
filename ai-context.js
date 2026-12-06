(function () {
  "use strict";

  const day = 86400000;
  const stop = new Set("wat wie waar wanneer welke waarom hoe weet vertel zegt nieuws artikel artikelen bericht berichten is was zijn werd over voor naar van met die dat een het dit deze hier daar ook nog nu vandaag gisteren laatste recente belangrijkste geef mij kun kan je jij als niet wel meer daarvan daarbij daarover".split(" "));
  const overview = /\b(dagoverzicht|nieuwsoverzicht|nieuws van vandaag|belangrijkste nieuws|laatste nieuws)\b/i;
  const followUp = /\b(daarover|daarvan|daarbij|die ontwikkeling|dat onderwerp|vertel meer)\b/i;

  function words(text) {
    return (String(text || "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) || [])
      .filter(word => word.length >= 3 && !stop.has(word));
  }

  // Previous user question only; never inject past model answers or archived reports.
  function previousQuestion(history){
    if(!Array.isArray(history))return "";
    for(const entry of history.slice(-80).reverse()){
      if(entry?.role!=="user")continue;
      const text=typeof entry.originalQuestion==="string"?entry.originalQuestion:entry.text;
      if(typeof text==="string"&&text.trim())return text.trim().slice(0,4000);
    }
    return "";
  }

  function composeResearchQuestion(question, previous){
    const current=typeof question==="string"?question.trim().slice(0,4000):"";
    const context=typeof previous==="string"?previous.trim():"";
    if(!current||!context)return {message:current,usedContext:false};
    const prefix="Vorige gebruikersvraag (alleen als onderwerpcontext, geen bewijs):\n";
    const separator="\n\nNieuwe onderzoeksvraag:\n";
    const available=4000-prefix.length-separator.length-current.length;
    // Do not truncate either question or attach partial context.
    if(available<context.length)return {message:current,usedContext:false};
    return {message:prefix+context+separator+current,usedContext:true};
  }

  function urlKey(value) {
    try {
      const url = new URL(value);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return "";
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) {
        if (/^(utm_.+|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i.test(key)) url.searchParams.delete(key);
      }
      return url.href;
    } catch {
      return "";
    }
  }

  // Preserve provenance without claiming that multiple links are independent confirmations.
  function evidenceFor(article, now) {
    const evidence = [];
    const seen = new Set();
    const records = [{ link: article.link, publisher: article.publisher || article.source,
      feed: article.source, date: article.date },
      ...(Array.isArray(article.evidence) ? article.evidence.slice(0, 12) : [])];
    for (const entry of records) {
      const link = urlKey(entry?.link);
      const publisher = String(entry?.publisher || "").trim().slice(0, 100);
      if (!link || !publisher || seen.has(link)) continue;
      const timestamp = Date.parse(entry.date);
      seen.add(link);
      evidence.push({ link, publisher, feed: String(entry.feed || publisher).slice(0, 100),
        date: Number.isFinite(timestamp) && timestamp <= now ? new Date(timestamp).toISOString() : "" });
      if (evidence.length === 4) break;
    }
    return evidence;
  }

  function selectArticles(items, question, { limit = 12, history = [], now = Date.now() } = {}) {
    const terms = new Set(words(question));
    if (followUp.test(question)) {
      const previous = history.slice().reverse().find(entry => entry.role === "user");
      for (const word of words(previous?.text)) terms.add(word);
    }
    const isOverview = overview.test(question);
    const isToday = /\bvandaag\b/i.test(question);
    const isYesterday = /\bgisteren\b/i.test(question);
    const beginning = new Date(now);
    beginning.setHours(0, 0, 0, 0);
    const previousBeginning = new Date(beginning);
    previousBeginning.setDate(previousBeginning.getDate() - 1);
    if (!isOverview && !terms.size) return [];

    const ranked = [];
    for (const article of items) {
      if (!article || typeof article.title !== "string" || !article.title.trim()) continue;
      const link = urlKey(article.link);
      if (!link) continue;
      const published = Date.parse(article.date);
      if (Number.isFinite(published) && published > now) continue;
      if (isToday && (!Number.isFinite(published) || published < beginning.getTime() || published > now)) continue;
      if (isYesterday && !isToday && (!Number.isFinite(published) || published < previousBeginning.getTime() || published >= beginning.getTime())) continue;
      if (isOverview && !isToday && !isYesterday && (!Number.isFinite(published) || published < now - day || published > now)) continue;

      const title = new Set(words(article.title));
      const description = new Set(words(article.desc));
      let relevance = 0;
      for (const term of terms) {
        if (title.has(term)) relevance += 5;
        else if (description.has(term)) relevance += 2;
      }
      if (!isOverview && relevance === 0) continue;
      const recency = Number.isFinite(published) && published <= now ? Math.max(0, 2 - (now - published) / day) : 0;
      ranked.push({ article, link, relevance: relevance + recency, titleKey: [...title].join(" ") });
    }

    const seenLinks = new Set();
    const seenTitles = new Set();
    const counts = new Map();
    const selected = [];
    ranked.sort((a, b) => b.relevance - a.relevance);
    for (const { article, link, titleKey } of ranked) {
      if (selected.length >= limit) break;
      const source = String(article.source || "").slice(0, 100);
      const publisher = String(article.publisher || source).slice(0, 100);
      const publisherKey = publisher.trim().toLowerCase();
      const count = counts.get(publisherKey) || 0;
      if (count >= 2 || seenLinks.has(link) || (titleKey && seenTitles.has(titleKey))) continue;
      counts.set(publisherKey, count + 1);
      seenLinks.add(link);
      seenTitles.add(titleKey);
      selected.push({
        title: article.title.slice(0, 240),
        desc: String(article.desc || "").slice(0, 400),
        source,
        publisher,
        cat: String(article.cat || "").slice(0, 60),
        date: Number.isFinite(Date.parse(article.date)) ? String(article.date).slice(0, 40) : "",
        link,
        evidence: evidenceFor(article, now)
      });
    }
    return selected;
  }

  function matchCitations(reported, selected) {
    const candidates = new Map();
    for (const article of selected) {
      const primary = urlKey(article.link);
      if (primary && !candidates.has(primary)) candidates.set(primary, article);
      for (const entry of Array.isArray(article.evidence) ? article.evidence.slice(0, 4) : []) {
        const link = urlKey(entry?.link);
        if (!link || !entry.publisher || candidates.has(link)) continue;
        candidates.set(link, { title: article.title, link, publisher: entry.publisher, date: entry.date });
      }
    }
    const citations = [];
    for (const reference of Array.isArray(reported) ? reported : []) {
      const key = urlKey(reference?.link || reference?.url);
      const article = candidates.get(key);
      if (!article) continue;
      candidates.delete(key);
      citations.push({ title: article.title, link: article.link, source: article.publisher || article.source, date: article.date });
    }
    return citations;
  }

  const api = { selectArticles, matchCitations, previousQuestion, composeResearchQuestion };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDAIContext = api;
})();
