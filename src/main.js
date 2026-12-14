// Parcel map. Tiles and their meta.json come from scripts/build-tiles.js;
// window.CONFIG comes from config.js, written by scripts/build-site.js.

const TILES_URL = "/tiles";
// Zoomed out, the tiles hold city blocks; from this zoom on they hold parcels.
// Must match PARCEL_MIN_ZOOM in scripts/build-tiles.js.
const PARCEL_MIN_ZOOM = 14;
// Parcel outlines are only drawn from this zoom on. Zoomed out, they blur
// together and cost more to draw than the fills.
const OUTLINE_MIN_ZOOM = 15;

const SQFT_PER_ACRE = 43560;

// Low to high.
const COLORS = [
  "#002f61",
  "#004d78",
  "#00688b",
  "#008396",
  "#009c9b",
  "#00b599",
  "#00cd8e",
  "#2ee379",
  "#81f15e",
  "#c2fa3d",
  "#ffff00",
];
const NO_DATA_COLOR = "#8c8c8c";

// Value metrics use a log scale; zoning is colored by type.
const METRICS = {
  tvd: { prop: "tvd" },
  lir: { prop: "lir" },
  zoning: { prop: "zon" },
};

const formatNumber = (n) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const formatRatio = (n) =>
  n.toLocaleString("en-US", { maximumSignificantDigits: 3 });
const formatDollars = (n) =>
  n >= 1e6
    ? `$${(n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}M`
    : `$${Math.round(n).toLocaleString("en-US")}`;
const formatMetric = (prop, v) =>
  prop === "tvd" ? `${formatDollars(v * SQFT_PER_ACRE)}/acre` : formatRatio(v);

// City of St. Louis zoning districts, named as on the Planning department's
// list (https://www.stlouis-mo.gov/government/departments/planning/planning/zoning-overlay-districts.cfm),
// with a broad type for each. X isn't on the city's list; in the data it's on
// state-owned land such as highway right-of-way.
const ZONING = {
  A: ["Residential", "Single-Family Dwelling"],
  B: ["Residential", "Two-Family Dwelling"],
  C: ["Residential", "Multiple-Family Dwelling"],
  D: ["Residential", "Multiple-Family Dwelling"],
  E: ["Residential", "Multiple-Family Dwelling"],
  F: ["Commercial", "Neighborhood Commercial"],
  G: ["Commercial", "Local Commercial & Office"],
  H: ["Commercial", "Area Commercial"],
  I: ["Commercial", "Central Business District"],
  J: ["Industrial", "Industrial"],
  K: ["Industrial", "Unrestricted"],
  L: ["Park", "Jefferson Memorial"],
  X: ["Unknown", ""],
};

// Zoning type colors, after the APA's Land-Based Classification Standards
// colors for land use (yellow residential, red commercial, purple industrial,
// green parks), softened. Orange, between yellow and red, is the usual color
// for mixed use. Must list every type in ZONING.
const ZONING_COLORS = {
  Residential: "#f2d052",
  Commercial: "#e0675f",
  Industrial: "#9b80cc",
  Park: "#74b87a",
  Unknown: "#b5b0a5",
};
const MIXED_ZONING_COLOR = "#ea9b55";

// Fill color for a value metric: equal-width classes between the parcel min
// and max on a log scale. Features without the metric are grey.
function valueColor(meta, prop) {
  const [lo, hi] = meta.ranges[prop].map(Math.log);
  const step = ["step", ["ln", ["get", prop]], COLORS[0]];
  for (let i = 1; i < COLORS.length; i++) {
    step.push(lo + (i * (hi - lo)) / COLORS.length, COLORS[i]);
  }
  return ["case", ["has", prop], step, NO_DATA_COLOR];
}

// Fill color for zoning: `zon` holds district letters, e.g. "CF". One color
// per type, and the mixed color when the letters span more than one type.
function zoningColor() {
  const zon = ["to-string", ["get", "zon"]];
  const tests = Object.keys(ZONING_COLORS).map((type) => {
    const letters = Object.keys(ZONING).filter((c) => ZONING[c][0] === type);
    return ["any", ...letters.map((c) => ["in", c, zon])];
  });
  const count = ["+", ...tests.map((t) => ["case", t, 1, 0])];
  const byType = Object.values(ZONING_COLORS).flatMap((color, i) => [
    tests[i],
    color,
  ]);
  return [
    "case",
    ["!", ["has", "zon"]],
    NO_DATA_COLOR,
    [">", count, 1],
    MIXED_ZONING_COLOR,
    ...byType,
    NO_DATA_COLOR,
  ];
}

const colorExpression = (meta, metricKey) =>
  metricKey === "zoning"
    ? zoningColor()
    : valueColor(meta, METRICS[metricKey].prop);
const opacityExpression = (metricKey) => [
  "case",
  ["has", METRICS[metricKey].prop],
  0.5,
  0.2,
];

function legendRow(color, text) {
  const swatch = document.createElement("div");
  swatch.className = "swatch";
  swatch.style.background = color;
  const label = document.createElement("div");
  label.textContent = text;
  return [swatch, label];
}

function legendNote(className, text) {
  const el = document.createElement("div");
  el.className = className;
  el.textContent = text;
  return el;
}

function renderLegend(meta, metricKey) {
  const legend = document.getElementById("legend");
  legend.replaceChildren();
  const gap = document.createElement("div");
  gap.className = "gap";

  if (metricKey === "zoning") {
    for (const [type, color] of Object.entries(ZONING_COLORS)) {
      const [swatch, label] = legendRow(color, type);
      swatch.style.opacity = 0.5;
      legend.append(swatch, label);
    }
    const [mixed, mixedLabel] = legendRow(
      MIXED_ZONING_COLOR,
      "More than one type",
    );
    mixed.style.opacity = 0.5;
    const [none, noneLabel] = legendRow(NO_DATA_COLOR, "No zoning on record");
    none.style.opacity = 0.2;
    legend.append(
      mixed,
      mixedLabel,
      gap,
      none,
      noneLabel,
      legendNote(
        "note",
        "Zoomed out, each city block shows the category covering most of its area. Parcels zoned for more than one type count as their own category.",
      ),
    );
    return;
  }

  const { prop } = METRICS[metricKey];
  const [lo, hi] = meta.ranges[prop];
  legend.append(legendNote("scale", "Log scale"));
  [...COLORS].reverse().forEach((color, i) => {
    const text =
      i === 0
        ? `High (${formatMetric(prop, hi)})`
        : i === COLORS.length - 1
          ? `Low (${formatMetric(prop, lo)})`
          : "";
    legend.append(...legendRow(color, text));
  });
  const [none, noneLabel] = legendRow(NO_DATA_COLOR, "Not rated");
  none.style.opacity = 0.5;
  legend.append(
    gap,
    none,
    noneLabel,
    legendNote(
      "note",
      prop === "tvd"
        ? "Not rated: no assessed value."
        : "Not rated: no assessed land value (including most condo buildings) or no improvement value.",
    ),
  );
}

function showError(message) {
  const el = document.createElement("div");
  el.id = "map-error";
  el.textContent = message;
  document.getElementById("map").append(el);
}

// "Residential (E Multiple-Family Dwelling)", one entry per district.
function zoningLine(codes) {
  const known = [...(codes ?? "")].filter((c) => ZONING[c]);
  if (!known.length) return "<p><em>No zoning on record</em></p>";
  const parts = known.map((c) => {
    const [type, name] = ZONING[c];
    return `${type} (${name ? `${c} ${name}` : c})`;
  });
  return `<p><em>${parts.join(", ")}</em></p>`;
}

function parcelTooltip(p) {
  if (p.total === undefined) {
    return "<h4>Parcel</h4><p>No assessment record for this parcel.</p>";
  }
  let note = "";
  if (p.units !== undefined) {
    note = `<p><em>Condo building, ${formatNumber(p.units)} units. Values are sums.</em></p>`;
  } else if (p.recs !== undefined) {
    note = `<p><em>Sum of ${p.recs} assessment records on this parcel.</em></p>`;
  }
  return `
    <h4>${p.addr || "No address"}</h4>
    ${zoningLine(p.zon)}
    ${note}
    <p>Assessed Land Value: $${formatNumber(p.land)}</p>
    <p>Assessed Improvement Value: $${formatNumber(p.impr)}</p>
    <p>Assessed Total Value: $${formatNumber(p.total)}</p>
    <p>Land Area (computed): ${formatNumber(p.area)} sqft</p>
    <p>Total Value Density: ${p.tvd === undefined ? "n/a" : formatMetric("tvd", p.tvd)}</p>
    <p>Improvement Value to Land Value Ratio: ${p.lir === undefined ? "n/a" : formatRatio(p.lir)}</p>`;
}

// A block's zon is one letter of its main type, or the letters of its parcels
// zoned for more than one type when those cover the most area.
function blockZoning(codes) {
  const types = [
    ...new Set(
      [...(codes ?? "")].filter((c) => ZONING[c]).map((c) => ZONING[c][0]),
    ),
  ];
  if (!types.length) return "No zoning on record";
  if (types.length === 1) return `Mostly ${types[0]}`;
  return `Mostly parcels zoned for more than one type (${types.join(", ")})`;
}

function blockTooltip(p) {
  return `
    <h4>City block</h4>
    <p><em>${blockZoning(p.zon)}</em></p>
    <p>Total Value Density: ${p.tvd === undefined ? "n/a" : formatMetric("tvd", p.tvd)}</p>
    <p>Improvement Value to Land Value Ratio: ${p.lir === undefined ? "n/a" : formatRatio(p.lir)}</p>
    <p><em>Zoom in to see individual parcels.</em></p>`;
}

async function init() {
  const meta = await fetch(`${TILES_URL}/meta.json`).then((r) => {
    if (!r.ok) throw new Error(`meta.json: HTTP ${r.status}`);
    return r.json();
  });
  const maptilerKey = window.CONFIG?.maptilerKey;
  let metricKey = document.querySelector('input[name="metric"]:checked').value;

  const [w, s, e, n] = meta.bounds;
  // The city is tall and narrow, so pad both sides by the same amount, or a
  // wide window can't zoom out far enough to see all of it.
  const pad = Math.max(e - w, n - s) * 0.75;
  const [padX, padY] = [pad, pad];

  const sources = {
    parcels: {
      type: "vector",
      tiles: [`${location.origin}${TILES_URL}/{z}/{x}/{y}.pbf`],
      minzoom: meta.minzoom,
      maxzoom: meta.maxzoom,
      bounds: meta.bounds,
      attribution:
        'Parcel data: <a href="https://www.stlouis-mo.gov/data/datasets/dataset.cfm?id=82" target="_blank">City of St. Louis</a>',
    },
  };
  const layers = [
    {
      id: "background",
      type: "background",
      paint: { "background-color": "#e8e8e2" },
    },
  ];
  if (maptilerKey) {
    sources.basemap = {
      type: "raster",
      tiles: [
        `https://api.maptiler.com/maps/backdrop/256/{z}/{x}/{y}.png?key=${maptilerKey}`,
      ],
      tileSize: 256,
      // Each tile is a billed MapTiler request. Past maxzoom, MapLibre
      // stretches z18 tiles rather than fetching new ones.
      minzoom: 11,
      maxzoom: 18,
      attribution:
        '<a href="https://www.maptiler.com/copyright" target="_blank">&copy; MapTiler</a> ' +
        '<a href="https://www.openstreetmap.org/copyright" target="_blank">&copy; OpenStreetMap contributors</a>',
    };
    layers.push({ id: "basemap", type: "raster", source: "basemap" });
  }

  const color = colorExpression(meta, metricKey);
  const fillOpacity = opacityExpression(metricKey);
  const hoverWidth = [
    "case",
    ["boolean", ["feature-state", "hover"], false],
    2,
    0,
  ];
  layers.push(
    {
      id: "blocks-fill",
      type: "fill",
      source: "parcels",
      "source-layer": "blocks",
      maxzoom: PARCEL_MIN_ZOOM,
      paint: { "fill-color": color, "fill-opacity": fillOpacity },
    },
    {
      id: "parcels-fill",
      type: "fill",
      source: "parcels",
      "source-layer": "parcels",
      minzoom: PARCEL_MIN_ZOOM,
      paint: { "fill-color": color, "fill-opacity": fillOpacity },
    },
    {
      id: "parcels-outline",
      type: "line",
      source: "parcels",
      "source-layer": "parcels",
      minzoom: OUTLINE_MIN_ZOOM,
      paint: {
        "line-color": color,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          OUTLINE_MIN_ZOOM,
          0.75,
          18,
          1.5,
        ],
      },
    },
    {
      id: "blocks-hover",
      type: "line",
      source: "parcels",
      "source-layer": "blocks",
      maxzoom: PARCEL_MIN_ZOOM,
      paint: { "line-color": "#ffffff", "line-width": hoverWidth },
    },
    {
      id: "parcels-hover",
      type: "line",
      source: "parcels",
      "source-layer": "parcels",
      minzoom: PARCEL_MIN_ZOOM,
      paint: { "line-color": "#ffffff", "line-width": hoverWidth },
    },
  );

  let map;
  try {
    map = new maplibregl.Map({
      container: "map",
      style: { version: 8, sources, layers },
      bounds: meta.bounds,
      fitBoundsOptions: { padding: 20 },
      maxBounds: [w - padX, s - padY, e + padX, n + padY],
      minZoom: meta.minzoom,
      maxZoom: 19,
      // Very sharp screens on weak GPUs are the costliest case; 2x is plenty.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      // Passing options replaces MapLibre's defaults, which include its credit.
      attributionControl: {
        compact: false,
        customAttribution:
          '<a href="https://maplibre.org/" target="_blank">MapLibre</a>',
      },
    });
  } catch (err) {
    console.error(err);
    showError(
      "This map needs WebGL, which your browser doesn't have available. " +
        "Try another browser, or turn on hardware acceleration.",
    );
    return;
  }
  map.addControl(
    new maplibregl.NavigationControl({ showCompass: false }),
    "top-right",
  );

  const hint = document.getElementById("zoom-hint");
  const updateHint = () => {
    const shows =
      metricKey === "zoning"
        ? "each city block's most common zoning type"
        : "city-block totals";
    hint.textContent =
      map.getZoom() < PARCEL_MIN_ZOOM
        ? `Zoomed out, colors show ${shows}. Zoom in to see individual parcels.`
        : "";
  };
  map.on("zoom", updateHint);
  updateHint();

  renderLegend(meta, metricKey);
  document.querySelectorAll('input[name="metric"]').forEach((radio) => {
    radio.addEventListener("change", (event) => {
      metricKey = event.target.value;
      const c = colorExpression(meta, metricKey);
      const o = opacityExpression(metricKey);
      for (const id of ["blocks-fill", "parcels-fill"]) {
        map.setPaintProperty(id, "fill-color", c);
        map.setPaintProperty(id, "fill-opacity", o);
      }
      map.setPaintProperty("parcels-outline", "line-color", c);
      renderLegend(meta, metricKey);
      updateHint();
    });
  });

  // Tooltip and hover outline.
  const popup = new maplibregl.Popup({
    closeButton: false,
    closeOnClick: false,
    maxWidth: "320px",
    offset: 12,
  });
  let hovered = null;
  const setHover = (feature) => {
    if (hovered) map.setFeatureState(hovered, { hover: false });
    hovered = feature
      ? { source: "parcels", sourceLayer: feature.sourceLayer, id: feature.id }
      : null;
    if (hovered) map.setFeatureState(hovered, { hover: true });
  };

  for (const layerId of ["blocks-fill", "parcels-fill"]) {
    map.on("mousemove", layerId, (e) => {
      const f = e.features[0];
      if (
        !hovered ||
        hovered.id !== f.id ||
        hovered.sourceLayer !== f.sourceLayer
      )
        setHover(f);
      map.getCanvas().style.cursor = f.properties.addr ? "pointer" : "";
      popup
        .setLngLat(e.lngLat)
        .setHTML(
          layerId === "parcels-fill"
            ? parcelTooltip(f.properties)
            : blockTooltip(f.properties),
        )
        .addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      setHover(null);
      map.getCanvas().style.cursor = "";
      popup.remove();
    });
  }

  map.on("click", "parcels-fill", (e) => {
    const addr = e.features[0].properties.addr;
    if (!addr) return;
    const query = encodeURIComponent(`${addr}, St. Louis, MO`);
    window.open(
      `https://www.google.com/maps/search/?api=1&query=${query}`,
      "_blank",
    );
  });
}

init().catch((err) => {
  console.error(err);
  showError("The map data couldn't be loaded. Please try again later.");
});
