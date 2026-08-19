// ============================================================================
// 02 | LAHORE DROUGHT HAZARD MODEL (Google Earth Engine, Code Editor)
// ----------------------------------------------------------------------------
// Goal   : 0-1 Drought Hazard from a blend of
//            - Vegetation Condition Index (MODIS NDVI, 2000-2024 baseline)
//            - Monsoon precipitation standardised anomaly / SPI (CHIRPS)
//          plus a per-year (2015-2024) drought surface for the dashboard.
// Requires: nothing outside GEE public datasets.
// Outputs: droughtHazard (session) + assets:
//            Lahore_drought_hazard, Lahore_drought_annual
// ============================================================================

// ----------------------------------------------------------------------------
// 1. AREA OF INTEREST + GRID (same as flood model)
// ----------------------------------------------------------------------------
var aoi = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level2')
  .filter(ee.Filter.eq('ADM1_NAME', 'Punjab'))
  .filter(ee.Filter.eq('ADM2_NAME', 'Lahore'))
  .geometry();

Map.centerObject(aoi, 10);
Map.addLayer(aoi, {color: '#ffff00'}, 'Lahore district', false);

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
// 2. PRECIPITATION ANOMALY (monsoon SPI) - CHIRPS daily, 2001-2024
// ----------------------------------------------------------------------------
var CHIRPS = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY');

function monsoonTotal(year) {
  var start = ee.Date.fromYMD(year, 6, 1);
  var end = ee.Date.fromYMD(year, 10, 1); // June-Sep
  return CHIRPS.filterDate(start, end).sum().rename('mm').set('year', year);
}

var refYears = ee.List.sequence(2001, 2024);
var outYears = ee.List.sequence(2015, 2024);

var allPrecip = ee.ImageCollection(refYears.map(function (y) { return monsoonTotal(y); }));
var pMean = allPrecip.select('mm').mean();
var pStd = allPrecip.select('mm').reduce(ee.Reducer.stdDev());

// per-year drought component from precipitation (z<0 = drier than normal)
var dryByYear = allPrecip.map(function (img) {
  var z = img.select('mm').subtract(pMean).divide(pStd).clamp(-2.2, 2.2);
  var drought = z.multiply(-1).add(2.2).divide(4.4).clamp(0, 1); // z=-2.2 -> 1 (dry)
  return drought.rename('precip_drought');
});

// ----------------------------------------------------------------------------
// 3. VEGETATION CONDITION INDEX - MODIS MOD13A1 NDVI, 2000-2024
// ----------------------------------------------------------------------------
var ndvi = ee.ImageCollection('MODIS/061/MOD13A1')
  .select('NDVI')
  .map(function (img) { return img.multiply(0.0001).rename('ndvi'); });

var vRef = ndvi.filterDate('2000-01-01', '2024-12-31');
var vMin = vRef.min();
var vMax = vRef.max();

function vegDrought(year) {
  var start = ee.Date.fromYMD(year, 6, 1);
  var end = ee.Date.fromYMD(year, 10, 1);
  var ndviY = ndvi.filterDate(start, end).mean();
  var vci = ndviY.subtract(vMin).divide(vMax.subtract(vMin)).clamp(0, 1);
  return vci.multiply(-1).add(1).rename('veg_drought'); // low vegetation = high drought
}

// ----------------------------------------------------------------------------
// 4. COMBINED ANNUAL DROUGHT HAZARD (2015-2024) + CURRENT HAZARD
// ----------------------------------------------------------------------------
var annualDrought = ee.ImageCollection(outYears.map(function (y) {
  var veg = vegDrought(y);
  var p = dryByYear.filter(ee.Filter.eq('year', y)).first();
  var haz = veg.multiply(0.5).add(p.multiply(0.5)).clamp(0, 1).rename('drought');
  return haz.set('year', y);
}));

var droughtHazard = annualDrought.mean().rename('drought_hazard');
var droughtCurrent = annualDrought.filter(ee.Filter.eq('year', 2024)).first();

// Display ONLY the continuous raster, clipped to Lahore. The grid is used for
// analysis/sampling only and is never added to the map.
Map.addLayer(droughtHazard.clip(aoi),
  {min: 0, max: 1, opacity: 0.65, palette: ['00A65A', '9ACD32', 'FFFF00', 'FFA500', 'D7191C']},
  'Drought Risk (continuous)', true);

// ----------------------------------------------------------------------------
// 5. CLASSIFICATION + GRID SAMPLING
// ----------------------------------------------------------------------------
function classFrom(value) {
  return value.lt(0.2).multiply(0)
    .add(value.gte(0.2).and(value.lt(0.4)).multiply(1))
    .add(value.gte(0.4).and(value.lt(0.6)).multiply(2))
    .add(value.gte(0.6).and(value.lt(0.8)).multiply(3))
    .add(value.gte(0.8).multiply(4));
}

function annualStack() {
  var bands = outYears.map(function (y) {
    return annualDrought.filter(ee.Filter.eq('year', y)).first()
      .select(0).rename('drought_' + y);
  });
  return ee.ImageCollection(bands).toBands();
}
var droughtTrendRaster = annualStack();

var table = droughtTrendRaster
  .addBands(droughtHazard.rename('drought'))
  .reduceRegions({collection: grid, reducer: ee.Reducer.mean(), scale: 500});

print('SAMPLE drought grid:', table.limit(5));

// ----------------------------------------------------------------------------
// 6. EXPORTS
// ----------------------------------------------------------------------------
var ASSET_ROOT = 'users/yourname/lahore';   // <-- change me

Export.image.toAsset({
  image: droughtHazard,
  description: 'Lahore_drought_hazard',
  assetId: ASSET_ROOT + '/drought_hazard',
  region: aoi,
  scale: 500,
  maxPixels: 1e13
});

Export.image.toAsset({
  image: droughtTrendRaster,
  description: 'Lahore_drought_annual',
  assetId: ASSET_ROOT + '/drought_annual_2015_2024',
  region: aoi,
  scale: 500,
  maxPixels: 1e13
});

Export.table.toDrive({
  collection: table,
  description: 'Lahore_drought_grid_2024',
  folder: 'GEE_EXPORTS',
  fileFormat: 'GeoJSON'
});