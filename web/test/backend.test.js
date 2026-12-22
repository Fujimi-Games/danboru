// The web SDK sending real events to the local Metaru backend (ingest_events). Skipped when the backend is not running.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createDanboru, fetchTransport, postgrestRoutes } from "../src/danboru.js";
import { publishManifest } from "../src/publish.js";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const URL_ = process.env.GJ_URL ?? "http://127.0.0.1:56321";
const ANON = process.env.GJ_ANON ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE = process.env.GJ_SERVICE ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const DB = process.env.GJ_DB ?? "postgresql://postgres:postgres@127.0.0.1:56322/postgres";
const up = await fetch(URL_ + "/auth/v1/health", { headers: { apikey: ANON }, signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
const sql = (q) => execFileSync("psql", [DB, "-At", "-c", q], { encoding: "utf8" }).trim();
const rpc = async (fn, args) => (await fetch(URL_ + "/rest/v1/rpc/" + fn, { method: "POST", headers: { "Content-Type": "application/json", apikey: SERVICE, Authorization: "Bearer " + SERVICE }, body: JSON.stringify(args) })).json();

test("the SDK's events reach the backend, in the key's environment, with the registry updated", { skip: !up && "local backend not running" }, async () => {
  const studio = await rpc("create_studio", { p_display_name: "Sdk Events Studio" });
  const game = Object.fromEntries((await rpc("create_game", { p_org_id: studio[0].org_id, p_display_name: "Sdk Game" })).map((g) => [g.environment, g]));
  const transport = fetchTransport({ endpoint: URL_, headers: { apikey: ANON, Authorization: "Bearer " + ANON }, routes: postgrestRoutes({ appKey: game.staging.app_key }) });
  const errors = [];
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: game.staging.app_key, environment: "staging", transport, onError: (e) => errors.push(e), consent: { purposes: [{ purpose_id: "p_one", display_name: "Purpose one", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" }, appVersion: "1.0.0" });
  gj.consent.grant("p_one");
  gj.track("level_done", { score: 12, mode: "normal" }); gj.track("level_done", { score: 15, mode: "hard" });
  await gj.flush();
  const n = () => sql(`select count(*) from events where app_key = '${game.staging.app_key}' and event_key = 'level_done'`);
  assert.equal(n(), "2", JSON.stringify(errors));
  assert.equal(sql(`select count(*) from events where app_key = '${game.production.app_key}'`), "0", "nothing in production");
  assert.equal(sql(`select environment from events where app_key = '${game.staging.app_key}' limit 1`), "staging");
  assert.equal(sql(`select props->>'$app_version' from events where app_key = '${game.staging.app_key}' and event_key = 'level_done' limit 1`), "1.0.0");
  assert.ok(Number(sql(`select count(*) from property_definitions where app_key = '${game.staging.app_key}' and event_key = 'level_done'`)) >= 2);
  await gj.flush();
  assert.equal(n(), "2", "events are not sent twice");
  assert.ok(!errors.some((e) => /rejected/.test(e.code)), JSON.stringify(errors));
});

test("a knob the game declares and the console schedules reaches get() through the SDK", { skip: !up && "local backend not running" }, async () => {
  const post = async (path, body, token = ANON, key = ANON) => { const r = await fetch(URL_ + path, { method: "POST", headers: { "Content-Type": "application/json", apikey: key, Authorization: "Bearer " + token }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const email = `sdkcfg-${Date.now()}@example.com`;
  const signup = await post("/auth/v1/signup", { email, password: "Test-password-123" });
  const token = signup.body.access_token;
  const org = (await post("/rest/v1/rpc/create_organization", { p_display_name: "Sdk Config Org", p_slug: "sdkcfg-" + Date.now() }, token)).body.org_id;
  const game = Object.fromEntries((await rpc("create_game", { p_org_id: org, p_display_name: "Sdk Config Game" })).map((g) => [g.environment, g]));
  const k = game.development;
  const pub = await post("/rest/v1/rpc/publish_config_definitions", { p_app_key: k.app_key, p_secret: k.app_secret, p_configs: [{ key: "speed", data_type: "number", default: 1, constraints: { min: 0.5, max: 2 } }] });
  assert.equal(pub.body.created, 1);
  const ov = await post("/rest/v1/rpc/create_override", { p_org: org, p_app_key: k.app_key, p_config_key: "speed", p_name: "faster", p_value: 1.5, p_targeting: { platforms: ["web"] }, p_schedule: {}, p_priority: 500 }, token);
  assert.match(ov.body, /^ovr_/);
  assert.equal((await post("/rest/v1/rpc/set_override_status", { p_org: org, p_override: ov.body, p_status: "approved" }, token)).status, 204);

  const transport = fetchTransport({ endpoint: URL_, headers: { apikey: ANON, Authorization: "Bearer " + ANON }, routes: postgrestRoutes({ appKey: k.app_key }) });
  const changes = [];
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "1.0.0", consent: { purposes: [{ purpose_id: "p_one", display_name: "One", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" } });
  gj.onConfigChange(["speed"], (c) => changes.push(c));
  assert.equal(gj.get("speed", 1), 1.5, "the scheduled value reaches the game");
  assert.equal(gj.get("not_declared", "coded"), "coded", "a key nobody scheduled returns the coded default");
  const ios = createDanboru({ window: null, storage: null });
  await ios.init({ apiKey: k.app_key, transport, platform: "ios", appVersion: "1.0.0", consent: { purposes: [{ purpose_id: "p_one", display_name: "One", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" } });
  assert.equal(ios.get("speed", 1), 1, "targeting: an iOS player does not get the web override");
  await post("/rest/v1/rpc/set_override_status", { p_org: org, p_override: ov.body, p_status: "stopped" }, token);
  await gj.config.refresh();
  assert.equal(gj.get("speed", 1), 1, "after the kill switch the next refresh returns to the coded default");
  assert.ok(changes.length >= 1, "onConfigChange fired");
});

test("a consent choice made in the SDK is recorded, and events of a withdrawn purpose stop at the server", { skip: !up && "local backend not running" }, async () => {
  const studio = await rpc("create_studio", { p_display_name: "Sdk Consent Studio" });
  const game = Object.fromEntries((await rpc("create_game", { p_org_id: studio[0].org_id, p_display_name: "Sdk Consent Game" })).map((g) => [g.environment, g]));
  const transport = fetchTransport({ endpoint: URL_, headers: { apikey: ANON, Authorization: "Bearer " + ANON }, routes: postgrestRoutes({ appKey: game.development.app_key }) });
  const errors = [];
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: game.development.app_key, transport, onError: (e) => errors.push(e), consent: { purposes: [{ purpose_id: "p_one", display_name: "One", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" } });
  gj.consent.grant("p_one"); gj.track("thing", { n: 1 }); await gj.flush();
  const states = () => sql(`select string_agg(state, ',' order by record_id) from consent_records where pool_key = (select pool_key from apps where app_key = '${game.development.app_key}')`);
  assert.equal(states(), "granted", JSON.stringify(errors));
  assert.equal(sql(`select count(*) from events where app_key = '${game.development.app_key}' and event_key = 'thing'`), "1");
  gj.consent.withdraw("p_one"); await gj.flush();
  assert.equal(states(), "granted,withdrawn");
});

test("a shop the game declares and the console publishes reaches getShop through the SDK; outside its build it is null", { skip: !up && "local backend not running" }, async () => {
  const post = async (path, body, token = ANON) => { const r = await fetch(URL_ + path, { method: "POST", headers: { "Content-Type": "application/json", apikey: ANON, Authorization: "Bearer " + token }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const email = `sdkshop-${Date.now()}@example.com`;
  const token = (await post("/auth/v1/signup", { email, password: "Test-password-123" })).body.access_token;
  const org = (await post("/rest/v1/rpc/create_organization", { p_display_name: "Sdk Shop Org", p_slug: "sdkshop-" + Date.now() }, token)).body.org_id;
  const k = Object.fromEntries((await rpc("create_game", { p_org_id: org, p_display_name: "Sdk Shop Game" })).map((g) => [g.environment, g])).development;
  const TILE = { key: "lay_t", data_type: "json", schema: "$layout", layout: { params: [{ key: "pick", type: "product", required: true }, { key: "cap", type: "text" }] } };
  const pub = await post("/rest/v1/rpc/publish_config_definitions", { p_app_key: k.app_key, p_secret: k.app_secret, p_configs: [TILE,
    { key: "shop_q", data_type: "json", schema: "$shop", shop: { blocks: ["lay_t"], max_pages: 2 } },
    { key: "shop_late", data_type: "json", schema: "$shop", since_build: "9.0.0" }, { key: "k_q", data_type: "number", default: 1 }] });
  assert.equal(pub.body?.created, 4, JSON.stringify(pub.body));
  // resources through the real publishing step (image upload included), then a product made in the console
  const res = await publishManifest({ manifest: { resources: [{ key: "res_q", display_name: "Res Q", stackable: true, image: "images/resource_a.png" }] }, apiUrl: URL_, apiKey: ANON,
    appKey: k.app_key, secret: k.app_secret, readImage: async (p) => new Uint8Array(readFileSync(new URL("../fixtures/" + p, import.meta.url))), sha256: async (b) => createHash("sha256").update(b).digest("hex") });
  assert.equal(res.ok, true, JSON.stringify(res));
  const draft = (await post("/rest/v1/rpc/product_save", { p_org: org, p_app_key: k.app_key, p_product: null, p_fields: { sku: "sku_q1", display_name: "Q1", purchase: "one_time", contents: [{ resource: "res_q", quantity: 5 }] } }, token)).body;
  assert.equal((await post("/rest/v1/rpc/product_publish", { p_org: org, p_product: draft.product_key, p_seen: draft.updated_at }, token)).body?.status, "active");
  assert.equal((await post("/rest/v1/rpc/report_store_products_server", { p_app_key: k.app_key, p_secret: k.app_secret, p_store: "steam", p_found: ["sku_q1"], p_missing: [] })).status, 200, "the game's server confirms its store has it");
  const design = { default_page: "pge_q1home", regions: {}, pages: [{ page_id: "pge_q1home", route_key: "home", regions: {}, sections: [
    { section_id: "sec_q1top", width: 12, layout: { kind: "grid", columns: 2 }, blocks: [{ block_id: "blk_q1one", layout: "lay_t", fields: { pick: "sku_q1", cap: "First" } }, { block_id: "blk_q1off", layout: "lay_t", fields: { pick: "sku_q1" }, hidden: true }] }] }] };
  for (const shop of ["shop_q", "shop_late"]) {
    const saved = await post("/rest/v1/rpc/shop_save_draft", { p_org: org, p_app_key: k.app_key, p_shop_key: shop, p_design: design, p_seen: null }, token);
    assert.ok(saved.body?.draft_updated_at, JSON.stringify(saved.body));
    const p = await post("/rest/v1/rpc/shop_publish", { p_org: org, p_app_key: k.app_key, p_shop_key: shop, p_note: null, p_seen: saved.body.draft_updated_at }, token);
    assert.equal(p.body?.version, 1, JSON.stringify(p.body));
  }
  const transport = fetchTransport({ endpoint: URL_, headers: { apikey: ANON, Authorization: "Bearer " + ANON }, routes: postgrestRoutes({ appKey: k.app_key }) });
  const consent = { purposes: [{ purpose_id: "p_one", display_name: "One", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" };
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "1.0.0", consent });
  const shop = await gj.getShop("shop_q");
  assert.equal(shop?.shop_version, 1, JSON.stringify(shop));
  assert.equal(shop.default_page, "pge_q1home");
  const blocks = shop.pages[0].sections[0].blocks;
  assert.deepEqual(blocks.map((b) => b.block_id), ["blk_q1one"], "the hidden block is left out");
  const pick = blocks[0].fields.pick;
  assert.equal(blocks[0].fields.cap, "First");
  assert.deepEqual([pick.sku, pick.product_type, pick.purchase, pick.display_name, pick.contents[0].resource, pick.contents[0].quantity], ["sku_q1", "consumable", "one_time", "Q1", "res_q", 5], "a product field arrives with what the game draws");
  assert.match(pick.contents[0].image.url, /\/storage\/v1\/object\/public\/overlay-assets\/resources\//, "a resource image gains its url");
  assert.equal((await fetch(pick.contents[0].image.url)).status, 200, "and the url serves the image");
  assert.equal(await gj.getShop("shop_late"), null, "a shop declared for a later build is not delivered to 1.0.0");
  // 36.10: a player on a store that has not confirmed the product does not get the block that needs it
  const onEpic = createDanboru({ window: null, storage: null });
  await onEpic.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "1.0.0", consent, store: "epic" });
  assert.equal((await onEpic.getShop("shop_q")).pages[0].sections[0].blocks.length, 0, "the product is not on Epic, so its block is left out");
  const onSteam = createDanboru({ window: null, storage: null });
  await onSteam.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "1.0.0", consent, store: "steam" });
  assert.equal((await onSteam.getShop("shop_q")).pages[0].sections[0].blocks[0].fields.pick.store_id, "sku_q1", "on Steam it is there, with its Steam id");
  for (const d of ["dev-aaaaaaaa", "dev-bbbbbbbb", "dev-cccccccc"]) {
    const g = createDanboru({ window: null, storage: null, uuid: () => d });
    await g.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "1.0.0", consent, store: "epic" });
    g.consent.grant("p_one"); await g.flush();   // a device counts once the intake has seen it
    assert.equal((await g.reportStoreProducts("epic", ["sku_q1"])).recorded, 1);
  }
  assert.equal((await onEpic.getShop("shop_q")).pages[0].sections[0].blocks.length, 1, "after 3 devices report it, Epic players get it");
  assert.equal(await gj.getShop("shop_absent"), null, "an undeclared shop is null");
  const later = createDanboru({ window: null, storage: null });
  await later.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "9.1.0", consent });
  assert.equal((await later.getShop("shop_late"))?.shop_version, 1, "the later build receives it");
  assert.equal((await gj.getShop("shop_q")).etag, shop.etag, "an unchanged shop keeps its etag");

  // Live Ops hooks: a section shown only while an event that targets iOS reaches the player
  const ev = (await post("/rest/v1/rpc/create_bundle", { p_org: org, p_app_key: k.app_key, p_name: "Ios event", p_members: [{ config_key: "k_q", value: 2 }], p_targeting: { platforms: ["ios"] }, p_schedule: {}, p_priority: 500, p_phases: {}, p_exclusive_group: null, p_label: null }, token)).body;
  assert.match(String(ev), /^bnd_/, JSON.stringify(ev));
  assert.ok((await post("/rest/v1/rpc/set_bundle_status", { p_org: org, p_bundle: ev, p_status: "approved" }, token)).status < 300);
  const hooked = JSON.parse(JSON.stringify(design));
  hooked.pages[0].sections.push({ section_id: "sec_q1evnt", width: 12, layout: { kind: "list" }, blocks: [{ block_id: "blk_q1evnt", layout: "lay_t", fields: { pick: "sku_q1" } }], hook: { event_id: ev, effect: "show" } });
  const cur = await post("/rest/v1/rpc/shop_get", { p_org: org, p_app_key: k.app_key, p_shop_key: "shop_q" }, token);
  const sv = await post("/rest/v1/rpc/shop_save_draft", { p_org: org, p_app_key: k.app_key, p_shop_key: "shop_q", p_design: hooked, p_seen: cur.body.draft_updated_at }, token);
  assert.equal((await post("/rest/v1/rpc/shop_publish", { p_org: org, p_app_key: k.app_key, p_shop_key: "shop_q", p_note: null, p_seen: sv.body.draft_updated_at }, token)).body?.version, 2);
  const iosPlayer = createDanboru({ window: null, storage: null });
  await iosPlayer.init({ apiKey: k.app_key, transport, platform: "ios", appVersion: "1.0.0", consent });
  assert.deepEqual((await iosPlayer.getShop("shop_q")).pages[0].sections.map((x) => x.section_id), ["sec_q1top", "sec_q1evnt"], "the event reaches an iOS player: its section is there");
  assert.deepEqual((await gj.getShop("shop_q")).pages[0].sections.map((x) => x.section_id), ["sec_q1top"], "a web player outside the event does not get it");
});

test("a device whose clock is days off files its events at the right time", { skip: !up && "local backend not running" }, async () => {
  const studio = await rpc("create_studio", { p_display_name: "Sdk Clock Studio" });
  const game = Object.fromEntries((await rpc("create_game", { p_org_id: studio[0].org_id, p_display_name: "Sdk Clock Game" })).map((g) => [g.environment, g]));
  const k = game.development;
  const transport = fetchTransport({ endpoint: URL_, headers: { apikey: ANON, Authorization: "Bearer " + ANON }, routes: postgrestRoutes({ appKey: k.app_key }) });
  for (const [key, days] of [["clock_ahead", 3], ["clock_behind", -40]]) {
    const gj = createDanboru({ window: null, storage: null });
    await gj.init({ apiKey: k.app_key, transport, now: () => Date.now() + days * 864e5, consent: { purposes: [{ purpose_id: "p_one", display_name: "One", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" } });
    gj.consent.grant("p_one"); gj.track(key); await gj.flush(); gj.destroy();
    assert.equal(sql(`select abs(extract(epoch from (received_at - at))) < 60 from events where app_key = '${k.app_key}' and event_key = '${key}'`), "t", key);
  }
});
