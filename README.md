# LAHORE DISASTER INTELLIGENCE & RISK MONITORING SYSTEM

A multi-hazard decision-support dashboard for Lahore District (Pakistan):
**Flood · Drought · Exposure · Multi-Hazard Risk Monitoring**, powered by
Google Earth Engine analytics and rendered with Leaflet + Chart.js.

![stack](https://img.shields.io/badge/stack-GEE%20%2B%20Leaflet%20%2B%20Chart.js-22d3ee)

## Core concept

This is *not* "a map with flood/drought colours". It answers the questions a
disaster manager actually asks:

| Question | Where it's answered |
| --- | --- |
| Where is the flood / drought hazard? | Hazard layer map + legend |
| How bad is it overall? | 6 KPI cards + Multi-Hazard Index |
| What changed over time? | Year slider (2015–2024) + trend chart |
| Who and what is exposed? | Population, hospitals, schools, road layers + exposure chart |
| Where should response go first? | Ranked hotspot table + click-to-zoom markers |
| What is at risk at any point? | Click any cell → full risk & exposure profile |
| Is it getting worse now? | Auto-generated disaster alerts |
| Outsider summary? | Export Report button (.txt) |

## Quickstart

```powershell
python tools\generate_data.py     # (re)build the bundled sample dataset
python -m http.server 8080        # serve it
# open http://localhost:8080
```

Or just double-click `index.html` — the data is bundled into
`data/dashboard_data.js` so it runs offline (Leaflet/Chart.js still need the
internet to load from CDN).

## Project structure

```
lahore/
├── index.html                 # dashboard shell
├── css/style.css              # dark GIS theme
├── js/
│   ├── config.js              # classes, palettes, hazards, basemaps
│   ├── data.js                # data loader + per-year cache (fast slider)
│   ├── map.js                 # Leaflet: grid, overlays, hotspots, legend
│   ├── charts.js              # Chart.js: distribution/trend/zones/exposure
│   ├── ui.js                  # KPIs, alerts, hotspot table, identify, export
│   └── app.js                 # wiring + year/hazard state
├── data/
│   ├── dashboard_data.js      # the ONLY file the app reads (offline bundle)
│   ├── grid.geojson           # demo cells (flood, drought, mhi, exposure…)
│   ├── infrastructure.geojson # hospitals, schools, roads
│   └── stats.json             # KPIs, trends, zones, hotspots, alerts
├── tools/
│   ├── data_core.py           # shared stats engine (classification, KPIs,
│   │                          #   zones, hotspot clustering, alerts)
│   ├── generate_data.py       # builds the demo dataset (geographically
│   │                          #   faithful synthetic Lahore)
│   └── geejson_to_bundle.py   # GEE exports  →  dashboard_data.js
└── gee/                       # the real Google Earth Engine pipeline
    ├── flood_model.js         # JRC GSW + SRTM + Landsat NDWI monsoon wetness
    ├── drought_model.js       # MODIS VCI + CHIRPS SPI
    ├── multi_hazard.js        # MHI = 0.5·flood + 0.5·drought
    ├── exposure.js            # GHSL population/built-up + OSM assets
    ├── export_dashboard.js    # sampling grid + GeoJSON exports
    └── README.md              # full pipeline walkthrough
```

## Going from demo data to real data

1. Run the GEE scripts (`gee/`) to export `grid.geojson`,
   `infrastructure.geojson` and (optionally) `stats.json`.
2. Convert them into the bundle:
   ```powershell
   python tools\geejson_to_bundle.py --input gee_exports --output data
   ```
3. Reload the dashboard. Nothing else changes — the converter recomputes
   classification, KPIs, zone table, hotspot ranking and alerts.

## Methodology (summary)

- **Flood hazard** — JRC global surface-water occurrence (45%), SRTM low
  elevation (25%), flatness (15%), distance to permanent water (15%).
- **Drought hazard** — 50% Vegetation Condition Index (MODIS MOD13A1) +
  50% monsoon precipitation SPI (CHIRPS).
- **Multi-hazard index** — `0.5·flood + 0.5·drought`, hotspot class from the
  dominant hazard (`max`).
- **Risk classes** — equal intervals: 0–0.2 / 0.2–0.4 / 0.4–0.6 / 0.6–0.8 /
  0.8–1.0 → Very Low → Very High (matches the map legend).
- **Exposure** — GHSL-POP 2023 + GHSL built-up surface + OSM hospitals /
  schools / roads intersected with High+ flood zones.
- **Hotspots** — flood-fill clustering of High+ dominant-hazard cells, large
  clusters partitioned into response zones, ranked by area.

See `gee/README.md` for the detailed methodology notes and the Overpass query
for real hospital/school/road data.