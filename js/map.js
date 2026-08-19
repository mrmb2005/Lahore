/* ==========================================================================
 * LDI.map - continuous-raster Leaflet rendering: risk image (canvas -> blur
 * -> district mask -> imageOverlay on its own pane), transparent interactive
 * cells underneath (for click/hover), per-year hotspots, boundary outline,
 * exposure overlays, legend + HUD + mapstats.
 * ========================================================================== */
LDI.map = (function () {

  let map, baseLayer, rasterOverlay = null, riskPane = null,
      hazardZoneGroups = {}, analysisZonesLayer = null, boundaryLayer = null,
      infraLayers = {}, popLayer, roadsLayer, roadLabels, hospitalsLayer,
      schoolsLayer, hotspotsLayer, highlightLayer, selectedLayer = null;

  const C = LDI.CONFIG;

  /* ---------------------------------------------------------------- init */
  function init() {
    map = L.map("map", {
      center: C.CENTER,
      zoom: C.ZOOM,
      minZoom: C.MIN_ZOOM,
      maxZoom: C.MAX_ZOOM,
      zoomControl: true,
      attributionControl: true,
    });
    L.control.scale({ imperial: false }).addTo(map);

    if (typeof map.createPane === "function") {
      riskPane = map.createPane("riskPane");
      if (riskPane) riskPane.style.zIndex = 300; // above tiles, below vectors/markers
    }

    setBasemap(state().basemap);
    buildBoundaryLayer();
    buildHazardZones();
    buildRaster();
    buildInfraLayers();
    rebuildHotspots();
    highlightLayer = L.geoJSON(null, {
      style: { color: "#e8b13c", weight: 2.5, fill: false, dashArray: "5 3" },
    }).addTo(map);

    wireLegendToggle();
    refresh();
  }

  function state() { return LDI.data.state; }

  /* ------------------------------------------------------------- basemap */
  function setBasemap(name) {
    if (baseLayer) map.removeLayer(baseLayer);
    const cfg = C.BASEMAPS[name] || C.BASEMAPS.streets;
    baseLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
  }

  /* --------------------------------------- district boundary (shapefile) */
  /* White casing + navy core so the outline reads on any basemap. Drawn
   * above the risk raster (its own pane) but not interactive. */
  function buildBoundaryLayer() {
    const b = LDI.data.raw.boundary;
    if (!b || !b.features || !b.features.length) return;
    const opts = (weight, color, opacity) => ({
      color, weight, opacity, fill: false, interactive: false, clickable: false,
    });
    boundaryLayer = L.layerGroup();
    boundaryLayer.addLayer(L.geoJSON(b, { style: opts(7, "#ffffff", 0.85) }));
    boundaryLayer.addLayer(L.geoJSON(b, { style: opts(3, "#173b5e", 0.95) }));
    if (state().exposure.boundary !== false) boundaryLayer.addTo(map);
  }

  function toggleBoundary(on) {
    if (!boundaryLayer) return;
    if (on && !map.hasLayer(boundaryLayer)) boundaryLayer.addTo(map);
    if (!on && map.hasLayer(boundaryLayer)) map.removeLayer(boundaryLayer);
    refresh();
  }

  /* ------------------------------------------------- hazard zone cells */
  /* Transparent polygons kept under the raster so zone-level click + hover
   * still work exactly as on the previous grid without visible squares. */
  function buildHazardZones() {
    Object.keys(C.HAZARDS).forEach((hz) => {
      const layer = L.geoJSON(LDI.data.raw.grid, {
        style: () => zoneStyle(false),
        onEachFeature: (feature, lyr) => {
          lyr.on("click", () => selectFeature(feature, lyr));
          lyr.on("mouseover", () => lyr.setStyle(zoneStyle(true)));
          lyr.on("mouseout", () => lyr.setStyle(zoneStyle(false)));
        },
      });
      hazardZoneGroups[hz] = layer;
    });
    map.addLayer(hazardZoneGroups[state().hazard]);
  }

  function zoneStyle(hover) {
    if (hover) {
      return { color: "#f0b429", weight: 2, fill: false, dashArray: "4 3", opacity: 1 };
    }
    return { color: "transparent", weight: 0, fill: true, fillColor: "#ffffff", fillOpacity: 0, opacity: 1 };
  }

  /* ----------------------------------------------- analysis grid lines */
  function buildAnalysisZones() {
    analysisZonesLayer = L.geoJSON(LDI.data.raw.grid, {
      style: { color: "#5d7d9c", weight: 1, opacity: 0.55, fill: false },
      interactive: false,
    });
  }

  function toggleAnalysisZones(on) {
    if (!analysisZonesLayer) buildAnalysisZones();
    if (on && !map.hasLayer(analysisZonesLayer)) analysisZonesLayer.addTo(map);
    if (!on && map.hasLayer(analysisZonesLayer)) map.removeLayer(analysisZonesLayer);
    refresh();
  }

  /* -------------------------------------------------- continuous raster */
  function buildRaster() {
    if (rasterOverlay) map.removeLayer(rasterOverlay);
    rasterOverlay = null;

    const hz = state().hazard;
    const yi = state().yearIndex;
    const cells = LDI.data.raw.grid.features;

    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    cells.forEach((f) => {
      f.geometry.coordinates[0].forEach((c) => {
        if (c[0] < x0) x0 = c[0];
        if (c[0] > x1) x1 = c[0];
        if (c[1] < y0) y0 = c[1];
        if (c[1] > y1) y1 = c[1];
      });
    });
    if (x0 === Infinity) return;

    const W = 1200, H = 1200;
    const sx = W / (x1 - x0), sy = H / (y1 - y0);
    const px = (lon) => (lon - x0) * sx;
    const py = (lat) => (y1 - lat) * sy;

    let cv;
    try {
      cv = document.createElement("canvas");
    } catch (e) {
      return;
    }
    const g = cv.getContext && cv.getContext("2d");
    if (!g || typeof g.beginPath !== "function") return; // headless / no-canvas env
    cv.width = W;
    cv.height = H;

    cells.forEach((f) => {
      const cls = LDI.data.hazardClass(f, hz, yi);
      g.fillStyle = C.CLASS_COLORS[cls];
      g.beginPath();
      f.geometry.coordinates[0].forEach((c, i) => {
        const X = px(c[0]), Y = py(c[1]);
        if (i === 0) g.moveTo(X, Y); else g.lineTo(X, Y);
      });
      g.closePath();
      g.fill();
    });

    /* smooth the squares into a continuous surface */
    g.globalCompositeOperation = "source-over";
    g.filter = "blur(12px)";
    g.drawImage(cv, 0, 0);

    /* clip to the real district boundary (bundle was cropped to it already) */
    const bnd = LDI.data.raw.boundary;
    g.filter = "none";
    g.globalCompositeOperation = "destination-in";
    if (bnd && bnd.features && bnd.features.length) {
      g.beginPath();
      bnd.features.forEach((f) => {
        f.geometry.coordinates[0].forEach((c, i) => {
          const X = px(c[0]), Y = py(c[1]);
          if (i === 0) g.moveTo(X, Y); else g.lineTo(X, Y);
        });
      });
      g.closePath();
      g.fill();
    }
    g.globalCompositeOperation = "source-over";

    const url = cv.toDataURL();
    const imgOpts = { opacity: 0.68 };
    if (riskPane) imgOpts.pane = "riskPane";
    rasterOverlay = L.imageOverlay(url, [[y0, x0], [y1, x1]], imgOpts).addTo(map);
  }

  /* -------------------------------------------------- hazard switching */
  function setHazard(hz) {
    if (!hazardZoneGroups[hz]) return;
    Object.keys(hazardZoneGroups).forEach((k) => {
      if (k !== hz && map.hasLayer(hazardZoneGroups[k])) map.removeLayer(hazardZoneGroups[k]);
    });
    if (!map.hasLayer(hazardZoneGroups[hz])) map.addLayer(hazardZoneGroups[hz]);
    refreshRaster();
    rebuildHotspots();
  }

  /* --------------------------------------------------------- year switch */
  function setYear(yi) {
    refreshRaster();
    rebuildHotspots();
    refresh();
  }

  function refreshRaster() {
    buildRaster();
    if (selectedLayer) {
      buildRaster(); // re-render with the same selection still highlighted
      refresh();
    }
  }

  /* ----------------------------------------------------- exposure layers */
  function buildInfraLayers() {
    const grid = LDI.data.raw.grid;
    const infra = LDI.data.raw.infra || { features: [] };

    popLayer = L.geoJSON(grid, {
      pointToLayer: (f, latlng) => {
        const r = 3 + 7 * Math.pow(Math.min(f.properties.pop / 45000, 1), 0.5);
        return L.circleMarker(latlng, {
          radius: r, stroke: false, fill: true,
          fillColor: "rgba(244,185,66,0.55)", fillOpacity: 0.7,
          title: "population",
        }).bindTooltip(
          `Pop: ${LDI.fmt.num(f.properties.pop)} &nbsp; ${f.properties.zone}`, { sticky: true }
        );
      },
    });

    roadsLayer = L.geoJSON(infra, {
      filter: (f) => f.properties.kind === "road",
      style: (f) => ({
        color: C.ROAD_COLORS[f.properties.class] || "#cbd5e1",
        weight: f.properties.class === "motorway" ? 3.5 : f.properties.class === "primary" ? 2.5 : 1.6,
        opacity: 0.95,
      }),
      onEachFeature: (f, lyr) => lyr.bindTooltip(f.properties.name || "", { sticky: true }),
    });

    /* permanent name labels on every road */
    roadLabels = L.layerGroup();
    infra.features
      .filter((f) => f.properties.kind === "road" && f.geometry.type === "LineString")
      .forEach((f) => {
        const pts = f.geometry.coordinates;
        const mid = pts[Math.floor(pts.length / 2)];
        roadLabels.addLayer(L.marker([mid[1], mid[0]], {
          icon: L.divIcon({
            className: "road-label",
            html: f.properties.name || "",
            iconSize: [0, 0],
          }),
        }));
      });

    hospitalsLayer = L.geoJSON(infra, {
      filter: (f) => f.properties.kind === "hospital",
      pointToLayer: (f, latlng) =>
        L.marker(latlng, {
          icon: L.divIcon({
            className: "inf-pin pin-hospital",
            html: "<span>H</span>",
            iconSize: [16, 16],
            iconAnchor: [8, 8],
          }),
        }).bindTooltip(f.properties.name || "", { sticky: true }),
    });

    schoolsLayer = L.geoJSON(infra, {
      filter: (f) => f.properties.kind === "school",
      pointToLayer: (f, latlng) =>
        L.marker(latlng, {
          icon: L.divIcon({
            className: "inf-pin pin-school",
            html: "<span>S</span>",
            iconSize: [14, 14],
            iconAnchor: [7, 7],
          }),
        }).bindTooltip(f.properties.name || "", { sticky: true }),
    });

    infraLayers = {
      population: popLayer,
      roads: () => { roadsLayer.addTo(map); roadLabels.addTo(map); },
      hospitals: hospitalsLayer,
      schools: schoolsLayer,
    };
  }

  function toggleExposure(key, on) {
    const layer = infraLayers[key];
    if (!layer) return;
    if (typeof layer === "function") {
      if (on) layer();
      else {
        map.removeLayer(roadsLayer);
        map.removeLayer(roadLabels);
      }
    } else {
      if (on && !map.hasLayer(layer)) layer.addTo(map);
      if (!on && map.hasLayer(layer)) map.removeLayer(layer);
    }
    refresh();
  }

  /* ------------------------------------------------------------ hotspots */
  function rebuildHotspots() {
    const keep = state().exposure.hotspots;
    if (hotspotsLayer) map.removeLayer(hotspotsLayer);
    hotspotsLayer = L.layerGroup();
    (LDI.data.hotspotsForYear(state().yearIndex) || []).forEach((h) => {
      const cls = h.level === "Very High" ? "hs-vh" : h.level === "High" ? "hs-high" : "hs-mod";
      const m = L.marker(h.centroid, {
        icon: L.divIcon({
          className: "hotspot-marker " + cls,
          html: String(h.id),
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
      });
      m.bindPopup(popupHTML(h, "hotspot"));
      m.on("click", () => panToHotspot(h));
      hotspotsLayer.addLayer(m);
    });
    if (keep) hotspotsLayer.addTo(map);
  }

  function toggleHotspots(on) {
    if (on && !map.hasLayer(hotspotsLayer)) hotspotsLayer.addTo(map);
    if (!on && map.hasLayer(hotspotsLayer)) map.removeLayer(hotspotsLayer);
    refresh();
  }

  function panToHotspot(h) {
    if (!h || !h.centroid) return;
    map.flyTo(h.centroid, Math.max(map.getZoom(), 10), { duration: 0.7 });
  }

  /* ------------------------------------------------- select / identify */
  function selectFeature(feature, lyr) {
    if (selectedLayer && selectedLayer.feature === feature) {
      clearSelection();
      return;
    }
    selectedLayer = lyr;
    highlightLayer.clearLayers();
    highlightLayer.addData({
      type: "Feature",
      geometry: feature.geometry,
      properties: {},
    });
    if (LDI.ui.renderZoneProfile) LDI.ui.renderZoneProfile(feature);
    if (LDI.ui.renderMapStats) LDI.ui.renderMapStats();
  }

  function clearSelection() {
    selectedLayer = null;
    if (highlightLayer) highlightLayer.clearLayers();
    if (LDI.ui.renderMapStats) LDI.ui.renderMapStats();
  }

  function getSelected() { return selectedLayer ? selectedLayer.feature : null; }

  /* ------------------------------------------------- popup content */
  function popupHTML(obj, kind) {
    if (kind === "hotspot") {
      return [
        `<b>Hotspot #${obj.id}</b> &mdash; ${obj.level} <small>(${obj.dominant})</small>`,
        `Area ${LDI.fmt.num(obj.area_km2)} km&sup2; &middot; Pop ${LDI.fmt.num(obj.pop)}`,
        `Hospitals ${obj.hospitals} &middot; Schools ${obj.schools} &middot; Roads ${obj.road_km} km`,
        `<span style="color:#8aa0bd">Click again to zoom there.</span>`,
      ].join("<br/>");
    }
    const yi = LDI.data.state.yearIndex;
    const p = obj.properties;
    const v = (h) => LDI.data.hazardValue(obj, h, yi);
    const cls = (h) => LDI.data.hazardClass(obj, h, yi);
    const pill = (h) => {
      const c = cls(h);
      return `<span class="level-pill lv-${c}">${LDI.fmt.pct(v(h) * 100)}</span>`;
    };
    return [
      `<b>${p.zone}</b> <small>(year ${LDI.data.years()[yi]})</small>`,
      `Flood ${pill("flood")} &nbsp; Drought ${pill("drought")} &nbsp; MHI ${pill("mhi")}`,
      `Pop ${LDI.fmt.num(p.pop)} &middot; Hospitals ${p.hospitals || 0} &middot; Schools ${p.schools || 0} &middot; Roads ${(p.road_km || 0).toFixed(1)} km`,
    ].join("<br/>");
  }

  /* ------------------------------------------------------- hud + legend */
  function refresh() {
    updateHud();
    updateMapStats();
    updateLegend();
  }

  function updateHud() {
    const hz = state().hazard;
    const hzCfg = C.HAZARDS[hz];
    const yi = state().yearIndex;
    const k = LDI.data.computeYearKpis();
    const el = LDI.$("#hud-main");
    if (el) el.textContent = `${hzCfg.label.toUpperCase()} · ${LDI.data.years()[yi]}`;
    const sub = LDI.$("#hud-sub");
    if (sub) {
      sub.textContent = `${LDI.fmt.num(LDI.data.raw.grid.features.length)} zones · mean ${LDI.fmt.pct(k[hz + "_risk_pct"])}`;
    }
  }

  function updateMapStats() {
    const el = LDI.$("#mapstats-list");
    if (!el) return;
    const yi = state().yearIndex;
    const hz = state().hazard;
    const k = LDI.data.computeYearKpis();
    const hc = LDI.data.yearHighCounts(hz, yi);
    const sel = getSelected();
    el.innerHTML =
      '<li><span class="k">Layer</span><span class="v">' + C.HAZARDS[hz].label + '</span></li>' +
      '<li><span class="k">Year</span><span class="v">' + LDI.data.years()[yi] + '</span></li>' +
      '<li><span class="k">Mean index</span><span class="v">' + LDI.fmt.pct(k[hz + "_risk_pct"]) + '</span></li>' +
      '<li><span class="k">High / V. High</span><span class="v">' + hc.high + ' / ' + hc.veryHigh + '</span></li>' +
      '<li><span class="k">Pop. exposed</span><span class="v">' + k.pop_exposed_very_high.toFixed(2) + ' M</span></li>' +
      (sel ? '<li><span class="k">Selected</span><span class="v">' + sel.properties.zone + '</span></li>' : '');
  }

  function updateLegend() {
    const body = LDI.$("#legend-body");
    if (!body) return;
    const hzCfg = C.HAZARDS[state().hazard];
    const b = C.CLASS_BREAKS;
    const ex = state().exposure;
    let html = `<div class="legend-scale">${hzCfg.label} &middot; ${LDI.data.years()[state().yearIndex]}</div>
      <div class="legend-row">
        <span class="legend-head">${hzCfg.label.toUpperCase()}</span>
      </div>`;
    for (let i = 0; i < 5; i++) {
      html += `<div class="legend-row">
        <span class="legend-swatch" style="background:${C.CLASS_COLORS[i]}"></span>
        <span>${C.CLASS_NAMES[i]}</span>
        <span class="lg-range">${b[i].toFixed(1)}–${b[i + 1].toFixed(1)}</span>
      </div>`;
    }
    const overlays = ex.population || ex.roads || ex.hospitals || ex.schools;
    if (overlays) {
      html += `<hr class="legend-sep"/>`;
      if (ex.population) html += legendInf("●", "#f4b942", "Population density");
      if (ex.roads) html += legendInf("━", "#e2843d", "Roads");
      if (ex.hospitals) html += legendInf("H", "#d65a4e", "Hospitals");
      if (ex.schools) html += legendInf("S", "#5b8db8", "Schools");
    }
    if (ex.hotspots) {
      html += `<hr class="legend-sep"/>`;
      html += legendInf("●", "#d65a4e", "Very High hotspot");
      html += legendInf("●", "#e8a13c", "High hotspot");
    }
    if (ex.zones) {
      html += `<hr class="legend-sep"/>`;
      html += legendInf("▦", "#5d7d9c", "Analysis zones");
    }
    if (ex.boundary) {
      html += `<hr class="legend-sep"/>`;
      html += legendInf("▢", "#173b5e", "Lahore District boundary");
    }
    body.innerHTML = html;
  }

  function legendInf(symbol, color, label) {
    return `<div class="legend-row">
      <span class="inf-symbol" style="background:${color}">${symbol}</span>
      <span>${label}</span>
    </div>`;
  }

  function wireLegendToggle() {
    const toggle = LDI.$("#legend-toggle");
    const legend = LDI.$("#legend");
    if (!toggle || !legend) return;
    toggle.addEventListener("click", () => {
      const collapsed = legend.classList.toggle("collapsed");
      toggle.setAttribute("aria-expanded", String(!collapsed));
    });
  }

  /* --------------------------------------------------------- public API */
  function invalidate() { if (map) map.invalidateSize(); }

  return {
    init, setBasemap, setHazard, setYear, toggleExposure, toggleHotspots,
    toggleAnalysisZones, toggleBoundary, panToHotspot, refresh, invalidate,
    getSelected, clearSelection,
  };
})();