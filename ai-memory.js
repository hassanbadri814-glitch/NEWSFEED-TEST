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
      sources,review:{status,findings,specialists,attributedPassageCount:Number.isInteger(raw.attributedPassageCount)?Math.min(32,Math.max(0,raw.attributedPassageCount)):0},
      independentlyVerified:false};
  }
  function createLibrary(storage, clock=Date.now, makeId=()=>crypto.randomUUID()) {
    function list(){
      const raw=storage.getItem(KEY);
      if (!raw) return [];
      if (raw.length>MAX_BYTES) throw Error("Archief te groot");
      const data=JSON.parse(raw);
      if(!Array.isArray(data)) throw Error("Ongeldig archief");
      return data.slice(0,MAX_RECORDS).map(clean).filter(Boolean).filter(x=>x.researchedAt<=clock());
    }
    function write(records){
      const encoded=JSON.stringify(records);
      if(encoded.length>MAX_BYTES) throw Error("Archief vol");
      storage.setItem(KEY,encoded);
    }
    function save(record){
      const item=clean({...record,id:makeId()});
      if(!item || item.researchedAt>clock()) throw Error("Ongeldig onderzoeksrapport");
      const records=list();
      const existing=records.find(r=>r.question===item.question&&r.answer===item.answer&&r.researchedAt===item.researchedAt);
      if(existing) return existing;
      if(records.length>=MAX_RECORDS) throw Error("Archief vol: verwijder eerst een onderzoek");
      write([item,...records]);return item;
    }
    function remove(id){write(list().filter(r=>r.id!==id));}
    function clear(){storage.removeItem(KEY);}
    function search(query=""){
      const terms=String(query).toLowerCase().trim().slice(0,200).split(/\s+/).filter(Boolean);
      return list().filter(r=>{const hay=[r.question,r.answer,...r.sources.map(s=>s.title)].join(" ").toLowerCase();
        return terms.every(t=>hay.includes(t));});
    }
    return {list,save,remove,clear,search};
  }
  const api={createLibrary};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else window.WDApexMemory=api;
})();