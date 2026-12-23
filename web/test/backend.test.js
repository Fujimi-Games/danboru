// The web SDK sending real events to the local Metaru backend (ingest_events). Skipped when the backend is not running.
import { GAMES, configsOf, mistakesOf, broken } from "../testlib/screens.js";
import { deflateSync, crc32 } from "node:zlib";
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
const up = await fetch(URL_ + "/auth/v1/health", { headers: { apikey: ANON }, signal: AbortSignal.timeout(10000) }).then((r) => r.ok, () => false);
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

/* a picture of w x h pixels, one grey */
const grey = (w, h, shade) => {
  const part = (type, data) => { const n = Buffer.alloc(4), t = Buffer.concat([Buffer.from(type), data]), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(t)); return Buffer.concat([n, t, c]); };
  const head = Buffer.alloc(13), raw = Buffer.alloc((w + 1) * h, shade); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8;
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", head), part("IDAT", deflateSync(raw)), part("IEND", Buffer.alloc(0))]);
};
const answers0 = (r) => [r.ok, r.steps.find((x) => x.step === "configs")?.detail.unchanged];
for (const V of GAMES) test("screens, placements and offers (" + V.shop + "): published by the SDK with their pictures, filled in the console, delivered by getShop, measured", { skip: !up && "local backend not running" }, async () => {
  const post = async (path, body, token = ANON) => { const r = await fetch(URL_ + path, { method: "POST", headers: { "Content-Type": "application/json", apikey: ANON, Authorization: "Bearer " + token }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const stamp = Date.now() + "-" + Math.floor(Math.random() * 1e6);
  const token = (await post("/auth/v1/signup", { email: `sdkshop-${stamp}@example.com`, password: "Test-password-123" })).body.access_token;
  const org = (await post("/rest/v1/rpc/create_organization", { p_display_name: "Sdk Shop Org", p_slug: "sdkshop-" + stamp }, token)).body.org_id;
  const k = Object.fromEntries((await rpc("create_game", { p_org_id: org, p_display_name: "Sdk Shop Game" })).map((g) => [g.environment, g])).development;
  const con = (fn, args) => post("/rest/v1/rpc/" + fn, { p_org: org, ...args }, token);
  const sha256 = async (b) => createHash("sha256").update(b).digest("hex");
  const files = { "a.png": grey(36, 80, 90), "b.png": grey(128, 72, 91), "c.png": grey(8, 8, 92), "r.png": grey(16, 16, 93) }, sent = [];
  const configs = [...configsOf(V, { portrait: "a.png", wide: "b.png", option: "c.png" }), { key: "k_" + V.res, behaviour: "b", data_type: "number", default: 1 }];
  const publish = (cs, over = {}) => publishManifest({ manifest: { configs: cs, resources: [{ key: V.res, display_name: "Res", stackable: true, image: "r.png" }] }, apiUrl: URL_, apiKey: ANON, appKey: k.app_key, secret: k.app_secret, sha256,
    readImage: async (p) => new Uint8Array((over[p] || files[p])), fetch: (u, o) => { sent.push([u.replace(URL_, ""), JSON.parse(o.body)]); return fetch(u, o); } });

  // ---- publish: pictures first, then the definitions; a second publish sends no picture again
  const p1 = await publish(configs);
  assert.equal(p1.ok, true, JSON.stringify(p1));
  assert.deepEqual(p1.steps.map((s) => s.step), ["pictures", "configs", "images", "resources"]);
  assert.deepEqual(p1.steps[0].detail, { uploaded: 3, already_there: 0 }); assert.equal(p1.steps[1].detail.created, configs.length);
  assert.deepEqual(sent.filter(([u, b]) => /resource-images/.test(u) && b.action === "upload").map(([, b]) => b.kind ?? null), ["screen", "screen", null, null], "screen pictures go to the private store");
  const p2 = await publish(configs);
  assert.deepEqual([p2.steps[0].detail, p2.steps[1].detail.unchanged], [{ uploaded: 0, already_there: 3 }, configs.length]);
  const onWire = sent.findLast(([u]) => /publish_config_definitions/.test(u))[1].p_configs;
  assert.equal(onWire.find((c) => c.key === V.screens[0]).screen.variants[0].picture, await sha256(files["a.png"]), "the file path became the picture's hash");
  assert.deepEqual(answers0(await publish(configs.map((c) => (c.key === V.shop ? { ...c, params: [null] } : c.key === V.big ? { ...c, params: [{ key: "x", type: "choice", options: [{ value: "a", image: "none.png" }] }] } : c)))), [true, configs.length], "params that are ignored are not sent");
  sent.length = 0;
  const wrong = await publish(configs, { "a.png": grey(36, 81, 90), "c.png": Buffer.from("GIF89a....................................") });
  assert.equal(wrong.ok, false); assert.equal(wrong.problems.length, 3, "a.png is on two screens"); assert.match(wrong.problems.join(), /is 36 x 81 pixels, but the screen says 36 x 80/); assert.match(wrong.problems.join(), /c\.png is not a PNG, JPEG or WebP/);
  assert.equal(sent.length, 0, "refused before anything is sent");

  // ---- the SDK refuses what the server refuses: the same mistakes, sent past the SDK's own check
  const raw = (p_configs) => post("/rest/v1/rpc/publish_config_definitions", { p_app_key: k.app_key, p_secret: k.app_secret, p_configs });
  const same = await raw(onWire);
  assert.equal(same.body.unchanged, configs.length, "what the SDK sent, sent again: " + JSON.stringify(same));
  const answers = await Promise.all(mistakesOf(V).map(async ([name, key, change]) => [name, await raw(broken(onWire, key, change))]));
  assert.deepEqual(answers.filter(([, r]) => r.status !== 400 || !r.body || typeof r.body.message !== "string" || !r.body.message).map(([name]) => name), [], "every mistake the SDK refuses is refused by the server");

  // ---- the console: products with a price, then offers in placements
  for (const [i, sku] of V.skus.entries()) {
    const d = (await con("product_save", { p_app_key: k.app_key, p_product: null, p_fields: { sku, display_name: "P " + sku, purchase: "one_time", price: V.price, contents: [{ resource: V.res, quantity: 5 + i }] } })).body;
    assert.equal((await con("product_publish", { p_product: d.product_key, p_seen: d.updated_at })).body?.status, "active", JSON.stringify(d));
  }
  assert.equal((await post("/rest/v1/rpc/report_store_products_server", { p_app_key: k.app_key, p_secret: k.app_secret, p_store: "steam", p_found: V.skus, p_missing: [] })).status, 200);
  const tile = (id, sku, more) => ({ offer_id: id, placement: V.wide, layout: V.small, fields: { [V.f.product]: sku, [V.f.pick]: V.opts[0] }, ...more });
  const design = { offers: [tile("off_first", V.skus[0]), tile("off_second", V.skus[1]), tile("off_third", V.skus[0])] };
  const fill = async (ds) => {
    const cur = (await con("shop_get", { p_app_key: k.app_key, p_shop_key: V.shop })).body;
    const sv = await con("shop_save_draft", { p_app_key: k.app_key, p_shop_key: V.shop, p_design: ds, p_seen: cur?.draft_updated_at ?? null });
    assert.ok(sv.body?.draft_updated_at, JSON.stringify(sv.body));
    const r = await con("shop_publish", { p_app_key: k.app_key, p_shop_key: V.shop, p_note: null, p_seen: sv.body.draft_updated_at });
    assert.ok(r.body?.version, JSON.stringify(r.body));
  };
  const transport = fetchTransport({ endpoint: URL_, headers: { apikey: ANON, Authorization: "Bearer " + ANON }, routes: postgrestRoutes({ appKey: k.app_key }) });
  const consent = { purposes: [{ purpose_id: "p_one", display_name: "One", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" };
  const player = async (init) => { const g = createDanboru({ window: null, storage: null, ...(init.host || {}) }); await g.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "1.0.0", consent, ...init.init }); return g; };
  const gj = await player({});
  assert.equal(await gj.getShop(V.shop), null, "nothing published yet");
  await fill(design);

  // ---- the game reads it
  const shop = await gj.getShop(V.shop);
  assert.deepEqual(Object.keys(shop).sort(), ["etag", "placements", "shop_key", "shop_version"]);
  assert.deepEqual(Object.keys(shop.placements).sort(), [V.solo, V.wide].sort()); assert.deepEqual(shop.placements[V.solo], { offers: [] });
  assert.deepEqual(shop.placements[V.wide].offers.map((o) => o.offer_id), ["off_first", "off_second"], "in the studio's order, at most max_offers");
  const o = shop.placements[V.wide].offers[0], pick = o.fields[V.f.product];
  assert.equal(o.layout, V.small); assert.equal(o.fields[V.f.pick], V.opts[0]);
  assert.deepEqual([pick.sku, pick.purchase, pick.price, pick.contents[0].resource, pick.contents[0].quantity], [V.skus[0], "one_time", V.price, V.res, 5], "the product arrives with its price and contents");
  assert.equal((await fetch(pick.contents[0].image.url)).status, 200, "the resource image loads from the url the SDK built");
  assert.ok(!JSON.stringify(shop).includes(await sha256(files["a.png"])), "the screen's picture is not sent to players");
  assert.equal((await gj.getShop(V.shop)).etag, shop.etag, "an unchanged shop keeps its etag");
  assert.equal(await gj.getShop("shop_absent"), null, "an undeclared shop is null");

  // ---- stores: a player on a store that has not confirmed a product does not get its offer (36.10)
  const onEpic = await player({ init: { store: "epic" } });
  assert.deepEqual((await onEpic.getShop(V.shop)).placements[V.wide].offers, [], "not on Epic yet");
  assert.equal((await (await player({ init: { store: "steam" } })).getShop(V.shop)).placements[V.wide].offers[0].fields[V.f.product].store_id, V.skus[0], "on Steam, with its Steam id");
  for (const d of ["aaaaaaaa", "bbbbbbbb", "cccccccc"]) {
    const g = await player({ host: { uuid: () => "dev-" + d }, init: { store: "epic" } });
    g.consent.grant("p_one"); await g.flush();   // a device counts once the intake has seen it
    assert.equal((await g.reportStoreProducts("epic", V.skus)).recorded, 2);
  }
  assert.equal((await onEpic.getShop(V.shop)).placements[V.wide].offers.length, 2, "after 3 devices report it, Epic players get it");

  // ---- an offer that follows a Live Ops event reaches only the players of that event
  const ev = (await con("create_bundle", { p_app_key: k.app_key, p_name: "Ios event", p_members: [{ config_key: "k_" + V.res, value: 2 }], p_targeting: { platforms: ["ios"] }, p_schedule: {}, p_priority: 500, p_phases: {}, p_exclusive_group: null, p_label: null })).body;
  assert.match(String(ev), /^bnd_/, JSON.stringify(ev));
  assert.ok((await con("set_bundle_status", { p_bundle: ev, p_status: "approved" })).status < 300);
  await fill({ offers: [tile("off_event", V.skus[1], { hook: { event_id: ev, effect: "show" } }), ...design.offers] });
  const ids = async (g) => (await g.getShop(V.shop)).placements[V.wide].offers.map((x) => x.offer_id);
  assert.deepEqual(await ids(await player({ init: { platform: "ios" } })), ["off_event", "off_first"], "the event's offer takes the first slot on iOS");
  assert.deepEqual(await ids(gj), ["off_first", "off_second"], "a web player outside the event keeps the others");

  // ---- measure
  gj.consent.grant("p_one");
  gj.markOfferShown(V.wide, o); gj.trackOfferClick(V.wide, o); gj.trackOfferDismiss(V.wide, o);
  await gj.flush();
  const rows = JSON.parse(execFileSync("psql", [DB, "-At", "-c", `select coalesce(json_agg(json_build_array(event_key, props->>'offer_id', props->>'placement_key', props->>'sku') order by event_key), '[]') from events where app_key = '${k.app_key}' and event_key like '$offer%'`], { encoding: "utf8" }));
  assert.deepEqual(rows, ["$offer_click", "$offer_dismiss", "$offer_impression"].map((e) => [e, "off_first", V.wide, V.skus[0]]));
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
