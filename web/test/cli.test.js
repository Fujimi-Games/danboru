import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import { hashManifest } from "../src/danboru.js";
import { createHash } from "node:crypto";

const BIN = new URL("../bin/danboru.mjs", import.meta.url).pathname;
const FIX = (n) => new URL("../fixtures/" + n, import.meta.url).pathname;
const SECRET = "gjsk_" + "A".repeat(43);
const KEY = "app_abcd2345";
const PNG1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

function run(args, env, cwd) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd: cwd || process.cwd(), env: Object.assign({}, process.env, { GJ_APP_KEY: "", GJ_APP_SECRET: "", GJ_ENDPOINT: "", GJ_API_URL: "", GJ_API_KEY: "", DANBORU_APP_KEY: "", DANBORU_APP_SECRET: "", DANBORU_API_URL: "", DANBORU_API_KEY: "" }, env || {}) });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => { stdout += d; }); p.stderr.on("data", (d) => { stderr += d; });
    p.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
const tmp = () => mkdtempSync(join(tmpdir(), "gj-cli-"));
const write = (dir, name, obj) => { const f = join(dir, name); writeFileSync(f, typeof obj === "string" ? obj : JSON.stringify(obj, null, 2)); return f; };

test("help, version and unknown command", async () => {
  const h = await run(["--help"]); assert.equal(h.code, 0); assert.match(h.stdout, /validate <manifest>/); assert.match(h.stdout, /GJ_APP_SECRET/);
  assert.equal((await run(["--version"])).stdout.trim(), "0.10.0");
  const n = await run([]); assert.equal(n.code, 2);
  const u = await run(["frobnicate"]); assert.equal(u.code, 2); assert.match(u.stderr, /Unknown command 'frobnicate'/);
});

test("validate: valid .json and .mjs manifests exit 0; invalid exits 1 with precise messages", async () => {
  for (const f of ["manifest_a.json", "manifest_b.mjs"]) { const r = await run(["validate", FIX(f)]); assert.equal(r.code, 0, r.stdout + r.stderr); assert.match(r.stdout, /valid \(0 errors, 0 warnings\)/); }
  const dir = tmp();
  const bad = write(dir, "bad.json", { configs: [{ key: "k1", behaviour: "b", data_type: "number", default: 500, constraints: { max: 100 }, review: { level: "sensitive", approvers: 1 } }] });
  const r = await run(["validate", bad]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /error:   configs\[0\] \(k1\): default is above the maximum 100/);
  assert.match(r.stdout, /needs review.approvers of at least 2/);
  assert.match(r.stdout, /INVALID \(2 errors/);
  const j = JSON.parse((await run(["validate", bad, "--json"])).stdout); assert.equal(j.ok, false); assert.equal(j.problems.length, 2);
});

test("validate --strict fails on warnings; missing file and bad JSON are usage errors", async () => {
  const dir = tmp();
  const warn = write(dir, "w.json", { configs: [{ key: "k1", data_type: "number", default: 1 }] });
  assert.equal((await run(["validate", warn])).code, 0);
  assert.equal((await run(["validate", warn, "--strict"])).code, 1);
  const missing = await run(["validate", join(dir, "nope.json")]); assert.equal(missing.code, 2); assert.match(missing.stderr, /file not found/);
  const broken = write(dir, "broken.json", "{ not json"); const b = await run(["validate", broken]); assert.equal(b.code, 2); assert.match(b.stderr, /is not valid JSON/);
  const noexport = write(dir, "n.mjs", "export const other = 1;"); assert.equal((await run(["validate", noexport])).code, 2);
  const named = write(dir, "named.mjs", "export const manifest = { configs: [] };"); assert.equal((await run(["validate", named])).code, 0);
  const fn = write(dir, "fn.mjs", "export default async () => ({ configs: [] });"); assert.equal((await run(["validate", fn])).code, 0);
});

test("hash: prints the same hash as hashManifest (register's idempotency hash), for .json and .mjs", async () => {
  const a = JSON.parse(readFileSync(FIX("manifest_a.json"), "utf8"));
  const r = await run(["hash", FIX("manifest_a.json")]);
  assert.equal(r.code, 0); assert.equal(r.stdout.trim(), await hashManifest(a));
  const b = (await import("../fixtures/manifest_b.mjs")).default;
  assert.equal((await run(["hash", FIX("manifest_b.mjs")])).stdout.trim(), await hashManifest(b));
  const c = await run(["hash", FIX("manifest_b.mjs"), "--canonical"]); assert.match(c.stdout, /^\{"configs":\[/);
  const dir = tmp();   /* key order and comments do not change the hash */
  const reordered = write(dir, "r.json", { configs: a.configs, _comment: "x", ...Object.fromEntries(Object.entries(a).filter(([k]) => k !== "configs" && k !== "_comment").reverse()) });
  assert.equal((await run(["hash", reordered])).stdout.trim(), await hashManifest(a));
});

test("diff: lists breaking and non-breaking, --fail-on-breaking sets the exit code, --json", async () => {
  const dir = tmp();
  const a = JSON.parse(readFileSync(FIX("manifest_a.json"), "utf8")), b = JSON.parse(JSON.stringify(a));
  b.configs = b.configs.filter((c) => c.key !== "layout"); b.configs[0].constraints.max = 50;
  b.configs.push({ key: "added_one", behaviour: "b", data_type: "boolean", default: false });
  const newer = write(dir, "new.json", b);
  const r = await run(["diff", FIX("manifest_a.json"), newer]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /BREAKING \(2\)/); assert.match(r.stdout, /knob 'layout' was removed/); assert.match(r.stdout, /points.constraints.max: maximum lowered from 100 to 50/);
  assert.match(r.stdout, /NON-BREAKING \(1\)/); assert.match(r.stdout, /knob 'added_one' was added/);
  assert.equal((await run(["diff", FIX("manifest_a.json"), newer, "--fail-on-breaking"])).code, 1);
  assert.equal((await run(["diff", FIX("manifest_a.json"), FIX("manifest_a.json"), "--fail-on-breaking"])).code, 0);
  assert.equal(JSON.parse((await run(["diff", FIX("manifest_a.json"), newer, "--json"])).stdout).breaking.length, 2);
  assert.equal((await run(["diff", FIX("manifest_a.json")])).code, 2);
});

test("types: writes a .d.ts with -o, prints to stdout otherwise, refuses an invalid manifest", async () => {
  const dir = tmp(), out = join(dir, "danboru.d.ts");
  const r = await run(["types", FIX("manifest_a.json"), "-o", out]); assert.equal(r.code, 0);
  const text = readFileSync(out, "utf8");
  assert.match(text, /declare module "@danboru\/web-sdk"/); assert.match(text, /points: number;/); assert.match(text, /from .*manifest_a\.json/);
  const so = await run(["types", FIX("manifest_b.mjs"), "--module", "./sdk/danboru.js"]); assert.match(so.stdout, /declare module "\.\/sdk\/danboru\.js"/);
  const bad = write(dir, "bad.json", { configs: [{ key: "k", data_type: "nope" }] });
  const f = await run(["types", bad, "-o", join(dir, "x.d.ts")]); assert.equal(f.code, 1); assert.equal(existsSync(join(dir, "x.d.ts")), false);
});

test("init: scaffolds a commented manifest.mjs that validates; --json variant validates; refuses to overwrite", async () => {
  const dir = tmp();
  const r = await run(["init"], {}, dir); assert.equal(r.code, 0);
  const file = join(dir, "manifest.mjs"); assert.match(readFileSync(file, "utf8"), /\/\/ Metaru manifest\./);
  const v = await run(["validate", file]); assert.equal(v.code, 0, v.stdout); assert.match(v.stdout, /0 warnings/);
  assert.equal((await run(["init"], {}, dir)).code, 1);
  assert.equal((await run(["init", "--force"], {}, dir)).code, 0);
  const j = await run(["init", "--json"], {}, dir); assert.equal(j.code, 0);
  const vj = await run(["validate", join(dir, "manifest.json")]); assert.equal(vj.code, 0, vj.stdout + vj.stderr);
});

test("publish --dry-run checks the manifest and reads the images, sends nothing, needs no secret, never prints one", async () => {
  const r = await run(["publish", FIX("manifest_a.json"), "--app-key", KEY, "--endpoint", "https://example.invalid", "--dry-run"], { GJ_APP_SECRET: SECRET });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /DRY RUN: nothing was sent/); assert.match(r.stdout, /10 config\(s\)/); assert.match(r.stdout, /2 resource\(s\) with 2 image\(s\)/); assert.match(r.stdout, /not published by this step: .*items/); assert.match(r.stdout, /the app secret is set/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
  const nokey = await run(["publish", FIX("manifest_b.mjs"), "--dry-run"]);
  assert.equal(nokey.code, 0, nokey.stderr); assert.match(nokey.stdout, /resource k_res_one: images\/resource_c\.png/);
  const nosecret = await run(["publish", FIX("manifest_b.mjs"), "--app-key", KEY, "--dry-run"]);
  assert.equal(nosecret.code, 0); assert.match(nosecret.stdout, /DANBORU_APP_SECRET is NOT set/);
  const dir = tmp(); writeFileSync(join(dir, "a.png"), PNG1);
  const withImg = write(dir, "m.json", { resources: [{ key: "res_a", display_name: "Resource A", stackable: true, image: "a.png" }] });
  const j = JSON.parse((await run(["publish", withImg, "--app-key", KEY, "--dry-run", "--json"], { GJ_APP_SECRET: SECRET })).stdout);
  assert.equal(j.ok, true); const d = j.steps[0].detail;
  assert.deepEqual([d.app, d.profile, d.configs, d.resources, d.images], [false, false, 0, 1, 1]);
  assert.equal(d.resource_images.res_a.path, "a.png"); assert.equal(d.resource_images.res_a.bytes, PNG1.length);
  const gone = write(dir, "n.json", { resources: [{ key: "res_a", display_name: "Resource A", stackable: true, image: "missing.png" }] });
  const g = await run(["publish", gone, "--app-key", KEY, "--dry-run"]); assert.equal(g.code, 1); assert.match(g.stderr, /cannot read image missing\.png/);
  const out = write(dir, "o.json", { resources: [{ key: "res_a", display_name: "Resource A", stackable: true, image: "../outside.png" }] });
  assert.match((await run(["publish", out, "--app-key", KEY, "--dry-run"])).stderr, /cannot read image \.\.\/outside\.png/);
});

test("publish refuses --secret on the command line, a missing key, endpoint, secret or public key, and an invalid manifest", async () => {
  const s = await run(["publish", FIX("manifest_b.mjs"), "--app-key", KEY, "--secret", SECRET, "--endpoint", "http://x"]);
  assert.equal(s.code, 2); assert.match(s.stderr, /--secret is not accepted/); assert.doesNotMatch(s.stderr + s.stdout, new RegExp(SECRET));
  assert.match((await run(["publish", FIX("manifest_b.mjs"), "--endpoint", "http://x"])).stderr, /Missing app key/);
  assert.match((await run(["publish", FIX("manifest_b.mjs"), "--app-key", KEY])).stderr, /Missing endpoint/);
  assert.match((await run(["publish", FIX("manifest_b.mjs"), "--app-key", KEY, "--endpoint", "http://x"])).stderr, /Missing secret: set the DANBORU_APP_SECRET/);
  assert.match((await run(["publish", FIX("manifest_b.mjs"), "--app-key", KEY, "--endpoint", "http://x"], { GJ_APP_SECRET: SECRET })).stderr, /Missing public API key/);
  assert.match((await run(["publish", FIX("manifest_b.mjs"), "--app-key", KEY, "--env", "prod", "--dry-run"])).stderr, /--env must be development, staging or production/);
  const dir = tmp(), bad = write(dir, "bad.json", { configs: [{ key: "k", data_type: "nope" }] });
  const r = await run(["publish", bad, "--app-key", KEY, "--endpoint", "http://x", "--dry-run"]); assert.equal(r.code, 1); assert.match(r.stderr, /Not published/);
});

test("publish with an unreachable endpoint exits 3 and never shows the secret", async () => {
  const r = await run(["publish", FIX("manifest_b.mjs"), "--app-key", KEY, "--endpoint", "http://127.0.0.1:1", "--api-key", "pub_key"], { GJ_APP_SECRET: SECRET });
  assert.equal(r.code, 3, r.stderr); assert.match(r.stderr, /cannot reach/); assert.doesNotMatch(r.stderr + r.stdout, new RegExp(SECRET));
});

test("publish against a local server: the real backend calls in order, images uploaded once, secret only in bodies, environment check, rejection", async () => {
  const seen = [], stored = new Set();
  let env = "production", reject = false;
  const server = http.createServer((req, res) => {
    let body = ""; req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const b = JSON.parse(body || "{}"); seen.push({ url: req.url, headers: req.headers, body: b });
      const send = (st, x) => { res.writeHead(st, { "Content-Type": "application/json" }); res.end(JSON.stringify(x)); };
      if (req.url === "/rest/v1/rpc/app_environment") return send(200, { app_key: b.p_app_key, environment: env });
      if (req.url === "/functions/v1/resource-images" && b.action === "missing") return send(200, { missing: b.hashes.filter((h) => !stored.has(h)) });
      if (req.url === "/functions/v1/resource-images" && b.action === "upload") { stored.add(b.sha256); return send(200, { sha256: b.sha256, path: "resources/x/" + b.sha256 + ".png", width: 1, height: 1 }); }
      if (req.url === "/rest/v1/rpc/publish_config_definitions") return reject ? send(400, { message: "configs[0]: refused, secret " + b.p_secret }) : send(200, { created: b.p_configs.length });
      if (req.url === "/rest/v1/rpc/publish_resources") return send(200, { created: b.p_resources.length, images: b.p_resources.map((r) => r.image) });
      if (req.url === "/rest/v1/rpc/publish_app_manifest") return send(200, { changed: true });
      send(404, { message: "no route " + req.url });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port;
  const dir = tmp(); writeFileSync(join(dir, "a.png"), PNG1);
  const m = write(dir, "m.json", { configs: [{ key: "k_a", display_name: "K", data_type: "number", default: 1 }],
    resources: [{ key: "res_a", display_name: "Resource A", stackable: true, image: "a.png", _comment: "stays home" }, { key: "res_b", display_name: "Resource B", stackable: false, image: "a.png" }] });
  const go = (extra = [], e = {}) => run(["publish", m, "--app-key", KEY, "--endpoint", url, "--api-key", "pub_key", ...extra], { GJ_APP_SECRET: SECRET, ...e });
  try {
    const first = await go(["--env", "production"]);
    assert.equal(first.code, 0, first.stderr); assert.match(first.stdout, /Published to app_abcd2345 \(production\)/); assert.match(first.stdout, /"uploaded":1/);
    assert.deepEqual(seen.map((x) => x.url + (x.body.action ? ":" + x.body.action : "")), ["/rest/v1/rpc/app_environment", "/rest/v1/rpc/publish_config_definitions",
      "/functions/v1/resource-images:missing", "/functions/v1/resource-images:upload", "/rest/v1/rpc/publish_resources"]);
    seen.forEach((x) => { assert.equal(x.headers.apikey, "pub_key"); assert.equal(x.headers.authorization, "Bearer pub_key"); });
    const pr = seen.at(-1).body;
    assert.equal(pr.p_secret, SECRET); assert.equal(pr.p_resources[0].image, createHash("sha256").update(PNG1).digest("hex")); assert.equal(pr.p_resources[0]._comment, undefined);
    seen.length = 0;
    const again = await go(); assert.equal(again.code, 0, again.stderr); assert.match(again.stdout, /"uploaded":0/);
    assert.ok(!seen.some((x) => x.body.action === "upload"), "an image already there is not sent again");
    seen.length = 0; env = "staging";
    const wrong = await go(["--env", "production"]); assert.equal(wrong.code, 1); assert.match(wrong.stderr, /belongs to staging, not production; nothing was published/); assert.equal(seen.length, 1);
    reject = true;
    const rej = await go(); assert.equal(rej.code, 1); assert.match(rej.stderr, /configs\[0\]: refused/); assert.doesNotMatch(rej.stderr + rej.stdout, new RegExp(SECRET));
  } finally { server.close(); }
});
