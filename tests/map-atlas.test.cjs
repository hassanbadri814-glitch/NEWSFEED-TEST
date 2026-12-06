const assert = require("node:assert/strict");
const { test } = require("node:test");
const places = require("../map-data/atlas-places.json");
const { indexPlaces, searchPlaces, visibleLabels } = require("../map-atlas.js");
const { selectArticles } = require("../map-sources.js");
const provenance = require("../news-provenance.js");

test("the offline index can find Dutch names and original names for the same place", () => {
  const index = indexPlaces(places);
  for (const [query, expected] of [
    ["Cologne", "Keulen"], ["Cairo", "Caïro"], ["القاهرة", "Caïro"], ["Beijing", "Peking"],
    ["Netherlands", "Nederland"], ["Utrecht", "Utrecht"], ["Rotterdam", "Rotterdam"]
  ]) {
    assert.equal(searchPlaces(index, query)[0]?.name, expected, query);
  }
  assert.deepEqual(searchPlaces(index, "x"), []);
  assert.equal(new Set(places.map(place => place.id)).size, places.length);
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
});
