/* ==========================================================================
 * LDI.app - bootstrap and event wiring for the command-center layout.
 * ========================================================================== */
(function () {

  const C = LDI.CONFIG;

  document.addEventListener("DOMContentLoaded", () => {

    /* 1. load dataset ------------------------------------------------ */
    LDI.data.load();

    const meta = LDI.data.raw.meta;
    if (meta.district && LDI.$("#district-chip")) LDI.$("#district-chip").textContent = meta.district;

    if (!window.L) {
      LDI.$("#map").innerHTML = "<div class='map-instruction'>Leaflet failed to load. Open with an internet connection.</div>";
    }
    if (!window.Chart) {
      const el = LDI.$("#chart-distribution");
      if (el) el.closest(".card").innerHTML += "<p class='card-note'>Chart.js failed to load - no internet connection.</p>";
    }

    /* 2. static renderings ------------------------------------------- */
    populateYearSelect();
    LDI.map.init();

    ui().renderRiskSummary();
    ui().renderStory();
    ui().renderQuickStats();
    ui().renderMapStats();
    ui().renderAlerts(LDI.data.raw.stats.alerts);
    ui().renderHotspots(LDI.data.hotspotsForYear(LDI.data.state.yearIndex));

    /* 3. controls ----------------------------------------------------- */
    wireNav();
    wireHazardSeg();
    wireOverlayChips();
    wireBasemapSeg();
    wireYearSelect();
    wirePanelToggles();
    wireAlertsDrawer();
    wireExport();
    wireExploreButton();
  });

  /* ------------------------------------------------------------ helpers */
  function ui() { return LDI.ui; }
  function charts() { return LDI.charts; }

  function populateYearSelect() {
    const sel = LDI.$("#year-select");
    if (!sel) return;
    const years = LDI.data.years();
    sel.innerHTML = years.map((y, i) =>
      '<option value="' + i + '"' + (i === LDI.data.state.yearIndex ? ' selected' : '') + '>' + y + '</option>'
    ).join("");
  }

  /* --------------------------------------------------------- view nav */
  const MAP_VIEWS = { overview: true, riskmap: true };

  function wireNav() {
    LDI.$$("#nav .nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => showView(btn.dataset.view));
    });
  }

  function showView(name) {
    LDI.$$("#nav .nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === name);
    });
    const mapish = name === "overview" || name === "riskmap";
    const target = mapish ? "#view-map" : "#view-" + name;
    LDI.$$("#workspace .view").forEach((v) => {
      v.hidden = ("#" + v.id) !== target;
    });
    LDI.$("#workspace").dataset.view = name;
    if (name === "analytics") {
      charts().updateDistribution();
      charts().updateTrend();
      charts().updateZones();
      charts().updateExtremes();
    }
    if (name === "exposure") {
      charts().updateExposure();
      charts().updateExpoZones();
    }
    requestAnimationFrame(() => {
      if (name === "analytics" || name === "exposure") charts().updateAll();
      if (LDI.map && LDI.map.invalidate) LDI.map.invalidate();
    });
  }

  function activate(containerSel, btnSel, key) {
    LDI.$(containerSel).querySelectorAll(btnSel).forEach((btn) => {
      btn.addEventListener("click", () => {
        LDI.$(containerSel).querySelectorAll(btnSel).forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        LDI.data.state[key] = btn.dataset[key];
        applyState();
      });
    });
  }

  function applyState() {
    LDI.map.setHazard(LDI.data.state.hazard);
    LDI.map.setBasemap(LDI.data.state.basemap);
    refreshSide();
    updateAllCharts();
  }

  function wireHazardSeg() {
    activate("#hazard-seg", ".hz-btn", "hazard");
    LDI.$$("#hazard-seg .hz-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.hazard === LDI.data.state.hazard);
    });
  }

  function wireOverlayChips() {
    LDI.$$("#overlay-chips .chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.layer;
        const on = !LDI.data.state.exposure[key];
        LDI.data.state.exposure[key] = on;
        btn.classList.toggle("active", on);
        if (key === "hotspots") LDI.map.toggleHotspots(on);
        else if (key === "zones") LDI.map.toggleAnalysisZones(on);
        else if (key === "boundary") LDI.map.toggleBoundary(on);
        else LDI.map.toggleExposure(key, on);
        refreshSide();
      });
    });
  }

  function wireBasemapSeg() {
    activate("#basemap-seg", ".bm-btn", "basemap");
    LDI.$$("#basemap-seg .bm-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.basemap === LDI.data.state.basemap);
    });
  }

  /* ------------------------------------------------------- year select */
  function wireYearSelect() {
    const sel = LDI.$("#year-select");
    sel.addEventListener("change", () => setYear(Number(sel.value)));
  }

  /* -------------------------------------------- collapsible side panels */
  function wirePanelToggles() {
    const mapView = LDI.$("#view-map");
    const specs = [
      ["toggle-controls", "controls", "ctl-collapsed"],
      ["toggle-insights", "insights", "ins-collapsed"],
    ];
    specs.forEach(([btnId, panelId, cls]) => {
      const btn = LDI.$("#" + btnId);
      const panel = LDI.$("#" + panelId);
      if (!btn || !panel || !mapView) return;
      btn.addEventListener("click", () => {
        const collapsed = panel.classList.toggle("collapsed");
        mapView.classList.toggle(cls, collapsed);
        btn.setAttribute("aria-expanded", String(!collapsed));
        btn.title = collapsed ? "Expand panel" : "Collapse panel";
        requestAnimationFrame(() => {
          if (LDI.map && LDI.map.invalidateSize) LDI.map.invalidateSize();
        });
      });
    });
  }

  function setYear(idx) {
    LDI.data.state.yearIndex = idx;
    const sel = LDI.$("#year-select");
    if (sel) sel.value = String(idx);
    LDI.map.setYear(idx);
    ui().renderHotspots(LDI.data.hotspotsForYear(idx));
    refreshSide();
    updateAllCharts();
  }
  window.LDI.setYear = setYear; // callable from chart clicks

  /* ------------------------------------------------------- side content */
  function refreshSide() {
    if (LDI.map && LDI.map.getSelected && LDI.map.getSelected()) {
      ui().renderZoneProfile(LDI.map.getSelected());
    } else {
      ui().renderRiskSummary();
    }
    ui().renderStory();
    ui().renderQuickStats();
    LDI.map.refresh(); // updates HUD + mapstats + legend
  }

  function updateAllCharts() {
    charts().updateDistribution();
    charts().updateTrend();
    charts().updateZones();
    charts().updateExtremes();
    charts().updateExposure();
    charts().updateExpoZones();
  }

  /* ------------------------------------------------------ alerts drawer */
  function wireAlertsDrawer() {
    const drawer = LDI.$("#alerts-drawer");
    const scrim = LDI.$("#scrim");
    const open = () => {
      drawer.classList.add("open");
      drawer.setAttribute("aria-hidden", "false");
      scrim.hidden = false;
    };
    const close = () => {
      drawer.classList.remove("open");
      drawer.setAttribute("aria-hidden", "true");
      scrim.hidden = true;
    };
    LDI.$("#btn-alerts").addEventListener("click", open);
    LDI.$("#btn-close-alerts").addEventListener("click", close);
    scrim.addEventListener("click", close);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && drawer.classList.contains("open")) close();
    });
  }

  /* ------------------------------------------------------------ export */
  function wireExport() {
    LDI.$("#btn-export").addEventListener("click", () => ui().exportReport());
  }

  /* -------------------------------------------------------- explore btn */
  function wireExploreButton() {
    const btn = LDI.$("#btn-explore");
    if (btn) btn.addEventListener("click", () => showView("riskmap"));
  }

  /* ------------------------------------------------- map invalidate */
  window.LDI.showMapView = () => showView("riskmap");
})();