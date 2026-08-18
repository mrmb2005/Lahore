// ============================================================================
// 05 | DASHBOARD EXPORT (Google Earth Engine, Code Editor)
// ----------------------------------------------------------------------------
// The final step of the GEE pipeline. Samples every metric on a grid, joins
// exposure, and exports two GeoJSON files consumed by the dashboard:
//
//   Lahore_dashboard_grid.geojson -> tools/geejson_to_bundle.py --input data
//                                    (then, with infrastructure.geojson, the
//                                    Python converter rebuilds dashboard_data.js)
//   Lahore_infrastructure.geojson -> hospitals/schools/roads for the map
//
// Requires: assets from stages 01, 02, 03:
//   flood_hazard, flood_annual_2015_2024, drought_hazard, drought_annual_2015_2024,
//   mhi, mhi_annual_2015_2024
// ============================================================================

// ----------------------------------------------------------------------------
// 1. EDIT asset paths + optional OSM infrastructure collections
// ----------------------------------------------------------------------------
var ASSET_ROOT = 'users/yourname/lahore';              // <-- change me
var floodHazard = ee.Image(ASSET_ROOT + '/flood_hazard');
var floodAnnual = ee.Image(ASSET_ROOT + '/flood_annual_2015_2024');
var droughtHazard = ee.Image(ASSET_ROOT + '/drought_hazard');
var droughtAnnual = ee.Image(ASSET_ROOT + '/drought_annual_2015_2024');
var mhi = ee.Image(ASSET_ROOT + '/mhi');
var mhiAnnual = ee.Image(ASSET_ROOT + '/mhi_annual_2015_2024');

var hospitals_osm = null;   // ee.FeatureCollection(ASSET_ROOT + '/osm_hospitals');
var schools_osm = null;     // ee.FeatureCollection(ASSET_ROOT + '/osm_schools');
var roads_osm = null;       // ee.FeatureCollection(ASSET_ROOT + '/osm_roads');

var aoi = floodHazard.geometry();
Map.centerObject(aoi, 10);

// ----------------------------------------------------------------------------
// 2. GRID (same extent/steps as every other stage)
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
// 3. EXPOSURE (population + built-up, GHSL 2023)
// ----------------------------------------------------------------------------
var ghsPop = ee.ImageCollection('JRC/GHSL/P2023A/GHS_POP').first().select(0).rename('pop');
var ghsBuilt = ee.ImageCollection('JRC/GHSL/P2023A/GHS_BUILT_S').first().select(0).rename('built');
var popAndBuilt = ghsPop.addBands(ghsBuilt).unmask(0).clip(aoi);

// ----------------------------------------------------------------------------
// 4. SAMPLE EVERYTHING ONTO THE GRID
// ----------------------------------------------------------------------------
var stack = floodHazard.rename('flood')
  .addBands(floodAnnual) // flood_2015 .. flood_2024
  .addBands(droughtHazard.rename('drought'))
  .addBands(droughtAnnual) // drought_2015 .. drought_2024
  .addBands(mhi.rename('mhi'))
  .addBands(mhiAnnual); // mhi_2015 .. mhi_2024

var sampled = stack.reduceRegions({
  collection: grid, reducer: ee.Reducer.mean(), scale: 500, maxPixels: 1e13
});

// exposure at finer scale
var exposures = popAndBuilt.reduceRegions({
  collection: sampled, reducer: ee.Reducer.sum(), scale: 100, maxPixels: 1e13
}).map(function (f) {
  var areaKm2 = f.geometry().area(1).divide(1e6);
  return f.set({
    'pop': ee.Number(f.get('pop')).round(),
    'built_area_km2': ee.Number(f.get('built')).divide(areaKm2).round(3)
  });
});

print('Dashboard grid rows:', exposures.size());

// ----------------------------------------------------------------------------
// 5. INFRASTRUCTURE GeoJSON (kind-tagged for the Leaflet map)
// ----------------------------------------------------------------------------
var DEMO_HOSPITALS = ee.FeatureCollection([
  ee.Feature(ee.Geometry.Point([74.338, 31.562]), {name: 'Mayo Hospital'}),
  ee.Feature(ee.Geometry.Point([74.333, 31.559]), {name: 'Punjab Institute of Cardiology'}),
  ee.Feature(ee.Geometry.Point([74.343, 31.458]), {name: 'Jinnah Hospital'}),
  ee.Feature(ee.Geometry.Point([74.276, 31.493]), {name: 'Shaukat Khanum'}),
  ee.Feature(ee.Geometry.Point([74.330, 31.558]), {name: "Children's Hospital"}),
  ee.Feature(ee.Geometry.Point([74.355, 31.480]), {name: 'Ittefaq Hospital'}),
  ee.Feature(ee.Geometry.Point([74.318, 31.555]), {name: 'Ganga Ram Hospital'})
]);
var DEMO_SCHOOLS = ee.FeatureCollection([
  ee.Feature(ee.Geometry.Point([74.340, 31.550]), {name: 'Govt Boys High School'}),
  ee.Feature(ee.Geometry.Point([74.352, 31.510]), {name: 'LGS'}),
  ee.Feature(ee.Geometry.Point([74.320, 31.570]), {name: 'City School'}),
  ee.Feature(ee.Geometry.Point([74.335, 31.530]), {name: 'APSACS'})
]);

function tagKind(fc, kind) {
  return fc.map(function (f) { return f.set('kind', kind); });
}

var hospitals = tagKind(hospitals_osm || DEMO_HOSPITALS, 'hospital');
var schools = tagKind(schools_osm || DEMO_SCHOOLS, 'school');
var roads = null;
if (roads_osm) {
  roads = roads_osm.map(function (f) {
    return f.set({kind: 'road', 'class': f.get('highway') || 'secondary'});
  });
}

// ----------------------------------------------------------------------------
// 6. EXPORTS
// ----------------------------------------------------------------------------
Export.table.toDrive({
  collection: exposures,
  description: 'Lahore_dashboard_grid',
  folder: 'GEE_EXPORTS',
  fileFormat: 'GeoJSON'
});

Export.table.toDrive({
  collection: hospitals,
  description: 'Lahore_infrastructure_hospitals',
  folder: 'GEE_EXPORTS',
  fileFormat: 'GeoJSON'
});
Export.table.toDrive({
  collection: schools,
  description: 'Lahore_infrastructure_schools',
  folder: 'GEE_EXPORTS',
  fileFormat: 'GeoJSON'
});
if (roads) {
  Export.table.toDrive({
    collection: roads,
    description: 'Lahore_infrastructure_roads',
    folder: 'GEE_EXPORTS',
    fileFormat: 'GeoJSON'
  });
}

print('Dashboard export complete. Download the Drive GeoJSON files, put grid.geojson');
print('and infrastructure.geojson into data/, then run:');
print('python tools/geejson_to_bundle.py --input data --output data');