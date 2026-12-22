#!/usr/bin/env node
/* danboru: the developer tool of the Danboru web SDK.
 * validate, hash, diff, types, publish, init. Zero dependencies (Node 18.3 or later).
 * publish sends app details (with the store page), configs, resources, achievements, avatars, cards and moderation restrictions,
 * with their files, to the Metaru API.
 */
import { readFile, writeFile, access } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve, extname, dirname, sep } from "node:path";
import { parseArgs } from "node:util";
import { SDK_VERSION } from "../src/danboru.js";
import { validateManifest, normalizeManifest, hashManifest, canonicalJson, checkListingOnline } from "../src/manifest.js";
import { readSetting } from "../src/settings.js";
import { diffManifests, generateTypes, SCAFFOLD_MJS, SCAFFOLD_JSON } from "../src/tools.js";
import { publishManifest } from "../src/publish.js";

const EXIT = { ok: 0, failed: 1, usage: 2, unreachable: 3 };
const HELP = `danboru ${SDK_VERSION}: developer tool for the Danboru SDK

Usage: danboru <command> [options]

Commands:
  validate <manifest>               check every definition; exit 1 on a problem (--strict: warnings too;
                                    --check-online: also check the store page's tags and platform keys against the server's lists)
  hash <manifest>                   print the idempotency hash register() would use (--canonical prints the canonical JSON)
  diff <old> <new>                  list breaking and non-breaking changes to knobs (--fail-on-breaking: exit 1 on a breaking change)
  types <manifest> [-o file.d.ts]   generate typed config keys so get("key", default) is type-checked (--module <name>)
  publish <manifest>                publish app details and store page, configs, resources, achievements, avatars, cards and
                                    moderation restrictions (uploading their files) with the app key and secret (--dry-run: send nothing)
  init [dir]                        write a commented manifest.mjs (--json writes manifest.json; --force overwrites)

A manifest is a .json file or an .mjs/.js ES module whose default export (or named export "manifest") is the manifest object.

publish options (validate --check-online uses --endpoint and --api-key too):
  --app-key <key>      or DANBORU_APP_KEY
  --endpoint <url>     or DANBORU_API_URL: the API address of the Metaru server
  --api-key <key>      or DANBORU_API_KEY: the public API key (the same one the game uses)
  --env <name>         development, staging or production: stop unless the key belongs to it (the key decides the environment)
  --dry-run            check the manifest and read every file, write nothing (with an API address and key, the store page's
                       tags and platform keys are checked online)
  The secret is read from DANBORU_APP_SECRET only. It is never accepted as an option: arguments show up in shell history and process lists.
  The older names GJ_APP_KEY, GJ_API_URL, GJ_ENDPOINT, GJ_API_KEY and GJ_APP_SECRET are still read when the DANBORU_ name is not set.

Common options: --json (machine-readable output), --help, --version
Exit codes: 0 ok, 1 problems found or request rejected, 2 usage error, 3 endpoint unreachable
`;

class UsageError extends Error {}

async function loadManifest(file) {
  if (!file) throw new UsageError("Missing manifest path.");
  const path = resolve(process.cwd(), file);
  try { await access(path); } catch (e) { throw new UsageError("Cannot read " + file + ": file not found."); }
  if (extname(path) === ".json") {
    const text = await readFile(path, "utf8");
    try { return JSON.parse(text); } catch (e) { throw new UsageError(file + " is not valid JSON: " + e.message); }
  }
  let mod;
  try { mod = await import(pathToFileURL(path).href); } catch (e) { throw new UsageError("Cannot load " + file + ": " + e.message); }
  let m = mod.default !== undefined ? mod.default : mod.manifest;
  if (typeof m === "function") m = await m();
  if (!m || typeof m !== "object") throw new UsageError(file + " must export the manifest object as its default export (or as `manifest`).");
  return m;
}
const nodeSha = async (text) => "sha256:" + createHash("sha256").update(text).digest("hex");
const out = (s) => process.stdout.write(s + "\n");
const err = (s) => process.stderr.write(s + "\n");

function printValidation(file, r, json, strict) {
  if (json) { out(JSON.stringify({ file, ok: r.ok && !(strict && r.warnings.length), problems: r.problems, warnings: r.warnings }, null, 2)); return; }
  r.problems.forEach((p) => out("error:   " + p));
  r.warnings.forEach((w) => out("warning: " + w));
  out(file + ": " + (r.ok ? "valid" : "INVALID") + " (" + r.problems.length + " error" + (r.problems.length === 1 ? "" : "s") + ", " + r.warnings.length + " warning" + (r.warnings.length === 1 ? "" : "s") + ")");
}

async function cmdValidate(v, pos) {
  const m = await loadManifest(pos[0]);
  const r = validateManifest(m);
  if (v["check-online"]) {
    const endpoint = v.endpoint || readSetting(process.env, "apiUrl"), apiKey = v["api-key"] || readSetting(process.env, "apiKey");
    if (!endpoint || !apiKey) throw new UsageError("--check-online needs the API address and the public API key: pass --endpoint and --api-key, or set DANBORU_API_URL and DANBORU_API_KEY.");
    const listing = m && m.app && m.app.listing;
    if (listing && typeof listing === "object") {
      const online = await checkListingOnline({ listing, apiUrl: endpoint, apiKey });
      r.problems.push(...online.problems); r.warnings.push(...online.warnings); r.ok = r.problems.length === 0;
    }
  }
  printValidation(pos[0], r, v.json, v.strict);
  return r.ok && !(v.strict && r.warnings.length) ? EXIT.ok : EXIT.failed;
}
async function cmdHash(v, pos) {
  const m = await loadManifest(pos[0]);
  if (v.canonical) { out(canonicalJson(normalizeManifest(m))); return EXIT.ok; }
  out(await hashManifest(m, nodeSha));
  return EXIT.ok;
}
async function cmdDiff(v, pos) {
  if (pos.length < 2) throw new UsageError("diff needs two manifests: danboru diff <old> <new>");
  const d = diffManifests(await loadManifest(pos[0]), await loadManifest(pos[1]));
  if (v.json) out(JSON.stringify(d, null, 2));
  else {
    const line = (c) => "  - " + c.message + (c.safety ? "  [safety policy]" : "");
    out("BREAKING (" + d.breaking.length + ")"); d.breaking.forEach((c) => out(line(c)));
    out("NON-BREAKING (" + d.nonBreaking.length + ")"); d.nonBreaking.forEach((c) => out(line(c)));
  }
  return v["fail-on-breaking"] && d.breaking.length ? EXIT.failed : EXIT.ok;
}
async function cmdTypes(v, pos) {
  const m = await loadManifest(pos[0]);
  const r = validateManifest(m);
  if (!r.ok) { r.problems.forEach((p) => err("error:   " + p)); err("Fix the manifest first: types are generated from a valid manifest."); return EXIT.failed; }
  const text = generateTypes(m, { module: v.module, source: pos[0] });
  if (v.output) { await writeFile(resolve(process.cwd(), v.output), text); err("wrote " + v.output); } else process.stdout.write(text);
  return EXIT.ok;
}
async function cmdInit(v, pos) {
  const dir = resolve(process.cwd(), pos[0] || ".");
  const file = resolve(dir, v.json ? "manifest.json" : "manifest.mjs");
  let exists = true; try { await access(file); } catch (e) { exists = false; }
  if (exists && !v.force) { err(file + " already exists. Use --force to overwrite."); return EXIT.failed; }
  await writeFile(file, v.json ? JSON.stringify(SCAFFOLD_JSON, null, 2) + "\n" : SCAFFOLD_MJS);
  out("wrote " + file);
  out("next: danboru validate " + (v.json ? "manifest.json" : "manifest.mjs") + "   then   danboru types " + (v.json ? "manifest.json" : "manifest.mjs") + " -o danboru.d.ts");
  return EXIT.ok;
}
async function cmdPublish(v, pos) {
  if (v.secret !== undefined) throw new UsageError("--secret is not accepted: arguments are visible in shell history and process lists. Set the DANBORU_APP_SECRET environment variable instead.");
  const file = pos[0];
  const m = await loadManifest(file);
  const r = validateManifest(m);
  r.warnings.forEach((w) => err("warning: " + w));
  if (!r.ok) { r.problems.forEach((p) => err("error:   " + p)); err("Not published: the manifest has " + r.problems.length + " error(s)."); return EXIT.failed; }
  const appKey = v["app-key"] || readSetting(process.env, "appKey"), endpoint = v.endpoint || readSetting(process.env, "apiUrl"), apiKey = v["api-key"] || readSetting(process.env, "apiKey"), secret = readSetting(process.env, "appSecret");
  const env = v.env;
  if (env !== undefined && ["development", "staging", "production"].indexOf(env) < 0) throw new UsageError("--env must be development, staging or production (it only checks the key's environment; the key decides).");
  if (!appKey && !v["dry-run"]) throw new UsageError("Missing app key: pass --app-key or set DANBORU_APP_KEY (a dry run needs none).");
  if (appKey && !/^app_[a-z0-9]{8}$/.test(appKey) && !/^fixture_[a-z0-9_]+$/.test(appKey)) err("warning: the app key does not look like app_ + 8 characters; check you copied the key and not the secret.");
  if (secret && !/^gjsk_[A-Za-z0-9_-]{43}$/.test(secret)) err("warning: the app secret does not have the expected shape (gjsk_ + 43 characters).");
  if (!v["dry-run"]) {
    if (!endpoint) throw new UsageError("Missing endpoint: pass --endpoint (the API address of the Metaru server) or set DANBORU_API_URL. Use --dry-run to check without sending.");
    if (!secret) throw new UsageError("Missing secret: set the DANBORU_APP_SECRET environment variable (it is never accepted as an option).");
    if (!apiKey) throw new UsageError("Missing public API key: pass --api-key or set DANBORU_API_KEY (the same key the game uses).");
  }
  const base = dirname(resolve(process.cwd(), file));
  const res = await publishManifest({
    manifest: m, apiUrl: endpoint, apiKey, appKey, secret, expectEnv: env, dryRun: !!v["dry-run"],
    readImage: async (p) => { const full = resolve(base, p); if (!full.startsWith(base + sep)) throw Object.assign(new Error("the image path leaves the manifest's folder"), { code: "OUTSIDE" }); return new Uint8Array(await readFile(full)); },
    sha256: async (b) => createHash("sha256").update(b).digest("hex"),
  });
  if (v.json) { out(JSON.stringify(res, null, 2)); return res.ok ? EXIT.ok : /cannot reach/.test(res.error || "") ? EXIT.unreachable : EXIT.failed; }
  (res.warnings || []).filter((w) => r.warnings.indexOf(w) < 0).forEach((w) => err("warning: " + w));
  if (v["dry-run"] && res.ok) {
    const d = res.steps[0].detail;
    const files = (o, label) => Object.keys(o).forEach((k) => out("  " + label + " " + k + ": " + o[k].path + " (" + o[k].bytes + " bytes)"));
    out("DRY RUN: nothing was sent.");
    out("  would publish: " + [d.app && "app details", d.listing_fields.length && "store page (" + d.listing_files.length + " file(s))", d.profile && "profile", d.configs && d.configs + " config(s)",
      d.resources && d.resources + " resource(s) with " + d.images + " image(s)", d.achievements && d.achievements + " achievement(s)", d.avatars && d.avatars + " avatar(s)",
      d.cards !== null && d.cards !== undefined && d.cards + " card(s) (the list replaces the game's cards)",
      d.moderation_restrictions && d.moderation_restrictions + " moderation restriction(s)",
      d.discord_links !== null && d.discord_links !== undefined && d.discord_links + " Discord link(s) (production key only; the list replaces the manifest's links)"].filter(Boolean).join(", "));
    if (d.listing_fields.length) out("  store page fields: " + d.listing_fields.join(", "));
    d.listing_files.forEach((x) => out("  store page " + x.field + ": " + x.path + " (" + x.bytes + " bytes)"));
    if (d.config_keys.length) out("  configs: " + d.config_keys.join(", "));
    files(d.resource_images, "resource"); files(d.achievement_images, "achievement"); files(d.avatar_images, "avatar"); files(d.card_images || {}, "card");
    if (res.skipped.length) out("  not published by this step: " + res.skipped.join(", "));
    out(secret ? "  secret: the app secret is set (sent only in request bodies, never printed)." : "  secret: DANBORU_APP_SECRET is NOT set; a real publish would stop here.");
    return EXIT.ok;
  }
  res.steps.forEach((s) => {
    // Discord links: one line per link
    if (s.step === "discord" && Array.isArray(s.detail)) {
      out((s.status === 200 ? "ok      " : "failed  ") + "discord: " + s.detail.length + " link(s)" + (s.status === 200 ? "" : " handled before it stopped"));
      s.detail.forEach((x) => out("          " + x.status.padEnd(17) + " server " + x.server_id + ", channel " + x.channel_id + (x.tag_id ? ", tag " + x.tag_id : "") + (x.detail ? " - " + x.detail : "")));
      return;
    }
    out(s.status === "skipped" ? "skipped " + s.step + " (" + s.detail + ")"
      : (s.status === 200 ? "ok      " : "failed  ") + s.step + ": " + (typeof s.detail === "string" ? s.detail : JSON.stringify(s.detail)));
  });
  (res.problems || []).forEach((p) => err("error:   " + p));
  if (!res.ok) {
    err("Not published: " + res.error);
    return /cannot reach/.test(res.error || "") ? EXIT.unreachable : EXIT.failed;
  }
  out("Published to " + appKey + " (" + res.environment + ")." + (res.skipped.length ? " Not published by this step: " + res.skipped.join(", ") + "." : ""));
  return EXIT.ok;
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: {
      help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" }, json: { type: "boolean" }, strict: { type: "boolean" }, canonical: { type: "boolean" },
      output: { type: "string", short: "o" }, module: { type: "string" }, "fail-on-breaking": { type: "boolean" },
      "check-online": { type: "boolean" }, "app-key": { type: "string" }, "api-key": { type: "string" }, endpoint: { type: "string" }, env: { type: "string" }, "dry-run": { type: "boolean" }, secret: { type: "string" }, force: { type: "boolean" },
    } });
  } catch (e) { err(e.message + "\n\n" + HELP); return EXIT.usage; }
  const v = parsed.values, [cmd, ...pos] = parsed.positionals;
  if (v.version) { out(SDK_VERSION); return EXIT.ok; }
  if (v.help || !cmd || cmd === "help") { out(HELP); return cmd || v.help ? EXIT.ok : EXIT.usage; }
  const commands = { validate: cmdValidate, hash: cmdHash, diff: cmdDiff, types: cmdTypes, publish: cmdPublish, init: cmdInit };
  if (!commands[cmd]) { err("Unknown command '" + cmd + "'.\n\n" + HELP); return EXIT.usage; }
  try { return await commands[cmd](v, pos); }
  catch (e) { if (e instanceof UsageError) { err(e.message); return EXIT.usage; } err("Unexpected error: " + (e && e.stack || e)); return EXIT.failed; }
}
process.exitCode = await main(process.argv.slice(2));
