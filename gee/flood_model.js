// ============================================================================
// 01 | LAHORE FLOOD HAZARD MODEL (Google Earth Engine, Code Editor)
// ----------------------------------------------------------------------------
// Goal   : produce a normalised 0-1 Flood Hazard index + per-year (2015-2024)
//          flood strength, classified into 5 risk classes on a ~1.6 km grid.
// Outputs: keeps `floodHazard` in the session and exports:
//            - Lahore_flood_grid_parts            (GeoJSON to Drive, optional)
//            - Lahore_flood_hazard                (asset raster, for stage 3)
//            - Lahore_flood_annual                (asset raster, for stage 4)
// Run    : open code.earthengine.google.com -> paste -> Run.
//          Edit the ASSET_ROOTS + task names before exporting.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. AREA OF INTEREST (edit if GAUL names differ; or draw a polygon and use
//    aoi = geometry instead)
// ----------------------------------------------------------------------------
var aoi = ee.FeatureCollection('FAO/GAUL_SIMPLIFIED_500m/2015/level2')
  .filter(ee.Filter.eq('ADM1_NAME', 'Punjab'))
  .filter(ee.Filter.eq('ADM2_NAME', 'Lahore'))
  .geometry();

if (aoi) {
  Map.centerObject(aoi, 10);
}
Map.addLayer(aoi, {color: '#ffff00'}, 'Lahore district', false);

// ----------------------------------------------------------------------------
// 2. ANALYSIS GRID (~1.6 km cells covering Lahore district)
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
      var ring = [
        [lon, lat], [lon + cfg.stepLon, lat],
        [lon + cfg.stepLon, lat + cfg.stepLat], [lon, lat + cfg.stepLat],
        [lon, lat]
      ];
      feats.push(ee.Feature(ee.Geometry.Polygon(ring).buffer(1), {id: i}));
      i++;
    }
  }
  return ee.FeatureCollection(feats).filter(ee.Filter.intersects('.geo', aoi));
}

var grid = buildGrid(GRID);
print('Analysed cells:', grid.size());

// ----------------------------------------------------------------------------
// 3. FLOOD HAZARD FACTORS
// ----------------------------------------------------------------------------
var years = ee.List.sequence(2015, 2024);

// 3a. Chronic inundation frequency (JRC Global Surface Water, 0-100 %)
var gsw = ee.Image('JRC/GSW1_3/GlobalSurfaceWater').select('occurrence');
// clean normalisation with an observed percentile stretch (2-98 %)
var occPct = gsw.reduceRegion({reducer: ee.Reducer.percentile([2, 98]),
                               geometry: aoi, scale: 250, maxPixels: 1e13,
                               bestEffort: true});
var occurrenceNorm = gsw.subtract(ee.Number(occPct.get('occurrence_p2')))
  .divide(ee.Number(occPct.get('occurrence_p98')).subtract(ee.Number(occPct.get('occurrence_p2'))))
  .clamp(0, 1);

// 3b. Topography: low + flat areas are flood-prone
var elev = ee.Image('USGS/SRTMGL1_003').clip(aoi);
var slope = ee.Terrain.slope(elev).clip(aoi);
var elevPct = elev.reduceRegion({reducer: ee.Reducer.percentile([2, 98]),
                                 geometry: aoi, scale: 90, maxPixels: 1e13, bestEffort: true});
var slopPct = slope.reduceRegion({reducer: ee.Reducer.percentile([2, 98]),
                                  geometry: aoi, scale: 90, maxPixels: 1e13, bestEffort: true});
var elevNorm = elev.subtract(ee.Number(elevPct.get('elevation_p2')))
  .divide(ee.Number(elevPct.get('elevation_p98')).subtract(ee.Number(elevPct.get('elevation_p2'))))
  .clamp(0, 1);
var lowElev = elevNorm.multiply(-1).add(1);              // higher = flatter/low land
var slopeNorm = slope.subtract(ee.Number(slopPct.get('slope_p2')))
  .divide(ee.Number(slopPct.get('slope_p98')).subtract(ee.Number(slopPct.get('slope_p2'))))
  .clamp(0, 1);
var flatLand = slopeNorm.multiply(-1).add(1);            // higher = flatter

// 3c. Proximity to permanent water (rivers/canals)
var waterMask = gsw.gte(50);
var dist = waterMask.fastDistanceTransform({radius: 5000}).divide(5000).min(1);

// 3d. Combined Flood Hazard Index (0-1)
var floodHazard = occurrenceNorm
  .multiply(0.45)
  .add(flatLand.multiply(0.15))
  .add(lowElev.multiply(0.25))
  .add(dist.multiply(-1).add(1).multiply(0.15))
  .clamp(0, 1)
  .rename('flood_hazard');

// Display ONLY the continuous raster, clipped to Lahore. The grid below is
// used for analysis/sampling only and is never added to the map.
Map.addLayer(floodHazard.clip(aoi),
  {min: 0, max: 1, opacity: 0.65, palette: ['0066FF', '00BFFF', 'FFFF00', 'FFA500', 'FF0000']},
  'Flood Risk (continuous)', true);

// ----------------------------------------------------------------------------
// 4. PER-YEAR FLOOD STRENGTH (monsoon wetness fraction via Landsat NDWI)
// ----------------------------------------------------------------------------
function monsoonWetFraction(year) {
  var start = ee.Date.fromYMD(year, 6, 1);
  var end = ee.Date.fromYMD(year, 9, 30);
  var col = ee.ImageCollection('LANDSAT/LC09/C02/T1_L2')
    .merge(ee.ImageCollection('LANDSAT/LC08/C02/T1_L2'))
    .filterBounds(aoi)
    .filterDate(start, end)
    .map(function (img) {
      // simple cloud mask for L2 QA_PIXEL
      var qa = img.select('QA_PIXEL');
      var mask = qa.bitwiseAnd(3).eq(0).and(qa.bitwiseAnd(1 << 4).eq(0));
      var ndwi = img.normalizedDifference(['SR_B3', 'SR_B6']); // Green - SWIR1
      return ndwi.updateMask(mask).gt(0).toDouble().rename('wet');
    });
  var n = col.size();
  return col.reduce(ee.Reducer.mean())
    .rename('wetFrac')
    .set('year', year);
}

// collect one wet-fraction image per year (client-side loop over the 10 years)
var imgs = [];
years.evaluate(function (ys) {
  ys.forEach(function (y) {
    imgs.push(monsoonWetFraction(y));
  });
});
var wetnessCol = ee.ImageCollection.fromImages(imgs);
print('Monsoon wetness by year (2015-2024):', wetnessCol);

// wet fraction z-scored so that wet years boost the hazard and dry ones damp it
var wetMean = wetnessCol.select('wetFrac').mean();
var wetStd = wetnessCol.select('wetFrac').reduce(ee.Reducer.stdDev());
var wetZ = wetnessCol.map(function (img) {
  var z = img.select('wetFrac').subtract(wetMean).divide(wetStd).clamp(-1.5, 1.5);
  return z.multiply(0.35).add(1).clamp(0.55, 1.55).rename('w'); // scale 0.55..1.55
});

// build flood hazard raster per year: band flood_YYYY
var annualFlood = wetZ.map(function (w) {
  var y = ee.Date(w.get('year')).get('year');
  var one = floodHazard.multiply(w.select('w')).rename('f');
  return one.set('year', y);
});

// pack the ten annual hazard layers into one multiband image flood_2015..flood_2024
function asAnnualStack() {
  var bands = years.map(function (y) {
    return annualFlood.filter(ee.Filter.eq('year', y)).first()
      .select(0).rename('flood_' + y);
  });
  return ee.ImageCollection(bands).toBands();
}
var floodTrendRaster = asAnnualStack();

var table = floodTrendRaster
  .addBands(floodHazard.rename('flood'))
  .addBands(elev.rename('elev'))
  .reduceRegions({collection: grid, reducer: ee.Reducer.mean(), scale: 500});

print('First rows of the sampled flood table:');
print('SAMPLE', table.limit(5));

// classification breaks (equal-interval, matches dashboard CONFIG)
var breaks = [0.2, 0.4, 0.6, 0.8];
function classFrom(value) {
  var c = value.lt(0.2).multiply(0)
    .add(value.gte(0.2).and(value.lt(0.4)).multiply(1))
    .add(value.gte(0.4).and(value.lt(0.6)).multiply(2))
    .add(value.gte(0.6).and(value.lt(0.8)).multiply(3))
    .add(value.gte(0.8).multiply(4));
  return c;
}
var floodClass = classFrom(floodHazard).rename('flood_class');

Map.addLayer(floodClass.clip(aoi), {min: 0, max: 4, palette: ['#1a9641', '#a6d96a', '#ffffbf', '#fdae61', '#d7191c']}, 'Flood class', false);

// ----------------------------------------------------------------------------
// 6. EXPORTS
// ----------------------------------------------------------------------------
// Edit these asset paths before running the export tasks.
var ASSET_ROOT = 'users/yourname/lahore';   // <-- change me

// 6a. hazard raster asset (used by stage 3 multi_hazard.js)
Export.image.toAsset({
  image: floodHazard,
  description: 'Lahore_flood_hazard',
  assetId: ASSET_ROOT + '/flood_hazard',
  region: aoi,
  scale: 500,
  maxPixels: 1e13
});

// 6b. annual hazard raster stack (used by exposure/export stages)
Export.image.toAsset({
  image: floodTrendRaster,
  description: 'Lahore_flood_annual',
  assetId: ASSET_ROOT + '/flood_annual_2015_2024',
  region: aoi,
  scale: 500,
  maxPixels: 1e13
});

// 6c. optional: cell table to Drive for a quick first look
Export.table.toDrive({
  collection: table,
  description: 'Lahore_flood_grid_2024',
  folder: 'GEE_EXPORTS',
  fileFormat: 'GeoJSON'
});

// ----------------------------------------------------------------------------
// QUICK STATS (console)
// ----------------------------------------------------------------------------
print('District mean flood hazard:',
  floodHazard.reduceRegion({reducer: ee.Reducer.mean(), geometry: aoi, scale: 500, maxPixels: 1e13}).get('flood_hazard'));