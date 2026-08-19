/* ==========================================================================
 * LDI.charts - Chart.js visualisations (dark themed, lazy-created because the
 * tab bodies are hidden on load).
 * ========================================================================== */
LDI.charts = (function () {

  const C = LDI.CONFIG;
  let charts = {};

  const CHART_COLORS = C.CLASS_COLORS;

  const baseOpts = {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 250 },
    plugins: {
      legend: { labels: { color: "#7c93aa", font: { size: 11 }, boxWidth: 12 } },
      tooltip: {
        backgroundColor: "#ffffff",
        borderColor: "#dfe7f0",
        borderWidth: 1,
        titleColor: "#33475b",
        bodyColor: "#5a6f86",
        titleFont: { size: 12 },
      },
    },
  };

  function tickColor() { return "#94a7ba"; }
  function gridColor() { return "#e9f0f7"; }

  /* -------------------------------------------------------- lazy create */
  function ensure(name, factory) {
    if (charts[name]) return charts[name];
    const canvas = LDI.$("#" + name);
    if (!canvas) return null;
    charts[name] = new Chart(canvas.getContext("2d"), factory());
    return charts[name];
  }

  function destroy(name) {
    if (charts[name]) { charts[name].destroy(); delete charts[name]; }
  }

  /* ------------------------------------------------------ risk classes */
  const CLASS_KEYS = ["vl", "l", "m", "h", "vh"];

  function updateDistribution() {
    const chart = ensure("chart-distribution", () => ({
      type: "doughnut",
      data: { labels: C.CLASS_NAMES, datasets: [] },
      options: Object.assign({}, baseOpts, {
        cutout: "58%",
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${ctx.raw} cells (${LDI.fmt.pct(ctx.raw / LDI.data.raw.grid.features.length * 100)})` } },
        },
      }),
    }));
    if (!chart) return;
    const haz = LDI.data.state.hazard;
    const dist = LDI.data.distributionFor(haz, LDI.data.state.yearIndex);
    const n = dist.reduce((a, b) => a + b, 0);
    chart.data.datasets = [{
      data: dist,
      backgroundColor: CHART_COLORS.slice(),
      borderColor: "#ffffff",
      borderWidth: 2,
    }];
    chart.update();

    const breaks = C.CLASS_BREAKS;
    const html = dist.map((count, i) => `
      <div class="db-bar">
        <div class="db-val">${(100 * count / n).toFixed(0)}%</div>
        <div class="db-fill-wrap">
          <div class="db-fill" style="background:${CHART_COLORS[i]};height:${Math.max(2, 100 * count / n)}%"></div>
        </div>
        <div class="db-label">${C.CLASS_NAMES[i]}</div>
      </div>`).join("");
    LDI.$("#dist-breakdown").innerHTML =
      `<div class="dist-breakdown">${html}</div>`;
    LDI.$("#dist-note").textContent =
      `${C.HAZARDS[haz].label} — ${n} zones · thresholds ${breaks[1].toFixed(1)}–${breaks[2].toFixed(1)}–${breaks[3].toFixed(1)}–${breaks[4].toFixed(1)}`;
  }

  /* --------------------------------------------------------------- trend */
  function updateTrend() {
    const chart = ensure("chart-trend", () => ({
      type: "line",
      data: {
        labels: LDI.data.years(),
        datasets: [
          { label: "Flood", data: [], borderColor: C.HAZARDS.flood.color, backgroundColor: "rgba(91,141,184,.14)", tension: 0.35, fill: true, pointRadius: 3 },
          { label: "Drought", data: [], borderColor: C.HAZARDS.drought.color, backgroundColor: "rgba(224,163,63,.12)", tension: 0.35, fill: true, pointRadius: 3 },
          { label: "Multi-Hazard", data: [], borderColor: C.HAZARDS.mhi.color, backgroundColor: "none", tension: 0.35, borderDash: [5, 4], pointRadius: 3 },
        ],
      },
      options: Object.assign({}, baseOpts, {
        interaction: { mode: "index", intersect: false },
        scales: {
          x: { ticks: { color: tickColor() }, grid: { color: "#e9f0f7" } },
          y: { min: 0, max: 100, ticks: { color: tickColor(), callback: (v) => v + "%" }, grid: { color: "#e9f0f7" } },
        },
        plugins: {
          legend: { labels: { color: "#8aa0bd", usePointStyle: true, pointStyle: "circle", font: { size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${LDI.fmt.pct(ctx.parsed.y)}` } },
        },
        onClick: (evt, elements, chart) => {
          const hit = chart.getElementsAtEventForMode(evt, "nearest", { intersect: true }, true);
          if (hit.length && typeof LDI.setYear === "function") {
            LDI.setYear(hit[0].index);
          }
        },
      }),
    }));
    if (!chart) return;
    const t = LDI.data.raw.stats.trends;
    chart.data.datasets[0].data = t.flood;
    chart.data.datasets[1].data = t.drought;
    chart.data.datasets[2].data = t.mhi;
    const yi = LDI.data.state.yearIndex;
    chart.data.datasets.forEach((ds) => {
      ds.pointRadius = ds.data.map((_, i) => (i === yi ? 7 : 3));
      ds.pointBackgroundColor = ds.data.map((_, i) => (i === yi ? ds.borderColor : ds.borderColor));
    });
    chart.update();
  }

  /* --------------------------------------------------------------- zones */
  const ZONE_COLORS = [
    C.HAZARDS.flood.color, C.HAZARDS.drought.color, C.HAZARDS.mhi.color,
  ];

  function updateZones() {
    const chart = ensure("chart-zones", () => ({
      type: "bar",
      data: {
        labels: [],
        datasets: [
          { label: "Flood", data: [], backgroundColor: ZONE_COLORS[0], borderRadius: 3 },
          { label: "Drought", data: [], backgroundColor: ZONE_COLORS[1], borderRadius: 3 },
          { label: "MHI", data: [], backgroundColor: ZONE_COLORS[2], borderRadius: 3 },
        ],
      },
      options: Object.assign({}, baseOpts, {
        indexAxis: "y",
        scales: {
          x: { max: 100, ticks: { color: tickColor(), callback: (v) => v + "%" }, grid: { color: "#e9f0f7" } },
          y: { ticks: { color: "#33475b", font: { size: 11 } }, grid: { display: false } },
        },
      }),
    }));
    if (!chart) return;
    const zones = LDI.data.raw.stats.zones;
    chart.data.labels = zones.map((z) => z.zone);
    chart.data.datasets[0].data = zones.map((z) => z.flood_pct);
    chart.data.datasets[1].data = zones.map((z) => z.drought_pct);
    chart.data.datasets[2].data = zones.map((z) => z.mhi_pct);
    chart.update();

    LDI.$("#zone-table-body").innerHTML = zones.map((z) => `
      <tr>
        <td>${z.zone}</td>
        <td class="num">${LDI.fmt.num(z.pop)}</td>
        <td class="num">${z.area_km2}</td>
        <td class="num">${z.flood_pct}%</td>
        <td class="num">${z.drought_pct}%</td>
        <td class="num">${z.mhi_pct}%</td>
      </tr>`).join("");
  }

  /* ------------------------------------------------------------ exposure */
  function updateExposure() {
    const chart = ensure("chart-exposure", () => ({
      type: "bar",
      data: {
        labels: ["Population (M)", "Hospitals", "Schools", "Roads (km)"],
        datasets: [{ label: "Exposed in High+ flood zones", data: [], backgroundColor: ["#6fae7f", "#a89bd1", "#7aa6cf", "#e5a25c"], borderRadius: 4 }],
      },
      options: Object.assign({}, baseOpts, {
        indexAxis: "y",
        scales: {
          x: { ticks: { color: tickColor() }, grid: { color: "#e9f0f7" } },
          y: { ticks: { color: "#33475b", font: { size: 11 } }, grid: { display: false } },
        },
      }),
    }));
    if (!chart) return;
    const e = LDI.data.exposureSummary(LDI.data.state.yearIndex);
    chart.data.datasets[0].data = [e.pop, e.hospitals, e.schools, e.road_km];
    chart.update();
    const note = LDI.$("#expo-note");
    if (note) {
      note.textContent = `${C.HAZARDS[LDI.data.state.hazard].label} &ndash; assets inside High+ zones, ${LDI.data.years()[LDI.data.state.yearIndex]}`;
    }
  }

  /* ------------------------------------------------------------- extremes */
  function updateExtremes() {
    const chart = ensure("chart-extremes", () => ({
      type: "bar",
      data: {
        labels: [],
        datasets: [{ label: "Mean risk %", data: [], backgroundColor: "rgba(91,141,184,.75)", borderRadius: 3 }],
      },
      options: Object.assign({}, baseOpts, {
        indexAxis: "y",
        scales: {
          x: { ticks: { color: tickColor(), callback: (v) => v + "%" }, grid: { color: "#e9f0f7" } },
          y: { ticks: { color: "#33475b", font: { size: 11 } }, grid: { display: false } },
        },
      }),
    }));
    if (!chart) return;
    const hz = LDI.data.state.hazard;
    const yi = LDI.data.state.yearIndex;
    const agg = {};
    LDI.data.raw.grid.features.forEach((f) => {
      const z = f.properties.zone;
      agg[z] = agg[z] || { sum: 0, n: 0 };
      agg[z].sum += LDI.data.hazardValue(f, hz, yi);
      agg[z].n++;
    });
    const rows = Object.keys(agg)
      .map((z) => ({ zone: z, mean: 100 * agg[z].sum / agg[z].n }))
      .sort((a, b) => b.mean - a.mean)
      .slice(0, 6);
    chart.data.labels = rows.map((r) => r.zone);
    chart.data.datasets[0].data = rows.map((r) => +r.mean.toFixed(1));
    chart.update();
  }

  /* ----------------------------------------------------- exposure by zone */
  function updateExpoZones() {
    const chart = ensure("chart-expo-zones", () => ({
      type: "bar",
      data: {
        labels: [],
        datasets: [
          { label: "Hospitals", data: [], backgroundColor: "#a89bd1", borderRadius: 3 },
          { label: "Schools", data: [], backgroundColor: "#7aa6cf", borderRadius: 3 },
          { label: "Roads (km)", data: [], backgroundColor: "#e5a25c", borderRadius: 3 },
        ],
      },
      options: Object.assign({}, baseOpts, {
        indexAxis: "y",
        scales: {
          x: { ticks: { color: tickColor() }, grid: { color: "#e9f0f7" } },
          y: { ticks: { color: "#33475b", font: { size: 11 } }, grid: { display: false } },
        },
      }),
    }));
    if (!chart) return;
    const yi = LDI.data.state.yearIndex;
    const agg = {};
    LDI.data.raw.grid.features.forEach((f) => {
      if (LDI.data.hazardClass(f, "flood", yi) < 3) return;
      const z = f.properties.zone;
      agg[z] = agg[z] || { hosp: 0, sch: 0, road: 0 };
      agg[z].hosp += f.properties.hospitals || 0;
      agg[z].sch += f.properties.schools || 0;
      agg[z].road += f.properties.road_km || 0;
    });
    const zones = Object.keys(agg);
    chart.data.labels = zones;
    chart.data.datasets[0].data = zones.map((z) => agg[z].hosp);
    chart.data.datasets[1].data = zones.map((z) => agg[z].sch);
    chart.data.datasets[2].data = zones.map((z) => +agg[z].road.toFixed(1));
    chart.update();
  }

  /* ------------------------------------------------ public API */
  return {
    updateDistribution, updateTrend, updateZones, updateExtremes,
    updateExposure, updateExpoZones,
    updateAll: () => { updateDistribution(); updateTrend(); updateZones(); updateExtremes(); updateExposure(); updateExpoZones(); },
  };
})();
