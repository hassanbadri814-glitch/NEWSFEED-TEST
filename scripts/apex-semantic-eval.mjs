import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {createLibrary}=require("../ai-memory.js");

// Offline evaluation only. Never fetch, store real user records or expose vectors.
export function rankCosineRows(rows,ids,{minSimilarity,minMargin}){
  if(!Array.isArray(ids)||ids.length===0||new Set(ids).size!==ids.length||
     !ids.every(id=>typeof id==="string"&&id.length>0))throw Error("Invalid corpus IDs");
  if(!Number.isFinite(minSimilarity)||minSimilarity< -1||minSimilarity>1||
     !Number.isFinite(minMargin)||minMargin<0||minMargin>2)throw Error("Explicit valid evaluation thresholds required");
  if(!Array.isArray(rows)||rows.length!==ids.length||
     new Set(rows.map(r=>r?.doc)).size!==ids.length||
     rows.some(r=>!ids.includes(r?.doc)||!Number.isFinite(r?.score)||r.score< -1||r.score>1))throw Error("Invalid score matrix");
  const ranked=rows.map(r=>({doc:r.doc,score:r.score})).sort((a,b)=>b.score-a.score||(a.doc<b.doc?-1:a.doc>b.doc?1:0));
  const top=ranked[0],margin=ranked.length>1?top.score-ranked[1].score:null;
  // A low score or an ambiguous first place is not a relevant result.
  const disposition=top.score<minSimilarity?"low_similarity":margin!==null&&margin<minMargin?"ambiguous":"accepted";
  // A review candidate is only a suggested document, not verified evidence.
  const reviewCandidates=disposition==="ambiguous"?ranked.filter(r=>r.score>=minSimilarity&&top.score-r.score<minMargin).slice(0,3):[];
  return {top:top.doc,score:top.score,margin,accepted:disposition==="accepted"?top.doc:null,disposition,reviewCandidates};
}
export function evaluateCorpus(data,thresholds){
  if(!Array.isArray(data?.documents)||!Array.isArray(data.queries)||!data.queries.length)throw Error("Invalid corpus");
  const ids=data.documents.map(d=>d.id);
  if(new Set(data.queries.map(q=>q.id)).size!==data.queries.length)throw Error("Duplicate queries");
  let store=null,next=0;
  const library=createLibrary({getItem:()=>store,setItem:(_k,v)=>{store=v;},removeItem:()=>{store=null;}},()=>1000,()=>ids[next++]);
  for(const d of data.documents)library.save({question:d.title,answer:d.body,researchedAt:1,sources:[{title:"Synthetic example",link:"https://example.org/"+d.id}]});
  const cases=data.queries.map(q=>{
    if(q.expected!==null&&!ids.includes(q.expected))throw Error("Unknown expected ID");
    if(typeof q.text!=="string"||!q.text.trim())throw Error("Missing query");
    const result=rankCosineRows(q.scores,ids,thresholds);
    const local=library.lookup(q.text,true);
    const exact=local.exact.map(r=>r.id),related=local.related.map(r=>r.record.id);
    return {id:q.id,expected:q.expected,ambiguous:q.ambiguous===true,...result,lexicalTop:exact[0]??null,lexicalRelated:related};
  });
  const relevant=cases.filter(x=>x.expected!==null);
  const unrelated=cases.filter(x=>x.expected===null);
  return {thresholds,queryCount:cases.length,relevantCount:relevant.length,unrelatedCount:unrelated.length,
    rawTop1Correct:relevant.filter(x=>x.top===x.expected).length,
    acceptedTop1Correct:relevant.filter(x=>x.accepted===x.expected).length,
    unrelatedRejected:unrelated.filter(x=>x.accepted===null).length,
    wrongAccepted:cases.filter(x=>x.accepted!==null&&x.accepted!==x.expected).length,
    relevantAbstained:relevant.filter(x=>x.accepted===null).length,
    relevantReviewHit:relevant.filter(x=>x.accepted===null&&x.reviewCandidates.some(r=>r.doc===x.expected)).length,
    ambiguousCount:cases.filter(x=>x.ambiguous).length,
    lexicalTop1Correct:relevant.filter(x=>x.lexicalTop===x.expected).length,
    lexicalRelatedHit:relevant.filter(x=>x.lexicalRelated.includes(x.expected)).length,
    lexicalUnrelatedRejected:unrelated.filter(x=>x.lexicalTop===null&&!x.lexicalRelated.length).length,
    cases};
}
async function main(){
  const name=process.argv[2]||"baseline";
  const files={baseline:"semantic-baseline-2026-12-06.json",holdout:"semantic-holdout-2026-12-06.json"};
  if(!Object.hasOwn(files,name))throw Error("Choose baseline or holdout");
  const data=JSON.parse(await readFile(new URL("../benchmarks/"+files[name],import.meta.url),"utf8"));
  const result=evaluateCorpus(data,{minSimilarity:0.45,minMargin:0.10});
  console.log(JSON.stringify({corpus:name,notice:name==="baseline"?"Exploratory thresholds fitted to baseline; no production acceptance":"Frozen thresholds tested on a new synthetic corpus; no production acceptance",...result},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
