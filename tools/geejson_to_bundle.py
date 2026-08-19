"""Convert real Google Earth Engine exports into the dashboard bundle.

How to use
----------
1. In GEE, run gee/export_dashboard.js (or your own export). It produces:
       grid.geojson        (cell polygons + risk / exposure attributes)
       infrastructure.geojson (hospitals, schools, roads)        [optional]
       stats.json          (KPI / zone / hotspot table)          [optional]
2. Drop those files into a folder, then run:

       python tools/geejson_to_bundle.py --input data --output data

Expected grid.properties keys (all optional except geometry):
       flood, drought, mhi, pop, hospitals, schools, road_km,
       zone, built_area_km2, area_km2,
       flood_trend, drought_trend, mhi_trend    (arrays aligned to years)

Anything missing is auto-computed: mhi = 0.5*flood + 0.5*drought, classes,
distributions, hotspots, alerts and KPI cards.
"""
import argparse
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import data_core as core

DEFAULT_YEARS = core.DEFAULT_YEARS


def load_json(path, fallback=None):
    if not path or not os.path.exists(path):
        return fallback
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def zone_of(lat, lon):
    """Approximate Lahore tehsil zones from coordinates (matches demo)."""
    if lat >= 31.55:
        return "Shalimar"
    if lat < 31.30:
        return "Raiwind"
    if lon >= 74.50:
        return "Wagah"
    if lon >= 74.42:
        return "Cantonment"
    return "Lahore City"


def approx_area_km2(feat):
    """Area from bbox if the export did not carry area_km2."""
    ring = feat["geometry"]["coordinates"][0]
    lons = [c[0] for c in ring]
    lats = [c[1] for c in ring]
    return (max(lons) - min(lons)) * 111.32 * math.cos(math.radians((max(lats) + min(lats)) / 2)) \
        * (max(lats) - min(lats)) * 110.6


def merge_year_bands(p, years):
    """GEE exports per-year values as named bands such as flood_2015 .. flood_2024.
    Collect those into trend arrays (flood_trend, drought_trend, mhi_trend)."""
    for key in ("flood", "drought", "mhi"):
        arr = []
        for y in years:
            v = p.get("%s_%s" % (key, y))
            arr.append(float(v) if v is not None else None)
        if any(v is not None for v in arr):
            p["%s_trend" % key] = arr
            for y in years:
                p.pop("%s_%s" % (key, y), None)


def normalize_grid(fc, years):
    """Fill missing trend arrays / derived fields so compute_stats works."""
    ny = len(years)
    out = []
    for f in fc["features"]:
        p = dict(f.get("properties", {}))
        merge_year_bands(p, years)
        p["area_km2"] = p.get("area_km2", p.get("cell_area_km2", approx_area_km2(f)))
        p["built_area_km2"] = p.get("built_area_km2", 0.0)
        p["hospitals"] = int(p.get("hospitals", p.get("hospital", 0)) or 0)
        p["schools"] = int(p.get("schools", p.get("school", 0)) or 0)
        p["road_km"] = float(p.get("road_km", 0.0) or 0.0)
        cent = f["geometry"]["coordinates"][0][0]
        p["zone"] = p.get("zone", p.get("admin2", zone_of(cent[1], cent[0])))
        p["pop"] = int(p.get("pop", 0) or 0)

        flood = float(p.get("flood", p.get("flood_risk", 0.0)) or 0.0)
        drought = float(p.get("drought", p.get("drought_risk", 0.0)) or 0.0)
        p["flood"] = flood
        p["drought"] = drought
        p["mhi"] = float(p.get("mhi", 0.5 * flood + 0.5 * drought))

        # trends: use arrays if present, otherwise hold the single value
        def trend(key, value):
            arr = p.get(key)
            if isinstance(arr, list) and len(arr) == ny:
                return [float(v) for v in arr]
            return [float(value)] * ny

        p["flood_trend"] = trend("flood_trend", flood)
        p["drought_trend"] = trend("drought_trend", drought)
        p["mhi_trend"] = trend("mhi_trend", p["mhi"])
        f = dict(f)
        f["properties"] = p
        out.append(f)
    return out


def load_infra(input_dir):
    """Load infrastructure.geojson, or merge any infrastructure_*.geojson parts."""
    direct = os.path.join(input_dir, "infrastructure.geojson")
    if os.path.exists(direct):
        return json.load(open(direct, encoding="utf-8"))
    parts = sorted(
        f for f in os.listdir(input_dir)
        if f.startswith("infrastructure_") and f.endswith(".geojson")
    )
    feats = []
    for p in parts:
        fc = json.load(open(os.path.join(input_dir, p), encoding="utf-8"))
        feats.extend(fc.get("features", []))
    return {"type": "FeatureCollection", "features": feats}


def main():
    ap = argparse.ArgumentParser(description="GEE exports -> dashboard bundle")
    ap.add_argument("--input", default="data", help="folder with GEE exports")
    ap.add_argument("--output", default="data", help="folder for dashboard files")
    ap.add_argument("--years", default=",".join(DEFAULT_YEARS),
                    help="comma separated year labels, in trend order")
    ap.add_argument("--no-infra", action="store_true",
                    help="grid has no infrastructure attributes (0 counts)")
    args = ap.parse_args()

    years = [y.strip() for y in args.years.split(",") if y.strip()]
    grid_fc = load_json(os.path.join(args.input, "grid.geojson"))
    infra_fc = load_infra(args.input)
    stats = load_json(os.path.join(args.input, "stats.json"))
    meta = load_json(os.path.join(args.input, "meta.json"),
                     {"name": "LAHORE DISASTER INTELLIGENCE & RISK MONITORING SYSTEM",
                      "subtitle": "Flood | Drought | Exposure | Risk Monitoring",
                      "district": "Lahore District, Punjab, Pakistan",
                      "years": years,
                      "source": "Google Earth Engine export (via geejson_to_bundle.py)",
                      "generated": True})

    if grid_fc is None:
        sys.exit("grid.geojson not found in %s" % args.input)

    features = normalize_grid(grid_fc, years)

    # Crop the grid to the district boundary (data/lahore_boundary.geojson)
    # so cells outside the district do not render or affect the stats.
    bpath = os.path.join(args.input, "lahore_boundary.geojson")
    if not os.path.exists(bpath):
        bpath = os.path.join(args.output, "lahore_boundary.geojson")
    bnd = load_json(bpath)
    if bnd and bnd.get("features"):
        features = core.crop_to_boundary(features, bnd["features"][0])

    if stats is None:
        stats = core.compute_stats(features, infra_fc.get("features", []), years, meta)

    meta["years"] = years
    os.makedirs(args.output, exist_ok=True)
    core.write_json(os.path.join(args.output, "grid.geojson"),
                    {"type": "FeatureCollection", "features": features})
    core.write_json(os.path.join(args.output, "stats.json"), stats)
    core.write_bundle(os.path.join(args.output, "dashboard_data.js"),
                      {"type": "FeatureCollection", "features": features},
                      infra_fc, stats, meta)

    print("features:", len(features), " years:", years)
    print("KPI flood_risk_pct:", stats["kpis"]["flood_risk_pct"],
          " drought_risk_pct:", stats["kpis"]["drought_risk_pct"])
    print("wrote:", args.output)


if __name__ == "__main__":
    main()
