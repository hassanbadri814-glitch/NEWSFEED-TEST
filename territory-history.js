(function () {
  "use strict";

  const DAY_MS = 86400000;
  const MIN_CONFIDENCE = 0.70;
  const changeColors = { gain: "#168247", loss: "#c43155", switch: "#6358cf", disputed: "#a86400" };

  function availableSnapshots(records, now = Date.now()) {
    const cutoff = now - 7 * DAY_MS;
    return records.filter(record => {
      if (!record || typeof record.date !== "string" || !Number.isFinite(record.timestamp)) return false;
      const day = Date.parse(record.date + "T00:00:00Z");
      return Number.isFinite(day) && day <= cutoff && record.timestamp <= cutoff &&
        record.byGid && Object.keys(record.byGid).length > 0;
    }).sort((a, b) => a.date.localeCompare(b.date));
  }

  function normalize(name) {
    return String(name || "").normalize("NFD").replace(/\p{Mark}/gu, "")
      .toLowerCase().trim();
  }

  function compare(before, after, provinces) {
    const changes = [];
    for (const [gid, feature] of provinces) {
      const prior = before.byGid[gid];
      const current = after.byGid[gid];
      if (!prior?.dominantActor || !current?.dominantActor ||
          !(prior.confidence >= MIN_CONFIDENCE && current.confidence >= MIN_CONFIDENCE)) continue;

      const from = prior.dominantActor;
      const to = current.dominantActor;
      if (from === to && Boolean(prior.contested) === Boolean(current.contested)) continue;

      changes.push({
        gid, feature, from, to,
        disputed: Boolean(prior.contested || current.contested),
        wasDisputed: Boolean(prior.contested),
        isDisputed: Boolean(current.contested),
        confidence: Math.min(prior.confidence, current.confidence)
      });
    }
    return changes.sort((a, b) => a.feature.properties.name.localeCompare(b.feature.properties.name, "nl"));
  }

  function changeType(change, actor) {
    if (change.disputed) return "disputed";
    if (!actor) return "switch";
    return change.to === actor ? "gain" : "loss";
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { availableSnapshots, compare, changeType };
    return;
  }

  const byId = id => document.getElementById(id);
  const toggle = byId("territoryToggle");
  const panel = byId("territoryPanel");
  if (!toggle || !panel) return;

  const from = byId("territoryFrom");
  const to = byId("territoryTo");
  const actor = byId("territoryActor");
  const status = byId("territoryStatus");
  const list = byId("territoryResults");
  const legend = byId("territoryLegend");
  const dateFormat = new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium", timeZone: "UTC" });
  let snapshots = [];
  let overlay;
  let loadGeneration = 0;

  function fill(select, items) {
    const selected = select.value;
    select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
    if (items.some(([value]) => value === selected)) select.value = selected;
    select.disabled = items.length === 0;
  }

  function collectProvinces(before, after) {
    const areas = window.ConflictAreas;
    const boundaries = new Map();
    for (const [iso, geojson] of Object.entries(areas?.state?.geojsons || {})) {
      if (areas._conflicts[iso]?.level !== "ADM1") continue;
      for (const feature of geojson?.features || []) {
        const name = normalize(feature.properties?.name);
        if (!name || !["Polygon", "MultiPolygon"].includes(feature.geometry?.type)) continue;
        const key = iso + "|" + name;
        // Ambiguous matches are excluded instead of coloring the wrong province.
        boundaries.set(key, boundaries.has(key) ? null : feature);
      }
    }

    const provinces = new Map();
    for (const gid of Object.keys(before.byGid)) {
      if (!Object.hasOwn(after.byGid, gid)) continue;
      const [iso, name] = gid.split("|");
      const feature = boundaries.get(iso + "|" + normalize(name));
      if (feature) provinces.set(gid, feature);
    }
    return provinces;
  }

  function render() {
    overlay?.remove();
    overlay = undefined;
    list.replaceChildren();
    legend.hidden = true;
    const before = snapshots.find(record => record.date === from.value);
    const after = snapshots.find(record => record.date === to.value);
    if (!before || !after || before.date >= after.date) {
      fill(actor, []);
      status.textContent = snapshots.length < 2
        ? "Er zijn nog geen twee geschikte historische momentopnamen op dit apparaat."
        : "Kies een begindatum die vóór de einddatum ligt.";
      return;
    }

    const provinces = collectProvinces(before, after);
    const changes = compare(before, after, provinces);
    const actors = [...new Set(changes.flatMap(change => [change.from, change.to]))].sort((a, b) => a.localeCompare(b, "nl"));
    fill(actor, actors.length ? [["", "Alle partijen"], ...actors.map(name => [name, name])] : []);

    const party = actor.value;
    const visible = changes.filter(change => !party || change.from === party || change.to === party);
    const types = new Map(visible.map(change => [change.feature, changeType(change, party)]));
    const map = window.MAPAPI?.state?.instance;
    if (map && window.L && visible.length) {
      const pane = map.getPane("territoryHistory") || map.createPane("territoryHistory");
      pane.style.zIndex = "450";
      pane.style.pointerEvents = "none";
      overlay = window.L.geoJSON(visible.map(change => change.feature), {
        pane: "territoryHistory",
        interactive: false,
        style(feature) {
          const type = types.get(feature);
          const color = changeColors[type];
          return { color, weight: 3, opacity: 0.95, fillColor: color, fillOpacity: 0.27,
            dashArray: type === "disputed" ? "5 5" : null };
        }
      }).addTo(map);
    }

    const gains = visible.filter(change => changeType(change, party) === "gain").length;
    const losses = visible.filter(change => changeType(change, party) === "loss").length;
    const disputed = visible.filter(change => change.disputed).length;
    const coverage = provinces.size + " provincies met gegevens op beide dagen";
    status.textContent = !provinces.size ? "Voor dit tijdvak zijn geen gedeelde provinciegrenzen en gegevens beschikbaar."
      : party ? gains + " winst · " + losses + " verlies · " + disputed + " met betwisting · " + coverage
      : (visible.length - disputed) + " wissels · " + disputed + " met betwisting · " + coverage;

    legend.hidden = visible.length === 0;
    for (const item of legend.children) {
      item.hidden = party ? item.dataset.change === "switch" : ["gain", "loss"].includes(item.dataset.change);
    }

    for (const change of visible) {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      const details = document.createElement("span");
      const type = changeType(change, party);
      row.dataset.change = type;
      name.textContent = change.feature.properties.name + " (" + change.gid.split("|")[0] + ")";
      details.textContent = change.from + " → " + change.to + " · " +
        (change.disputed ? (change.isDisputed ? "betwist op einddatum" : "betwist op begindatum")
          : { gain: "winst", loss: "verlies", switch: "wissel" }[type]) +
        " · bronscore " + Math.round(change.confidence * 100) + "%";
      row.append(name, details);
      list.append(row);
    }
  }

  toggle.addEventListener("click", async () => {
    const generation = ++loadGeneration;
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (panel.hidden) {
      overlay?.remove();
      overlay = undefined;
      return;
    }
    status.textContent = "Momentopnamen laden…";
    try {
      const records = await window.ConsensusHistory.listSnapshots();
      if (generation !== loadGeneration) return;
      const firstLoad = snapshots.length === 0;
      snapshots = availableSnapshots(records);
      const dates = snapshots.map(record => [record.date, dateFormat.format(new Date(record.date))]);
      fill(from, dates);
      fill(to, dates);
      if (firstLoad && snapshots.length > 1) {
        from.value = snapshots[0].date;
        to.value = snapshots[snapshots.length - 1].date;
      }
      render();
    } catch {
      if (generation === loadGeneration) status.textContent = "De opgeslagen momentopnamen konden niet worden geladen.";
    }
  });

  for (const select of [from, to, actor]) select.addEventListener("change", render);
  for (const event of ["map:ready", "conflictareas:ready"]) {
    window.WarDesk?.events?.on(event, () => { if (!panel.hidden) render(); });
  }
})();
