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
