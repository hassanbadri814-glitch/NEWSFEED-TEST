(function(){
  "use strict";
  const KEY = "wardesk_apex_library_v1";
  const MAX_RECORDS = 30;
  const MAX_BYTES = 1000000;
  const statuses = new Set(["review_findings","review_no_findings","review_incomplete"]);
  function links(input) {
    const out = [], seen = new Set();
    for (const item of Array.isArray(input) ? input.slice(0,8) : []) {
      try {
        const url = new URL(item.link);
        if (url.protocol !== "https:" || url.username || url.password || url.href.length > 2000 || seen.has(url.href)) continue;
        seen.add(url.href);
        out.push({link:url.href,title:String(item.title || url.hostname).slice(0,200)});
      } catch {}
    }
    return out;
  }
  function clean(record) {
    if (!record || typeof record.question !== "string" || !record.question.trim() || record.question.length > 4000 ||
      typeof record.answer !== "string" || !record.answer.trim() || record.answer.length > 12000 ||
      !Number.isSafeInteger(record.researchedAt) || record.researchedAt <= 0 ||
      typeof record.id !== "string" || !/^[a-z0-9-]{1,80}$/.test(record.id)) return null;
    const sources = links(record.sources);
    if (!sources.length) return null;
    const raw = record.review || {};
    const hasPassages=Array.isArray(raw.passages);
    const passages=[],seenPassages=new Set();
    if(hasPassages)for(const item of raw.passages.slice(0,32)){
      if(typeof item?.passage!=="string"||!item.passage.trim()||item.passage.length>1500||!record.answer.includes(item.passage))continue;
      const refs=links(item.sources).map(s=>sources.find(r=>r.link===s.link)).filter(Boolean);
      if(!refs.length)continue;
      const key=JSON.stringify([item.passage,refs.map(s=>s.link).sort()]);
      if(seenPassages.has(key))continue;
      seenPassages.add(key);
      passages.push({passage:item.passage,sources:refs});
    }
    const cleanFindings = input => (Array.isArray(input) ? input.slice(0,12) : [])
      .filter(x => x && typeof x.note === "string" && x.note.trim())
      .map(x => ({label:String(x.label || "").slice(0,100),note:x.note.slice(0,600),sources:links(x.sources).filter(s=>sources.some(r=>r.link===s.link))}));
    const findings = cleanFindings(raw.findings);
    const specialists = (Array.isArray(raw.specialists) ? raw.specialists.slice(0,2) : [])
      .filter(x=>x && typeof x.lens==="string" && x.lens.trim())
      .map(x=>{
        const items=cleanFindings(x.findings);
        let status=statuses.has(x.status)?x.status:"review_incomplete";
        if(status==="review_findings"&&!items.length)status="review_incomplete";
        return {lens:x.lens.slice(0,100),status,findings:items};
      });
    let status = statuses.has(raw.status) ? raw.status : "review_incomplete";
    if (status === "review_findings" && !findings.length) status = "review_incomplete";
    return {id:record.id,question:record.question,answer:record.answer,researchedAt:record.researchedAt,
      sources,review:{status,findings,specialists,attributedPassageCount:hasPassages?passages.length:(Number.isInteger(raw.attributedPassageCount)?Math.min(32,Math.max(0,raw.attributedPassageCount)):0),
        ...(hasPassages?{passages}:{})},
      independentlyVerified:false};
  }
  // Curated public-policy terminology, not embeddings or machine translation.
  const concepts = [
    ["sanctie","sancties","sanction","sanctions","sanktion","sanktionen","sanciones"],
    ["diplomatie","diplomacy","diplomatie","diplomacia"],
    ["verdrag","verdragen","treaty","treaties","vertrag","vertrage","traite","tratado","tratados"],
    ["vluchteling","vluchtelingen","refugee","refugees","fluchtling","fluchtlinge","refugie","refugies","refugiados"],
    ["economie","economy","wirtschaft","economia","economic","economisch","economische"],
    ["energie","energy","energia","energiepolitiek","energy policy"],
    ["geschiedenis","history","historique","geschichte","historia","historische","historical"],
    ["verkiezing","verkiezingen","election","elections","wahl","wahlen","elecciones"],
    ["mensenrechten","human rights","menschenrechte","droits humains","derechos humanos"],
    ["klimaat","climate","klima","climat","clima"],
    ["handel","trade","commerce","comercio"],
    ["inflatie","inflation","inflacion"],
    ["onderwijs","education","bildung","educacion"],
    ["volksgezondheid","public health","sante publique","salud publica"],
    ["internationaal recht","international law","volkerrecht","droit international","derecho internacional"],
    ["sociale zekerheid","social security","soziale sicherheit","securite sociale","seguridad social"],
    ["recht op onderwijs","right to education","recht auf bildung","droit a education","derecho a educacion"]
  ];
  const stop = new Set("de het een van voor over en in op te met naar wat hoe the a an of for and in on to with le la les des de et el los las y der die das und".split(" "));
  function normalize(value){
    return String(value || "").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu," ").trim();
  }
  function contains(hay,term){
    return (" "+hay+" ").includes(" "+term+" ");
  }
  function queryGroups(query){
    const words=normalize(String(query).slice(0,200)).split(" ").filter(Boolean);
    const groups=[],seen=new Set();
    for(let i=0;i<words.length&&groups.length<12;i++){
      let term=words[i],multi;
      for(let n=Math.min(3,words.length-i);n>=2;n--){
        const phrase=words.slice(i,i+n).join(" ");
        multi=concepts.find(group=>group.includes(phrase));
        if(multi){term=phrase;i+=n-1;break;}
      }
      if(!multi&&stop.has(term))continue;
      const alternatives=multi||concepts.find(group=>group.includes(term))||[term];
      const key=alternatives[0];
      if(seen.has(key))continue;
      seen.add(key);
      groups.push({term,alternatives:[...new Set(alternatives)]});
    }
    return groups;
  }
  function indexFields(records){
    return new Map(records.map(record=>[record.id,[normalize(record.question),normalize(record.answer),
      normalize(record.sources.map(s=>s.title).join(" "))]]));
  }
  function rankRecords(records,query,index=indexFields(records)){
    const groups=queryGroups(query);
    if(!groups.length)return records;
    const ranked=[];
    for(const record of records){
      const fields=index.get(record.id);
      let total=0,matched=0;
      for(const {term,alternatives} of groups){
        let best=0;
        for(const [i,field] of fields.entries()){
          const weight=[8,3,2][i];
          for(const candidate of alternatives){
            if(contains(field,candidate))best=Math.max(best,weight*(candidate===term?2:1));
          }
        }
        if(best){matched++;total+=best;}
      }
      if(matched===groups.length)ranked.push({record,total});
    }
    return ranked.sort((a,b)=>b.total-a.total||b.record.researchedAt-a.record.researchedAt).map(x=>x.record);
  }
  // Explicit, curated public-policy concept associations. Never a source of facts.
  const relatedConcepts = {
    sanctie:["handel","economie"], handel:["sanctie","economie"], economie:["handel","inflatie"],
    inflatie:["economie","energie"], energie:["klimaat","inflatie"], klimaat:["energie"],
    diplomatie:["verdrag","internationaal recht"], verdrag:["diplomatie","internationaal recht"],
    "internationaal recht":["verdrag","diplomatie","mensenrechten"],
    mensenrechten:["internationaal recht","vluchteling"], vluchteling:["mensenrechten"],
    onderwijs:["volksgezondheid"], volksgezondheid:["onderwijs"]
  };
  function relatedRecords(records,query,index=indexFields(records),exactRecords=rankRecords(records,query,index)){
    const groups=queryGroups(query);
    if(!groups.length)return [];
    const exact=new Set(exactRecords.map(r=>r.id));
    const requested=new Set();
    for(const group of groups){
      const concept=concepts.find(c=>c.includes(group.term));
      if(concept) for(const key of relatedConcepts[concept[0]]||[])requested.add(key);
    }
    if(!requested.size)return [];
    const ranked=[];
    for(const record of records){
      if(exact.has(record.id))continue;
      const [title,body]=index.get(record.id);
      const reasons=[];
      let score=0;
      for(const key of requested){
        const terms=concepts.find(c=>c[0]===key)||[key];
        const titleMatch=terms.some(t=>contains(title,t));
        const bodyMatch=terms.some(t=>contains(body,t));
        if(titleMatch||bodyMatch){reasons.push(key);score+=titleMatch?4:1;}
      }
      // Require a title match; incidental words in a long answer are insufficient.
      if(reasons.length&&score>=4&&reasons.some(key=>(concepts.find(c=>c[0]===key)||[key]).some(t=>contains(title,t))))
        ranked.push({record,reasons,score});
    }
    return ranked.sort((a,b)=>b.score-a.score||b.record.researchedAt-a.record.researchedAt).slice(0,5)
      .map(({record,reasons})=>({record,reasons}));
  }
  // Optional local partial matching. Curated synonyms and literal terms only.
  // Never treat a partial match as evidence, a neural score or an exact result.
  function partialRecords(records,query,index,excluded){
    const groups=queryGroups(query);
    if(groups.length<2)return [];
    const ranked=[];
    for(const record of records){
      if(excluded.has(record.id))continue;
      const fields=index.get(record.id);
      const matched=[],missing=[];
      let titleHits=0,score=0;
      for(const group of groups){
        let best=0;
        for(const [i,field] of fields.entries()){
          for(const candidate of group.alternatives){
            if(contains(field,candidate))best=Math.max(best,[8,3,2][i]*(candidate===group.term?2:1));
          }
        }
        if(best){
          matched.push(group.term);
          score+=best;
          if(group.alternatives.some(candidate=>contains(fields[0],candidate)))titleHits++;
        }else missing.push(group.term);
      }
      if(matched.length>=2&&missing.length>0&&matched.length/groups.length>=0.4&&titleHits>0){
        ranked.push({record,matched,missing,score,titleHits});
      }
    }
    return ranked.sort((a,b)=>b.matched.length-a.matched.length||b.titleHits-a.titleHits||b.score-a.score||b.record.researchedAt-a.record.researchedAt||a.record.id.localeCompare(b.record.id))
      .slice(0,5).map(({record,matched,missing})=>({record,matched,missing}));
  }
  function prepareRefresh(input){
    const record=clean(input);
    if(!record)throw Error("Ongeldig onderzoeksrapport");
    const prefix="Onderzoek opnieuw met actuele publieke bronnen. Onderscheid historische context en nieuwe ontwikkelingen sinds "+new Date(record.researchedAt).toISOString().slice(0,10)+". Controleer de oorspronkelijke vraag opnieuw; neem geen eerdere AI-conclusies als feiten over.\n\n";
    // Preserve the full original question; never silently truncate it.
    if(prefix.length+record.question.length>4000) return record.question;
    return prefix+record.question;
  }

  function formatReport(input){
    const record=clean(input);
    if(!record)throw Error("Ongeldig onderzoeksrapport");
    const labels={review_findings:"AI-review signaleert aandachtspunten",review_no_findings:"AI-review rapporteerde geen aandachtspunten",review_incomplete:"Geen volledige AI-review beschikbaar"};
    const lines=["WAR DESK APEX — ONDERZOEKSRAPPORT","Onderzoeksvraag: "+record.question,
      "Onderzoeksdatum (UTC): "+new Date(record.researchedAt).toISOString(),
      "Status: historische AI-analyse; niet onafhankelijk geverifieerd. Bronlinks kunnen inmiddels gewijzigd zijn.",
      "","ANALYSE (originele tekst)",record.answer,"","BRONVERWIJZINGEN"];
    const ids=new Map(record.sources.map((s,i)=>[s.link,i+1]));
    for(const [i,source] of record.sources.entries())lines.push("["+(i+1)+"] "+source.title+" — "+source.link);
    function section(title,review){
      lines.push("",title,labels[review.status]||labels.review_incomplete);
      for(const issue of review.findings){
        const refs=issue.sources.map(s=>ids.get(s.link)).filter(Boolean);
        lines.push("- "+issue.label+": "+issue.note+(refs.length?" (bron "+refs.map(id=>"["+id+"]").join(", ")+")":""));
      }
    }
    section("KRITISCHE AI-BEOORDELING",record.review);
    lines.push("Aan bronnen gekoppelde passages: "+record.review.attributedPassageCount);
    if(record.review.passages?.length){
      lines.push("","BRONGEBONDEN ANTWOORDPASSAGES (geen originele broncitaten)");
      for(const [i,item] of record.review.passages.entries()){
        lines.push("Passage "+(i+1)+": "+item.passage);
        lines.push("Gekoppelde bronlinks: "+item.sources.map(s=>"["+ids.get(s.link)+"]").join(", "));
      }
    }else if(record.review.attributedPassageCount)lines.push("Passagegegevens ontbreken in dit rapport.");
    for(const specialist of record.review.specialists)section("SPECIALIST — "+specialist.lens,specialist);
    lines.push("","BEPERKINGEN","Meerdere publicaties zijn niet noodzakelijk onafhankelijke bevestigingen. Een AI-review is geen onafhankelijke feitencontrole. Controleer actualiteit en originele bronnen voor hergebruik.");
    return lines.join("\n");
  }
  function createLibrary(storage, clock=Date.now, makeId=()=>crypto.randomUUID()) {
    function list(){return parseArchive(storage.getItem(KEY));}
    function parseArchive(raw){
      if (!raw) return [];
      if (raw.length>MAX_BYTES) throw Error("Archief te groot");
      const data=JSON.parse(raw);
      if(!Array.isArray(data) || data.length>MAX_RECORDS) throw Error("Ongeldig archief");
      const records=data.map(clean);
      // Do not silently drop records on a corrupt archive or a changed device clock.
      if(records.some(x=>!x || x.researchedAt>clock()) ||
          new Set(records.map(x=>x.id)).size!==records.length) throw Error("Archief bevat ongeldige records; gegevens behouden");
      return records;
    }
    function write(records){
      const encoded=JSON.stringify(records);
      if(encoded.length>MAX_BYTES) throw Error("Archief vol");
      storage.setItem(KEY,encoded);
      releaseIndex();
    }
    function save(record){
      const item=clean({...record,id:makeId()});
      if(!item || item.researchedAt>clock()) throw Error("Ongeldig onderzoeksrapport");
      const records=list();
      const existing=records.find(r=>r.question===item.question&&r.answer===item.answer&&r.researchedAt===item.researchedAt);
      if(existing) return existing;
      if(records.some(r=>r.id===item.id)) throw Error("Dubbel onderzoeks-ID");
      if(records.length>=MAX_RECORDS) throw Error("Archief vol: verwijder eerst een onderzoek");
      write([item,...records]);return item;
    }
    function remove(id){write(list().filter(r=>r.id!==id));}
    function clear(){storage.removeItem(KEY);releaseIndex();}
    function search(query=""){
      return rankRecords(list(),query);
    }
    function related(query){return relatedRecords(list(),query);}
    // Cache only normalized text fields, keyed by the exact stored archive string.
    // Revalidate records on every read; do not expose mutable cached record objects.
    let indexRaw=null,index=null;
    function lookup(query="",includeRelated=false,includePartial=false){
      const raw=storage.getItem(KEY);
      const records=parseArchive(raw);
      if(index===null||raw!==indexRaw){
        index=indexFields(records);
        indexRaw=raw;
      }
      const exact=rankRecords(records,query,index);
      const related=includeRelated?relatedRecords(records,query,index,exact):[];
      if(!includePartial)return {exact,related};
      const excluded=new Set([...exact.map(r=>r.id),...related.map(x=>x.record.id)]);
      return {exact,related,partial:partialRecords(records,query,index,excluded)};
    }
    function releaseIndex(){indexRaw=null;index=null;}
    return {list,save,remove,clear,search,related,lookup,releaseIndex};
  }
  const api={createLibrary,formatReport,prepareRefresh};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else window.WDApexMemory=api;
})();