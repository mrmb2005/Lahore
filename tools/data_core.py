"""Shared analysis core for the Lahore Disaster Intelligence dashboard.

Used by:
  - generate_data.py     -> builds the demo (sample) dataset
  - geejson_to_bundle.py -> converts real Google Earth Engine exports into
                            the same dashboard bundle

Everything here is pure Python (no GEE / numpy dependency).
"""
import json
import math
import os
from collections import Counter

CLASS_NAMES = ["Very Low", "Low", "Moderate", "High", "Very High"]
CLASS_COLORS = {
    0: "#1a9641",
    1: "#a6d96a",
    2: "#ffffbf",
    3: "#fdae61",
    4: "#d7191c",
}

# Equal-interval classification breaks on the normalised 0-1 risk scale.
# (Standard, easy to defend: 0-0.2 Very Low ... 0.8-1.0 Very High)
CLASS_BREAKS = [0.2, 0.4, 0.6, 0.8]

DEFAULT_YEARS = [str(y) for y in range(2015, 2025)]


# --------------------------------------------------------------------------- #
# Spatial helpers (km approximations)
# --------------------------------------------------------------------------- #
def seg_dist_km(lat, lon, a, b):
    """Distance in km from point (lat, lon) to segment ab."""
    lat_km = 110.6
    lon_km = 111.32 * math.cos(math.radians(lat))
    ax, ay = a[0] * lat_km, a[1] * lon_km
    bx, by = b[0] * lat_km, b[1] * lon_km
    px, py = lat * lat_km, lon * lon_km
    abx, aby = bx - ax, by - ay
    apx, apy = px - ax, py - ay
    t = (apx * abx + apy * aby) / (abx * abx + aby * aby)
    t = max(0.0, min(1.0, t))
    cx, cy = ax + abx * t, ay + aby * t
    return math.hypot(px - cx, py - cy)


def polyline_dist_km(lat, lon, pts):
    return min(seg_dist_km(lat, lon, a, b) for a, b in zip(pts, pts[1:]))


def classify(value, breaks):
    """0..4 class from value and class breaks [q20, q40, q60, q80]."""
    for i, b in enumerate(breaks):
        if value <= b:
            return i
    return 4


def point_in_polygon(lon, lat, ring):
    """Ray-casting point-in-polygon test (ring = list of [lon, lat])."""
    inside = False
    n = len(ring)
    for i in range(n):
        a = ring[i]
        b = ring[(i + 1) % n]
        if (a[1] > lat) != (b[1] > lat):
            if lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]:
                inside = not inside
    return inside


def crop_to_boundary(grid_features, boundary_feature):
    """Drop grid cells whose centroid lies outside the district boundary.

    `boundary_feature` may be a single GeoJSON feature (Polygon / MultiPolygon).
    Returns a new list keeping only cells with a centroid inside an outer ring.
    """
    geom = boundary_feature["geometry"]
    rings = []
    if geom["type"] == "Polygon":
        rings = [geom["coordinates"][0]]
    elif geom["type"] == "MultiPolygon":
        rings = [poly[0] for poly in geom["coordinates"]]

    def inside(lon, lat):
        return any(point_in_polygon(lon, lat, ring) for ring in rings)

    kept = []
    dropped = 0
    for f in grid_features:
        c = f["geometry"]["coordinates"][0][0]
        if inside(c[0], c[1]):
            kept.append(f)
        else:
            dropped += 1
    if dropped:
        print("  cropped {0}/{1} cells outside district boundary".format(dropped, len(grid_features)))
    return kept


def quantile_breaks(values, ks=(0.2, 0.4, 0.6, 0.8)):
    s = sorted(values)
    n = len(s)
    out = []
    for k in ks:
        idx = int(round(k * (n - 1)))
        out.append(round(s[idx], 4))
    return out


# --------------------------------------------------------------------------- #
# Statistics engine
# --------------------------------------------------------------------------- #
def compute_stats(grid_features, infra_features, years, meta):
    """Compute KPI cards, distributions, trends, zone table, hotspots, alerts.

    grid_features: list of dicts with properties:
        flood, drought, mhi, pop, hospitals, schools, road_km,
        zone, built_area_km2, area_km2,
        flood_trend[], drought_trend[] (aligned with `years`)
    infra_features: list of dicts (optional, used to echo exposure counts)
    """
    cell_area = grid_features[0]["properties"]["area_km2"] if grid_features else 1.0
    ny = len(years)

    flood_vals = [f["properties"]["flood"] for f in grid_features]
    drought_vals = [f["properties"]["drought"] for f in grid_features]
    mhi_vals = [f["properties"]["mhi"] for f in grid_features]

    flood_breaks = list(CLASS_BREAKS)
    drought_breaks = list(CLASS_BREAKS)
    mhi_breaks = list(CLASS_BREAKS)

    # attach classes (current year = last index of trend arrays)
    for f in grid_features:
        p = f["properties"]
        p["flood_class"] = classify(p["flood"], flood_breaks)
        p["drought_class"] = classify(p["drought"], drought_breaks)
        p["mhi_class"] = classify(p["mhi"], mhi_breaks)
        # dominant-hazard class: used for hotspot detection so an area is
        # flagged if EITHER flood or drought is high (multi-hazard view)
        p["hotspot_class"] = classify(max(p["flood"], p["drought"]), CLASS_BREAKS)

    # --- per-year grids (from trend arrays) -------------------------------- #
    def year_value(p, key, yi):
        if key in p and isinstance(p[key], list) and len(p[key]) == ny:
            return p[key][yi]
        return p[key]  # static fallback

    def year_classes(yi, base_key, breaks):
        return [
            classify(year_value(f["properties"], base_key, yi), breaks)
            for f in grid_features
        ]

    def distribution(yi, base_key, breaks):
        dist = [0, 0, 0, 0, 0]
        for c in year_classes(yi, base_key, breaks):
            dist[c] += 1
        return dist

    def year_average(yi, base_key):
        vals = [year_value(f["properties"], base_key, yi) for f in grid_features]
        return round(100.0 * sum(vals) / len(vals), 1)

    trends = {
        "flood": [year_average(yi, "flood_trend") for yi in range(ny)],
        "drought": [year_average(yi, "drought_trend") for yi in range(ny)],
        "mhi": [year_average(yi, "mhi_trend") for yi in range(ny)],
    }
    dist_by_year = {
        "flood": [distribution(yi, "flood_trend", flood_breaks) for yi in range(ny)],
        "drought": [distribution(yi, "drought_trend", drought_breaks) for yi in range(ny)],
        "mhi": [distribution(yi, "mhi_trend", mhi_breaks) for yi in range(ny)],
    }

    # --- KPI cards (current year = last) ----------------------------------- #
    cy = ny - 1
    flood_class_cy = year_classes(cy, "flood_trend", flood_breaks)
    hotspot_class_cy = [
        classify(max(year_value(f["properties"], "flood_trend", cy),
                     year_value(f["properties"], "drought_trend", cy)),
                 CLASS_BREAKS)
        for f in grid_features
    ]
    pop_exposed = sum(
        f["properties"]["pop"]
        for f, c in zip(grid_features, flood_class_cy)
        if c >= 2
    )
    pop_very_high = sum(
        f["properties"]["pop"]
        for f, c in zip(grid_features, flood_class_cy)
        if c >= 3
    )
    hosp_school_hi = sum(
        (f["properties"].get("hospitals", 0) + f["properties"].get("schools", 0))
        for f, c in zip(grid_features, flood_class_cy)
        if c >= 3
    )
    road_km_hi = round(
        sum(f["properties"].get("road_km", 0) for f, c in zip(grid_features, flood_class_cy) if c >= 3),
        1,
    )
    mhi_class_cy = year_classes(cy, "mhi_trend", mhi_breaks)
    high_area = round(
        sum(f["properties"]["area_km2"] for f, c in zip(grid_features, flood_class_cy) if c >= 3),
        1,
    )
    mhi_high_area = round(
        sum(f["properties"]["area_km2"] for f, c in zip(grid_features, mhi_class_cy) if c >= 3),
        1,
    )
    hotspot_high_area = round(
        sum(f["properties"]["area_km2"] for f, c in zip(grid_features, hotspot_class_cy) if c >= 3),
        1,
    )

    kpis = {
        "year": int(years[cy]),
        "flood_risk_pct": round(100.0 * sum(flood_vals) / len(flood_vals), 1),
        "drought_risk_pct": round(100.0 * sum(drought_vals) / len(drought_vals), 1),
        "mhi_pct": round(100.0 * sum(mhi_vals) / len(mhi_vals), 1),
        "pop_exposed": round(pop_exposed / 1e6, 2),
        "pop_exposed_very_high": round(pop_very_high / 1e6, 2),
        "critical_assets": hosp_school_hi,
        "roads_exposed_km": road_km_hi,
        "high_risk_area_km2": hotspot_high_area,
        "mhi_high_area_km2": mhi_high_area,
        "cell_area_km2": round(cell_area, 4),
        "n_cells": len(grid_features),
        "n_hospitals": sum(f["properties"].get("hospitals", 0) for f in grid_features),
        "n_schools": sum(f["properties"].get("schools", 0) for f in grid_features),
    }

    # --- zone comparison table --------------------------------------------- #
    zones = {}
    for f in grid_features:
        p = f["properties"]
        z = zones.setdefault(
            p["zone"],
            {"zone": p["zone"], "pop": 0, "area_km2": 0.0, "cells": 0,
             "flood_sum": 0.0, "drought_sum": 0.0, "mhi_sum": 0.0},
        )
        z["pop"] += p["pop"]
        z["area_km2"] += p["area_km2"]
        z["cells"] += 1
        z["flood_sum"] += p["flood"]
        z["drought_sum"] += p["drought"]
        z["mhi_sum"] += p["mhi"]
    zone_table = []
    for z in zones.values():
        n = z["cells"]
        zone_table.append({
            "zone": z["zone"],
            "pop": z["pop"],
            "area_km2": round(z["area_km2"], 1),
            "flood_pct": round(100.0 * z["flood_sum"] / n, 1),
            "drought_pct": round(100.0 * z["drought_sum"] / n, 1),
            "mhi_pct": round(100.0 * z["mhi_sum"] / n, 1),
        })
    zone_table.sort(key=lambda z: z["mhi_pct"], reverse=True)

    # --- hotspot clustering (flood-fill on adjacent High+ cells, per year) --- #
    # build a quick lat/lon -> index map for adjacency
    idx_by_ll = {}
    for i, f in enumerate(grid_features):
        c = f["geometry"]["coordinates"][0][0]
        lat = round(c[1], 5)
        lon = round(c[0], 5)
        idx_by_ll[(lat, lon)] = i

    def neighbors(i, lat, lon, step_lat, step_lon):
        out = []
        for dlat, dlon in ((step_lat, 0), (-step_lat, 0), (0, step_lon), (0, -step_lon)):
            j = idx_by_ll.get((round(lat + dlat, 5), round(lon + dlon, 5)))
            if j is not None:
                out.append(j)
        return out

    # grid step detection (lat/lon spans of the first cell)
    step_lat = step_lon = None
    c0 = grid_features[0]["geometry"]["coordinates"][0][0]
    for f in grid_features[1:]:
        c = f["geometry"]["coordinates"][0][0]
        if c[1] != c0[1] and step_lat is None:
            step_lat = abs(c[1] - c0[1])
        if c[0] != c0[0] and step_lon is None:
            step_lon = abs(c[0] - c0[0])
        if step_lat and step_lon:
            break
    step_lat = step_lat or 0.02
    step_lon = step_lon or 0.0225

    # --- asset names inside a cluster (drives the Hotspots page/table) ------ #
    def point_in_cell(lat, lon, cell):
        ring = cell["geometry"]["coordinates"][0]
        xs = [c[0] for c in ring]
        ys = [c[1] for c in ring]
        return min(xs) <= lon <= max(xs) and min(ys) <= lat <= max(ys)

    def dominant_zone_name(cluster, lat, lon):
        # zone of the cell containing the cluster centroid (fallback: nearest)
        best = None
        best_d = None
        fallback = None
        for j in cluster:
            p = grid_features[j]["properties"]
            z = p.get("zone")
            ring = grid_features[j]["geometry"]["coordinates"][0]
            xs = [pt[0] for pt in ring]
            ys = [pt[1] for pt in ring]
            if z and min(xs) <= lon <= max(xs) and min(ys) <= lat <= max(ys):
                return z
            c = ring[0]
            d = (c[1] - lat) ** 2 + (c[0] - lon) ** 2
            if best_d is None or d < best_d:
                best_d = d
                best = p
                fallback = z
        if fallback:
            return fallback
        zones = [grid_features[j]["properties"].get("zone") for j in cluster]
        zones = [z for z in zones if z]
        return Counter(zones).most_common(1)[0][0] if zones else None

    def collect_asset_names(cluster, kind):
        cells = [grid_features[j] for j in cluster]
        names = []
        for f in infra_features:
            fk = f["properties"].get("kind")
            if fk != kind:
                continue
            if kind == "road":
                coords = f["geometry"]["coordinates"]
                hit = False
                for (a, b) in zip(coords, coords[1:]):
                    for t in (0.0, 0.5, 1.0):
                        if any(point_in_cell(a[1] + (b[1] - a[1]) * t,
                                              a[0] + (b[0] - a[0]) * t, c) for c in cells):
                            hit = True
                            break
                    if hit:
                        break
                if not hit:
                    continue
            else:
                lon, lat = f["geometry"]["coordinates"]
                if not any(point_in_cell(lat, lon, c) for c in cells):
                    continue
            nm = f["properties"].get("name") or f["properties"].get("highway")
            if nm:
                names.append(nm)
        seen = set()
        uniq = []
        for n in names:
            if n not in seen:
                seen.add(n)
                uniq.append(n)
        return uniq

    def split_cluster(cluster):
        """Recursively partition a very large cluster into ~equal quadrants so
        the ranking yields spatially distinct response zones."""
        if len(cluster) <= 150:
            return [cluster]
        lats = [grid_features[j]["geometry"]["coordinates"][0][0][1] for j in cluster]
        lons = [grid_features[j]["geometry"]["coordinates"][0][0][0] for j in cluster]
        med_lat = sorted(lats)[len(lats) // 2]
        med_lon = sorted(lons)[len(lons) // 2]
        quads = {0: [], 1: [], 2: [], 3: []}
        for j, (lat, lon) in enumerate(zip(lats, lons)):
            qd = (0 if lat < med_lat else 1) * 2 + (0 if lon < med_lon else 1)
            quads[qd].append(cluster[j])
        out = []
        for q in quads.values():
            if len(q) >= 2:
                out.extend(split_cluster(q))
        return out or [cluster]

    def val_in(p, key, yi):
        return p[key][yi] if (isinstance(p.get(key), list) and len(p[key]) == ny) else p[key]

    def hotspot_score(j, yi):
        p = grid_features[j]["properties"]
        return max(val_in(p, "flood_trend", yi), val_in(p, "drought_trend", yi))

    def cluster_hotspots(yi):
        """Flood-fill clusters of High/Very High multi-hazard cells for one
        year index, returning hotspot records ranked by area (largest first)."""
        def class_of(j):
            return classify(hotspot_score(j, yi), CLASS_BREAKS)

        found = []
        visited = set()
        for i, f in enumerate(grid_features):
            if i in visited or class_of(i) < 3:
                continue
            stack = [i]
            visited.add(i)
            cluster = []
            while stack:
                cur = stack.pop()
                cluster.append(cur)
                c = grid_features[cur]["geometry"]["coordinates"][0][0]
                for nb in neighbors(cur, c[1], c[0], step_lat, step_lon):
                    if nb not in visited and class_of(nb) >= 3:
                        visited.add(nb)
                        stack.append(nb)
            for sub in split_cluster(cluster):
                area = sum(grid_features[j]["properties"]["area_km2"] for j in sub)
                pop = sum(grid_features[j]["properties"]["pop"] for j in sub)
                hosp = sum(grid_features[j]["properties"].get("hospitals", 0) for j in sub)
                sch = sum(grid_features[j]["properties"].get("schools", 0) for j in sub)
                road = round(sum(grid_features[j]["properties"].get("road_km", 0) for j in sub), 1)
                avg_score = sum(hotspot_score(j, yi) for j in sub) / len(sub)
                flood_share = sum(val_in(grid_features[j]["properties"], "flood_trend", yi) for j in sub) / len(sub)
                drought_share = sum(val_in(grid_features[j]["properties"], "drought_trend", yi) for j in sub) / len(sub)
                lat = sum(grid_features[j]["geometry"]["coordinates"][0][0][1] for j in sub) / len(sub)
                lon = sum(grid_features[j]["geometry"]["coordinates"][0][0][0] for j in sub) / len(sub)
                if not (len(sub) >= 2 and area >= 8.0):
                    continue
                found.append({
                    "id": len(found) + 1,
                    "year": int(years[yi]),
                    "name": dominant_zone_name(sub, lat, lon),
                    "level": CLASS_NAMES[classify(avg_score, CLASS_BREAKS)],
                    "dominant": "Flood" if flood_share >= drought_share else "Drought",
                    "area_km2": round(area, 1),
                    "pop": pop,
                    "hospitals": hosp,
                    "schools": sch,
                    "road_km": road,
                    "hospital_names": collect_asset_names(sub, "hospital"),
                    "school_names": collect_asset_names(sub, "school"),
                    "road_names": collect_asset_names(sub, "road"),
                    "centroid": [round(lat, 5), round(lon, 5)],
                    "n_cells": len(sub),
                })
        found.sort(key=lambda h: h["area_km2"], reverse=True)
        return found

    # hotspots for the current (last) year stay on `stats.hotspots`; the full
    # per-year series feeds the year slider on the Hotspots page / map layer.
    hotspots = cluster_hotspots(ny - 1)
    hotspots_by_year = {str(years[yi]): cluster_hotspots(yi) for yi in range(ny)}

    # --- alerts ------------------------------------------------------------ #
    n_flood_hi = sum(1 for c in flood_class_cy if c >= 3)
    n_drought_hi = sum(1 for c in year_classes(cy, "drought_trend", drought_breaks) if c >= 3)
    n_hotspots = len(hotspots)
    drought_now = trends["drought"][cy]
    drought_prev = trends["drought"][cy - 1]
    flood_now = trends["flood"][cy]
    flood_prev = trends["flood"][cy - 1]
    alerts = [
        {
            "level": "critical",
            "title": "Very High Flood Risk",
            "message": (
                f"{n_flood_hi} zones currently fall within the high / very-high "
                f"flood-risk category, exposing {kpis['pop_exposed_very_high']}M people."
            ),
            "time": "Now",
        },
        {
            "level": "warning",
            "title": "Drought Watch",
            "message": (
                f"{n_drought_hi} zones show elevated drought conditions"
                + (" (intensifying vs. last year)." if drought_now > drought_prev else ".")
            ),
            "time": "Now",
        },
        {
            "level": "warning",
            "title": "Disaster Hotspots",
            "message": (
                f"{n_hotspots} multi-hazard hotspots cover {kpis['high_risk_area_km2']} km2 "
                f"where flood or drought reaches High/Very High."
            ),
            "time": "Now",
        },
        {
            "level": "info",
            "title": "Exposure Summary",
            "message": (
                f"{kpis['critical_assets']} critical assets and {kpis['roads_exposed_km']} km "
                f"of road fall inside high flood-risk zones."
            ),
            "time": "Now",
        },
        {
            "level": "info",
            "title": "Trend Monitor",
            "message": (
                f"Flood index {flood_now}% (prev {flood_prev}%), "
                f"Drought index {drought_now}% (prev {drought_prev}%)."
            ),
            "time": "Now",
        },
    ]

    stats = {
        "kpis": kpis,
        "distributions": {
            "flood": distribution(cy, "flood_trend", flood_breaks),
            "drought": distribution(cy, "drought_trend", drought_breaks),
            "mhi": distribution(cy, "mhi_trend", mhi_breaks),
        },
        "distributions_by_year": dist_by_year,
        "trends": trends,
        "breaks": {
            "flood": flood_breaks,
            "drought": drought_breaks,
            "mhi": mhi_breaks,
        },
        "zones": zone_table,
        "hotspots": hotspots,
        "hotspots_by_year": hotspots_by_year,
        "alerts": alerts,
    }
    return stats


# --------------------------------------------------------------------------- #
# I/O helpers
# --------------------------------------------------------------------------- #
def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False)


def write_bundle(path, grid_fc, infra_fc, stats, meta):
    """Write the offline-loadable JS bundle consumed by the dashboard.

    If a `lahore_boundary.geojson` sits next to the output path it is embedded
    as the top-level `boundary` field (the district outline shown on the map).
    """
    boundary = None
    bpath = os.path.join(os.path.dirname(path), "lahore_boundary.geojson")
    if os.path.exists(bpath):
        with open(bpath, "r", encoding="utf-8") as fh:
            boundary = json.load(fh)
    payload = {
        "meta": meta,
        "grid": grid_fc,
        "infra": infra_fc,
        "stats": stats,
    }
    if boundary:
        payload["boundary"] = boundary
    js = (
        "// AUTO-GENERATED by tools/ -- do not edit by hand.\n"
        "// Regenerate with: python tools/generate_data.py\n"
        "window.LAHORE_DATA = "
        + json.dumps(payload, ensure_ascii=False)
        + ";\n"
    )
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(js)
