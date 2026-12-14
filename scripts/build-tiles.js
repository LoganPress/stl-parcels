// Builds the vector tiles the map loads.
//
// Reads the raw parcel shapefile and one year of the city's parcel CSV
// (PAR2_<year>.csv), joins them on HANDLE, and writes:
//   dist/tiles/{z}/{x}/{y}.pbf   Mapbox Vector Tiles
//   dist/tiles/meta.json         color-scale ranges, bounds, counts
//
// Tiles have one of two layers, depending on zoom:
//   "blocks"   zooms 10–13: city blocks (parcels dissolved by block). At these
//              zooms a parcel is a pixel or two wide, and drawing every one
//              makes tiles several MB.
//   "parcels"  zooms 14–16: individual parcels. The map overzooms past 16.
//
// Feature properties (left out when they don't apply):
//   tvd    total value density: assessed total value / land area, $ per sq ft
//   lir    improvement-to-land ratio: assessed improvement / assessed land
//   Parcels only, for the tooltip:
//   addr   site address
//   land, impr, total   assessed land, improvement and total value ($),
//          summed over all of the parcel's records
//   area   land area in sq ft, measured from the parcel shape
//   recs   number of assessment records summed, when more than 1
//   units  condo buildings only: number of units
//
// Parcel values are the sum of every record PAR2 has for the HANDLE. A parcel
// can have several: residential and commercial portions of a mixed-use
// building, separate accounts on one lot (e.g. a lessee's building), or the
// units of a condo building. PAR_<year>.csv keeps only one record per parcel,
// which undercounts all three.
//
// Coordinates: the shapefile is NAD27. Converting to WGS84 needs NOAA's NADCON
// grid (data/grids/us_noaa_conus.tif), or every shape lands about 11 m
// south-east of where it belongs.
//
// A block's tvd is Σtotal / Σarea over its parcels with a total value, and its
// lir is Σimpr / Σland over its parcels with both values. Both are weighted
// means of the parcel values, so they sit inside the parcel ranges and share
// their color scale. A block's zon comes from its zoning category with the most
// parcel area: one of the types in ZONING_TYPE, or "mixed" for parcels zoned
// for more than one type. It is one district letter of a single type, or the
// letters of the block's mixed parcels, which span several types.
//
// Usage: node scripts/build-tiles.js [--year 2023]

import fs from "node:fs";
import path from "node:path";
import mapshaper from "mapshaper";
import GeoJSONVT from "geojson-vt";
import vtpbf from "vt-pbf";
import { csvParse } from "d3-dsv";
import proj4 from "proj4";
import { fromArrayBuffer } from "geotiff";

const ROOT = path.resolve(import.meta.dirname, "..");
const yearArg = process.argv.indexOf("--year");
const YEAR = yearArg > -1 ? process.argv[yearArg + 1] : "2023";

const SHAPEFILE = "data/parcel_shapes/prcl.shp";
const ATTRIBUTES = `data/parcel_attributes/PAR2_${YEAR}.csv`;
// NOAA NADCON NAD27 -> NAD83 grid for the contiguous US, from
// https://cdn.proj.org/us_noaa_conus.tif
const DATUM_GRID = "data/grids/us_noaa_conus.tif";
// NAD27 / Missouri East state plane (EPSG:26796), the shapefile's projection.
// NAD83 is treated as WGS84, which is within about 1 m here.
const SOURCE_CRS =
  "+proj=tmerc +lat_0=35.83333333333334 +lon_0=-90.5 +k=0.9999333333333333 " +
  "+x_0=152400.3048006096 +y_0=0 +ellps=clrk66 +nadgrids=@us_noaa_conus " +
  "+units=us-ft +no_defs";
const OUT_DIR = path.join(ROOT, "dist/tiles");

const MIN_ZOOM = 10;
const PARCEL_MIN_ZOOM = 14; // must match PARCEL_MIN_ZOOM in src/main.js
const MAX_ZOOM = 16;

// Zoning type of each district letter. Must match the types in ZONING in
// src/main.js.
const ZONING_TYPE = {
  A: "Residential", B: "Residential", C: "Residential", D: "Residential", E: "Residential",
  F: "Commercial", G: "Commercial", H: "Commercial", I: "Commercial",
  J: "Industrial", K: "Industrial",
  L: "Park",
  X: "Unknown",
};

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
// 4 significant digits: plenty for color and tooltips, and keeps tiles small.
const sig = (v) => Number(v.toPrecision(4));

process.chdir(ROOT);

// 1. Shapes. Measure area in the shapefile's own projection (US feet), then
// convert to WGS84 with proj4. mapshaper can't do this: it has no datum grid
// support and silently skips the NAD27 shift.
console.log("Reading shapes…");
const shapeOut = await mapshaper.applyCommands(
  `-i ${SHAPEFILE} -each "AREA_SQFT=Math.round(this.area)" -o format=geojson parcels.json`
);
const shapes = JSON.parse(shapeOut["parcels.json"]);

if (!fs.existsSync(DATUM_GRID)) {
  console.error(
    `Missing ${DATUM_GRID}. Download it from https://cdn.proj.org/us_noaa_conus.tif`
  );
  process.exit(1);
}
const gridBytes = fs.readFileSync(DATUM_GRID);
const tiff = await fromArrayBuffer(
  gridBytes.buffer.slice(gridBytes.byteOffset, gridBytes.byteOffset + gridBytes.byteLength)
);
await proj4.nadgrid("us_noaa_conus", tiff).ready;
const toWgs84 = proj4(SOURCE_CRS, "EPSG:4326");
const round7 = (v) => Math.round(v * 1e7) / 1e7;
const reproject = (coords) =>
  typeof coords[0] === "number"
    ? toWgs84.forward(coords).map(round7)
    : coords.map(reproject);
for (const f of shapes.features) {
  if (f.geometry) f.geometry.coordinates = reproject(f.geometry.coordinates);
}

// 2. Attributes. The city's CSVs are Latin-1, not UTF-8.
console.log(`Reading ${ATTRIBUTES}…`);
const rows = csvParse(fs.readFileSync(ATTRIBUTES, "latin1"));
const byHandle = new Map();
for (const r of rows) {
  const h = r.HANDLE.trim();
  if (!byHandle.has(h)) byHandle.set(h, []);
  byHandle.get(h).push(r);
}
for (const recs of byHandle.values()) recs.sort((a, b) => num(a.RECNUM) - num(b.RECNUM));

// 3. Join parcels, add metrics, and total them up by block.
const ranges = {};
const widen = (key, v) => {
  const r = (ranges[key] ??= [Infinity, -Infinity]);
  r[0] = Math.min(r[0], v);
  r[1] = Math.max(r[1], v);
};
const counts = { parcels: 0, joined: 0, multiRecord: 0, condos: 0, tvd: 0, lir: 0, blocks: 0 };
const blockSums = new Map();

const parcels = [];
shapes.features.forEach((f, i) => {
  if (!f.geometry) return;
  counts.parcels++;
  const handle = String(f.properties.HANDLE).trim();
  // HANDLE is 1 + city block (4 digits) + block suffix (2) + parcel (4).
  const block = handle.slice(0, 7);
  const area = f.properties.AREA_SQFT;
  const props = { area };
  const records = byHandle.get(handle);
  const sums = blockSums.get(block) ?? { total: 0, tvdArea: 0, land: 0, impr: 0, zoning: {} };
  blockSums.set(block, sums);

  if (records) {
    counts.joined++;
    // The first record is the parcel's main one: for a condo building it is
    // the building itself (address range, unit count, no values).
    const main = records[0];
    props.addr = main.SITEADDR.trim();
    props.land = Math.round(records.reduce((a, r) => a + num(r.ASMTLAND), 0));
    props.impr = Math.round(records.reduce((a, r) => a + num(r.ASMTIMPROV), 0));
    props.total = Math.round(records.reduce((a, r) => a + num(r.ASMTTOTAL), 0));
    if (records.length > 1) {
      counts.multiRecord++;
      props.recs = records.length;
    }
    // Zoning district letters (A-L, plus X) from every record, e.g. "CF" for
    // a parcel split between two districts. src/main.js maps them to names.
    const zoning = new Set();
    for (const r of records) {
      const z = r.ZONING.trim().toUpperCase();
      if (/^[A-LX]+$/.test(z)) for (const c of z) zoning.add(c); // skips "NULL", "0"
    }
    if (zoning.size) {
      props.zon = [...zoning].sort().join("");
      // A parcel zoned for more than one type counts toward "mixed", so a big
      // split parcel (Forest Park) reads the same zoomed out as in.
      const types = new Set([...zoning].map((c) => ZONING_TYPE[c]));
      const category = types.size > 1 ? "mixed" : [...types][0];
      const cat = (sums.zoning[category] ??= { area: 0, letters: {} });
      cat.area += area;
      for (const c of zoning) cat.letters[c] = (cat.letters[c] ?? 0) + area / zoning.size;
    }
    // Condo buildings have parcel numbers in the 8000s, with a record for the
    // building and one per unit. Single-record 8000s parcels are wharf tracts,
    // right-of-way and subdivision common ground, not condos.
    if (handle[7] === "8" && records.length > 1) {
      counts.condos++;
      props.units = Math.round(num(main.NUMUNITS)) || records.length - 1;
    }
    if (props.total > 0 && area > 0) {
      counts.tvd++;
      props.tvd = sig(props.total / area);
      widen("tvd", props.total / area);
      sums.total += props.total;
      sums.tvdArea += area;
    }
    if (props.land > 0 && props.impr > 0) {
      counts.lir++;
      props.lir = sig(props.impr / props.land);
      widen("lir", props.impr / props.land);
      sums.land += props.land;
      sums.impr += props.impr;
    }
  }
  parcels.push({
    type: "Feature",
    id: i + 1,
    geometry: f.geometry,
    properties: { ...props, block },
  });
});
console.log(
  `Joined ${counts.joined} of ${counts.parcels} parcels ` +
    `(${counts.tvd} with total value, ${counts.lir} with land and improvement value)`
);

// 4. Blocks: dissolve parcels by block.
console.log("Dissolving blocks…");
const blockOut = await mapshaper.applyCommands(
  `-i parcels.json -dissolve2 block -o format=geojson precision=0.0000001 blocks.json`,
  {
    "parcels.json": {
      type: "FeatureCollection",
      features: parcels.map((p) => ({ ...p, properties: { block: p.properties.block } })),
    },
  }
);
const blocks = JSON.parse(blockOut["blocks.json"]).features.map((f, i) => {
  const s = blockSums.get(f.properties.block);
  const props = {};
  if (s.tvdArea > 0) props.tvd = sig(s.total / s.tvdArea);
  if (s.land > 0) props.lir = sig(s.impr / s.land);
  const categories = Object.entries(s.zoning).sort((a, b) => b[1].area - a[1].area);
  if (categories.length) {
    const [category, { letters }] = categories[0];
    const byArea = Object.entries(letters).sort((a, b) => b[1] - a[1]);
    props.zon =
      category === "mixed" ? byArea.map(([c]) => c).sort().join("") : byArea[0][0];
  }
  return { type: "Feature", id: i + 1, geometry: f.geometry, properties: props };
});
counts.blocks = blocks.length;
for (const p of parcels) delete p.properties.block;

// 5. Tile.
console.log("Tiling…");
const tileOptions = { indexMaxZoom: MAX_ZOOM, tolerance: 3, extent: 4096, buffer: 64 };
const blockIndex = new GeoJSONVT(
  { type: "FeatureCollection", features: blocks },
  { ...tileOptions, maxZoom: PARCEL_MIN_ZOOM - 1 }
);
const parcelIndex = new GeoJSONVT(
  { type: "FeatureCollection", features: parcels },
  { ...tileOptions, maxZoom: MAX_ZOOM }
);

let bounds = [Infinity, Infinity, -Infinity, -Infinity];
for (const f of shapes.features) {
  if (!f.geometry) continue;
  const depth = f.geometry.type === "MultiPolygon" ? 2 : 1;
  for (const [x, y] of f.geometry.coordinates.flat(depth)) {
    bounds = [Math.min(bounds[0], x), Math.min(bounds[1], y), Math.max(bounds[2], x), Math.max(bounds[3], y)];
  }
}

const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

fs.rmSync(OUT_DIR, { recursive: true, force: true });
const stats = {};
for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
  const [index, layer] = z < PARCEL_MIN_ZOOM ? [blockIndex, "blocks"] : [parcelIndex, "parcels"];
  const s = (stats[z] = { tiles: 0, bytes: 0, largest: 0 });
  for (let x = lon2x(bounds[0], z); x <= lon2x(bounds[2], z); x++) {
    for (let y = lat2y(bounds[3], z); y <= lat2y(bounds[1], z); y++) {
      const tile = index.getTile(z, x, y);
      if (!tile || tile.features.length === 0) continue;
      const buf = vtpbf.fromGeojsonVt({ [layer]: tile }, { version: 2 });
      const dir = path.join(OUT_DIR, String(z), String(x));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${y}.pbf`), buf);
      s.tiles++;
      s.bytes += buf.length;
      s.largest = Math.max(s.largest, buf.length);
    }
  }
}

const round = (v) => Math.round(v * 1e4) / 1e4;
const meta = {
  year: Number(YEAR),
  source: path.basename(ATTRIBUTES),
  minzoom: MIN_ZOOM,
  parcelMinzoom: PARCEL_MIN_ZOOM,
  maxzoom: MAX_ZOOM,
  bounds: bounds.map(round),
  // Parcel min/max of each metric, which the color scales span. Significant
  // digits, not decimal places: a tiny minimum must not round to 0, whose log
  // is -Infinity and breaks the log scales.
  ranges: Object.fromEntries(Object.entries(ranges).map(([k, [lo, hi]]) => [k, [lo, hi].map(sig)])),
  counts,
};
fs.writeFileSync(path.join(OUT_DIR, "meta.json"), JSON.stringify(meta, null, 2));

for (const [z, s] of Object.entries(stats)) {
  console.log(
    `z${z}: ${s.tiles} tiles, ${(s.bytes / 1e6).toFixed(1)} MB, largest ${(s.largest / 1e3).toFixed(0)} KB`
  );
}
