// ============================================================================
// 03 | MULTI-HAZARD INDEX (Google Earth Engine, Code Editor)
// ----------------------------------------------------------------------------
// Combines the Flood and Drought hazard rasters produced by stages 01/02.
//   MHI          = 0.5 * flood + 0.5 * drought          (0-1)
//   hotspotClass = class(Max(flood, drought))           (0-4) dominant hazard
// Also packs a 2015-2024 multi-hazard annual stack for the dashboard.
// Requires: assets Lahore_flood_hazard, Lahore_flood_annual,
//                    Lahore_drought_hazard, Lahore_drought_annual
// ============================================================================

// ----------------------------------------------------------------------------
// 1. EDIT asset paths below to your own exported images
// ----------------------------------------------------------------------------
var ASSET_ROOT = 'users/yourname/lahore';             // <-- change me
var floodHazard = ee.Image(ASSET_ROOT + '/flood_hazard');
var floodAnnual = ee.Image(ASSET_ROOT + '/flood_annual_2015_2024');
var droughtHazard = ee.Image(ASSET_ROOT + '/drought_hazard');
var droughtAnnual = ee.Image(ASSET_ROOT + '/drought_annual_2015_2024');

var aoi = floodHazard.geometry();
Map.centerObject(aoi, 10);

var YEARS = ee.List.sequence(2015, 2024);

// ----------------------------------------------------------------------------
// 2. MHI + DOMINANT-HAZARD CLASS
// ----------------------------------------------------------------------------
var mhi = floodHazard.add(droughtHazard).multiply(0.5).rename('mhi');

function classFrom(value) {
  return value.lt(0.2).multiply(0)
    .add(value.gte(0.2).and(value.lt(0.4)).multiply(1))
    .add(value.gte(0.4).and(value.lt(0.6)).multiply(2))
    .add(value.gte(0.6).and(value.lt(0.8)).multiply(3))
    .add(value.gte(0.8).multiply(4));
}
var mhiClass = classFrom(mhi).rename('mhi_class');
var hotspotClass = classFrom(floodHazard.max(droughtHazard)).rename('hotspot_class');

Map.addLayer(mhi.clip(aoi),
  {min: 0, max: 1, opacity: 0.65, palette: ['2166AC', '67A9CF', 'D1E5F0', 'FDDBC7', 'B2182B']},
  'Multi-Hazard Index (continuous)', true);
Map.addLayer(hotspotClass.clip(aoi), {min: 0, max: 4, palette: ['#1a9641', '#a6d96a', '#ffffbf', '#fdae61', '#d7191c']}, 'Hotspot class', false);

// ----------------------------------------------------------------------------
// 3. ANNUAL MHI STACK 2015-2024 (mean of annual flood & drought bands)
// ----------------------------------------------------------------------------
function annualStack() {
  var bands = YEARS.map(function (y) {
    var f = floodAnnual.select('flood_' + y);
    var d = droughtAnnual.select('drought_' + y);
    return f.add(d).multiply(0.5).rename('mhi_' + y);
  });
  return ee.ImageCollection(bands).toBands();
}
var mhiAnnual = annualStack();

// ----------------------------------------------------------------------------
// 4. EXPORTS
// ----------------------------------------------------------------------------
Export.image.toAsset({
  image: mhi,
  description: 'Lahore_mhi',
  assetId: ASSET_ROOT + '/mhi',
  region: aoi, scale: 500, maxPixels: 1e13
});
Export.image.toAsset({
  image: mhiAnnual,
  description: 'Lahore_mhi_annual',
  assetId: ASSET_ROOT + '/mhi_annual_2015_2024',
  region: aoi, scale: 500, maxPixels: 1e13
});
Export.image.toAsset({
  image: hotspotClass,
  description: 'Lahore_hotspot_class',
  assetId: ASSET_ROOT + '/hotspot_class',
  region: aoi, scale: 500, maxPixels: 1e13
});

print('MHI district mean:',
  mhi.reduceRegion({reducer: ee.Reducer.mean(), geometry: aoi, scale: 500, maxPixels: 1e13}).get('mhi'));