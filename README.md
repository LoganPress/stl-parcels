Data "Parcel Data Dataset" and "Current Parcels" from City of St. Louis:
https://www.stlouis-mo.gov/data/datasets/distribution.cfm?id=189
https://www.stlouis-mo.gov/data/datasets/distribution.cfm?id=84

Method:
`scripts/build-tiles.js` reads the parcel shapefile (`data/parcel_shapes/`) and a year's parcel CSV (`data/parcel_attributes/PAR2_<year>.csv`). It sums every assessment record per `HANDLE` and joins the totals to the shapes. It measures each parcel's land area from its shape. It then converts the shapes from NAD27 to WGS84 with proj4 and NOAA's NADCON grid (`data/grids/us_noaa_conus.tif`), and writes vector tiles. This is different from my earlier mapshaper projection, which skipped the NAD27 shift. Zoomed out, the tiles show city blocks (parcels dissolved by block). At higher zooms, they show individual parcels. Build/run instructions in `AGENTS.md`.

Live deployment status:
[![Netlify Status](https://api.netlify.com/api/v1/badges/275f4430-67f9-4d4d-9144-3b4a6e2014d0/deploy-status)](https://app.netlify.com/sites/friendly-ptolemy-7d0b59/deploys)
