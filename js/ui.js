/* ==========================================================================
 * LDI.ui - right-rail rendering: district summary, story, quick stats,
 * map readout, zone profile, alerts, hotspots, export.
 * ========================================================================== */
LDI.ui = (function () {

  const G = () => LDI.data;
  const C = () => LDI.CONFIG;
  LDI.data; // intellisense

  /* ------------------------------------------------------- risk summary */
  function renderRiskSummary() {
    const el = LDI.$("#context");
    if (!el) return;
    const k = G().computeYearKpis();
    const y = G().years()[G().state.yearIndex];
    el.innerHTML =
      '<div class="ctx-row">' +
        '<div class="ctx-title">District Risk Summary</div>' +
        '<div class="ctx-year">' + y + '</div>' +
      '</div>' +
      '<div class="risk-meters">' +
        meter("flood", "Flood", k.flood_risk_pct) +
        meter("drought", "Drought", k.drought_risk_pct) +
        meter("mhi", "Multi-Hazard", k.mhi_pct) +
      '</div>' +
      '<div class="ctx-grid">' +
        cell("Pop. exposed", k.pop_exposed.toFixed(2) + '<small> M</small>') +
        cell("High+ area", LDI.fmt.num(k.high_risk_area_km2) + '<small> km&sup2;</small>') +
        cell("Critical assets", LDI.fmt.num(k.critical_assets)) +
        cell("Roads exposed", k.roads_exposed_km.toFixed(1) + '<small> km</small>') +
      '</div>';
  }

  function meter(key, label, pct) {
    const c = key === "flood" ? C().HAZARDS.flood.color
            : key === "drought" ? C().HAZARDS.drought.color
            : C().HAZARDS.mhi.color;
    return '<div class="rm">' +
      '<span class="rm-label">' + label + '</span>' +
      '<div class="rm-track"><div class="rm-fill" style="width:' + pct.toFixed(1) + '%;background:' + c + '"></div></div>' +
      '<span class="rm-val">' + pct.toFixed(1) + '%</span>' +
    '</div>';
  }

  function cell(label, value) {
    return '<div class="ctx-cell"><div class="cc-label">' + label + '</div><div class="cc-value">' + value + '</div></div>';
  }

  /* ------------------------------------------------------- zone profile */
  function renderZoneProfile(feature) {
    const el = LDI.$("#context");
    if (!el || !feature) return;
    const yi = G().state.yearIndex;
    const d = G().dominant(feature, yi);
    const p = feature.properties;
    const trendText = d.trend === "up" ? "\u25B2 up" : d.trend === "down" ? "\u25BC down" : "\u2192 stable";
    el.innerHTML =
      '<div class="ctx-row">' +
        '<div class="ctx-title">' + p.zone + '</div>' +
        '<div class="ctx-year">' + G().years()[yi] + '</div>' +
      '</div>' +
      '<button class="mp-link" id="ctx-back" type="button">&larr; District summary</button>' +
      '<div class="risk-meters">' +
        meter("flood", "Flood", G().hazardValue(feature, "flood", yi) * 100) +
        meter("drought", "Drought", G().hazardValue(feature, "drought", yi) * 100) +
        meter("mhi", "Multi-Hazard", G().hazardValue(feature, "mhi", yi) * 100) +
      '</div>' +
      '<div class="ctx-trend">Dominant risk <b>' + C().CLASS_NAMES[d.topClass] + '</b> &middot; ' +
        '<span class="trend-pill ' + d.trend + '">' + trendText + '</span>' +
        ' vs ' + G().years()[Math.max(0, yi - 1)] + '</div>' +
      '<div class="ctx-grid" style="margin-top:10px">' +
        cell("Population", LDI.fmt.num(p.pop)) +
        cell("Area", (p.area_km2 || 0).toFixed(1) + '<small> km&sup2;</small>') +
        cell("Hospitals", String(p.hospitals || 0)) +
        cell("Schools", String(p.schools || 0)) +
        cell("Roads", (p.road_km || 0).toFixed(1) + '<small> km</small>') +
        cell("Built-up", (p.built_area_km2 || 0).toFixed(1) + '<small> km&sup2;</small>') +
      '</div>';
    const back = LDI.$("#ctx-back");
    if (back) {
      back.addEventListener("click", () => {
        if (LDI.map && LDI.map.clearSelection) LDI.map.clearSelection();
        renderRiskSummary();
        renderMapStats();
      });
    }
  }

  /* ------------------------------------------------------------- story */
  function renderStory() {
    const el = LDI.$("#story");
    if (!el) return;
    const yi = G().state.yearIndex;
    const hz = G().state.hazard;
    const k = G().computeYearKpis();
    const hc = G().yearHighCounts(hz, yi);
    const hzCfg = C().HAZARDS[hz];
    el.innerHTML =
      hzCfg.label + ' sits at <b>' + k[hz + "_risk_pct"] + '%</b> district mean &ndash; ' +
      (hc.high + hc.veryHigh) + ' of ' + hc.total + ' zones rank <b>High / Very High</b>, ' +
      'exposing <b>' + k.pop_exposed_very_high.toFixed(2) + 'M</b> people. ' +
      'Drought dominates the southern zones while flood peaks along the Ravi corridor; ' +
      'switch year to track how the balance shifts.';
  }

  /* ---------------------------------------------------------- mapstats */
  function renderMapStats() {
    const el = LDI.$("#mapstats-list");
    if (!el) return;
    const yi = G().state.yearIndex;
    const hz = G().state.hazard;
    const k = G().computeYearKpis();
    const hc = G().yearHighCounts(hz, yi);
    const selSel = LDI.map && LDI.map.getSelected ? LDI.map.getSelected() : null;
    el.innerHTML =
      '<li><span class="k">Layer</span><span class="v">' + C().HAZARDS[hz].label + '</span></li>' +
      '<li><span class="k">Year</span><span class="v">' + G().years()[yi] + '</span></li>' +
      '<li><span class="k">Mean index</span><span class="v">' + LDI.fmt.pct(k[hz + "_risk_pct"]) + '</span></li>' +
      '<li><span class="k">High / V. High</span><span class="v">' + hc.high + ' / ' + hc.veryHigh + '</span></li>' +
      '<li><span class="k">Pop. exposed</span><span class="v">' + k.pop_exposed_very_high.toFixed(2) + ' M</span></li>' +
      (selSel ? '<li><span class="k">Selected</span><span class="v">' + selSel.properties.zone + '</span></li>' : '');
  }

  /* --------------------------------------------------------- quickstats */
  function renderQuickStats() {
    const el = LDI.$("#quick-stats");
    if (!el) return;
    const k = G().computeYearKpis();
    const hc = G().yearHighCounts("drought", G().state.yearIndex);
    el.innerHTML =
      quickStat(k.flood_risk_pct.toFixed(1) + "%", "Flood mean") +
      quickStat(k.drought_risk_pct.toFixed(1) + "%", "Drought mean") +
      quickStat(String(hc.high + hc.veryHigh), "High+ drought zones") +
      quickStat(k.pop_exposed_very_high.toFixed(2) + "M", "Pop. (High+)");
  }

  function quickStat(value, label) {
    return '<div class="quick-stat"><div class="qs-value">' + value + '</div><div class="qs-label">' + label + '</div></div>';
  }

  /* ------------------------------------------------------------- alerts */
  function renderAlerts(alerts) {
    const body = LDI.$("#alerts-body");
    if (body) {
      body.innerHTML = alerts.map((a) =>
        '<div class="alert alert-' + a.level + '">' +
          '<div class="a-title">' + a.title + ' <span class="a-time">&middot; ' + a.time + '</span></div>' +
          '<div class="a-msg">' + a.message + '</div>' +
        '</div>'
      ).join("");
    }
    const critical = alerts.filter((a) => a.level === "critical").length;
    const badge = LDI.$("#alerts-badge");
    if (badge) {
      badge.textContent = String(critical);
      badge.hidden = critical === 0;
    }
  }

  /* ------------------------------------------------------------ hotspots */
  function renderHotspots(hotspots) {
    const body = LDI.$("#hotspot-table-body");
    if (!body) return;
    const levelClass = (lv) => ({ "Very High": "lv-4", "High": "lv-3", "Moderate": "lv-2", "Low": "lv-1" }[lv] || "lv-0");
    if (!hotspots.length) {
      body.innerHTML = '<tr><td colspan="9" class="hs-empty">No high-risk hotspots detected in ' +
        G().years()[G().state.yearIndex] + '. Switch year to compare.</td></tr>';
      return;
    }
    body.innerHTML = hotspots.map((h, i) =>
      '<tr>' +
        '<td class="hs-name"><strong>' + (h.name || ('Hotspot #' + h.id)) + '</strong></td>' +
        '<td><span class="level-pill ' + levelClass(h.level) + '">' + h.level + '</span></td>' +
        '<td>' + h.dominant + '</td>' +
        '<td class="num">' + LDI.fmt.num(h.area_km2) + ' km&sup2;</td>' +
        '<td class="num">' + LDI.fmt.num(h.pop) + '</td>' +
        '<td>' + assetNames(h.hospital_names, h.hospitals) + '</td>' +
        '<td>' + assetNames(h.school_names, h.schools) + '</td>' +
        '<td>' + assetNames(h.road_names, null) + '</td>' +
        '<td><button class="hs-btn" data-hot="' + h.id + '">Go</button></td>' +
      '</tr>'
    ).join("");

    LDI.$$("#hotspot-table-body .hs-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const h = hotspots.find((x) => x.id === Number(btn.dataset.hot));
        if (h && LDI.map && LDI.map.panToHotspot) LDI.map.panToHotspot(h);
      });
    });
  }

  function assetNames(names, count) {
    names = names || [];
    if (names.length) {
      return '<span class="asset-names" title="' + names.join(", ") + '">' + names.join(", ") + '</span>';
    }
    return '<span class="asset-names empty">' + (count != null ? count : "&mdash;") + '</span>';
  }

  /* -------------------------------------------------------------- export */
  function exportReport() {
    const raw = G().raw;
    const s = raw.stats;
    const k = s.kpis;
    const y = raw.meta.years[G().state.yearIndex];
    const years = raw.meta.years;

    const L = (str) => str + "\n";
    const hr = "--------------------------------------------------------------";
    let out = "";
    out += L("LAHORE DISASTER INTELLIGENCE & RISK MONITORING SYSTEM");
    out += L(raw.meta.district || "Lahore District, Punjab, Pakistan");
    out += L("Generated: " + new Date().toUTCString());
    out += L(hr);
    out += L("KEY INDICATORS (" + y + ")");
    out += L("  Flood Risk Index        : " + k.flood_risk_pct + "%");
    out += L("  Drought Risk Index      : " + k.drought_risk_pct + "%");
    out += L("  Multi-Hazard Index      : " + k.mhi_pct + "%");
    out += L("  Population at Risk      : " + k.pop_exposed + " M (" + k.pop_exposed_very_high + " M in High+)");
    out += L("  Critical Assets Exposed : " + k.critical_assets + " (hospitals+schools, High+)");
    out += L("  Roads Exposed           : " + k.roads_exposed_km + " km");
    out += L("  High-Risk Area          : " + k.high_risk_area_km2 + " km2");
    out += L(hr);
    out += L("TREND (2015-" + years[years.length - 1] + ", district mean %)");
    out += L("  Years : " + years.join(" | "));
    out += L("  Flood : " + s.trends.flood.map((v) => v.toFixed(1)).join(" | "));
    out += L("  Drought: " + s.trends.drought.map((v) => v.toFixed(1)).join(" | "));
    out += L("  MHI   : " + s.trends.mhi.map((v) => v.toFixed(1)).join(" | "));
    out += L(hr);
    out += L("ADMINISTRATIVE COMPARISON");
    s.zones.forEach((z) => {
      out += L("  " + z.zone.padEnd(12) + " flood " + String(z.flood_pct).padStart(5) + "%  drought " + String(z.drought_pct).padStart(5) + "%  mhi " + String(z.mhi_pct).padStart(5) + "%  pop " + z.pop.toLocaleString());
    });
    out += L(hr);
    out += L("TOP DISASTER HOTSPOTS (" + y + ")");
    G().hotspotsForYear(G().state.yearIndex).slice(0, 10).forEach((h) => {
      out += L("  #" + h.id + " " + (h.name || "").padEnd(9) + " " + h.level.padEnd(9) + " [" + h.dominant + "] " + h.area_km2 + " km2  pop " + h.pop.toLocaleString() + "  hosp " + h.hospitals + "  sch " + h.schools + "  road " + h.road_km + " km");
      const all = (h.hospital_names || []).concat(h.school_names || []).concat(h.road_names || []);
      out += L("      assets: " + (all.join(", ") || "none"));
    });
    out += L(hr);
    out += L("ALERTS");
    s.alerts.forEach((a) => {
      out += L("  [" + (a.level || "").toUpperCase() + "] " + a.title + ": " + a.message);
    });
    out += L("");
    out += L("Source: " + (raw.meta.source || "Google Earth Engine"));

    const blob = new Blob([out], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "lahore_disaster_report_" + y + ".txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return {
    renderRiskSummary, renderZoneProfile, renderStory,
    renderMapStats, renderQuickStats, renderAlerts, renderHotspots, exportReport,
  };
})();