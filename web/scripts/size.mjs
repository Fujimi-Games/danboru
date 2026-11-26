// Size budget of the browser runtime: bundle src/danboru.js into one file (esbuild, fetched by npx) and gzip it.
// The budget applies to what a game downloads: minified and gzipped, 30 KB (2026-11-24; was 25 KB on the unminified bundle,
// which the SDK passed once Overlays v2 and Parameters were added). The unminified size is printed for reference only.
// tools.js and the CLI are not part of the browser bundle.
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../src/danboru.js", import.meta.url));
const BUDGET = 30 * 1024;
function bundle(minify) {
  const r = spawnSync("npx", ["--yes", "esbuild@0.24.0", entry, "--bundle", "--format=esm", ...(minify ? ["--minify"] : []), "--log-level=error"], { encoding: "buffer", maxBuffer: 1 << 26 });
  if (r.status !== 0) { process.stderr.write(r.stderr); process.exit(2); }
  return r.stdout;
}
const plain = gzipSync(bundle(false), { level: 9 }).length, min = gzipSync(bundle(true), { level: 9 }).length;
console.log("browser runtime, one-file bundle, gzip: " + (plain / 1024).toFixed(1) + " KB unminified, " + (min / 1024).toFixed(1) + " KB minified (budget " + BUDGET / 1024 + " KB, minified)");
if (min > BUDGET) { console.error("over budget"); process.exit(1); }
