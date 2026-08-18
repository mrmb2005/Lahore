/* ==========================================================================
 * LDI.app - bootstrap and event wiring.
 * ========================================================================== */
(function () {

  const C = LDI.CONFIG;
  let visitedTabs = new Set();

  document.addEventListener("DOMContentLoaded", () => {

    /* 1. load dataset ------------------------------------------------ */
    LDI.data.load();

    const meta = LDI.data.raw.meta;
    if (meta.name) LDI.$("#app-title").textContent = meta.name;
    if (meta.subtitle) LDI.$(".subtitle").textContent = meta.subtitle;
    if (meta.district) LDI.$("#district-chip").textContent = meta.district;

    if (!window.Chart) {
      LDI.$("#map").innerHTML = "<div class='map-instruction'>Chart.js failed to load - no internet connection.</div>";
    }
    if (!window.L) {
      alert("Leaflet failed to load. Open the dashboard with an internet connection.");
    }

    /* 2. initialise map + static renderings --------------------------- */
    LDI.map.init();

    const years = LDI.data.years();
    LDI.$("#year-min").textContent = years[0];
    LDI.$("#year-max").textContent = years[years.length - 1];
    LDI.$("#year-slider").max = String(years.length - 1);
    LDI.$("#year-slider").value = String(LDI.data.state.yearIndex);

    ui().renderKpis(LDI.data.computeYearKpis());
    ui().renderAlerts(LDI.data.raw.stats.alerts);
    ui().renderHotspots(LDI.data.raw.stats.hotspots);
    ui().initClock();

    /* 3. controls ----------------------------------------------------- */
    wireHazardSeg();
    wireBasemapSeg();
    wireExposureChecks();
    wireYearSlider();
    wireTabs();
    wireExport();
  });

  /* ------------------------------------------------------------ wiring */
  function ui() { return LDI.ui; }
  function charts() { return LDI.charts; }

  function wireHazardSeg() {
    LDI.$$("#hazard-seg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        LDI.$$("#hazard-seg .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        LDI.data.state.hazard = btn.dataset.hazard;
        LDI.map.setHazard(LDI.data.state.hazard);
        updateVisitedCharts();
      });
    });
  }

  function wireBasemapSeg() {
    LDI.$$("#basemap-seg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        LDI.$$("#basemap-seg .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        LDI.data.state.basemap = btn.dataset.basemap;
        LDI.map.setBasemap(LDI.data.state.basemap);
      });
    });
  }

  function wireExposureChecks() {
    LDI.$$(".controls input[type='checkbox']").forEach((chk) => {
      chk.addEventListener("change", () => {
        const key = chk.dataset.layer;
        LDI.data.state.exposure[key] = chk.checked;
        if (key === "hotspots") LDI.map.toggleHotspots(chk.checked);
        else LDI.map.toggleExposure(key, chk.checked);
      });
    });
  }

  function wireYearSlider() {
    const slider = LDI.$("#year-slider");
    slider.addEventListener("input", () => setYear(Number(slider.value)));
  }

  function setYear(idx) {
    LDI.data.state.yearIndex = idx;
    LDI.$("#year-slider").value = String(idx);
    LDI.$("#year-label").textContent = LDI.data.years()[idx];
    LDI.map.setYear(idx);
    ui().renderKpis(LDI.data.computeYearKpis(idx));
    const sel = LDI.map.getSelected();
    if (sel) ui().renderIdentify(sel);
    updateVisitedCharts();
  }
  window.LDI.setYear = setYear; // also callable from chart clicks

  function wireTabs() {
    LDI.$$("#insight-tabs .tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        LDI.$$("#insight-tabs .tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const name = tab.dataset.tab;
        LDI.$$(".tab-body").forEach((body) => { body.hidden = body.id !== "tab-" + name; });
        visitedTabs.add(name);
        updateTabChart(name);
        requestAnimationFrame(() => updateTabChart(name)); // recalc size once visible
      });
    });
  }

  function updateTabChart(name) {
    if (name === "distribution") charts().updateDistribution();
    if (name === "trend") charts().updateTrend();
    if (name === "zones") charts().updateZones();
    if (name === "exposure") charts().updateExposure();
  }

  function updateVisitedCharts() {
    visitedTabs.forEach((name) => updateTabChart(name));
  }

  function wireExport() {
    LDI.$("#btn-export").addEventListener("click", () => ui().exportReport());
  }
})();