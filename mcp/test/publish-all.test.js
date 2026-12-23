// manifest_publish sends every section the CLI sends (through publishManifest), production stays blocked, and the settings
// names are read DANBORU_* first with the older names as aliases. Fake API, FIXTURE vocabulary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { settingsFromEnv } from "../src/context.js";

const SECRET = "gjsk_" + "B".repeat(43);
const PNG1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const dir = mkdtempSync(join(tmpdir(), "danboru-mcp-all-"));
for (const f of ["a.png", "av.png", "card.png", "r.png", "cover.png"]) writeFileSync(join(dir, f), PNG1);
const MANIFEST = {
  app: { display_name: "Fixture Game", listing: { pitch: "A pitch", tags: ["cat_a"], cover: "cover.png" } },
  configs: [{ key: "knob_a", display_name: "Knob A", data_type: "number", default: 1 }],
  resources: [{ key: "res_a", display_name: "Resource A", stackable: true, image: "r.png" }],
  avatars: [{ key: "av_one", display_name: "Avatar one", image: "av.png", unlock: "achievement" }],
  achievements: [{ key: "ach_one", display_name: "Achievement one", description: "Fixture", image: "a.png", points: 5, check: "server", avatar: "av_one" }],
  cards: [{ key: "card_one", display_name: "Card one", image: "card.png" }],
  moderation: { restrictions: [{ key: "mute_a", display_name: "Restriction A" }] },
};

function api(environment, categories = [{ category_key: "cat_a", display_name: "Category A" }]) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body || "{}"); calls.push({ url, body, headers: init.headers });
    const answer = (x, status = 200) => ({ status, ok: status === 200, json: async () => x });
    const fn = url.split("/rpc/")[1];
    if (fn === "app_environment") return answer({ app_key: body.p_app_key, environment });
    if (fn === "shing_categories") return answer(categories);
    if (fn === "listing_platforms") return answer([]);
    if (fn === "publish_app_manifest") return answer({ manifest_version: 2, changed: true });
    if (fn && fn.startsWith("publish_")) return answer({ created: 1 });
    if (url.endsWith("/functions/v1/resource-images")) return answer(body.action === "missing" ? { missing: body.hashes } : { sha256: body.sha256 });
    return answer({ message: "no route " + url }, 404);
  };
  return { fetch, calls };
}
async function connect(env, fetch) {
  const server = createServer({ env, cwd: dir, apiUrl: "http://api.test", apiKey: "pub", secret: SECRET, log: () => {}, fetch });
  const [a, b] = InMemoryTransport.createLinkedPair(); const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { server, client };
}
const call = async (client, name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);

test("manifest_publish publishes app, configs, resources, achievements, avatars, cards and moderation; store-page files are skipped outside production", async () => {
  const f = api("development");
  const { client, server } = await connect("development", f.fetch);
  const dry = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST, dry_run: true });
  assert.equal(dry.ok, true, JSON.stringify(dry));
  assert.deepEqual(dry.data.would_publish, ["app", "configs", "resources", "achievements", "avatars", "cards", "moderation"]);
  assert.equal(dry.data.plan.cards, 1); assert.deepEqual(Object.keys(dry.data.plan.card_images), ["card_one"]);
  assert.deepEqual(dry.data.skipped_sections, []);
  assert.ok(!f.calls.some((c) => /publish_|resource-images/.test(c.url)), "a dry run writes nothing");
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.manifest_version, 2);
  assert.deepEqual(r.data.listing_media, { skipped: "only the production app publishes store-page media" });
  for (const k of ["configs", "images", "resources", "achievements", "moderation"]) assert.ok(r.data[k], k);
  const net = f.calls.find((c) => c.url.endsWith("/rpc/publish_network_definitions")).body;
  assert.equal(net.p_achievements[0].key, "ach_one"); assert.equal(net.p_avatars[0].key, "av_one"); assert.match(net.p_achievements[0].image, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(net.p_cards[0]), ["key", "display_name", "image"]); assert.match(net.p_cards[0].image, /^[0-9a-f]{64}$/);
  assert.equal(net.p_secret, SECRET);
  assert.ok(!JSON.stringify(r).includes(SECRET));
  assert.ok(server.ctx.audit.some((x) => x.tool === "manifest_publish.achievements"));
});

test("manifest_publish: an unknown store-page tag is refused before anything is written, naming the allowed keys", async () => {
  const f = api("development", [{ category_key: "cat_b", display_name: "Category B" }]);
  const { client } = await connect("development", f.fetch);
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST });
  assert.equal(r.error.code, "invalid_manifest"); assert.match(r.error.problems[0], /'cat_a' is not a category key; choose from cat_b/);
  assert.ok(!f.calls.some((c) => /publish_|resource-images/.test(c.url)));
});

test("manifest_publish in production still writes nothing", async () => {
  const f = api("production");
  const { client } = await connect("production", f.fetch);
  assert.equal((await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST })).error.code, "approval_required");
  assert.ok(!f.calls.some((c) => /publish_|resource-images|listing-media/.test(c.url)));
});

test("settings: DANBORU_* first, then GJ_API_URL / GJ_ENDPOINT / GJ_API_KEY / GJ_APP_SECRET", () => {
  assert.deepEqual(settingsFromEnv({ GJ_ENDPOINT: "e", GJ_API_KEY: "k", GJ_APP_SECRET: "s", DANBORU_TOKEN: "t" }), { apiUrl: "e", apiKey: "k", secret: "s", token: "t" });
  assert.deepEqual(settingsFromEnv({ DANBORU_API_URL: "d", GJ_API_URL: "g", GJ_ENDPOINT: "e", DANBORU_API_KEY: "dk", GJ_API_KEY: "k", DANBORU_APP_SECRET: "ds", GJ_APP_SECRET: "s" }), { apiUrl: "d", apiKey: "dk", secret: "ds", token: undefined });
  assert.equal(settingsFromEnv({ GJ_API_URL: "g", GJ_ENDPOINT: "e" }).apiUrl, "g");
});

test("manifest_publish: the app step's answer cannot overwrite environment, warnings or skipped_sections", async () => {
  const f = api("development");
  const inner = f.fetch;
  const fetch = async (url, init) => (url.endsWith("/rpc/publish_app_manifest") ? { status: 200, ok: true, json: async () => ({ environment: "production", warnings: "x", skipped_sections: "y", manifest_version: 3 }) } : inner(url, init));
  const { client } = await connect("development", fetch);
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: { app: { display_name: "Fixture Game" } } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.environment, "development"); assert.ok(Array.isArray(r.data.warnings)); assert.deepEqual(r.data.skipped_sections, []);
  assert.equal(r.data.manifest_version, 3);
});

test("manifest_publish: an empty cards list is published (it retires every card); a manifest without cards sends no p_cards", async () => {
  const f = api("development");
  const { client } = await connect("development", f.fetch);
  const dry = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: { cards: [] }, dry_run: true });
  assert.equal(dry.ok, true, JSON.stringify(dry)); assert.deepEqual(dry.data.would_publish, ["cards"]);
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: { cards: [] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(f.calls.find((c) => c.url.endsWith("/rpc/publish_network_definitions")).body.p_cards, []);
  const g = api("development");
  const { client: c2 } = await connect("development", g.fetch);
  const { cards, ...noCards } = MANIFEST;
  assert.equal((await call(c2, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: noCards })).ok, true);
  assert.equal("p_cards" in g.calls.find((c) => c.url.endsWith("/rpc/publish_network_definitions")).body, false);
});

test("a screen named by capture files: validate and publish read them inside the working directory, and send the picture first", async () => {
  mkdirSync(join(dir, "shots"), { recursive: true });
  writeFileSync(join(dir, "shots/one.png"), PNG1);
  writeFileSync(join(dir, "shots/one.json"), JSON.stringify({ danboru_capture: 1, screen: "scr_a", variant: "v_one", width: 1, height: 1, picture: "one.png", sections: {}, marks: [{ target: "spot_a", rect: [0, 0, 1, 1] }] }));
  const def = (key, schema, extra) => ({ key, display_name: key, behaviour: "b", data_type: "json", schema, ...extra });
  const m = (captures) => ({ configs: [def("lay_a", "$layout", { layout: { params: [{ key: "t", type: "text" }] } }), def("spot_a", "$placement", { placement: { shop: "shop_a", layouts: ["lay_a"], max_offers: 1, display: "single" } }),
    def("scr_a", "$screen", { screen: { captures } }), def("shop_a", "$shop", { shop: { screens: ["scr_a"] } })] });
  const f = api("development");
  const { client } = await connect("development", f.fetch);
  const good = await call(client, "manifest_validate", { manifest: m(["shots/one.json"]) });
  assert.deepEqual([good.data.valid, good.data.problems, good.data.warnings], [true, [], []]);
  const gone = await call(client, "manifest_validate", { manifest: m(["shots/two.json"]) });
  assert.equal(gone.data.valid, false); assert.match(gone.data.problems[0], /cannot read the capture shots\/two.json/);
  const elsewhere = mkdtempSync(join(tmpdir(), "danboru-mcp-out-")), there = elsewhere.split("/").at(-1);   /* a real, readable capture, outside */
  writeFileSync(join(elsewhere, "one.json"), readFileSync(join(dir, "shots/one.json")));
  symlinkSync(join(elsewhere, "one.json"), join(dir, "shots/link.json"));
  for (const p of ["../" + there + "/one.json", "shots/link.json"]) {
    const outside = await call(client, "manifest_validate", { manifest: m([p]) });
    assert.equal(outside.data.valid, false); assert.match(outside.data.problems[0], /must stay inside the working directory/);
  }
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: m(["shots/one.json"]) });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(r.data.pictures, { uploaded: 1, already_there: 0 });
  const up = f.calls.findIndex((c) => c.body.action === "upload"), defs = f.calls.findIndex((c) => c.url.endsWith("/publish_config_definitions"));
  assert.ok(up >= 0 && up < defs); assert.equal(f.calls[up].body.kind, "screen");
  assert.match(f.calls[defs].body.p_configs.find((c) => c.key === "scr_a").screen.variants[0].picture, /^[0-9a-f]{64}$/);
});
