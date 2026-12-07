(function () {
  "use strict";

  const DAY_MS = 86400000;
  const MIN_ARCHIVE_AGE = 180 * DAY_MS;
  const MIN_CONFIDENCE = 0.70;
  const changeColors = { gain: "#168247", loss: "#c43155", switch: "#6358cf", disputed: "#a86400" };
  const archiveColors = Object.freeze({gain:"#2878f0",loss:"#e33345",switch:"#6358cf",disputed:"#a86400"});

  function availableSnapshots(records, now = Date.now()) {
    const cutoff = now - 7 * DAY_MS;
    return (Array.isArray(records) ? records : []).filter(record => {
      if (!record || typeof record.date !== "string" || !Number.isFinite(record.timestamp)) return false;
      const day = strictDay(record.date);
      return Number.isFinite(day) && day <= cutoff && record.timestamp <= cutoff &&
        record.byGid && typeof record.byGid === "object" && !Array.isArray(record.byGid) && Object.keys(record.byGid).length > 0;
    }).sort((a, b) => a.date.localeCompare(b.date));
  }

  // A slow or broken local store must not prevent the reviewed archive from opening.
  async function boundedRead(read, timeoutMs = 5000) {
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(read),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Historische gegevens laden duurde te lang")), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function normalize(name) {
    return String(name || "").normalize("NFD").replace(/\p{Mark}/gu, "")
      .toLowerCase().trim();
  }

  function documentedEvidence(estimate, timestamp) {
    if (!estimate?.dominantActor || !Number.isFinite(estimate.confidence) ||
        estimate.confidence < MIN_CONFIDENCE || estimate.confidence > 1) return [];
    const publishers = new Set();
    const origins = new Set();
    const hosts = new Set();
    const evidence = [];
    for (const reference of Array.isArray(estimate.evidence) ? estimate.evidence : []) {
      const publisher = typeof reference?.publisher === "string" ? reference.publisher.trim() : "";
      const date = Date.parse(reference?.date);
      if (!publisher || !Number.isFinite(date) || date > timestamp || date < timestamp - 30 * DAY_MS) continue;
      let url;
      try { url = new URL(reference.link); } catch { continue; }
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
      const name = normalize(publisher);
      const host = url.hostname.replace(/^(www|m)\./, "");
      const origin = normalize(reference.origin);
      if (publishers.has(name) || hosts.has(host) || (origin && origins.has(origin))) continue;
      publishers.add(name);
      hosts.add(host);
      if (origin) origins.add(origin);
      evidence.push({ publisher, link: url.href, date, ...(origin ? {origin:reference.origin.trim().slice(0,200)} : {}) });
    }
    return evidence.length >= 2 ? evidence : [];
  }

  function strictDay(value) {
    if(typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const timestamp=Date.parse(value+"T00:00:00Z");
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0,10)===value ? timestamp : NaN;
  }

  function reviewedSnapshots(archive, now = Date.now()) {
    if (archive?.version !== 1 || !Array.isArray(archive.snapshots)) return [];
    const byDate = new Map();
    const ambiguous = new Set();
    for (const record of availableSnapshots(archive.snapshots, now)) {
      const reviewDate = strictDay(record.reviewedOn);
      const peildatum = strictDay(record.date);
      if(!Number.isFinite(peildatum)) continue;
      if (record.periodClosed !== true || record.timestamp > now - MIN_ARCHIVE_AGE ||
          record.timestamp < peildatum || record.timestamp >= peildatum + DAY_MS ||
          !Number.isFinite(reviewDate) || reviewDate <= record.timestamp || reviewDate > now) continue;

      const verified = Object.fromEntries(Object.entries(record.byGid).filter(([id, estimate]) => {
        if (!/^[A-Z]{3}\|[^|]+$/.test(id) || !Array.isArray(estimate?.evidence)) return false;
        const evidence = estimate.evidence.filter(ref => typeof ref?.origin === "string" && ref.origin.trim());
        return documentedEvidence({ ...estimate, evidence }, record.timestamp).length >= 2 &&
          evidence.length === estimate.evidence.length;
      }));
      if (Object.keys(verified).length) {
        // Never pick one conflicting reviewed record solely because it appeared last.
        if (byDate.has(record.date)) ambiguous.add(record.date);
        byDate.set(record.date, { ...record, byGid: verified });
      }
    }
    return [...byDate.values()].filter(record => !ambiguous.has(record.date));
  }

  function compare(before, after, provinces) {
    const changes = [];
    let documented = 0;
    for (const [gid, feature] of provinces) {
      const prior = before.byGid[gid];
      const current = after.byGid[gid];
      const fromEvidence = documentedEvidence(prior, before.timestamp);
      const toEvidence = documentedEvidence(current, after.timestamp);
      if (!fromEvidence.length || !toEvidence.length) continue;
      documented++;
      const from = prior.dominantActor;
      const to = current.dominantActor;
      if (from === to && Boolean(prior.contested) === Boolean(current.contested)) continue;

      // A repeated news item in both snapshots cannot support a newly reported switch.
      const priorLinks = new Set(fromEvidence.map(ref => ref.link));
      if (toEvidence.filter(ref => !priorLinks.has(ref.link)).length < 2) continue;
      changes.push({
        gid, feature, from, to, fromEvidence, toEvidence,
        disputed: Boolean(prior.contested || current.contested),
        wasDisputed: Boolean(prior.contested),
        isDisputed: Boolean(current.contested)
      });
    }
    return {
      documented,
      changes: changes.sort((a, b) => a.feature.properties.name.localeCompare(b.feature.properties.name, "nl"))
    };
  }

  // Only identify regions already represented by reviewed records; never infer control
  // from country boundaries or from missing dates.
  function archiveCoverage(records) {
    const countries = new Map();
    for (const record of Array.isArray(records) ? records : []) {
      if (!Number.isFinite(strictDay(record?.date)) || !record.byGid) continue;
      for (const key of Object.keys(record.byGid)) {
        const match = key.match(/^([A-Z]{3})\|[^|]+$/);
        if (!match) continue;
        if (!countries.has(match[1])) countries.set(match[1], new Set());
        countries.get(match[1]).add(record.date);
      }
    }
    return [...countries].map(([iso, dates]) => ({ iso, dates: [...dates].sort() }))
      .sort((a, b) => a.iso.localeCompare(b.iso));
  }

  // Describe archive coverage separately from changes. Missing observations
  // or unmatched boundaries never mean that a place remained unchanged.
  function archiveComparisonCoverage(before, after, boundaries, documented) {
    const first = new Set(Object.keys(before?.byGid || {}));
    const last = new Set(Object.keys(after?.byGid || {}));
    const shared = [...first].filter(key => last.has(key));
    const matched = shared.filter(key => boundaries.has(key)).length;
    return {
      firstOnly: [...first].filter(key => !last.has(key)).length,
      lastOnly: [...last].filter(key => !first.has(key)).length,
      shared: shared.length,
      unmatched: shared.length - matched,
      documented: Math.max(0, Math.min(matched, Number.isInteger(documented) ? documented : 0))
    };
  }

  function changeType(change, actor) {
    if (change.disputed) return "disputed";
    if (!actor) return "switch";
    return change.to === actor ? "gain" : "loss";
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { availableSnapshots, reviewedSnapshots, compare, changeType, archiveColors, archiveCoverage, archiveComparisonCoverage, boundedRead };
    return;
  }

  const byId = id => document.getElementById(id);
  const toggle = byId("territoryToggle");
  const currentMode = byId("territoryCurrent");
  const panel = byId("territoryPanel");
  if (!toggle || !currentMode || !panel) return;

  const page = panel.closest(".map-page");
  const from = byId("territoryFrom");
  const to = byId("territoryTo");
  const actor = byId("territoryActor");
  const status = byId("territoryStatus");
  const archiveStatus = byId("territoryArchiveStatus");
  const dataset = byId("territoryDataset");
  const list = byId("territoryResults");
  const legend = byId("territoryLegend");
  const mapSummary = byId("territoryMapSummary");
  const mapRegion = document.createElement("strong");
  const mapDates = document.createElement("span");
  mapSummary.append(mapRegion, mapDates);
  const dateFormat = new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium", timeZone: "UTC" });
  let snapshots = [];
  let localSnapshots = [];
  let archiveSnapshots = [];
  let overlay;
  let loadGeneration = 0;
  let loading = false;
  let focusArchive = false;
  let previousView;

  function fill(select, items) {
    const selected = select.value;
    select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
    if (items.some(([value]) => value === selected)) select.value = selected;
    select.disabled = items.length === 0;
  }

  function collectRegions(before, after, reviewed) {
    const areas = window.ConflictAreas;
    const boundaries = new Map();
    for (const [iso, geojson] of Object.entries(areas?.state?.geojsons || {})) {
      if (areas._conflicts?.[iso]?.level !== "ADM1") continue;
      for (const feature of geojson?.features || []) {
        const name = normalize(feature.properties?.name);
        if (!name || !["Polygon", "MultiPolygon"].includes(feature.geometry?.type)) continue;
        const key = iso + "|" + name;
        // Ambiguous matches are excluded instead of coloring the wrong province.
        boundaries.set(key, boundaries.has(key) ? null : feature);
      }
    }

    const matches = new Map();
    for (const gid of Object.keys(before.byGid)) {
      if (!Object.hasOwn(after.byGid, gid)) continue;
      const [iso, name] = gid.split("|");
      if (reviewed && name === "@country") {
        const feature = window.WDAtlas?.countryFeature(iso);
        if (feature) matches.set({
          ...feature,
          properties: { ...feature.properties, name: window.WDAtlas.countryName(iso) || feature.properties.NAME }
        }, gid);
        continue;
      }
      const feature = boundaries.get(iso + "|" + normalize(name));
      if (feature) matches.set(feature, matches.has(feature) ? null : gid);
    }
    return new Map([...matches].filter(([, gid]) => gid).map(([feature, gid]) => [gid, feature]));
  }

  function focusMap(map, bounds) {
    if (!bounds?.isValid()) return;
    map.invalidateSize({ pan: false });
    map.fitBounds(bounds, { maxZoom: 7, padding: [32, 32], animate: false });
  }

  function render() {
    if (panel.hidden || loading) return;
    overlay?.remove();
    overlay = undefined;
    list.replaceChildren();
    legend.hidden = true;
    mapSummary.hidden = true;
    const before = snapshots.find(record => record.date === from.value);
    const after = snapshots.find(record => record.date === to.value);
    if (!before || !after || before.date >= after.date) {
      fill(actor, []);
      status.textContent = snapshots.length < 2
        ? "Er zijn nog geen twee geschikte historische momentopnamen op dit apparaat."
        : "Kies een begindatum die vóór de einddatum ligt.";
      return;
    }

    const reviewed = dataset.value === "reviewed";
    panel.classList.toggle("reviewed-colors",reviewed);
    const regions = collectRegions(before, after, reviewed);
    const { changes, documented } = compare(before, after, regions);
    mapRegion.textContent = reviewed && changes.length === 1
      ? "Historisch · " + changes[0].feature.properties.name : "Historische vergelijking";
    mapDates.textContent = dateFormat.format(new Date(before.date)) + " – " + dateFormat.format(new Date(after.date));
    mapSummary.hidden = false;
    const actors = [...new Set(changes.flatMap(change => [change.from, change.to]))].sort((a, b) => a.localeCompare(b, "nl"));
    fill(actor, actors.length ? [["", "Alle partijen"], ...actors.map(name => [name, name])] : []);

    // All parties stays the explicit neutral default; no implicit selection of a side.
    const party = actor.value;
    const visible = changes.filter(change => !party || change.from === party || change.to === party);
    const types = new Map(visible.map(change => [change.feature, changeType(change, party)]));
    const map = window.MAPAPI?.state?.instance;
    if (map && window.L && visible.length) {
      const pane = map.getPane("territoryHistory") || map.createPane("territoryHistory");
      // Keep the historical fill below atlas place labels (440), above land (225).
      pane.style.zIndex = "430";
      pane.style.pointerEvents = "none";
      overlay = window.L.geoJSON(visible.map(change => change.feature), {
        pane: "territoryHistory",
        interactive: false,
        style(feature) {
          const type = types.get(feature);
          const color = (reviewed ? archiveColors : changeColors)[type];
          return { color, weight: 3, opacity: 0.95, fillColor: color, fillOpacity: reviewed ? 0.68 : 0.27,
            dashArray: type === "disputed" ? "5 5" : null };
        }
      }).addTo(map);
      // Keep the user’s existing viewport; the explicit Toon op kaart action focuses an archive result.
      focusArchive = false;
    }

    const gains = visible.filter(change => changeType(change, party) === "gain").length;
    const losses = visible.filter(change => changeType(change, party) === "loss").length;
    const disputed = visible.filter(change => change.disputed).length;
    const unit = reviewed ? (regions.size === 1 ? " gebied" : " gebieden") : (regions.size === 1 ? " provincie" : " provincies");
    const coverage = documented + " van " + regions.size + unit + " met bronnen op beide peildatums";
    status.textContent = !regions.size ? "Voor deze peildatums zijn geen gedeelde grenzen en gegevens beschikbaar."
      : !documented ? "Deze momentopnamen bevatten te weinig onafhankelijke bronnen om de gebieden te vergelijken."
      : party ? gains + " geschatte winst · " + losses + " geschat verlies · " + disputed + " met betwisting · " + coverage
      : (visible.length - disputed) + " geschatte wissels · " + disputed + " met betwisting · " + coverage;

    if (reviewed) {
      const counts = archiveComparisonCoverage(before, after, regions, documented);
      const note = document.createElement("li");
      note.className = "territory-coverage-note";
      const title = document.createElement("strong");
      title.textContent = "SI · Dekking van de historische vergelijking";
      const detail = document.createElement("span");
      detail.textContent = counts.documented + " van " + counts.shared +
        " gedeelde archiefrecords met gekoppelde grens en brongegevens. " +
        counts.firstOnly + " alleen op de begindatum · " +
        counts.lastOnly + " alleen op de einddatum · " +
        counts.unmatched + " zonder passende kaartgrens.";
      const caveat = document.createElement("span");
      caveat.textContent = "Geen getoonde wijziging is geen bewijs dat een gebied onveranderd bleef. Niet opgenomen gebieden blijven onbekend.";
      note.append(title, detail, caveat);
      list.append(note);
    }

    legend.hidden = visible.length === 0;
    for (const item of legend.children) {
      item.hidden = party ? item.dataset.change === "switch" : ["gain", "loss"].includes(item.dataset.change);
    }

    for (const change of visible) {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      const type = changeType(change, party);
      row.dataset.change = type;
      name.textContent = change.feature.properties.name;
      const details = document.createElement("span");
      details.textContent = (reviewed && !change.disputed ? "" : change.from + " → " + change.to + " · ") +
        (change.disputed ? (change.isDisputed ? "betwist op einddatum" : "betwist op begindatum")
          : (reviewed
            ? { gain: "Terreinwinst", loss: "Terreinverlies", switch: "Wissel van controle" }
            : { gain: "geschatte winst", loss: "geschat verlies", switch: "geschatte wissel" })[type]);
      row.append(name, details);
      if (reviewed && !change.disputed) {
        const sides = document.createElement("dl");
        sides.className = "territory-sides";
        for (const [label, value, kind] of [["− Verlies", change.from, "loss"], ["+ Winst", change.to, "gain"]]) {
          const side = document.createElement("div");
          side.dataset.change = kind;
          const title = document.createElement("dt");
          title.textContent = label;
          const party = document.createElement("dd");
          party.textContent = value;
          side.append(title, party);
          sides.append(side);
        }
        row.append(sides);
      }
      if (reviewed && map && window.L) {
        const locate = document.createElement("button");
        locate.type = "button";
        locate.className = "territory-locate";
        locate.textContent = "Toon op kaart";
        locate.addEventListener("click", () => {
          focusMap(map, window.L.geoJSON(change.feature).getBounds());
          map.getContainer().scrollIntoView({ block: "nearest" });
        });
        row.append(locate);
      }
      const evidence = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Bronnen per peildatum";
      evidence.append(summary);
      if(reviewed){
        const note=document.createElement("p");
        note.textContent="Historisch archief · beoordelingsdatums: " +
          dateFormat.format(new Date(before.reviewedOn))+" / "+dateFormat.format(new Date(after.reviewedOn))+
          ". De bronherkomst is vastgelegd in de dataset, niet live gecontroleerd. De kaart is een gegeneraliseerde geografische weergave, geen exacte historische grens.";
        evidence.append(note);
      }
      for (const [label, refs] of [["Begindatum", change.fromEvidence], ["Einddatum", change.toEvidence]]) {
        const heading = document.createElement("strong");
        heading.textContent = label;
        evidence.append(heading);
        for (const ref of refs) {
          const link = document.createElement("a");
          link.href = ref.link;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = ref.publisher + " · " + dateFormat.format(new Date(ref.date)) +
            (reviewed && ref.origin ? " · Herkomst: " + ref.origin : "");
          evidence.append(link);
        }
      }
      row.append(evidence);
      list.append(row);
    }
  }

  function chooseSnapshots() {
    focusArchive = dataset.value === "reviewed";
    delete actor.dataset.explicit;
    snapshots = focusArchive ? archiveSnapshots : localSnapshots;
    const dates = snapshots.map(record => [record.date, dateFormat.format(new Date(record.date))]);
    fill(from, dates);
    fill(to, dates);
    if (snapshots.length > 1 && from.value >= to.value) {
      from.value = snapshots[snapshots.length - 2].date;
      to.value = snapshots[snapshots.length - 1].date;
    }
    render();
  }

  async function loadArchive() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch("./map-data/territory-archive.json", { signal: controller.signal });
      if (!response.ok) throw new Error("Kaartenarchief onbereikbaar");
      return reviewedSnapshots(await response.json());
    } finally {
      clearTimeout(timeout);
    }
  }

  function setMode(historical) {
    panel.hidden = !historical;
    page.classList.toggle("is-history", historical);
    toggle.setAttribute("aria-pressed", String(historical));
    currentMode.setAttribute("aria-pressed", String(!historical));
  }

  currentMode.addEventListener("click", () => {
    if (panel.hidden) return;
    ++loadGeneration;
    setMode(false);
    overlay?.remove();
    overlay = undefined;
    mapSummary.hidden = true;
    if (previousView) {
      previousView.map.invalidateSize({ pan: false });
      previousView.map.setView(previousView.center, previousView.zoom, { animate: false });
      previousView = undefined;
    }
  });

  toggle.addEventListener("click", async () => {
    if (!panel.hidden) return;
    const generation = ++loadGeneration;
    const map = window.MAPAPI?.state?.instance;
    if (map) previousView = { map, center: map.getCenter(), zoom: map.getZoom() };
    setMode(true);
    loading = true;
    list.replaceChildren();
    legend.hidden = true;
    archiveStatus.textContent = "";
    status.textContent = "Momentopnamen laden…";
    for (const select of [dataset, from, to, actor]) select.disabled = true;
    const [archive, local] = await Promise.allSettled([
      boundedRead(loadArchive),
      boundedRead(() => window.ConsensusHistory?.listSnapshots() || [])
    ]);
    if (generation !== loadGeneration) return;
    localSnapshots = local.status === "fulfilled" ? availableSnapshots(local.value) : [];
    archiveSnapshots = archive.status === "fulfilled" ? archive.value : [];
    const options = [["local", "Lokale momentopnamen"]];
    if (archiveSnapshots.length >= 2) options.unshift(["reviewed", "Beoordeeld kaartenarchief"]);
    fill(dataset, options);
    const coverage = archiveCoverage(archiveSnapshots);
    const regions = coverage.map(item => (window.WDAtlas?.countryName(item.iso) || item.iso) + " (" + item.dates.length + " peildatums)");
    archiveStatus.textContent = archive.status === "rejected" ? "Het gedeelde kaartenarchief is tijdelijk onbereikbaar."
      : archiveSnapshots.length < 2 ? "Het gedeelde archief heeft nog geen twee beoordeelde peildatums."
      : "Dekking historisch archief: " + regions.join(" · ") + ". Andere gebieden zijn niet opgenomen; ontbrekende gegevens betekenen niet dat er geen verandering was.";
    if (local.status === "rejected") archiveStatus.textContent += " Lokale momentopnamen zijn tijdelijk niet beschikbaar.";
    loading = false;
    chooseSnapshots();
  });

  dataset.addEventListener("change", chooseSnapshots);
  actor.addEventListener("change",()=>{actor.dataset.explicit="true";render();});
  for (const select of [from, to]) select.addEventListener("change", render);
  for (const event of ["map:ready", "map:atlas-ready", "conflictareas:ready"]) {
    window.WarDesk?.events?.on(event, render);
  }
})();
