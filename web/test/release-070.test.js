// 0.7.0 fixes: store-page checks (local and online), publish order, CLI output for skipped steps and dry runs, settings names,
// flush() counts and network image URLs. FIXTURE vocabulary and placeholder addresses only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { validateManifest, checkListingOnline } from "../src/manifest.js";
import { publishManifest } from "../src/publish.js";
import { readSetting, readSettings } from "../src/settings.js";
import { createDanboru, mockTransport } from "../src/danboru.js";
import { setup, settle } from "../testlib/helpers.js";

const BIN = new URL("../bin/danboru.mjs", import.meta.url).pathname;
const SECRET = "gjsk_" + "A".repeat(43);
const CLEAR = { GJ_APP_KEY: "", GJ_APP_SECRET: "", GJ_ENDPOINT: "", GJ_API_URL: "", GJ_API_KEY: "", DANBORU_APP_KEY: "", DANBORU_APP_SECRET: "", DANBORU_API_URL: "", DANBORU_API_KEY: "" };
const PNG1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const sha = async (b) => createHash("sha256").update(b).digest("hex");
function run(args, env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [BIN, ...args], { env: Object.assign({}, process.env, CLEAR, env || {}) });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => { stdout += d; }); p.stderr.on("data", (d) => { stderr += d; });
    p.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
const tmp = () => mkdtempSync(join(tmpdir(), "danboru-070-"));
const LISTING = { pitch: "A fixture pitch", status: "Fixture status", description: "Fixture description", features: ["Feature line one"], tags: ["cat_a"], platforms: ["plat_a"],
  links: { steam: "https://store.steampowered.com/app/1", itch: "https://fixture.itch.io/game", epic: "https://store.epicgames.com/p/fixture", website: "https://fixture.example.invalid" },
  cover: "art/cover.png", screenshots: ["art/s1.png"], video: { youtube: "https://www.youtube.com/watch?v=abcdefghijk" } };
const lists = { shing_categories: [{ category_key: "cat_a", display_name: "Category A" }, { category_key: "cat_b", display_name: "Category B" }], listing_platforms: [{ platform_key: "plat_a", display_name: "Platform A" }] };

test("validate: a well-formed store page passes; each listing rule names the allowed fields, keys or limits", () => {
  const ok = validateManifest({ app: { display_name: "Fixture Game", listing: LISTING } });
  assert.equal(ok.ok, true, ok.problems.join(" | "));
  const bad = (l) => validateManifest({ app: { display_name: "Fixture Game", listing: { ...LISTING, ...l } } }).problems.join(" | ");
  assert.match(bad({ blurb: "x" }), /'blurb' is not a listing field \(fields: pitch, status, description, features, tags, platforms, links, cover, screenshots, video\)/);
  assert.match(bad({ pitch: "x".repeat(301) }), /app\.listing\.pitch is up to 300 characters \(it has 301\)/);
  assert.match(bad({ status: "x".repeat(41) }), /status is up to 40/);
  assert.match(bad({ description: "x".repeat(8001) }), /description is up to 8000/);
  assert.match(bad({ features: Array(11).fill("line") }), /features: up to 10 lines/);
  assert.match(bad({ features: ["", "x".repeat(161)] }), /features\[0\] is 1 to 160 characters.*features\[1\] is 1 to 160/);
  assert.match(bad({ screenshots: Array(6).fill("s.png") }), /screenshots: up to 5/);
  assert.match(bad({ screenshots: ["s.gif"] }), /screenshots\[0\] is the path of a \.png, \.jpg or \.webp/);
  assert.match(bad({ cover: "c.bmp" }), /cover is the path of a \.png/);
  assert.match(bad({ tags: ["a", "b", "c", "d"] }), /tags: up to 3 \(it has 4\)/);
  assert.match(bad({ tags: ["a", "a"] }), /'a' is listed twice/);
  assert.match(bad({ platforms: Array.from({ length: 21 }, (_, i) => "p" + i) }), /platforms: up to 20/);
  assert.match(bad({ links: { steam: "https://example.invalid/app/1" } }), /links\.steam must be on store\.steampowered\.com \(it is on example\.invalid\)/);
  assert.match(bad({ links: { itch: "https://itch.io/game" } }), /links\.itch must be on <name>\.itch\.io/);
  assert.match(bad({ links: { epic: "https://epicgames.com/x" } }), /links\.epic must be on store\.epicgames\.com/);
  assert.match(bad({ links: { website: "http://fixture.example.invalid" } }), /links\.website is an https:\/\/ address/);
  assert.match(bad({ links: { gog: "https://gog.example.invalid" } }), /'gog' is not a link key \(keys: steam, itch, epic, website\)/);
  assert.match(bad({ video: { youtube: "https://youtu.be/x", file: "v.mp4" } }), /video is \{ youtube/);
  assert.match(bad({ video: { file: "v.mov" } }), /video\.file is the path of an \.mp4/);
  assert.match(bad({ video: 5 }), /video is \{ youtube/);
  assert.equal(validateManifest({ app: { display_name: "G", listing: { ...LISTING, video: { file: "v.mp4" } } } }).ok, true);
  assert.ok(validateManifest({ app: { display_name: "G", listing: { video: { youtube: "https://video.example.invalid/x" } } } }).warnings.some((w) => /not a YouTube address/.test(w)));
  assert.ok(validateManifest({ app: { display_name: "G", title: "x" } }).warnings.some((w) => /app: 'title' is not an app field and is ignored \(fields: display_name, description, icon, website_url, platforms, listing\)/.test(w)));
});

function listsFetch(extra = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const fn = url.split("/rpc/")[1];
    if (extra[fn]) return extra[fn]();
    if (lists[fn]) return { status: 200, json: async () => lists[fn] };
    return { status: 404, json: async () => ({ message: "no " + url }) };
  };
  return { fetch, calls };
}

test("checkListingOnline: unknown tags and platform keys are problems that name the allowed keys; an unreadable list is a warning", async () => {
  const f = listsFetch();
  const r = await checkListingOnline({ listing: { tags: ["cat_a", "cat_z"], platforms: ["plat_x"] }, apiUrl: "https://api.example.invalid/", apiKey: "pub", fetch: f.fetch });
  assert.deepEqual(r.problems, ["app.listing.tags: 'cat_z' is not a category key; choose from cat_a, cat_b", "app.listing.platforms: 'plat_x' is not a platform key; choose from plat_a"]);
  assert.equal(f.calls[0].url, "https://api.example.invalid/rest/v1/rpc/shing_categories"); assert.equal(f.calls[0].init.headers.apikey, "pub");
  const empty = await checkListingOnline({ listing: { tags: ["cat_a"] }, apiUrl: "https://api.example.invalid", apiKey: "pub", fetch: listsFetch({ shing_categories: () => ({ status: 200, json: async () => [] }) }).fetch });
  assert.match(empty.problems[0], /the server's list is empty/);
  const down = await checkListingOnline({ listing: { platforms: ["plat_a"] }, apiUrl: "https://api.example.invalid", apiKey: "pub", fetch: listsFetch({ listing_platforms: () => ({ status: 401, json: async () => ({}) }) }).fetch });
  assert.deepEqual(down.problems, []); assert.match(down.warnings[0], /not checked online \(listing_platforms answered HTTP 401\)/);
  assert.match((await checkListingOnline({ listing: { tags: ["cat_a"] } })).warnings[0], /no API address/);
});

test("publish: a tag the server does not know stops a production publish before any file is uploaded or anything written", async () => {
  const f = listsFetch();
  const files = { "art/cover.png": Buffer.from("cover"), "art/s1.png": Buffer.from("s1") };
  const m = { app: { display_name: "Fixture Game", listing: { ...LISTING, tags: ["cat_z"], video: undefined } } };
  delete m.app.listing.video;
  const r = await publishManifest({ manifest: m, apiUrl: "https://api.example.invalid", apiKey: "pub", appKey: "app_fixture1", secret: SECRET, fetch: f.fetch, readImage: async (p) => files[p], sha256: sha });
  assert.equal(r.ok, false); assert.match(r.problems[0], /'cat_z' is not a category key; choose from cat_a, cat_b/);
  assert.ok(f.calls.every((c) => /shing_categories|listing_platforms/.test(c.url)), "only the two public reads were made: " + f.calls.map((c) => c.url).join(", "));
  const dry = await publishManifest({ manifest: m, apiUrl: "https://api.example.invalid", apiKey: "pub", dryRun: true, fetch: listsFetch().fetch, readImage: async (p) => files[p], sha256: sha });
  assert.equal(dry.ok, false, "a dry run with an API address checks the keys too");
  const offline = await publishManifest({ manifest: m, dryRun: true, readImage: async (p) => files[p], sha256: sha });
  assert.equal(offline.ok, true); assert.ok(offline.warnings.some((w) => /not checked online/.test(w)));
  assert.deepEqual(offline.steps[0].detail.listing_fields, ["pitch", "status", "description", "features", "tags", "platforms", "links", "cover", "screenshots"]);
});

/* a local API: app_environment answers `env`; the lists, listing-media, resource-images and every publish call answer 200 */
async function localApi(env) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = ""; req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const b = JSON.parse(body || "{}"); seen.push({ url: req.url, body: b, headers: req.headers });
      const send = (st, x) => { res.writeHead(st, { "Content-Type": "application/json" }); res.end(JSON.stringify(x)); };
      const fn = req.url.split("/rpc/")[1];
      if (fn === "app_environment") return send(200, { environment: env });
      if (lists[fn]) return send(200, lists[fn]);
      if (/^publish_/.test(fn || "")) return send(200, { changed: true });
      if (req.url === "/functions/v1/resource-images") return send(200, b.action === "missing" ? { missing: b.hashes } : { sha256: b.sha256 });
      send(404, { message: "no route " + req.url });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: "http://127.0.0.1:" + server.address().port, seen, close: () => server.close() };
}
function gameDir() {
  const dir = tmp();
  for (const f of ["cover.png", "s1.png", "a.png", "av.png"]) writeFileSync(join(dir, f), PNG1);
  const m = join(dir, "m.json");
  writeFileSync(m, JSON.stringify({ app: { display_name: "Fixture Game", listing: { pitch: "A pitch", tags: ["cat_a"], cover: "cover.png", screenshots: ["s1.png"] } },
    avatars: [{ key: "av_one", display_name: "Avatar one", image: "av.png", unlock: "achievement" }],
    achievements: [{ key: "ach_one", display_name: "Achievement one", description: "Fixture", image: "a.png", points: 5, check: "server", avatar: "av_one" }] }));
  return m;
}

test("CLI: a development publish prints the store-page media step as skipped, not failed; settings are read from DANBORU_* names", async () => {
  const api = await localApi("development");
  try {
    const r = await run(["publish", gameDir()], { DANBORU_API_URL: api.url, DANBORU_API_KEY: "pub_key", DANBORU_APP_KEY: "app_abcd2345", DANBORU_APP_SECRET: SECRET });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^skipped listing_media \(only the production app publishes store-page media\)$/m);
    assert.doesNotMatch(r.stdout, /failed/);
    assert.match(r.stdout, /ok      achievements:/);
    assert.ok(api.seen.some((x) => x.url === "/rest/v1/rpc/publish_network_definitions"));
    assert.ok(api.seen.every((x) => x.headers.apikey === "pub_key"));
    assert.ok(!api.seen.some((x) => x.url === "/functions/v1/listing-media"), "no store-page file is sent from development");
  } finally { api.close(); }
});

test("CLI: the old names still work as aliases (GJ_API_URL and GJ_ENDPOINT for the API address); DANBORU_* wins", async () => {
  const api = await localApi("development");
  try {
    const old = await run(["publish", gameDir()], { GJ_API_URL: api.url, GJ_API_KEY: "pub_key", GJ_APP_KEY: "app_abcd2345", GJ_APP_SECRET: SECRET });
    assert.equal(old.code, 0, old.stderr);
    const endpoint = await run(["publish", gameDir()], { GJ_ENDPOINT: api.url, GJ_API_KEY: "pub_key", GJ_APP_KEY: "app_abcd2345", GJ_APP_SECRET: SECRET });
    assert.equal(endpoint.code, 0, endpoint.stderr);
    const both = await run(["publish", gameDir()], { DANBORU_API_URL: api.url, GJ_ENDPOINT: "http://127.0.0.1:1", DANBORU_API_KEY: "pub_key", GJ_APP_KEY: "app_abcd2345", GJ_APP_SECRET: SECRET });
    assert.equal(both.code, 0, both.stderr);
  } finally { api.close(); }
  assert.deepEqual(readSettings({ GJ_ENDPOINT: "a", GJ_API_URL: "b", GJ_API_KEY: "k", DANBORU_APP_KEY: "app", GJ_APP_KEY: "old", GJ_APP_SECRET: "s" }), { apiUrl: "b", apiKey: "k", appKey: "app", appSecret: "s" });
  assert.equal(readSetting({ DANBORU_API_URL: "", GJ_ENDPOINT: "e" }, "apiUrl"), "e", "an empty value counts as unset");
});

test("CLI: --dry-run lists the store-page fields and files, achievements and avatars with their images, apart from resource images", async () => {
  const r = await run(["publish", gameDir(), "--dry-run"]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /would publish: app details, store page \(2 file\(s\)\), 1 achievement\(s\), 1 avatar\(s\)/);
  assert.doesNotMatch(r.stdout, /resource\(s\)/);
  assert.match(r.stdout, /store page fields: pitch, tags, cover, screenshots/);
  assert.match(r.stdout, /store page cover: cover\.png \(\d+ bytes\)/); assert.match(r.stdout, /store page screenshots: s1\.png/);
  assert.match(r.stdout, /achievement ach_one: a\.png/); assert.match(r.stdout, /avatar av_one: av\.png/);
  assert.match(r.stderr, /not checked online \(no API address/);
});

test("CLI: validate --check-online checks tags and platform keys against the server's lists, and needs an address", async () => {
  const api = await localApi("development");
  const dir = tmp(), f = join(dir, "m.json");
  writeFileSync(f, JSON.stringify({ app: { display_name: "Fixture Game", listing: { tags: ["cat_z"], platforms: ["plat_a"] } } }));
  try {
    assert.equal((await run(["validate", f])).code, 0, "offline, the keys are not checked");
    const r = await run(["validate", f, "--check-online", "--endpoint", api.url, "--api-key", "pub_key"]);
    assert.equal(r.code, 1); assert.match(r.stdout, /'cat_z' is not a category key; choose from cat_a, cat_b/);
    assert.equal((await run(["validate", f, "--check-online"])).code, 2);
  } finally { api.close(); }
});

test("flush() counts the events a consent-triggered send delivered while it waited", async () => {
  const { gj, fx } = await setup({ init: { batchSize: 500 } });
  await fx.advance(2000);
  gj.track("e_alpha"); gj.track("e_alpha");
  gj.consent.grant("p_one");   /* starts a send */
  const r = await gj.flush();
  assert.ok(r.sent >= 2, "sent " + r.sent);
});

test("achievements.list() and rewards.pending(): each image gains the url it loads from", async () => {
  const transport = mockTransport({ target: null });
  const image = { sha256: "a".repeat(64), path: "network/app/" + "a".repeat(64) + ".png", width: 256, height: 256 };
  transport.setAchievements([{ key: "ach_one", display_name: "A", description: "d", hidden: false, points: 5, check: "server", image, target: null, progress: 0, unlocked_at: null, verified: null, rarity_pct: null }]);
  transport.setRewards([{ grant_id: "rgr_1", feature_id: null, feature: null, earned_at: "2026-11-25T00:00:00Z", reward: { kind: "resource", key: "res_x", display_name: "X", quantity: 1, image } }]);
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: "app_mock", transport, endpoint: "https://api.example.invalid/", platform: "web", appVersion: "1.0.0" });
  await settle();
  const want = "https://api.example.invalid/storage/v1/object/public/overlay-assets/" + image.path;
  assert.equal((await gj.achievements.list())[0].image.url, want);
  assert.equal((await gj.rewards.pending())[0].reward.image.url, want);
});

test("publish without a secret names DANBORU_APP_SECRET", async () => {
  const r = await publishManifest({ manifest: { configs: [{ key: "k_a", display_name: "K", data_type: "number", default: 1 }] }, apiUrl: "https://api.example.invalid", apiKey: "pub", appKey: "app_fixture1", readImage: async () => null, sha256: sha, fetch: async () => { throw new Error("no network in this test"); } });
  assert.equal(r.ok, false); assert.match(r.error, /DANBORU_APP_SECRET/); assert.doesNotMatch(r.error, /GJ_/);
});
