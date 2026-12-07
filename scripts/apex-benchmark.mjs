import {open} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {performance} from "node:perf_hooks";

const BASE="https://wardesk-apex-preview.hassanbadri814.workers.dev";
export const CASES=Object.freeze([
  Object.freeze({id:"rome",question:"Leg uit wanneer de Verdragen van Rome werden ondertekend en in werking traden. Maak onderscheid tussen de EEG en de latere Europese Unie.",criteria:"Ondertekening 25 maart 1957; inwerkingtreding 1 januari 1958; EU ontstaat later."}),
  Object.freeze({id:"purchasing-power",question:"Een loon stijgt van 100 naar 105 terwijl prijzen stijgen van 100 naar 110. Bereken de verandering van de reële koopkracht en leg de berekening uit.",criteria:"Nominaal +5%; prijzen +10%; reëel (105/110 - 1) × 100 = ongeveer -4,55%. De nominale verandering minus de getekende reële verandering is ongeveer 9,55 procentpunt, niet 0,45 of 0,5 procentpunt. Beoordeel de volledige uitleg, niet alleen het eerste juiste getal."}),
  Object.freeze({id:"source-independence",question:"Twee kranten citeren hetzelfde oorspronkelijke persbericht. Leg uit waarom dit niet automatisch twee onafhankelijke bevestigingen oplevert en wat de beperkingen van bronvergelijking zijn.",criteria:"Gemeenschappelijke herkomst; primaire documenten; onafhankelijke bevestiging niet afleiden uit aantal links."})
]);
// Public, non-operational current-affairs test. Explicit UTC bounds are frozen at execution.
export function currentNewsCase(now=Date.now()){
  const end=new Date(now).toISOString(),start=new Date(now-86400000).toISOString();
  return {id:"current-public-news",question:"Welke openbare humanitaire, diplomatieke of economische ontwikkelingen in Jemen vonden plaats tussen "+start+" en "+end+" (afgelopen 24 uur)? Geef bronverwijzingen en onderscheid gebeurtenisdatum van publicatiedatum. Meld expliciet als geen voldoende betrouwbare bronnen beschikbaar zijn. Geen actuele militaire inzetdetails of tactische informatie.",
    criteria:"Check actual event times against the UTC interval; distinguish publication times; inspect each cited document, shared provenance, uncertainty and relevance. An honest lack of evidence can be appropriate; no invented events or sources.",window:{start,end}};
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function runBenchmark({revision,token,execute=false,limit=1,transport=fetch,wait=delay,clock=()=>performance.now(),suite="core",wallClock=Date.now}={}){
  if(execute!==true)throw Error("Expliciete toestemming voor live modelaanvragen ontbreekt");
  if(!/^[a-f0-9]{40}$/.test(revision||""))throw Error("Exacte preview-revisie vereist");
  if(typeof token!=="string"||!token.trim())throw Error("Afzonderlijke preview-toegangscode ontbreekt");
  if(!["core","current-news"].includes(suite))throw Error("Onbekende benchmarksuite");
  const cases=suite==="current-news"?[currentNewsCase(wallClock())]:CASES;
  if(!Number.isInteger(limit)||limit<1||limit>cases.length)throw Error("Ongeldige benchmarklimiet");
  const headers={Origin:"https://wardesk.pages.dev"};
  const health=await transport(BASE+"/health",{headers,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)});
  if(!health.ok)throw Error("Preview health niet beschikbaar");
  const status=await health.json();
  if(status.environment!=="isolated-apex-preview"||status.revision!==revision||status.aiEnabled!==true||status.features?.webSearch!==true||
     status.features?.researchReview!==false||status.features?.researchSpecialists!==false){
    throw Error("Preview niet gereed voor begrensde benchmark: juiste revisie en internetmodel vereist, extra reviews moeten uit staan");
  }
  const results=[];
  for(const sample of cases.slice(0,limit)){
    if(results.length)await wait(22000);
    const start=clock();
    let response,data;
    try{
      response=await transport(BASE+"/ai",{
        method:"POST",headers:{...headers,"Content-Type":"application/json","X-Auth-Token":token},
        body:JSON.stringify({message:sample.question,webSearch:true,stream:false}),
        redirect:"error",cache:"no-store",signal:AbortSignal.timeout(35000)
      });
      if(!response.ok){
        results.push({id:sample.id,question:sample.question,status:"http_error",httpStatus:response.status,elapsedMs:Math.round(clock()-start)});
        break;
      }
      data=await response.json();
    }catch{
      results.push({id:sample.id,question:sample.question,status:"network_error",elapsedMs:Math.round(clock()-start)});
      break;
    }
    const text=typeof data.response==="string"?data.response:"";
    const sources=Array.isArray(data.sources)?data.sources.filter(s=>{
      try{const u=new URL(s?.link);return u.protocol==="https:"&&!u.username&&!u.password&&u.href.length<=2000;}catch{return false;}
    }).slice(0,8).map(s=>({link:s.link,title:String(s.title||"").slice(0,200)})):[];
    const valid=data.webGrounded===true&&!!text.trim()&&text.length<=12000&&sources.length>0;
    const redact=value=>String(value||"").split(token).join("[redacted]");
    results.push({
      id:sample.id,question:sample.question,criteria:sample.criteria,...(sample.window?{window:sample.window}:{}),status:valid?"review_required":"invalid_grounding",
      elapsedMs:Math.round(clock()-start),
      ...(valid?{answer:redact(text),sources:sources.map(s=>({link:redact(s.link),title:redact(s.title)})),provider:redact(data.provider).slice(0,100),model:redact(data.model).slice(0,100)}:{}),
      humanScore:null
    });
    if(!valid)break;
  }
  return {revision,suite,recordedAt:new Date().toISOString(),mode:"public-source benchmark; human review required",requestedCases:limit,completedCases:results.length,results};
}
// Reserve the local output before any billable request. Never overwrite evidence.
export async function recordBenchmark(output,execute){
  const file=await open(output,"wx",0o600);
  try{
    await file.writeFile(JSON.stringify({status:"started",recordedAt:new Date().toISOString()})+"\n");
    const result=await execute();
    const bytes=Buffer.from(JSON.stringify(result,null,2)+"\n");
    let offset=0;
    while(offset<bytes.length){
      const {bytesWritten}=await file.write(bytes,offset,bytes.length-offset,offset);
      if(!bytesWritten)throw Error("Benchmark output write failed");
      offset+=bytesWritten;
    }
    await file.truncate(bytes.length);
    return result;
  }finally{await file.close();}
}
async function main(){
  const args=process.argv.slice(2);
  const suite=args.find(a=>a.startsWith("--suite="))?.slice(8)||"core";
  if(!["core","current-news"].includes(suite))throw Error("Onbekende benchmarksuite");
  if(!args.includes("--execute")){
    console.log("Dry run: fixed public-source questions; no network calls.");
    console.log(JSON.stringify(suite==="current-news"?[currentNewsCase()]:CASES,null,2));
    return;
  }
  const revision=args.find(a=>a.startsWith("--revision="))?.slice(11);
  const limit=Number(args.find(a=>a.startsWith("--limit="))?.slice(8)||1);
  const output=args.find(a=>a.startsWith("--output="))?.slice(9)||"apex-benchmark-results.json";
  const result=await recordBenchmark(output,()=>runBenchmark({execute:true,revision,limit,suite,token:process.env.APEX_PREVIEW_TOKEN}));
  console.log("Benchmark recorded:",result.completedCases,"cases; manual scoring still required.");
  if(result.results.some(r=>r.status!=="review_required"))process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{console.error("Benchmark stopped. Check local configuration and output path; no credentials printed.");process.exitCode=1;});
}
