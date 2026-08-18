// ============================================================================
// 04 | EXPOSURE ANALYSIS (Google Earth Engine, Code Editor)
// ----------------------------------------------------------------------------
// Estimates who and what sits inside High / Very-High flood risk zones:
//   - Population at risk            (GHSL-POP)
//   - Built-up land at risk         (GHSL built-up surface)
//   - Hospitals exposed             (OSM asset or included sample points)
//   - Schools exposed               (OSM asset)
//   - Road length exposed           (OSM asset)
// Requires: Lahore_flood_hazard asset + an optionally uploaded OSM export.
// Get hospitals / schools / roads via Overpass API (query in README) and
// upload them to your assets, then set the asset paths below.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. EDIT asset paths
// ----------------------------------------------------------------------------
var ASSET_ROOT = 'users/yourname/lahore';              // <-- change me
var floodHazard = ee.Image(ASSET_ROOT + '/flood_hazard');
var aoi = floodHazard.geometry();

// Optional OSM infrastructure assets. Leave as null to fall back to demo points.
var hospitals_osm = null; // ee.FeatureCollection(ASSET_ROOT + '/osm_hospitals');
var schools_osm = null;   // ee.FeatureCollection(ASSET_ROOT + '/osm_schools');
var roads_osm = null;     // ee.FeatureCollection(ASSET_ROOT + '/osm_roads');

// ----------------------------------------------------------------------------
// 2. BUILDUP GRID FOR ATTRIBUTION (matches flood/drought models)
// ----------------------------------------------------------------------------
var GRID = {
  lat0: 31.15, lat1: 31.70, lon0: 74.00, lon1: 74.65,
  stepLat: 0.02, stepLon: 0.0225
};
function buildGrid(cfg) {
  var feats = [];
  var i = 0;
  for (var lat = cfg.lat0; lat < cfg.lat1 - 1e-9; lat += cfg.stepLat) {
    for (var lon = cfg.lon0; lon < cfg.lon1 - 1e-9; lon += cfg.stepLon) {
      var ring = [[lon, lat], [lon + cfg.stepLon, lat], [lon + cfg.stepLon, lat + cfg.stepLat],
                  [lon, lat + cfg.stepLat], [lon, lat]];
      feats.push(ee.Feature(ee.Geometry.Polygon(ring).buffer(1), {id: i}));
      i++;
    }
  }
  return ee.FeatureCollection(feats).filter(ee.Filter.intersects('.geo', aoi));
}
var grid = buildGrid(GRID);

// ----------------------------------------------------------------------------
// 3. POPULATION + BUILT-UP SURFACES (GHSL 2023)
// ----------------------------------------------------------------------------
var ghsPop = ee.ImageCollection('JRC/GHSL/P2023A/GHS_POP').first().select(0).rename('pop');
var ghsBuilt = ee.ImageCollection('JRC/GHSL/P2023A/GHS_BUILT_S').first().select(0).rename('built');
var popAndBuilt = ghsPop.addBands(ghsBuilt).unmask(0).clip(aoi);

// ----------------------------------------------------------------------------
// 4. FLOOD CLASS + HIGH-RISK MASK
// ----------------------------------------------------------------------------
function classFrom(value) {
  return value.lt(0.2).multiply(0)
    .add(value.gte(0.2).and(value.lt(0.4)).multiply(1))
    .add(value.gte(0.4).and(value.lt(0.6)).multiply(2))
    .add(value.gte(0.6).and(value.lt(0.8)).multiply(3))
    .add(value.gte(0.8).multiply(4));
}
var floodClass = classFrom(floodHazard).rename('fclass');
var highRisk = floodClass.gte(3).selfMask();
var inHigh = floodClass.gte(3);

// ----------------------------------------------------------------------------
// 5. ATTRIBUTE EXPOSURE ONTO THE GRID
// ----------------------------------------------------------------------------
var builtGrid = popAndBuilt.reduceRegions({
  collection: grid, reducer: ee.Reducer.sum(), scale: 100, maxPixels: 1e13
}).map(function (f) {
  var areaKm2 = f.geometry().area(1).divide(1e6); // km2 per cell
  return f.set({
    'pop': ee.Number(f.get('pop')).round(),
    'built_area_km2': ee.Number(f.get('built')).divide(areaKm2).round(3)
  });
});

// hospitals / schools count per cell (fall back to a handful of demo points so
// the pipeline works before you upload OSM data)
var DEMO_HOSPITALS = ee.FeatureCollection([
  ee.Feature(ee.Geometry.Point([74.338, 31.562]), {name: 'Mayo Hospital'}),
  ee.Feature(ee.Geometry.Point([74.343, 31.458]), {name: 'Jinnah Hospital'}),
  ee.Feature(ee.Geometry.Point([74.276, 31.493]), {name: 'Shaukat Khanum'}),
  ee.Feature(ee.Geometry.Point([74.330, 31.558]), {name: "Children's Hospital"}),
  ee.Feature(ee.Geometry.Point([74.355, 31.480]), {name: 'Ittefaq Hospital'})
]);
var DEMO_SCHOOLS = ee.FeatureCollection([
  ee.Feature(ee.Geometry.Point([74.340, 31.550]), {name: 'Govt Boys High School'}),
  ee.Feature(ee.Geometry.Point([74.352, 31.510]), {name: 'LGS'}),
  ee.Feature(ee.Geometry.Point([74.320, 31.570]), {name: 'City School'})
]);

var hospitals = hospitals_osm || DEMO_HOSPITALS;
var schools = schools_osm || DEMO_SCHOOLS;

// roads: each line carries its length in km to distribute to cells
function prepRoads(roads) {
  return roads.map(function (line) {
    return line.set('len_km', line.geometry().length(1).divide(1000));
  });
}

// count assets + road length per cell with spatial joins
var roadColl = roads_osm;
var exposed = builtGrid;
if (roadColl) roadColl = prepRoads(roadColl);

var withHosp = ee.Join.saveAll({matchesKey: 'hosp', outer: true})
  .apply({primary: exposed, secondary: hospitals.map(function (h) { return h.set('h_ok', 1); }),
          condition: ee.Filter.intersects({leftField: '.geo', rightField: '.geo'})});
var withSch = ee.Join.saveAll({matchesKey: 'sch', outer: true})
  .apply({primary: withHosp, secondary: schools.map(function (s) { return s.set('s_ok', 1); }),
          condition: ee.Filter.intersects({leftField: '.geo', rightField: '.geo'})});

var attributed = withSch;
if (roadColl) {
  attributed = ee.Join.saveAll({matchesKey: 'rd', outer: true})
    .apply({primary: attributed, secondary: roadColl,
            condition: ee.Filter.intersects({leftField: '.geo', rightField: '.geo'})});
}

attributed = attributed.map(function (f) {
  var hosp = ee.List(f.get('hosp') || ee.List([]));
  var sch = ee.List(f.get('sch') || ee.List([]));
  var roadKm = 0;
  if (roadColl) {
    roadKm = ee.List(f.get('rd') || ee.List([]))
      .map(function (r) { return ee.Feature(r).getNumber('len_km'); })
      .reduce(ee.Reducer.sum(), 0);
  }
  return f.set({
    'hospitals': hosp.size(),
    'schools': sch.size(),
    'road_km': ee.Number(roadKm).round(3)
  });
});

print('Exposure grid ready:', attributed.limit(5));

// ----------------------------------------------------------------------------
// 6. KPI SUMMARIES (console)
// ----------------------------------------------------------------------------
var popInHigh = popAndBuilt.select('pop').updateMask(inHigh).reduceRegion({
  reducer: ee.Reducer.sum(), geometry: aoi, scale: 100, maxPixels: 1e13
}).get('pop');
print('Population in High+ flood zones:', ee.Number(popInHigh).divide(1e6).round(2), 'million');

var scoredHosp = hospitals.map(function (h) {
  var fv = floodClass.reduceRegion({reducer: ee.Reducer.first(), geometry: h.geometry(),
                                    scale: 500, maxPixels: 1e9}).get('fclass');
  return h.set('fclass', ee.Number(fv));
});
print('Hospitals inside high-risk areas:',
      scoredHosp.filter(ee.Filter.gte('fclass', 3)).size());

if (roadColl) {
  var roadKmHigh = roadColl.map(function (r) {
    var fv = floodClass.reduceRegion({reducer: ee.Reducer.first(),
                                      geometry: r.geometry().centroid(1),
                                      scale: 500, maxPixels: 1e9}).get('fclass');
    return r.set('fclass', ee.Number(fv));
  }).filter(ee.Filter.gte('fclass', 3));
  print('Road km inside high-risk areas:',
        roadKmHigh.reduceColumns(ee.Reducer.sum(['len_km']), ['len_km']).get('sum'));
}

// ----------------------------------------------------------------------------
// 7. EXPORT attributed grid (feeds export_dashboard / converter)
// ----------------------------------------------------------------------------
Export.table.toDrive({
  collection: attributed.select(['id', 'pop', 'built_area_km2', 'hospitals', 'schools', 'road_km']),
  description: 'Lahore_exposure_grid',
  folder: 'GEE_EXPORTS',
  fileFormat: 'GeoJSON'
});