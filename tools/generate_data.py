"""Generate the demo (sample) dataset for the Lahore dashboard.

Run:  python tools/generate_data.py
Outputs (into data/):
    grid.geojson, infrastructure.geojson, stats.json, dashboard_data.js

The grid is synthetic but geographically faithful: the Ravi river runs along
the north / north-west of the district (Shahdara floodplain), the urban core
sits in the centre, and the south (Raiwind) is the driest agricultural belt.
Swap real GEE output in later via tools/geejson_to_bundle.py.
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
import data_core as core

OUT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "data"))
os.makedirs(OUT, exist_ok=True)

random.seed(42)

LAT0, LAT1 = 31.15, 31.70
LON0, LON1 = 74.00, 74.65
STEP_LAT = 0.020
STEP_LON = 0.0225
YEARS = core.DEFAULT_YEARS
NY = len(YEARS)

# District-wide annual multipliers (Flood peaks 2022; Drought peaks 2019, 2024)
FLOOD_FACTORS = [0.55, 0.65, 0.70, 0.85, 0.60, 0.75, 0.80, 1.35, 0.72, 1.00]
DROUGHT_FACTORS = [0.80, 0.75, 0.90, 1.10, 1.20, 0.70, 0.65, 0.85, 1.05, 1.00]


def gauss(lat, lon, clat, clon, sigma_km):
    dlat = (lat - clat) * 110.6
    dlon = (lon - clon) * 111.32 * math.cos(math.radians(lat))
    return math.exp(-(dlat * dlat + dlon * dlon) / (2.0 * sigma_km * sigma_km))


# Ravi river (north + west of Lahore), plus irrigation canals (BRB east, Branch west)
RIVER = [(31.66, 74.55), (31.63, 74.42), (31.60, 74.34), (31.52, 74.30),
         (31.44, 74.27), (31.35, 74.24), (31.25, 74.22)]
BRB = [(31.60, 74.44), (31.50, 74.45), (31.40, 74.45), (31.32, 74.46)]
WEST_CANAL = [(31.62, 74.30), (31.50, 74.28), (31.40, 74.26), (31.30, 74.25)]

# Population centres: (lat, lon, density_km2, sigma_km)
POP_CENTRES = [
    (31.549, 74.343, 32000, 1.4),   # city core
    (31.520, 74.358, 16000, 1.1),   # Gulberg
    (31.485, 74.333, 12000, 1.2),   # Model Town
    (31.465, 74.360, 11000, 1.0),   # Faisal Town
    (31.440, 74.420, 9500, 2.4),    # DHA / Cantt
    (31.580, 74.310, 9500, 1.3),    # Shahdara
    (31.555, 74.305, 6000, 1.0),    # Samanabad
    (31.600, 74.360, 3500, 1.5),    # Shalimar
    (31.540, 74.250, 2500, 1.6),    # Allama Iqbal Town
    (31.420, 74.310, 2200, 1.2),    # Kahna Nau
    (31.300, 74.280, 800, 1.5),     # Raiwind
]


def zone_of(lat, lon):
    if lat >= 31.55:
        return "Shalimar"
    if lat < 31.30:
        return "Raiwind"
    if lon >= 74.50:
        return "Wagah"
    if lon >= 74.42:
        return "Cantonment"
    return "Lahore City"


# --------------------------------------------------------------------------- #
# Build the risk / population grid
# --------------------------------------------------------------------------- #
features = []
lats = []
lons = []
i = 0
lat = LAT0
while lat < LAT1:
    lon = LON0
    while lon < LON1:
        clat = lat + STEP_LAT / 2.0
        clon = lon + STEP_LON / 2.0

        d_river = core.polyline_dist_km(clat, clon, RIVER)
        d_brb = core.polyline_dist_km(clat, clon, BRB)
        d_west = core.polyline_dist_km(clat, clon, WEST_CANAL)
        irrigation = max(
            math.exp(-d_river / 4.0),
            math.exp(-d_brb / 3.5),
            math.exp(-d_west / 3.5),
        )

        # elevation (m): higher toward the south, river floodplain lower
        elev = 214.0 + 12.0 * ((clat - LAT0) / (LAT1 - LAT0)) \
            - 6.0 * math.exp(-d_river / 5.0) \
            + random.uniform(-2.0, 2.0)
        elev_norm = max(0.0, min(1.0, (elev - 205.0) / 28.0))

        noise = random.uniform(-0.06, 0.06)

        flood = 0.05 + 0.78 * math.exp(-d_river / 5.0) + 0.10 * (1.0 - elev_norm) + noise
        drought = (0.18 + 0.30 * (1.0 - irrigation)
                   + 0.18 * max(0.0, 1.0 - (clat - 31.28) / 0.10)
                   + 0.05 * noise)
        flood = max(0.0, min(1.0, flood))
        drought = max(0.0, min(1.0, drought))

        density = 250.0
        for (pc_lat, pc_lon, amp, sig) in POP_CENTRES:
            density += amp * gauss(clat, clon, pc_lat, pc_lon, sig)
        density = min(density, 45000.0)

        lat_km = STEP_LAT * 110.6
        lon_km = STEP_LON * 111.32 * math.cos(math.radians(clat))
        area_km2 = lat_km * lon_km
        pop = int(round(density * area_km2))
        built = area_km2 * max(0.03, min(0.92, 0.03 + 0.9 * (density / 9000.0)))

        flood_trend = [max(0.0, min(1.0, flood * f)) for f in FLOOD_FACTORS]
        drought_trend = [max(0.0, min(1.0, drought * f)) for f in DROUGHT_FACTORS]
        mhi_trend = [max(0.0, min(1.0, 0.5 * a + 0.5 * b))
                     for a, b in zip(flood_trend, drought_trend)]

        props = {
            "id": i,
            "zone": zone_of(clat, clon),
            "flood": round(flood, 4),
            "drought": round(drought, 4),
            "mhi": round(0.5 * flood + 0.5 * drought, 4),
            "pop": pop,
            "built_area_km2": round(built, 3),
            "area_km2": round(area_km2, 3),
            "hospitals": 0,
            "schools": 0,
            "road_km": 0.0,
            "flood_trend": [round(v, 4) for v in flood_trend],
            "drought_trend": [round(v, 4) for v in drought_trend],
            "mhi_trend": [round(v, 4) for v in mhi_trend],
        }
        ring = [[
            [round(lon, 5), round(lat, 5)],
            [round(lon + STEP_LON, 5), round(lat, 5)],
            [round(lon + STEP_LON, 5), round(lat + STEP_LAT, 5)],
            [round(lon, 5), round(lat + STEP_LAT, 5)],
            [round(lon, 5), round(lat, 5)],
        ]]
        features.append({
            "type": "Feature",
            "properties": props,
            "geometry": {"type": "Polygon", "coordinates": ring},
        })
        i += 1
        lon += STEP_LON
    lat += STEP_LAT

print("grid cells:", len(features))


# --------------------------------------------------------------------------- #
# Infrastructure: hospitals, schools, roads
# --------------------------------------------------------------------------- #
def make_point(props, lat, lon):
    return {
        "type": "Feature",
        "properties": props,
        "geometry": {"type": "Point", "coordinates": [round(lon, 5), round(lat, 5)]},
    }


def make_line(props, pts):
    return {
        "type": "Feature",
        "properties": props,
        "geometry": {
            "type": "LineString",
            "coordinates": [[round(p[1], 5), round(p[0], 5)] for p in pts],
        },
    }


hospitals = [
    ("Punjab Institute of Cardiology", 31.559, 74.333),
    ("Mayo Hospital", 31.562, 74.338),
    ("Lahore General Hospital", 31.568, 74.346),
    ("Jinnah Hospital", 31.458, 74.343),
    ("Shaukat Khanum Memorial", 31.493, 74.276),
    ("Ganga Ram Hospital", 31.555, 74.318),
    ("General Hospital", 31.561, 74.319),
    ("Children's Hospital", 31.558, 74.330),
    ("Ittefaq Hospital", 31.480, 74.355),
    ("Fatima Memorial", 31.543, 74.310),
    ("Hameed Latif Hospital", 31.526, 74.320),
    ("Doctors Hospital", 31.520, 74.334),
    ("Rashid Latif Medical", 31.478, 74.305),
    ("Amin Welfare Trust", 31.505, 74.348),
    ("Services Hospital", 31.545, 74.322),
    ("United Christian Hospital", 31.550, 74.305),
    ("Ghurki Trust Hospital", 31.570, 74.358),
    ("Sheikh Zayed Hospital", 31.470, 74.415),
    ("Raiwind DHQ", 31.295, 74.275),
    ("Shalimar Hospital", 31.602, 74.352),
    ("Barki Hospital", 31.292, 74.353),
    ("Kot Khawaja Saeed Hospital", 31.512, 74.233),
    ("Shieh Zainab Hospital", 31.537, 74.386),
    ("Wakeel Hospital", 31.500, 74.368),
    ("Khawaja Hospital", 31.525, 74.295),
    ("Aab-e-Hayat Hospital", 31.480, 74.379),
    ("Cantonment General Hospital", 31.447, 74.402),
    ("Kinnaird Hospital", 31.522, 74.339),
    ("Nishtar Colony Hospital", 31.470, 74.320),
    ("Multan Road Care", 31.440, 74.330),
]

schools = []
school_names = [
    "Govt Boys High School", "Govt Girls High School", "APSACS", "Beaconhouse",
    "LGS", "LACAS", "The City School", "Govt College", "Punjab College",
    "National Grammar School",
]
for s in range(120):
    lat = random.uniform(31.24, 31.66)
    lon = random.uniform(74.10, 74.58)
    # bias schools toward population
    d = sum(a * gauss(lat, lon, cl, cn, sig) for (cl, cn, a, sig) in POP_CENTRES)
    if d < 150:
        continue
    name = random.choice(school_names) + f" ({s + 1})"
    schools.append((name, round(lat, 5), round(lon, 5)))

roads = [
    ("GT Road", "primary",
     [(31.62, 74.43), (31.58, 74.44), (31.52, 74.45), (31.46, 74.46),
      (31.40, 74.46), (31.34, 74.46)]),
    ("Canal Road", "primary",
     [(31.60, 74.32), (31.55, 74.32), (31.50, 74.33), (31.45, 74.33),
      (31.40, 74.34)]),
    ("Ferozepur Road", "primary",
     [(31.56, 74.30), (31.52, 74.32), (31.48, 74.34), (31.44, 74.36),
      (31.40, 74.38), (31.36, 74.41)]),
    ("Mall Road", "primary",
     [(31.57, 74.32), (31.55, 74.33), (31.54, 74.34), (31.52, 74.35)]),
    ("Multan Road", "primary",
     [(31.55, 74.31), (31.52, 74.32), (31.48, 74.33), (31.45, 74.34)]),
    ("M2 Motorway", "motorway",
     [(31.62, 74.40), (31.55, 74.34), (31.49, 74.29), (31.44, 74.25)]),
    ("M3 Motorway", "motorway",
     [(31.42, 74.31), (31.38, 74.29), (31.34, 74.27), (31.30, 74.25),
      (31.26, 74.23)]),
    ("Ring Road", "primary",
     [(31.57, 74.28), (31.53, 74.26), (31.49, 74.27), (31.45, 74.29),
      (31.43, 74.33), (31.44, 74.39), (31.49, 74.43), (31.54, 74.42),
      (31.57, 74.36), (31.57, 74.28)]),
    ("Raiwind Road", "secondary",
     [(31.49, 74.36), (31.46, 74.37), (31.42, 74.39), (31.38, 74.41),
      (31.34, 74.42)]),
    ("Jail Road", "secondary",
     [(31.55, 74.33), (31.53, 74.35), (31.51, 74.37), (31.49, 74.39)]),
    ("Wagah Road", "secondary",
     [(31.55, 74.35), (31.56, 74.42), (31.57, 74.47), (31.59, 74.55)]),
    ("Sharae Faisal", "secondary",
     [(31.55, 74.32), (31.52, 74.34), (31.49, 74.36), (31.46, 74.38)]),
    ("Shahdara Road", "secondary",
     [(31.56, 74.31), (31.57, 74.32), (31.58, 74.33)]),
]

infra = []
for (name, lat, lon) in hospitals:
    infra.append(make_point({"kind": "hospital", "name": name}, lat, lon))
for (name, lat, lon) in schools:
    infra.append(make_point({"kind": "school", "name": name}, lat, lon))
for (name, rtype, pts) in roads:
    infra.append(make_line({"kind": "road", "name": name, "class": rtype}, pts))

# --- attribute infrastructure onto the grid (spatial join) ------------------ #
def cell_index(lat, lon):
    return int((lat - LAT0) / STEP_LAT) * cols + int((lon - LON0) / STEP_LON)

cols = int(round((LON1 - LON0) / STEP_LON))
features_by_idx = {f["properties"]["id"]: f for f in features}

# hospitals / schools: point-in-cell
for f in infra:
    if f["properties"]["kind"] in ("hospital", "school"):
        lon, lat = f["geometry"]["coordinates"]
        c = cell_index(lat, lon)
        feat = features_by_idx.get(c)
        if feat is not None:
            key = "hospitals" if f["properties"]["kind"] == "hospital" else "schools"
            feat["properties"][key] += 1

# roads: sample every ~0.25 km and accumulate length per cell
SAMPLE = 0.0025  # deg ~ 0.25 km
for f in infra:
    if f["properties"]["kind"] != "road":
        continue
    coords = f["geometry"]["coordinates"]
    for (a, b) in zip(coords, coords[1:]):
        seg_len = math.hypot((b[0] - a[0]) * 111.32 * math.cos(math.radians((a[1] + b[1]) / 2)),
                             (b[1] - a[1]) * 110.6)
        n = max(1, int(seg_len / (SAMPLE * 100)))
        for k in range(n):
            t = k / n
            lon = a[0] + (b[0] - a[0]) * t
            lat = a[1] + (b[1] - a[1]) * t
            c = cell_index(lat, lon)
            feat = features_by_idx.get(c)
            if feat is not None:
                feat["properties"]["road_km"] += seg_len / n

for f in features:
    f["properties"]["road_km"] = round(f["properties"]["road_km"], 3)

# Crop the grid to the real Lahore district boundary so nothing renders
# outside the district outline (boundary lives in data/lahore_boundary.geojson)
bpath = os.path.join(OUT, "lahore_boundary.geojson")
if os.path.exists(bpath):
    with open(bpath, encoding="utf-8") as fh:
        bnd = json.load(fh)
    if bnd.get("features"):
        features = core.crop_to_boundary(features, bnd["features"][0])

# --------------------------------------------------------------------------- #
# Stats + outputs
# --------------------------------------------------------------------------- #
grid_fc = {"type": "FeatureCollection", "features": features}
infra_fc = {"type": "FeatureCollection", "features": infra}

meta = {
    "name": "LAHORE DISASTER INTELLIGENCE & RISK MONITORING SYSTEM",
    "subtitle": "Flood | Drought | Exposure | Risk Monitoring",
    "district": "Lahore District, Punjab, Pakistan",
    "bounds": [[LAT0, LON0], [LAT1, LON1]],
    "years": YEARS,
    "grid_step": {"lat": STEP_LAT, "lon": STEP_LON},
    "source": "SAMPLE / DEMONSTRATION DATA - replace with Google Earth Engine exports",
    "generated": True,
}

stats = core.compute_stats(features, infra, YEARS, meta)
kpis = stats["kpis"]

core.write_json(os.path.join(OUT, "grid.geojson"), grid_fc)
core.write_json(os.path.join(OUT, "infrastructure.geojson"), infra_fc)
core.write_json(os.path.join(OUT, "stats.json"), stats)
core.write_bundle(os.path.join(OUT, "dashboard_data.js"), grid_fc, infra_fc, stats, meta)

print("\n--- KPI summary ---")
for k, v in kpis.items():
    print(f"  {k:>24}: {v}")
print("\n--- Zones ---")
for z in stats["zones"]:
    print(f"  {z['zone']:<12} flood {z['flood_pct']:>5}%  drought {z['drought_pct']:>5}%  mhi {z['mhi_pct']:>5}%  pop {z['pop']:>10,}")
print("\n--- Hotspots ---")
for h in stats["hotspots"][:6]:
    print(f"  #{h['id']:<2} {h['level']:<9} {h['area_km2']:>6.1f} km2  pop {h['pop']:>10,}  hosp {h['hospitals']} sch {h['schools']}  road {h['road_km']} km")
print("\nwrote:", OUT)
