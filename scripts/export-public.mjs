#!/usr/bin/env node
// Prepares the separate public Danboru repository: copies this folder, without build output and
// dependencies, into --out, then scans the copy for references to private material. It does not create a Git
// repository and never pushes. Exit 1 while any private reference remains.
//   node scripts/export-public.mjs --out ../../danboru-public [--check-only]
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values: v } = parseArgs({ options: { out: { type: "string" }, "check-only": { type: "boolean" } } });
const SKIP = new Set(["node_modules", "bin", "obj", ".DS_Store", "dist"]);   // "bin" here means build output; web/bin (the CLI) is kept below
const keepBin = (p) => /(^|\/)web\/bin(\/|$)|(^|\/)mcp\/bin(\/|$)/.test(p);
// what must not appear in a public repository
const PRIVATE = [/PLATFORM_CONTRACT/, /PLATFORM_PLAN/, /OWNER_REQUIREMENTS/, /docs\/PLAN_/, /Fujimi-Games\/gamejarvis/i, /musenki/i, /\bheimdall\b/i,
  /\bcontracts? (sections? )?\d/i, /repository is private/i, /LEGAL REVIEW/, /\bcarnival\b/i, /owner (decision|rule)|by the owner|tell the owner|the owner directly/i, /\(R\d{1,2}\)/, /section \d+\.\d+/i, /\((A|D)\d{1,2}\)/];

function walk(dir, base = dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name), rel = relative(base, full);
    const st = statSync(full);
    if (SKIP.has(name) && !(st.isDirectory() && keepBin(rel))) continue;
    if (st.isDirectory()) walk(full, base, acc); else acc.push(rel);
  }
  return acc;
}

const files = walk(root);
if (!v["check-only"]) {
  if (!v.out) { console.error("--out <dir> is required (or --check-only)"); process.exit(2); }
  const out = resolve(v.out);
  if (existsSync(out) && readdirSync(out).length) { console.error(out + " is not empty"); process.exit(2); }
  mkdirSync(out, { recursive: true });
  for (const f of files) { mkdirSync(dirname(join(out, f)), { recursive: true }); cpSync(join(root, f), join(out, f)); }
  console.log("copied " + files.length + " files to " + out);
}
const hits = [];
for (const f of files) {
  if (f === 'scripts/export-public.mjs') continue;
  if (!/\.(md|js|mjs|ts|tsx|json|cs|yml|yaml|txt|html|csproj)$/.test(f)) continue;
  const lines = readFileSync(join(root, f), "utf8").split("\n");
  lines.forEach((l, i) => PRIVATE.forEach((re) => { if (re.test(l)) hits.push(f + ":" + (i + 1) + "  " + l.trim().slice(0, 110)); }));
}
if (hits.length) { console.error("\n" + hits.length + " reference(s) to private material remain:\n" + hits.join("\n")); process.exit(1); }
console.log("no references to private material");
