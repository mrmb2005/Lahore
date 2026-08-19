# Google Earth Engine Pipeline — Lahore Disaster Intelligence

This folder turns your Flood + Drought GEE code into the data that powers the
web dashboard. The dashboard is *data-driven*: swap `data/dashboard_data.js`
and every map, KPI, chart, hotspot and alert updates automatically.

## Pipeline overview

```
                          Google Earth Engine
  01 flood_model.js  ──►  flood_hazard raster + flood_2015..2024 stack
  02 drought_model.js ──► drought_hazard raster + drought_2015..2024 stack
  03 multi_hazard.js ──► mhi + mhi_2015..2024 stack + hotspot_class
  04 exposure.js     ──► population / built-up / assets exposure (console KPIs)
  05 export_dashboard.js ► grid.geojson + hospitals/schools/roads GeoJSON
                                    │
                                    ▼
                       tools/geejson_to_bundle.py
                                    │
                                    ▼
                        data/dashboard_data.js  ──►  index.html (Leaflet + Chart.js)
```

## Step-by-step

### 1. Run the models
Open each file in [code.earthengine.google.com](https://code.earthengine.google.com),
paste, and **Run** in order:

1. `flood_model.js`
   - Flood Hazard = 45% inundation frequency (JRC GSW) + 25% low elevation
     (SRTM) + 15% flat land + 15% river proximity.
   - Per-year strength = monsoon wetness fraction (Landsat NDWI) z-scored.
   - Classified 0–1 into **Very Low / Low / Moderate / High / Very High**
     (equal intervals 0.2/0.4/0.6/0.8 — matches the dashboard legend).
   - The map shows the **continuous raster** only (`.clip(aoi)`, opacity 0.65,
     blue→red for flood, green→red for drought). The analysis grid is never
     added to the map — it exists solely for sampling/export.
   - Set `ASSET_ROOT = 'users/yourname/lahore'`, then start the export tasks.
2. `drought_model.js`
   - Drought = 50% Vegetation Condition Index (MODIS MOD13A1, 2000–2024
     baseline) + 50% monsoon precipitation anomaly (CHIRPS SPI, 2001–2024).
   - Same 5-class classification + 10 annual bands.
3. `multi_hazard.js` — requires ## 1 & ## 2 assets.
   - `MHI = 0.5·flood + 0.5·drought`, `hotspotClass = class(Max(flood,drought))`.
4. `exposure.js` — optional but recommended.
   - Population (GHSL-POP 2023) and built-up (GHSL-BUILT-S) at 100 m.
   - Counts hospitals/schools and road km inside High+ flood zones.
   - Uses your OSM assets when you uncomment them (see §4 below).
5. `export_dashboard.js` — requires ## 1–3 assets. Produces:
   - `Lahore_dashboard_grid.geojson` — every cell with `flood`, `drought`,
     `mhi`, `flood_2015`…`flood_2024`, `drought_*`, `mhi_*`, `pop`,
     `built_area_km2`.
   - `Lahore_infrastructure_*.geojson` — hospitals / schools / roads.

### 2. Download + convert
```powershell
# create the input folder
mkdir gee_exports

# download the exported GeoJSON files from Google Drive into gee_exports/,
# renaming them to:
#   grid.geojson                  (from Lahore_dashboard_grid.geojson)
#   infrastructure.geojson        (merge the 3 infrastructure files, or keep
#                                  them as infrastructure_hospitals.geojson,
#                                  infrastructure_schools.geojson, ...)
#
# then run the converter (it recomputes classes, KPIs, zones, hotspots, alerts):
python tools/geejson_to_bundle.py --input gee_exports --output data
```
The converter:
- auto-assigns tehsil-like **zones** from cell coordinates,
- merges `flood_2015..2024` bands into `flood_trend` arrays,
- recomputes classifications, distributions, trends, zone table, hotspot
  ranking and alert messages,
- writes `data/dashboard_data.js` — the only file the web app reads.

> Windows users: open the downloaded GeoJSON in a text editor if `grid.geojson`
> fails to parse — GEE sometimes wraps the payload; if so re-save it as UTF-8.

### 3. Serve the dashboard
The dashboard works standalone (double-click `index.html`), because the demo
data is bundled in `data/dashboard_data.js`. For the fastest reloads use:
```powershell
python -m http.server 8080
# then open http://localhost:8080
```

### 4. Optional: real hospitals / schools / roads from OpenStreetMap
Public health/education points are thin on the ground, so fetch them from
Overpass and upload as GEE assets:

```
https://overpass-api.de/api/interpreter?data=[out:json];
area["name"="Lahore"]->.a;
(node["amenity"="hospital"](area.a);way["amenity"="hospital"](area.a);relation["amenity"="hospital"](area.a););
out body;
```
(change `hospital` to `school`, `driveway`→roads use `highway` classes). Upload
the three resulting GeoJSON files as assets and set:
```js
var hospitals_osm = ee.FeatureCollection(ASSET_ROOT + '/osm_hospitals');
var schools_osm  = ee.FeatureCollection(ASSET_ROOT + '/osm_schools');
var roads_osm    = ee.FeatureCollection(ASSET_ROOT + '/osm_roads');
```
inside `exposure.js` and `export_dashboard.js`.

## Methodology notes (for your report/FYP)

- **Hazard** layers are normalised 0–1 and reclassified with equal intervals,
  which is defensible and stable across districts (unlike quantile ranks).
- **Multi-hazard** uses a weighted mean (0.5/0.5) for display, and the
  *dominant hazard* `max(flood, drought)` for hotspot detection — so an area
  that is dangerous for either hazard is flagged.
- **Hotspots** are formed by spatial clustering (4-connectivity flood fill) of
  High+ cells, then very large clusters are partitioned into response zones.
- **Exposure** = population / built-up / hospitals / schools / road length that
  intersect High+ flood zones. Risk = hazard × exposure conceptually, exposing
  one layer at a time as the spec's "Hazard → Exposure → Vulnerability → Risk".