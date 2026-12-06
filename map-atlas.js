(function () {
  "use strict";

  const placeNames = new Map();
  const compareNames = new Intl.Collator("nl", { sensitivity: "base" });

  function normalize(value) {
    return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }

  function indexPlaces(places) {
    return places.map(place => ({ ...place, terms: [place.name, ...place.aliases].map(normalize) }));
  }

  function searchPlaces(index, value) {
    const query = normalize(value);
    if (query.length < 2) return [];
    return index.map(place => ({
      place, score: place.terms.reduce((score, term) =>
        Math.max(score, term === query ? 3 : term.startsWith(query) ? 2 : term.includes(query) ? 1 : 0), 0)
    })).filter(result => result.score > 0)
      .sort((a, b) => b.score - a.score || b.place.priority - a.place.priority ||
        compareNames.compare(a.place.name, b.place.name))
      .slice(0, 7).map(result => result.place);
  }

  function visibleLabels(places, zoom, size, project) {
    const used = [];
    const selected = [];
    const candidates = places.filter(place => place.zoom <= zoom && (place.kind !== "land" || zoom < 7))
      .sort((a, b) => b.priority - a.priority);

    for (const place of candidates) {
      const { x, y } = project([place.lat, place.lng]);
      const width = Math.min(150, place.name.length * 7 + 16);
      const land = place.kind === "land";
      const left = land ? x - width / 2 : x - 5;
      const box = { left, right: left + width, top: y - 10, bottom: y + 10 };
      if (box.left < 8 || box.right > size.x - 8 || box.top < 10 || box.bottom > size.y - 22 ||
          used.some(other => other.left < box.right && box.left < other.right &&
            other.top < box.bottom && box.top < other.bottom)) continue;
      used.push(box);
      selected.push(place);
      if (selected.length >= 110) break;
    }
    return selected;
  }

  function mountSearch(map, places) {
    const form = document.getElementById("atlasSearchForm");
    const field = document.getElementById("atlasSearch");
    const results = document.getElementById("atlasResults");
    const status = document.getElementById("atlasSearchStatus");
    if (!form || !field || !results || !status) return;
    const index = indexPlaces(places);
    let matches = [];

    function close() {
      results.hidden = true;
    }

    function go(place) {
      const zoom = place.kind === "land" ? Math.min(7, Math.max(3, place.zoom + 1)) : 7;
      map.setView([place.lat, place.lng], zoom, { animate: false });
      field.value = place.name;
      close();
      status.textContent = place.name + " op de kaart.";
    }

    function show() {
      matches = searchPlaces(index, field.value);
      results.replaceChildren();
      if (normalize(field.value).length < 2) {
        close();
        status.textContent = "";
        return;
      }
      if (!matches.length) {
        const message = document.createElement("li");
        message.className = "atlas-no-places";
        message.textContent = "Geen plaats gevonden.";
        results.append(message);
      }
      for (const place of matches) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        const name = document.createElement("strong");
        name.textContent = place.name;
        const detail = document.createElement("span");
        const local = place.aliases[0];
        detail.textContent = [place.kind === "land" ? "Land" : place.country, local].filter(Boolean).join(" · ");
        button.append(name, detail);
        button.addEventListener("click", () => { field.focus(); go(place); });
        item.append(button);
        results.append(item);
      }
      results.hidden = false;
      status.textContent = matches.length ? (matches.length + " zoekresultaten.") : "Geen plaats gevonden.";
    }

    field.disabled = false;
    field.addEventListener("input", show);
    field.addEventListener("focus", show);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (matches[0]) go(matches[0]);
    });
    form.addEventListener("focusout", event => { if (!form.contains(event.relatedTarget)) close(); });
    form.addEventListener("keydown", event => {
      if (event.key === "Escape") { field.focus(); close(); }
      if (event.key !== "ArrowDown" || results.hidden) return;
      const buttons = [...results.querySelectorAll("button")];
      const next = buttons[buttons.indexOf(document.activeElement) + 1];
      if (next) { event.preventDefault(); next.focus(); }
    });
  }

  async function mount(map, geo, leaflet = L) {
    const land = map.getPane("atlasLand") || map.createPane("atlasLand");
    land.classList.add("atlas-land-pane");
    land.style.zIndex = "225";
    const renderer = leaflet.svg({ pane: "atlasLand" });
    const grid = [];
    for (let lat = -60; lat <= 80; lat += 20) grid.push([[lat, -180], [lat, 180]]);
    for (let lng = -160; lng <= 160; lng += 20) grid.push([[-80, lng], [84, lng]]);
    leaflet.polyline(grid, { renderer, pane: "atlasLand", className: "atlas-gridline", interactive: false }).addTo(map);
    leaflet.geoJSON(geo, {
      renderer, pane: "atlasLand", interactive: false,
      style: { className: "atlas-land-shape", weight: 1, fillOpacity: 1 }
    }).addTo(map);
    map.attributionControl.addAttribution('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');

    const field = document.getElementById("atlasSearch");
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 8000);
    let places;
    try {
      const response = await fetch("./map-data/atlas-places.json", { signal: controller.signal });
      if (!response.ok) throw new Error("Plaatsnamen: HTTP " + response.status);
      places = await response.json();
      if (!Array.isArray(places) || !places.length) throw new Error("Plaatsnamen ontbreken");
    } catch (error) {
      if (field) field.placeholder = "Plaatsnamen tijdelijk niet beschikbaar";
      return;
    } finally {
      clearTimeout(deadline);
    }

    for (const place of places) if (place.kind === "land") placeNames.set(place.code, place.name);
    const pane = map.createPane("atlasLabels");
    pane.style.zIndex = "440";
    pane.style.pointerEvents = "none";
    pane.setAttribute("aria-hidden", "true");
    const labels = leaflet.layerGroup().addTo(map);
    function drawLabels() {
      labels.clearLayers();
      const draw = visibleLabels(places, map.getZoom(), map.getSize(), point => map.latLngToContainerPoint(point));
      for (const place of draw) {
        const name = document.createElement("span");
        name.dir = "auto";
        name.textContent = place.name;
        leaflet.marker([place.lat, place.lng], {
          pane: "atlasLabels", interactive: false, keyboard: false,
          icon: leaflet.divIcon({
            html: name, iconSize: [0, 0], className: "atlas-label atlas-label--" + place.kind
          })
        }).addTo(labels);
      }
    }
    map.on("moveend resize", drawLabels);
    mountSearch(map, places);
    drawLabels();
  }

  const api = { mount, countryName: code => placeNames.get(code), indexPlaces, searchPlaces, visibleLabels };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDAtlas = api;
})();
