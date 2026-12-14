// Copies the page from src/ into dist/ and writes dist/config.js from
// environment variables. Locally, these can come from a .env file (see
// .env.example). On Netlify, set them under Site configuration > Environment
// variables. Leaves dist/tiles alone; build those with `npm run build:tiles`.

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "dist");

// Load .env without overriding variables that are already set.
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
}

// Only variables listed here reach the browser, where anyone can read them.
// Never put a secret here.
const config = {
  maptilerKey: process.env.MAPTILER_API_KEY ?? "",
};
if (!config.maptilerKey) {
  console.warn("MAPTILER_API_KEY is not set: the map will have no basemap.");
}

fs.mkdirSync(DIST, { recursive: true });
for (const entry of fs.readdirSync(DIST)) {
  if (entry !== "tiles") fs.rmSync(path.join(DIST, entry), { recursive: true, force: true });
}
fs.cpSync(path.join(ROOT, "src"), DIST, { recursive: true });
fs.writeFileSync(
  path.join(DIST, "config.js"),
  `window.CONFIG = ${JSON.stringify(config, null, 2)};\n`
);

if (!fs.existsSync(path.join(DIST, "tiles", "meta.json"))) {
  console.warn("dist/tiles is missing: run `npm run build:tiles`.");
}
console.log("Site written to dist/");
