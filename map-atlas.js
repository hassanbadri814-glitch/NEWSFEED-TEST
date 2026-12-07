(function () {
  "use strict";

  const placeNames = new Map();
  const countryFeatures = new Map();
  const compareNames = new Intl.Collator("nl", { sensitivity: "base" });

  function normalize(value) {
    return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
      .replace(/['’`]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }

  function indexPlaces(places) {
    const indexed = places.map(place => ({ ...place, terms: [place.name, ...place.aliases].map(normalize) }));
    const countries = new Map(indexed.filter(place => place.kind === "land").map(place => [place.name, place.terms]));
    for (const place of indexed) {
      if (!place.country) continue;
      const countryTerms = countries.get(place.country) || [normalize(place.country)];
      const combinations = place.terms.flatMap(term => countryTerms.flatMap(country =>
        [term + " " + country, country + " " + term]));
      place.terms.push(...combinations);
    }
    return indexed;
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

  function visibleLabels(places, zoom, size, project, selectedId) {
    const used = [];
    const selected = [];
    const candidates = places.filter(place => place.id === selectedId ||
      (place.zoom <= zoom && (place.kind !== "land" || zoom < 7)))
      .sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId) || b.priority - a.priority);

    for (const place of candidates) {
      const { x, y } = project([place.lat, place.lng]);
      const width = Math.min(150, place.name.length * 7 + 16);
      const land = place.kind === "land";
      if (y < 20 || y > size.y - 32) continue;
      const lefts = land ? [x - width / 2] : [x - 5, x - width + 5];
      const left = lefts.find(candidate => candidate >= 8 && candidate + width <= size.x - 8 &&
        !used.some(other => other.left < candidate + width && candidate < other.right &&
          other.top < y + 10 && y - 10 < other.bottom));
      if (left === undefined) continue;
      used.push({ left, right: left + width, top: y - 10, bottom: y + 10 });
      selected.push({ ...place, labelLeft: !land && left !== lefts[0] });
      if (selected.length >= 110) break;
    }
    return selected;
  }

  function mountSearch(map, places, countryBounds, highlight) {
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
      const bounds = countryBounds.get(place.code);
      highlight(place.kind === "land" ? null : place.id);
      if (place.kind === "land" && bounds?.isValid() && bounds.getEast() - bounds.getWest() < 180) {
        map.fitBounds(bounds, { padding: [30, 30], maxZoom: 7, animate: false });
      } else {
        map.setView([place.lat, place.lng], zoom, { animate: false });
      }
      field.value = place.name;
      const selector = document.getElementById("atlasCountrySelect");
      if (selector) selector.value = place.kind === "land" ? place.code : "";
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

    // Country selection reuses the locally bundled atlas; no geolocation service.
    const countrySelect = document.getElementById("atlasCountrySelect");
    if (countrySelect) {
      const countries = places.filter(place => place.kind === "land")
        .sort((a,b) => compareNames.compare(a.name,b.name));
      const byCode = new Map(countries.map(place => [place.code,place]));
      countrySelect.replaceChildren(new Option("Kies een land…",""),
        ...countries.map(place => new Option(place.name,place.code)));
      countrySelect.disabled = false;
      countrySelect.addEventListener("change", () => {
        const place = byCode.get(countrySelect.value);
        if (place) go(place);
      });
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
    const countryLayer = leaflet.geoJSON(geo, {
      renderer, pane: "atlasLand", interactive: false,
      style: { className: "atlas-land-shape", weight: 1, fillOpacity: 1 }
    }).addTo(map);
    const countryBounds = new Map();
    countryFeatures.clear();
    countryLayer.eachLayer(layer => {
      const code = layer.feature.properties.ADM0_A3;
      countryBounds.set(code, layer.getBounds());
      countryFeatures.set(code, layer.feature);
    });
    map.attributionControl.addAttribution('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');

    const field = document.getElementById("atlasSearch");
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 8000);
    let places;
    try {
      async function loadPlaces(path) {
        const response = await fetch(path, { signal: controller.signal });
        if (!response.ok) throw new Error("Plaatsnamen: HTTP " + response.status);
        const data = await response.json();
        if (!Array.isArray(data) || !data.length) throw new Error("Plaatsnamen ontbreken");
        return data;
      }
      const [primary, towns] = await Promise.all([
        loadPlaces("./map-data/atlas-places.json"),
        loadPlaces("./map-data/atlas-towns.json").catch(() => [])
      ]);
      places = primary.concat(towns);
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
    let selectedId;
    let updateFrame;
    function drawLabels() {
      labels.clearLayers();
      const draw = visibleLabels(places, map.getZoom(), map.getSize(), point => map.latLngToContainerPoint(point), selectedId);
      for (const place of draw) {
        const name = document.createElement("span");
        name.dir = "auto";
        name.textContent = place.name;
        leaflet.marker([place.lat, place.lng], {
          pane: "atlasLabels", interactive: false, keyboard: false,
          icon: leaflet.divIcon({
            html: name, iconSize: [0, 0], className: "atlas-label atlas-label--" + place.kind +
              (place.labelLeft ? " atlas-label--left" : "") + (place.id === selectedId ? " atlas-label--selected" : "")
          })
        }).addTo(labels);
      }
    }
    function scheduleLabels() {
      if (updateFrame) return;
      updateFrame = requestAnimationFrame(() => { updateFrame = undefined; drawLabels(); });
    }
    map.on("moveend resize", scheduleLabels);
    mountSearch(map, places, countryBounds, id => {
      selectedId = id;
      scheduleLabels();
    });
    drawLabels();
  }

  const api = {
    mount, countryName: code => placeNames.get(code), countryFeature: code => countryFeatures.get(code),
    indexPlaces, searchPlaces, visibleLabels
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WDAtlas = api;
})();
