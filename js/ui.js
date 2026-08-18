/* ==========================================================================
 * LDI.ui - rendering for KPI cards, alerts, hotspot ranking, identify panel,
 * zone table, live clock and the report exporter.
 * ========================================================================== */
LDI.ui = (function () {

  const C = LDI.CONFIG;
  const G = () => LDI.data;

  /* ---------------------------------------------------------------- KPIs */
  function renderKpis(kpis) {
    const y = LDI.data.years()[LDI.data.state.yearIndex];
    setKpi("flood", LDI.fmt.pct(kpis.flood_risk_pct), `district mean · ${y}`);
    setKpi("drought", LDI.fmt.pct(kpis.drought_risk_pct), `district mean · ${y}`);
    setKpi("mhi", LDI.fmt.pct(kpis.mhi_pct), `0.5×Flood + 0.5×Drought · ${y}`);
    setKpi("pop", kpis.pop_exposed.toFixed(2), `${kpis.pop_exposed_very_high.toFixed(2)}M in High+ · ${y}`);
    setKpi("assets", LDI.fmt.num(kpis.critical_assets), `${LDI.fmt.num(kpis.roads_exposed_km)} km road exposed · ${y}`);
    setKpi("area", LDI.fmt.num(kpis.high_risk_area_km2), `flood+drought hotspots (≥High) · ${y}`);
  }

  function setKpi(key, value, sub) {
    const card = document.querySelector(`.kpi-card[data-kpi="${key}"]`);
    if (!card) return;
    card.querySelector(".kpi-value span").textContent = value;
    card.querySelector(".kpi-sub").textContent = sub || "";
  }

  /* -------------------------------------------------------------- alerts */
  function renderAlerts(alerts) {
    const icons = { critical: "🔴", warning: "🟠", info: "🔵" };
    LDI.$("#alerts-feed").innerHTML = alerts.map((a) => `
      <div class="alert alert-${a.level}">
        <span class="a-icon">${icons[a.level] || "🔵"}</span>
        <div>
          <div class="a-title">${a.title} <span class="a-time">· ${a.time}</span></div>
          <div class="a-msg">${a.message}</div>
        </div>
      </div>`).join("");
  }

  /* ------------------------------------------------------------ hotspots */
  function renderHotspots(hotspots) {
    const levelClass = (lv) => ({ "Very High": "lv-4", "High": "lv-3", "Moderate": "lv-2", "Low": "lv-1" }[lv] || "lv-0");
    LDI.$("#hotspot-table-body").innerHTML = hotspots.map((h) => `
      <tr>
        <td class="num">#${h.id}</td>
        <td><span class="level-pill ${levelClass(h.level)}">${h.level}</span></td>
        <td>${h.dominant}</td>
        <td class="num">${h.area_km2}</td>
        <td class="num">${LDI.fmt.num(h.pop)}</td>
        <td class="num">${h.hospitals}</td>
        <td class="num">${h.schools}</td>
        <td class="num">${h.road_km}</td>
        <td><button class="hs-btn" data-hot="${h.id}" ${hotspots.length > 1 ? "" : "hidden"}>zoom</button></td>
      </tr>`).join("");

    LDI.$$("#hotspot-table-body .hs-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const h = hotspots.find((x) => x.id === Number(btn.dataset.hot));
        if (h && LDI.map && LDI.map.panToHotspot) LDI.map.panToHotspot(h);
      });
    });
  }

  /* ------------------------------------------------------------- identify */
  function renderIdentify(feature) {
    if (!feature) {
      LDI.$("#identify").hidden = true;
      LDI.$("#identify-empty").hidden = false;
      return;
    }
    LDI.$("#identify-empty").hidden = true;
    LDI.$("#identify").hidden = false;

    const yi = LDI.data.state.yearIndex;
    const year = LDI.data.years()[yi];
    const p = feature.properties;
    const val = (h) => G().hazardValue(feature, h, yi);
    const cls = (h) => G().hazardClass(feature, h, yi);
    const pct = (v) => Math.round(v * 100);

    LDI.$("#id-zone").textContent = `${p.zone} · ${year}`;
    const topClass = Math.max(cls("flood"), cls("drought"));
    const riskBadge = LDI.$("#id-risk");
    riskBadge.textContent = C.CLASS_NAMES[topClass].toUpperCase();
    riskBadge.style.background = hexWithAlpha(C.CLASS_COLORS[topClass], .14);
    riskBadge.style.color = C.CLASS_TEXT[topClass];
    riskBadge.style.borderColor = hexWithAlpha(C.CLASS_COLORS[topClass], .45);

    setBar("id-flood-bar", "id-flood-val", pct(val("flood")), cls("flood"));
    setBar("id-drought-bar", "id-drought-val", pct(val("drought")), cls("drought"));
    setBar("id-mhi-bar", "id-mhi-val", pct(val("mhi")), cls("mhi"));

    LDI.$("#identify-grid").innerHTML = [
      idCell("Population", LDI.fmt.num(p.pop)),
      idCell("Area", `${p.area_km2 || "—"} km²`),
      idCell("Hospitals", p.hospitals || 0),
      idCell("Schools", p.schools || 0),
      idCell("Roads", `${(p.road_km || 0).toFixed(1)} km`),
      idCell("Built-up", `${(p.built_area_km2 || 0).toFixed(1)} km²`),
    ].join("");
  }

  function hexWithAlpha(hex, a) {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  }

  function setBar(barId, valId, pctVal, riskClass) {
    const bar = LDI.$("#" + barId);
    const val = LDI.$("#" + valId);
    bar.style.width = pctVal + "%";
    bar.style.background = C.CLASS_COLORS[riskClass];
    val.style.color = C.CLASS_TEXT[riskClass];
    val.textContent = pctVal + "%";
  }

  function idCell(label, value) {
    return `<div class="id-cell"><div class="ic-label">${label}</div><div class="ic-value">${value}</div></div>`;
  }

  /* --------------------------------------------------------------- clock */
  function initClock() {
    const el = LDI.$("#clock");
    function tick() {
      const d = new Date();
      const t = [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, "0")).join(":");
      el.textContent = t;
    }
    tick();
    setInterval(tick, 1000);
  }

  /* -------------------------------------------------------------- export */
  function exportReport() {
    const raw = G().raw;
    const s = raw.stats;
    const k = s.kpis;
    const y = raw.meta.years[G().state.yearIndex];

    const L = (str) => str + "\n";
    const hr = "──────────────────────────────────────────────";
    let out = "";
    out += L("LAHORE DISASTER INTELLIGENCE & RISK MONITORING SYSTEM");
    out += L(raw.meta.district || "Lahore District, Punjab, Pakistan");
    out += L("Generated: " + new Date().toUTCString());
    out += L(hr);
    out += L("KEY INDICATORS (" + y + ")");
    out += L(`  Flood Risk Index        : ${k.flood_risk_pct}%`);
    out += L(`  Drought Risk Index      : ${k.drought_risk_pct}%`);
    out += L(`  Multi-Hazard Index      : ${k.mhi_pct}%`);
    out += L(`  Population at Risk      : ${k.pop_exposed} M (${k.pop_exposed_very_high} M in High+)`);
    out += L(`  Critical Assets Exposed : ${k.critical_assets} (hospitals+schools, High+)`);
    out += L(`  Roads Exposed           : ${k.roads_exposed_km} km`);
    out += L(`  High-Risk Area          : ${k.high_risk_area_km2} km²`);
    out += L(hr);
    out += L("TREND (2015-2024, district mean %)");
    const yrs = raw.meta.years;
    out += L(`  Years : ${yrs.join(" | ")}`);
    out += L(`  Flood : ${s.trends.flood.map((v) => v.toFixed(1)).join(" | ")}`);
    out += L(`  Drought: ${s.trends.drought.map((v) => v.toFixed(1)).join(" | ")}`);
    out += L(`  MHI   : ${s.trends.mhi.map((v) => v.toFixed(1)).join(" | ")}`);
    out += L(hr);
    out += L("ADMINISTRATIVE COMPARISON");
    s.zones.forEach((z) => {
      out += L(`  ${z.zone.padEnd(12)} flood ${String(z.flood_pct).padStart(5)}%  drought ${String(z.drought_pct).padStart(5)}%  mhi ${String(z.mhi_pct).padStart(5)}%  pop ${z.pop.toLocaleString()}`);
    });
    out += L(hr);
    out += L("TOP DISASTER HOTSPOTS");
    s.hotspots.slice(0, 10).forEach((h) => {
      out += L(`  #${h.id} ${h.level.padEnd(9)} [${h.dominant}] ${h.area_km2} km²  pop ${h.pop.toLocaleString()}  hosp ${h.hospitals}  sch ${h.schools}  road ${h.road_km} km`);
    });
    out += L(hr);
    out += L("ALERTS");
    s.alerts.forEach((a) => {
      out += L(`  [${a.level.toUpperCase()}] ${a.title}: ${a.message}`);
    });
    out += L("");
    out += L("Source: " + (raw.meta.source || "Google Earth Engine"));

    const blob = new Blob([out], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lahore_disaster_report_${y}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return {
    renderKpis, renderAlerts, renderHotspots, renderIdentify, initClock, exportReport,
  };
})();