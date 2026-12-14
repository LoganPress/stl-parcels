# AGENTS.md

## What this is

A static web map of land value for every parcel in the City of St. Louis. It shows two key metrics:

- **Value density**: assessed total value / land area. It is computed per sq ft and shown per acre (×43,560). Land area is measured from the parcel shape, because the CSV's `LANDAREA` is filled in for only ~19k of ~127k parcels.
- **Improvement-to-land ratio**: `ASMTIMPROV / ASMTLAND`. It shows how much of a parcel's value is in buildings and how much is in the land itself.

Both are colored on a log scale, with 11 equal-width classes between the parcel min and max. The page can also color parcels by zoning type. The point is to make land-value patterns across the city easy to see, so keep the page simple, readable and honest about the data.

## How it works

A build step turns the raw city data into static vector tiles. The page draws them with MapLibre GL (WebGL). There is no backend.

- **Zooms 13 and below** show city blocks: parcels dissolved by block. A block's value density is Σtotal / Σarea and its ratio is Σimpr / Σland, so it shares the parcel color scale. At these zooms a parcel is a pixel or two wide, and drawing every one makes tiles several MB.
- **Zooms 14 and up** show individual parcels. Outlines are drawn from zoom 15.
- Parcel values are the sum of every record `PAR2_<year>.csv` has for the `HANDLE`: the residential and commercial portions of a mixed-use building, separate accounts on one lot, or every unit of a condo building. Condo buildings have parcel numbers in the 8000s and a record per unit, and their land is assessed at $0, so their ratio is "not rated". The 8000s numbering is observed in the data, not documented by the city, and single-record 8000s parcels (wharf tracts, common ground) are not condos.
- Each parcel's zoning letters (`zon`, from every record's `ZONING`) are mapped to a district name and a broad type by `ZONING` in `main.js`. Codes with two or more letters mean the parcel is split between districts. The zoning view colors each type with `ZONING_COLORS` (after the APA's LBCS land-use colors), and parcels spanning several types in a mixed color. A block takes the category with the most parcel area, where parcels spanning several types count as their own "mixed" category (so Forest Park looks the same zoomed out and in). Its `zon` is one letter of that type, or the letters of its mixed parcels; `ZONING_TYPE` in `scripts/build-tiles.js` must match the types in `ZONING`.
- Shapes are converted from NAD27 to WGS84 with proj4 and NOAA's NADCON grid. Don't use mapshaper's `-proj` for this: it skips the datum shift, which puts every shape about 11 m off.
- Colors are computed in the browser from the `tvd`, `lir` and `zon` feature properties and the ranges in `tiles/meta.json`. Switching metrics doesn't refetch anything.

## Layout

- `src/`: the page. `index.html` has the markup and styles, and `main.js` has the map, legend and tooltips. MapLibre loads from a CDN as a global. `PARCEL_MIN_ZOOM` in `main.js` must match the one in `scripts/build-tiles.js`.
- `scripts/build-tiles.js`: reads `data/`, sums attribute records per `HANDLE`, joins them to shapes, converts the shapes to WGS84, and writes `dist/tiles/{z}/{x}/{y}.pbf` and `dist/tiles/meta.json`. The year is set with `--year` (default 2023).
- `scripts/build-site.js`: copies `src/` to `dist/` and writes `dist/config.js` from env vars.
- `data/parcel_shapes/`: the city's parcel shapefile (NAD27 Missouri East state plane, US feet).
- `data/parcel_attributes/`: the city's parcel CSVs, one per year (Latin-1 encoded). `PAR2_<year>.csv` is used, which has every assessment record, several for some parcels. `PAR_<year>.csv` keeps only one record per parcel.
- `data/grids/us_noaa_conus.tif`: NOAA's NADCON NAD27-to-NAD83 grid, from https://cdn.proj.org/us_noaa_conus.tif. `build:tiles` stops if it's missing.
- `dist/`: build output and the Netlify publish folder (gitignored).

Data sources are listed in `README.md`. `LICENSE` covers several licenses, so keep it intact.

## Config

Env vars go in `.env` locally, production values are configured manually via the hosting provider. The MapTiler key in production is restricted by domain.

## Run locally

Needs Node 26.15+.

```sh
npm install
npm run build:tiles   # about 10 s; rerun only when data/ or the tile script changes
npm start             # copies src/ to dist/ and serves it at http://localhost:3000
```

On Windows, stop the server before running `build:tiles`, because open files block deleting the old tiles.

## Deploy

Netlify runs `npm run build` and publishes `dist/` (see `netlify.toml`). Push to the connected repo to deploy. `MAPTILER_API_KEY` must be set in the Netlify site's environment variables.

## Conventions

- Plain browser JS with globals from the CDN scripts. Don't add a framework or bundler unless asked.
- Keep tiles small: check the per-zoom sizes `build:tiles` prints. Anything over ~500 KB per tile will hurt slow devices.
- If you change the data year, also update the "as of 2023" text and the attribution in `index.html`.
- Following attribution and license practices are important, don't drop attributions without proper justification.
