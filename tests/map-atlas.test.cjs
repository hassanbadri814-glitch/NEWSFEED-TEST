const assert = require("node:assert/strict");
const { test } = require("node:test");
const places = require("../map-data/atlas-places.json").concat(require("../map-data/atlas-towns.json"));
const { indexPlaces, searchPlaces, visibleLabels } = require("../map-atlas.js");
const { selectArticles } = require("../map-sources.js");
const provenance = require("../news-provenance.js");

test("the offline index can find Dutch names and original names for the same place", () => {
  const index = indexPlaces(places);
  for (const [query, expected] of [
    ["Cologne", "Keulen"], ["Cairo", "Caïro"], ["القاهرة", "Caïro"], ["Beijing", "Peking"],
    ["Netherlands", "Nederland"], ["Utrecht", "Utrecht"], ["Rotterdam", "Rotterdam"],
    ["Taiz", "Taïz"], ["Ta'izz", "Taïz"], ["تعز", "Taïz"], ["Taiz Yemen", "Taïz"],
    ["Hadiboh", "Hadiboh"]
  ]) {
    assert.equal(searchPlaces(index, query)[0]?.name, expected, query);
  }
  assert.deepEqual(searchPlaces(index, "x"), []);
  assert.equal(new Set(places.map(place => place.id)).size, places.length);
  assert.equal(places.length, 177 + 7342);
  assert.equal(places.filter(place => place.country === "Jemen").length, 20);
});

test("the Arabic panel attributes the real link platform and hides duplicates", () => {
  const date = "2026-11-30T12:00:00Z";
  const now = Date.parse("2026-12-01T12:00:00Z");
  const article = { title: "Nieuws uit de regio voor het publiek", lang: "ar", source: "Nieuws TG", date };
  const items = selectArticles([
    { ...article, link: "https://nitter.net/news/status/2" },
    { ...article, link: "https://x.com/news/status/2" },
    { ...article, source: "Andere redactie", title: "Nieuwe tentoonstelling geopend in de stad",
      link: "https://t.me/news/1" },
    { ...article, lang: "en", link: "https://publisher.example/english" }
  ], provenance, now);
  assert.deepEqual(items.map(item => item.platform), ["Nitter", "Telegram"]);
});

test("places stack by priority and zoom, within the visible map", () => {
  const candidate = (id, x, zoom, priority) => ({ id, name: "Naam", kind: "stad", zoom, priority, lat: x, lng: 50 });
  const examples = [
    candidate("laag", 70, 4, 1), candidate("hoog", 72, 4, 6),
    candidate("verder", 140, 5, 5), candidate("buiten", 240, 2, 9)
  ];
  const size = { x: 200, y: 120 };
  const project = ([x, y]) => ({ x, y });
  assert.deepEqual(visibleLabels(examples, 4, size, project).map(place => place.id), ["hoog"]);
  assert.deepEqual(visibleLabels(examples, 5, size, project).map(place => place.id), ["hoog", "verder"]);
  assert.equal(visibleLabels(examples, 4, size, project, "laag")[0].id, "laag");
});

test("places a city name on the other side when its standard position is occupied", () => {
  const places = [
    { id: "a", name: "Naam", kind: "stad", zoom: 4, priority: 2, lat: 125, lng: 50 },
    { id: "b", name: "Naam", kind: "stad", zoom: 4, priority: 1, lat: 104, lng: 50 }
  ];
  assert.deepEqual(visibleLabels(places, 4, { x: 200, y: 120 }, ([x,y]) => ({ x, y }))
    .map(place => [place.id, place.labelLeft]), [["a", false], ["b", true]]);
});

test("atlas country selector is populated from bundled countries and city navigation stays city-scoped",()=>{
  const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
  const source=fs.readFileSync(path.join(__dirname,"../map-atlas.js"),"utf8");
  const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
  assert.equal((html.match(/id="atlasCountrySelect"/g)||[]).length,1);
  const elements=new Map();
  class Element {
    constructor(){this.value="";this.listeners={};this.children=[];}
    addEventListener(type,fn){this.listeners[type]=fn;}
    replaceChildren(...children){this.children=children;}
  }
  for(const id of ["atlasSearchForm","atlasSearch","atlasResults","atlasSearchStatus","atlasCountrySelect"])elements.set(id,new Element());
  const body=source.slice(source.indexOf("  function mountSearch("),source.indexOf("  async function mount("));
  const mount=vm.runInNewContext(body+";mountSearch",{
    document:{getElementById:id=>elements.get(id)},indexPlaces,searchPlaces,normalize:s=>s.toLowerCase(),compareNames:new Intl.Collator("nl"),
    Option:class{constructor(text,value){this.text=text;this.value=value;}}
  });
  const calls=[];
  const map={fitBounds:(...args)=>calls.push(["bounds",...args]),setView:(...args)=>calls.push(["view",...args])};
  const country=places.find(p=>p.kind==="land"&&p.name==="Jemen");
  const city=places.find(p=>p.name==="Taïz");
  const bounds={isValid:()=>true,getEast:()=>50,getWest:()=>40};
  mount(map,[country,city],new Map([[country.code,bounds],[city.code,bounds]]),()=>{});
  const select=elements.get("atlasCountrySelect");
  assert.equal(select.children.length,2);
  assert.equal(select.children[1].text,"Jemen");
  select.value=country.code;select.listeners.change();
  assert.equal(calls[0][0],"bounds");
  assert.match(source,/if \(place.kind === "land" && bounds\?\.isValid\(\)/);
});

test("OLED atlas preserves readable labels, boundaries and unfiltered street tiles",()=>{
 const css=require("node:fs").readFileSync(require("node:path").join(__dirname,"../styles.css"),"utf8");
 const rule=css.match(/html\[data-oled="true"\] \.atlas-frame\s*\{([^}]+)\}/)[1];
 const color=key=>rule.match(new RegExp("--atlas-"+key+":\\s*(#[0-9a-f]{6})","i"))[1];
 function luminance(hex){
   return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)
    .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
 }
 function contrast(a,b){const x=luminance(color(a)),y=luminance(color(b));return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
 for(const background of ["water","land"]){
   for(const foreground of ["name","country","dot"])assert.ok(contrast(foreground,background)>=4.5,foreground+" / "+background);
   assert.ok(contrast("border",background)>=3);
 }
 assert.match(css,/html\[data-oled="true"\] #map\.atlas-tile-dark \.leaflet-tile-pane\s*\{\s*filter: none;/);
 assert.match(css,/html\[data-oled="true"\]\s*\{\s*--bg:#000000;/);
});

test("SI event evidence retains direct source links, deduplicates and never guesses a source",()=>{
  const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
  const source=fs.readFileSync(path.join(__dirname,"../map-v11.10.js"),"utf8");
  const body=source.slice(source.indexOf("  function eventEvidence("),source.indexOf("  function openDetail("));
  const evidence=vm.runInNewContext(body+";eventEvidence",{window:{WDNewsProvenance:provenance},Date,Set});
  const now=Date.parse("2026-12-07T12:00:00Z");
  const rows=evidence({url:"https://example.org/article?utm_source=x",source:"Redactie",date:"2026-12-07T11:00:00Z",
    evidence:[{link:"https://example.org/article",publisher:"Kopie"},
      {link:"https://example.net/story",publisher:"Andere redactie",date:"2026-12-08"},
      {link:"javascript:alert(1)",publisher:"Ongeldig"},{link:"https://u:p@example.net/",publisher:"Ongeldig"}],
    sources:[{name:"Zonder bronlink"}]},now);
  assert.equal(rows.length,2);
  assert.equal(rows[0].link,"https://example.org/article");
  assert.equal(rows[0].publisher,"Redactie");
  assert.equal(rows[0].publishedAt,"2026-12-07T11:00:00.000Z");
  assert.equal(rows[1].publishedAt,null);
  assert.equal(evidence({title:"Geen bron"},now).length,0);
  assert.doesNotMatch(body,/slice\(0, 20\)|needle|State\.items/);
  assert.match(source,/Publicatiedatum is geen gebeurtenisdatum/);
});

test("SI channel labels are based on real host boundaries, not claims about reliability",()=>{
  const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
  const source=fs.readFileSync(path.join(__dirname,"../map-v11.10.js"),"utf8");
  const body=source.slice(source.indexOf("  function publicationChannel("),source.indexOf("  function findArticleUrlForEvent("));
  const channel=vm.runInNewContext(body+";publicationChannel",{URL});
  assert.equal(channel("https://x.com/public/status/1"),"X · sociaal bericht");
  assert.equal(channel("https://t.me/public/1"),"Telegram · sociaal bericht");
  assert.match(channel("https://news.google.com/rss"),/oorspronkelijke herkomst controleren/);
  assert.match(channel("https://news.un.org/en/"),/Institutionele publicatie/);
  assert.match(channel("https://un.org.example.net/"),/uitgever niet geverifieerd/);
  assert.match(channel("https://fake-x.com/"),/uitgever niet geverifieerd/);
  assert.equal(channel("invalid"),"Onbekend kanaal");
});

test("public news detail dialog restores focus and contains keyboard navigation",()=>{
  const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
  const source=fs.readFileSync(path.join(__dirname,"../map-v11.10.js"),"utf8");
  const close=source.slice(source.indexOf("  function closeDetail(){"),source.indexOf("  function showEventOnMap("));
  let removed=0,focused=0;
  const modal={classList:{contains:()=>true,remove:()=>removed++}};
  const ctx={ $:()=>modal,detailReturnFocus:{isConnected:true,focus:()=>focused++} };
  vm.runInNewContext(close+";closeDetail()",ctx);
  assert.equal(removed,1);assert.equal(focused,1);assert.equal(ctx.detailReturnFocus,null);
  assert.match(source,/modal\.setAttribute\("role","dialog"\)/);
  assert.match(source,/modal\.setAttribute\("aria-modal","true"\)/);
  assert.match(source,/e\.shiftKey && document\.activeElement===first/);
  assert.match(source,/\$\("wdDetailClose"\)\.focus\(\{preventScroll:true\}\)/);
});

test("public news symbols are original static SVGs and prototype keys cannot select markup",()=>{
  const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
  const source=fs.readFileSync(path.join(__dirname,"../map-v11.10.js"),"utf8");
  const body=source.slice(source.indexOf("  var ICONS = Object.freeze("),source.indexOf("  function resolveTypeConfig("));
  const icon=vm.runInNewContext(body+";iconFor");
  const values=["crime","politiek","protest","civiel"].map(icon);
  assert.equal(new Set(values).size,4);
  for(const svg of values){
    assert.match(svg,/^<svg viewBox="0 0 24 24"/);
    assert.doesNotMatch(svg,/<script|onload|https?:|<image/i);
  }
  assert.equal(icon("__proto__"),icon("civiel"));
  assert.equal(icon("constructor"),icon("civiel"));
  assert.match(source,/publicNewsMarker = \["crime","politiek","protest","civiel"\]\.includes\(cat\)/);
  assert.match(source,/iconSize: publicNewsMarker \? \[18, 18\] : \[12, 12\]/);
  assert.match(source,/\.wd-public-news-marker\{width:18px;height:18px;/);
  assert.match(source,/\.wd-public-news-marker \.wd-marker-icon\{color:white;width:12px;height:12px;/);
  assert.match(source,/iconAnchor: publicNewsMarker \? \[9, 9\] : \[6, 6\]/);
  assert.match(source,/\.wd-public-news-marker \.wd-marker-pulse\{display:none\}/);
});

test("public news reader supports language selection while keeping dates and publisher limits",()=>{
  const now=Date.parse("2026-12-07T12:00:00Z");
  const article=(id,lang,source,date="2026-12-07T09:00:00Z")=>({title:"Artikel "+id,link:"https://example.org/"+id,lang,source,date});
  const rows=[article("ar","ar","A"),article("nl","nl","B"),article("en","en","C"),
    article("en2","en","C"),article("en3","en","C"),article("future","en","D","2026-12-08")];
  const select=language=>selectArticles(rows,provenance,now,{language});
  assert.deepEqual(select("nl").map(x=>x.lang),["nl"]);
  assert.equal(select("en").length,2);
  assert.equal(select("all").length,4);
  assert.equal(select("unknown")[0].lang,"ar");
  const html=require("node:fs").readFileSync(require("node:path").join(__dirname,"../index.html"),"utf8");
  assert.equal((html.match(/id="mapSourceLanguage"/g)||[]).length,1);
});
