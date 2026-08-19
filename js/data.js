/* ==========================================================================
 * LDI.data - loads, normalises and caches the dataset.
 *
 * The bundle (window.LAHORE_DATA) is written by tools/ and contains:
 *   meta  -> title, years, district, bounds
 *   grid  -> GeoJSON FeatureCollection of risk cells
 *   infra -> GeoJSON FeatureCollection (hospitals, schools, roads)
 *   stats -> KPI cards, distributions, trends, zones, hotspots, alerts
 * ========================================================================== */
LDI.data = (function () {

  let raw = null;
  let state = {
    hazard: "flood",
    yearIndex: null,
    exposure: { population: false, roads: false, hospitals: false, schools: false, hotspots: false, zones: false, boundary: true },
    basemap: "streets",
    selected: null,
  };

  function load() {
    raw = window.LAHORE_DATA;
    if (!raw) {
      throw new Error("dashboard_data.js not loaded. Run tools/generate_data.py first.");
    }
    const years = raw.meta.years || [];
    state.yearIndex = years.length - 1;
    state.years = years.slice();
    cacheGrid();
    return raw;
  }

  /* Pre-compute per-cell per-year classes and values so year-switching on the
   * map is a pure lookup (no re-scanning of trends each slider tick). */
  function cacheGrid() {
    const opt = LDI.CONFIG.HAZARDS;
    raw.grid.features.forEach((feat) => {
      const p = feat.properties;
      p.cx = feat.geometry.coordinates[0].reduce((s, c) => s + c[0], 0) / feat.geometry.coordinates[0].length;
      p.cy = feat.geometry.coordinates[0].reduce((s, c) => s + c[1], 0) / feat.geometry.coordinates[0].length;
      Object.keys(opt).forEach((hz) => {
        const trend = p[opt[hz].trendKey] || [];
        p[opt[hz].classKey] = trend.map((v) => classOf(v));
      });
    });
  }

  function classOf(v) {
    const b = LDI.CONFIG.CLASS_BREAKS;
    for (let i = 0; i < 5; i++) if (v <= b[i + 1]) return i;
    return 4;
  }

  /* value of hazard for a feature in a given year */
  function hazardValue(feat, hazard, yearIndex) {
    const trend = feat.properties[LDI.CONFIG.HAZARDS[hazard].trendKey];
    if (Array.isArray(trend) && trend.length) {
      return trend[yearIndex == null ? state.yearIndex : yearIndex];
    }
    return feat.properties[LDI.CONFIG.HAZARDS[hazard].key] || 0;
  }

  function hazardClass(feat, hazard, yearIndex) {
    const arr = feat.properties[LDI.CONFIG.HAZARDS[hazard].classKey];
    if (arr && arr.length) return arr[yearIndex == null ? state.yearIndex : yearIndex];
    return classOf(hazardValue(feat, hazard, yearIndex));
  }

  /* District-level KPIs for an arbitrary year, computed live from the grid. */
  function computeYearKpis(yearIndex) {
    const yi = yearIndex == null ? state.yearIndex : yearIndex;
    let floodSum = 0, droughtSum = 0, mhiSum = 0, n = 0;
    let popMod = 0, popHigh = 0, assetsHigh = 0, roadHigh = 0, areaHighFlood = 0, areaHot = 0;
    raw.grid.features.forEach((f) => {
      const p = f.properties;
      n++;
      floodSum += hazardValue(f, "flood", yi);
      droughtSum += hazardValue(f, "drought", yi);
      mhiSum += hazardValue(f, "mhi", yi);
      const fc = hazardClass(f, "flood", yi);
      if (fc >= 2) popMod += p.pop;
      if (fc >= 3) {
        popHigh += p.pop;
        assetsHigh += (p.hospitals || 0) + (p.schools || 0);
        roadHigh += p.road_km || 0;
        areaHighFlood += p.area_km2 || 0;
      }
      const dc = hazardClass(f, "drought", yi);
      if (Math.max(fc, dc) >= 3) areaHot += p.area_km2 || 0;
    });
    return {
      flood_risk_pct: +(100 * floodSum / n).toFixed(1),
      drought_risk_pct: +(100 * droughtSum / n).toFixed(1),
      mhi_pct: +(100 * mhiSum / n).toFixed(1),
      pop_exposed: +(popMod / 1e6).toFixed(2),
      pop_exposed_very_high: +(popHigh / 1e6).toFixed(2),
      critical_assets: assetsHigh,
      roads_exposed_km: +roadHigh.toFixed(1),
      high_risk_area_km2: +areaHot.toFixed(1),
    };
  }

  /* exposure within High+ flood zones, used by the Exposure chart */
  function exposureSummary(yearIndex) {
    const yi = yearIndex == null ? state.yearIndex : yearIndex;
    let pop = 0, hosp = 0, sch = 0, road = 0;
    raw.grid.features.forEach((f) => {
      const p = f.properties;
      if (hazardClass(f, "flood", yi) >= 3) {
        pop += p.pop;
        hosp += p.hospitals || 0;
        sch += p.schools || 0;
        road += p.road_km || 0;
      }
    });
    return {
      pop: +(pop / 1e6).toFixed(2),
      hospitals: hosp,
      schools: sch,
      road_km: +road.toFixed(1),
    };
  }

  function distributionFor(hazard, yearIndex) {
    const yi = yearIndex == null ? state.yearIndex : yearIndex;
    const dist = [0, 0, 0, 0, 0];
    raw.grid.features.forEach((f) => {
      dist[hazardClass(f, hazard, yi)]++;
    });
    return dist;
  }

  /* high / very-high zone counts for a hazard + year */
  function yearHighCounts(hazard, yearIndex) {
    const yi = yearIndex == null ? state.yearIndex : yearIndex;
    const dist = distributionFor(hazard, yi);
    return {
      high: dist[3],
      veryHigh: dist[4],
      total: dist.reduce((a, b) => a + b, 0),
    };
  }

  /* dominant risk class + trend for a zone in a year (vs previous year) */
  function dominant(feature, yearIndex) {
    const yi = yearIndex == null ? state.yearIndex : yearIndex;
    const cls = (h) => hazardClass(feature, h, yi);
    const topClass = Math.max(cls("flood"), cls("drought"), cls("mhi"));
    const prev = Math.max(0, yi - 1);
    const prevClass = Math.max(
      hazardClass(feature, "flood", prev),
      hazardClass(feature, "drought", prev),
      hazardClass(feature, "mhi", prev)
    );
    return {
      topClass,
      trend: topClass > prevClass ? "up" : topClass < prevClass ? "down" : "stable",
    };
  }

  /* hotspots for one year (already cropped to the district boundary by tools/) */
  function hotspotsForYear(yearIndex) {
    const yi = yearIndex == null ? state.yearIndex : yearIndex;
    const bucket = raw.stats && raw.stats.hotspots_by_year;
    if (bucket) {
      const year = state.years[yi];
      return bucket[String(year)] || bucket[year] || [];
    }
    return raw.stats.hotspots || [];
  }

  const api = {
    load, state, get raw() { return raw; },
    years: () => state.years,
    hazardValue, hazardClass, computeYearKpis, exposureSummary, distributionFor,
    yearHighCounts, dominant, hotspotsForYear,
  };
  return api;
})();