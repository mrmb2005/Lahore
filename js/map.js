/* ==========================================================================
 * LDI.map - Leaflet rendering: hazard grids, exposure overlays, hotspots,
 * legend, basemaps, year-aware styling and click-to-identify.
 * ========================================================================== */
LDI.map = (function () {

  let map, baseLayer, hazardLayers = {}, infraLayers = {},
      popLayer, roadsLayer, hospitalsLayer, schoolsLayer, hotspotsLayer,
      highlightLayer, selectedLayer = null;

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

    setBasemap(state().basemap);
    buildHazardLayers();
    buildInfraLayers();
    buildHotspotMarkers();
    highlightLayer = L.geoJSON(null, {
      style: {
        color: "#22d3ee", weight: 2.5, fill: false, dashArray: "4 3",
      },
    }).addTo(map);

    refresh();
  }

  function state() { return LDI.data.state; }

  /* ------------------------------------------------------------- basemap */
  function setBasemap(name) {
    if (baseLayer) map.removeLayer(baseLayer);
    const cfg = C.BASEMAPS[name] || C.BASEMAPS.dark;
    baseLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
  }

  /* ------------------------------------------------- hazard grid layers */
  function buildHazardLayers() {
    Object.keys(C.HAZARDS).forEach((hz) => {
      const layer = L.geoJSON(LDI.data.raw.grid, {
        style: () => hazardStyle(hz, null),
        onEachFeature: (feature, lyr) => {
          lyr.on("click", () => selectFeature(feature, lyr));
          lyr.on("mouseover", () => lyr.setStyle(hazardStyle(hz, feature, true)));
          lyr.on("mouseout", () => lyr.setStyle(hazardStyle(hz, feature, false)));
        },
      });
      // keep zoning boundaries subtle on top
      layer.bringToBack().addTo(map);
      hazardLayers[hz] = layer;
    });
    map.removeLayer(hazardLayers.drought);
    map.removeLayer(hazardLayers.mhi);
  }

  function hazardStyle(hz, feat, hover) {
    const p = (feat || {}).properties || {};
    const yi = LDI.data.state.yearIndex;
    const hzCfg = C.HAZARDS[hz];
    const cls = (feat ? p[hzCfg.classKey] && p[hzCfg.classKey][yi] : null) || 0;
    const fill = C.CLASS_COLORS[cls] || "#333";
    const isSel = selectedLayer && feat && selectedLayer.feature === feat;
    const op = hover ? 0.95 : 0.82;
    const weight = isSel ? 2.5 : 0.4;
    return {
      color: isSel ? "#22d3ee" : "rgba(15,23,42,0.55)",
      weight,
      fillColor: fill,
      fillOpacity: op,
      opacity: 1,
    };
  }

  function restyleHazard(hz) {
    hazardLayers[hz].eachLayer((lyr) => {
      lyr.setStyle(hazardStyle(hz, lyr.feature));
    });
  }

  function setHazard(hz) {
    if (!hazardLayers[hz]) return;
    Object.keys(hazardLayers).forEach((k) => {
      if (k !== hz && map.hasLayer(hazardLayers[k])) map.removeLayer(hazardLayers[k]);
    });
    if (!map.hasLayer(hazardLayers[hz])) {
      hazardLayers[hz].addTo(map);
      hazardLayers[hz].bringToBack();
    }
    refresh();
  }

  function setYear(yi) {
    Object.keys(hazardLayers).forEach((hz) => restyleHazard(hz));
    refreshSelectedPopup();
    refresh();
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
          fillColor: "rgba(251,191,36,0.55)", fillOpacity: 0.7,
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
      onEachFeature: (f, lyr) => lyr.bindTooltip(f.properties.name, { sticky: true }),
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
        }).bindTooltip(f.properties.name, { sticky: true }),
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
        }).bindTooltip(f.properties.name, { sticky: true }),
    });

    infraLayers = { population: popLayer, roads: roadsLayer, hospitals: hospitalsLayer, schools: schoolsLayer };
  }

  function toggleExposure(key, on) {
    const layer = infraLayers[key];
    if (!layer) return;
    if (on && !map.hasLayer(layer)) layer.addTo(map);
    if (!on && map.hasLayer(layer)) map.removeLayer(layer);
    refreshLegend();
  }

  /* ------------------------------------------------------------ hotspots */
  function buildHotspotMarkers() {
    hotspotsLayer = L.layerGroup();
    const stats = LDI.data.raw.stats;
    (stats.hotspots || []).forEach((h) => {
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
  }

  function toggleHotspots(on) {
    if (on && !map.hasLayer(hotspotsLayer)) hotspotsLayer.addTo(map);
    if (!on && map.hasLayer(hotspotsLayer)) map.removeLayer(hotspotsLayer);
    refreshLegend();
  }

  function panToHotspot(h) {
    map.flyTo(h.centroid, Math.max(map.getZoom(), 10), { duration: 0.7 });
  }

  /* ------------------------------------------------- select / identify */
  function selectFeature(feature, lyr) {
    if (selectedLayer && selectedLayer === lyr) {
      // second click on same cell closes the selection
    }
    selectedLayer = lyr;
    highlightLayer.clearLayers();
    highlightLayer.addData({
      type: "Feature",
      geometry: feature.geometry,
      properties: {},
    });
    Object.keys(hazardLayers).forEach((hz) => restyleHazard(hz));
    const content = popupHTML(feature, "cell");
    lyr.bindPopup(content, { offset: [0, -6] }).openPopup();
    renderIdentify(feature);
    refreshSelectedPopup();
  }

  function renderIdentify(feature) {
    if (typeof LDI.ui === "object" && LDI.ui.renderIdentify) LDI.ui.renderIdentify(feature);
  }

  function refreshSelectedPopup() {
    if (!selectedLayer) return;
    selectedLayer.setPopupContent(popupHTML(selectedLayer.feature, "cell"));
  }

  /* ------------------------------------------------- popup content */
  function popupHTML(obj, kind) {
    const yi = LDI.data.state.yearIndex;
    const year = LDI.data.years()[yi];
    if (kind === "hotspot") {
      return [
        `<b>Hotspot #${obj.id}</b> &mdash; ${obj.level} <small>(${obj.dominant})</small>`,
        `Area ${LDI.fmt.num(obj.area_km2)} km² &middot; Pop ${LDI.fmt.num(obj.pop)}`,
        `Hospitals ${obj.hospitals} &middot; Schools ${obj.schools} &middot; Roads ${obj.road_km} km`,
        `<span style="color:#8aa0bd">Click again to zoom there.</span>`,
      ].join("<br/>");
    }
    const p = obj.properties;
    const v = (h) => LDI.data.hazardValue(obj, h, yi);
    const cls = (h) => LDI.data.hazardClass(obj, h, yi);
    const pill = (h) => {
      const c = cls(h);
      return `<span class="level-pill lv-${c}">${LDI.fmt.pct(v(h) * 100)}</span>`;
    };
    return [
      `<b>${p.zone}</b> <small>(year ${year})</small>`,
      `Flood ${pill("flood")} &nbsp; Drought ${pill("drought")} &nbsp; MHI ${pill("mhi")}`,
      `Pop ${LDI.fmt.num(p.pop)} &middot; Hospitals ${p.hospitals || 0} &middot; Schools ${p.schools || 0} &middot; Roads ${(p.road_km || 0).toFixed(1)} km`,
    ].join("<br/>");
  }

  /* ------------------------------------------------------- hud + legend */
  function refresh() {
    LDI.data.state;
    const hz = state().hazard;
    const hzCfg = C.HAZARDS[hz];
    LDI.$("#hud-hazard").textContent = `${hzCfg.label.toUpperCase()} — ${LDI.data.years()[LDI.data.state.yearIndex]}`;
    const n = LDI.data.raw.grid.features.length;
    LDI.$("#hud-cells").textContent = `${LDI.fmt.num(n)} zones · mean ${LDI.fmt.pct(LDI.data.computeYearKpis()[hz + "_risk_pct"])}`;
    refreshLegend();
  }

  function refreshLegend() {
    const el = LDI.$("#legend");
    const hzCfg = C.HAZARDS[state().hazard];
    const b = C.CLASS_BREAKS;
    let html = `<div class="legend-head">${hzCfg.icon} ${hzCfg.label.toUpperCase()}</div>`;
    for (let i = 0; i < 5; i++) {
      html += `<div class="legend-row">
        <span class="legend-swatch" style="background:${C.CLASS_COLORS[i]}"></span>
        <span>${C.CLASS_NAMES[i]}</span>
        <span class="lg-range">${b[i].toFixed(1)}–${b[i + 1].toFixed(1)}</span>
      </div>`;
    }
    const ex = state().exposure;
    const vis = Object.keys(ex).filter((k) => k !== "hotspots" && ex[k]);
    if (vis.length) {
      html += `<hr class="legend-sep"/>`;
      vis.forEach((k) => {
        if (k === "population") html += legendInf("⚪", "#fbbf24", "Population density (grid)");
        if (k === "roads") html += legendInf("━", "#fb923c", "Roads");
        if (k === "hospitals") html += legendInf("H", "#f87171", "Hospitals");
        if (k === "schools") html += legendInf("S", "#60a5fa", "Schools");
      });
    }
    if (ex.hotspots) {
      html += `<hr class="legend-sep"/>`;
      html += legendInf("●", "#f87171", "Very High hotspot");
      html += legendInf("●", "#f97316", "High hotspot");
    }
    el.innerHTML = html;
  }

  function legendInf(symbol, color, label) {
    return `<div class="legend-row">
      <span class="inf-symbol" style="background:${color};color:#0b1424;font-weight:700">${symbol}</span>
      <span>${label}</span>
    </div>`;
  }

  return {
    init, setBasemap, setHazard, setYear, toggleExposure, toggleHotspots,
    panToHotspot, selectFeature, refresh,
    getSelected: () => (selectedLayer ? selectedLayer.feature : null),
    clearSelection: () => { selectedLayer = null; highlightLayer.clearLayers(); },
  };
})();