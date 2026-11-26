#!/usr/bin/env node
// Builds releases.json (the SDK release feed) from releases/history.json and checks it.
//   node scripts/build-releases.mjs            validate history.json and write releases/releases.json
//   node scripts/build-releases.mjs --release  also require every package's current version to be in the history (run before publishing)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { validateFeed } from "../web/src/releases.js";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "..");
const history = JSON.parse(readFileSync(join(root, "releases", "history.json"), "utf8"));
const problems = validateFeed(history);
const PACKAGES = { "danboru-web": "web/package.json", "danboru-react": "react/package.json", "danboru-mcp": "mcp/package.json", "danboru-unity": "unity/com.fujimi.danboru/package.json" };
if (process.argv.includes("--release")) {
  for (const [name, file] of Object.entries(PACKAGES)) {
    let v; try { v = JSON.parse(readFileSync(join(root, file), "utf8")).version; } catch (e) { continue; }
    if (!history.releases.some((r) => r.sdk_name === name && r.version === v)) problems.push(name + " " + v + " is not in releases/history.json: add its release entry before publishing");
  }
}
if (problems.length) { console.error(problems.map((p) => "error: " + p).join("\n")); process.exit(1); }
const feed = { generated_at: new Date().toISOString(), releases: history.releases.slice().sort((a, b) => Date.parse(a.released_at) - Date.parse(b.released_at)) };
writeFileSync(join(root, "releases", "releases.json"), JSON.stringify(feed, null, 2) + "\n");
console.log("wrote releases/releases.json with " + feed.releases.length + " release(s)");
