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
    if (typeof value !== "string" || !value.trim()) return null;
    const input = value.trim();
    // Reject calendar rollover and ambiguous local timestamps. RSS dates
    // with an explicit zone remain supported alongside ISO dates.
    const isoDay = input.match(/^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/);
    if (isoDay) {
      const day = Date.parse(isoDay[1] + "T00:00:00Z");
      if (!Number.isFinite(day) || new Date(day).toISOString().slice(0,10) !== isoDay[1]) return null;
      if (input.length > 10 && !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input)) return null;
    } else if (!/(?:GMT|UTC|[+-]\d{4})$/i.test(input)) {
      return null;
    }
    const time = Date.parse(input);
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

  // Primary topic derives from the article text, not the country or feed name.
  const topicRules = [
    ["humanitarian","Humanitair & hulp",/humanitair|humanitarian|humanitaire|humanitario|vluchteling|refugee|réfugié|refugiado|famine|hongersnood|inanición|لاجئ|لاجئون|مجاعة|مساعدات إنسانية|إغاثة/u],
    ["diplomacy","Diplomatie & internationaal recht",/diplomati|diplomac|ceasefire|staakt het vuren|staakt-het-vuren|cessez-le-feu|alto el fuego|vredesgesprek|peace talks|negociaciones de paz|وقف إطلاق النار|مفاوضات|هدنة|دبلوماسي|internationaal recht|international law/u],
    ["economy","Economie & energie",/economie|economisch|economy|economic|économie|economía|inflati|inflación|central bank|centrale bank|banque centrale|banco central|olieprijs|oil price|energieprijs|sancti|sanction|sancion|اقتصاد|تضخم|أسعار النفط|عقوبات/u],
    ["politics","Politiek & bestuur",/verkiezing|election|élection|elección|parlement|parliament|parlamento|kabinet|coaliti|coalición|regeringsvorming|انتخابات|برلمان|حكومة|politiek|politics|política/u],
    ["conflict","Oorlog & conflict",/oorlog|guerre|guerra|\bwar\b|conflict|bombardement|bombardeo|gewapend|armed conflict|حرب|اشتباكات|قصف|نزاع/u],
    ["justice","Rechtspraak & veiligheid",/rechtbank|rechtspraak|court ruling|tribunal|sentencia|arrestatie|arrested|politie|police|policía|محكمة|شرطة|اعتقال/u],
    ["health","Gezondheid",/gezondheid|health|santé|salud|ziekenhuis|hospital|vaccin|مرض|مستشفى|صحة/u],
    ["science","Technologie & wetenschap",/technolog|wetenschap|science|ciencia|onderzoekers|researchers|intelligence artificielle|artificial intelligence|kunstmatige intelligentie|ذكاء اصطناعي|تكنولوجيا|علماء/u],
    ["climate","Klimaat & natuur",/klimaat|climate|climat|cambio climático|overstroming|flood|inondation|inundación|bosbrand|wildfire|مناخ|فيضانات|حرائق الغابات/u],
    ["sport","Sport",/voetbal|football|soccer|fútbol|basketbal|champions league|tennis|olympi|كرة القدم|رياضة|بطولة/u],
    ["culture","Cultuur & samenleving",/museum|musée|museo|filmfestival|culture|cultuur|cultura|tentoonstelling|exhibition|معرض|متحف|ثقافة/u]
  ];
  function classifyTopic(article){
    const title=String(article?.title||"").normalize("NFKC").toLowerCase();
    const desc=String(article?.desc||"").normalize("NFKC").toLowerCase();
    const ranked=topicRules.map(([id,label,pattern])=>({id,label,score:(pattern.test(title)?4:0)+(pattern.test(desc)?1:0)})).filter(x=>x.score).sort((a,b)=>b.score-a.score);
    // Ambiguous headlines are not forced into a single category.
    const top=ranked[0];
    if(!top||top.score<4||ranked[1]?.score===top.score)return {id:"other",label:"Overig · nog niet eenduidig",related:ranked.map(x=>x.label)};
    return {id:top.id,label:top.label,related:ranked.slice(1).map(x=>x.label)};
  }
  function publicationTime(article, now=Date.now()){
    const time=dateValue(article?.date);
    return time!==null&&time<=now?time:null;
  }
  // Parse each publication date once per sort, rather than twice per comparison.
  function sortNewest(items,now=Date.now()){
    return items.map(article=>({article,time:publicationTime(article,now)??-Infinity,link:String(article.link||"")}))
      .sort((a,b)=>b.time-a.time||a.link.localeCompare(b.link)).map(row=>row.article);
  }
  function groupTopics(items,now=Date.now()){
    const groups=new Map();
    for(const article of items){
      const topic=classifyTopic(article);
      if(!groups.has(topic.id))groups.set(topic.id,{id:topic.id,label:topic.label,items:[]});
      groups.get(topic.id).items.push(article);
    }
    for(const group of groups.values())group.items=sortNewest(group.items,now);
    return [...groups.values()].map(group=>({group,time:publicationTime(group.items[0],now)??-Infinity}))
      .sort((a,b)=>(a.group.id==="other")-(b.group.id==="other")||b.time-a.time||a.group.id.localeCompare(b.group.id)).map(row=>row.group);
  }
  // Publication metadata audit only: a domain or link count cannot establish truth.
  function auditPublication(article, now = Date.now()) {
    const direct = article ? [{ publisher: article.publisher || article.source, link: article.link, date: article.date }] : [];
    const refs = mergeReferences(references(article || {}), direct);
    const hosts = new Set();
    let dated = 0;
    for (const ref of refs) {
      hosts.add(new URL(ref.link).hostname.toLowerCase().replace(/^www\./, ""));
      if (publicationTime(ref, now) !== null) dated++;
    }
    const published = publicationTime(article, now);
    const gaps = [];
    if (!refs.length) gaps.push("Geen herleidbare bronverwijzing");
    if (published === null) gaps.push("Publicatiedatum ontbreekt of is ongeldig");
    if (refs.length > dated) gaps.push("Niet alle bronverwijzingen hebben een geldige publicatiedatum");
    if (refs.length > 1 && hosts.size === 1) gaps.push("Bronlinks verwijzen naar hetzelfde domein");
    gaps.push("Inhoud en brononafhankelijkheid niet onafhankelijk vastgesteld");
    return { linkCount: refs.length, domainCount: hosts.size, datedCount: dated,
      publicationDate: published === null ? null : new Date(published).toISOString(),
      status: refs.length ? "Bronmetadata beschikbaar" : "Bronmetadata onvolledig", gaps,
      references: refs.map(ref => ({ publisher: ref.publisher, link: ref.link,
        host: new URL(ref.link).hostname,
        publishedAt: publicationTime(ref, now) === null ? null : new Date(publicationTime(ref, now)).toISOString() })) };
  }

  const api = { articleKey, mergeArticles, mergeReferences, classifyTopic, publicationTime, sortNewest, groupTopics, auditPublication };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDNewsProvenance = api;
})();
