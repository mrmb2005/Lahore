/* ==========================================================================
 * LDI.config - global constants and configuration
 * ========================================================================== */
window.LDI = window.LDI || {};

LDI.CONFIG = {
  CLASS_NAMES: ["Very Low", "Low", "Moderate", "High", "Very High"],
  CLASS_COLORS: ["#7fb069", "#b5d19a", "#f0d278", "#eda25c", "#e2685f"],
  CLASS_TEXT: ["#4d7c3f", "#5d8a3f", "#8a6d1f", "#b3570f", "#c0392b"],
  CLASS_BREAKS: [0, 0.2, 0.4, 0.6, 0.8, 1.0],

  HAZARDS: {
    flood: {
      label: "Flood Risk",
      short: "Flood",
      icon: "🌊",
      key: "flood",
      trendKey: "flood_trend",
      classKey: "flood_class_by_year",
      color: "#5b8db8",
    },
    drought: {
      label: "Drought Risk",
      short: "Drought",
      icon: "🌵",
      key: "drought",
      trendKey: "drought_trend",
      classKey: "drought_class_by_year",
      color: "#e0a33f",
    },
    mhi: {
      label: "Multi-Hazard Index",
      short: "Multi-Hazard",
      icon: "⚙",
      key: "mhi",
      trendKey: "mhi_trend",
      classKey: "mhi_class_by_year",
      color: "#b48ac4",
    },
  },

  BASEMAPS: {
    dark: {
      label: "Dark",
      url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19,
    },
    streets: {
      label: "Streets",
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    },
    satellite: {
      label: "Satellite",
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      attribution: 'Tiles &copy; Esri',
      maxZoom: 18,
    },
  },

  ROAD_COLORS: {
    motorway: "#d96b5f",
    primary: "#e0953f",
    secondary: "#d9b23f",
    residential: "#9aa8b6",
  },

  CENTER: [31.549, 74.343],
  ZOOM: 11,
  MIN_ZOOM: 9,
  MAX_ZOOM: 15,
};

/* Small DOM helper used everywhere */
LDI.$ = function (sel, root) {
  return (root || document).querySelector(sel);
};
LDI.$$ = function (sel, root) {
  return Array.prototype.slice.call((root || document).querySelectorAll(sel));
};

LDI.fmt = {
  num: (n) => (n == null ? "--" : Number(n).toLocaleString("en-US")),
  pct: (n) => (n == null ? "--" : Number(n).toFixed(1) + "%"),
};