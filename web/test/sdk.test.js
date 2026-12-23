import { test } from "node:test";
import assert from "node:assert/strict";
import { createDanboru, mockTransport, fetchTransport, validateManifest, checkValue } from "../src/danboru.js";
import { setup, settle, keys, fakeHost, memoryStorage, PURPOSES } from "../testlib/helpers.js";

/* Two manifests with different placeholder vocabularies (CLAUDE.md data rule: no game words; at least two vocabularies). */
const MANIFEST_A = {
  app: { platforms: ["web"] },
  events: [{ key: "e_alpha", display_name: "Alpha", properties: [{ key: "n", data_type: "integer" }] }],
  properties: [{ key: "u_band", data_type: "string" }],
  roleMappings: [{ role: "$crash", source_event_key: "e_alpha", property_map: { $error_kind: { from: "constant", value: "non_fatal" } } }],
  scopeAxes: [{ key: "axis_a", ordered: true, min: 1, max: 200 }],
  configs: [
    { key: "x1", display_name: "X one", behaviour: "How strongly the placeholder mechanic scales.", data_type: "number", default: 1, constraints: { min: 0.5, max: 2 }, scope: { kind: "range", axis: "axis_a" } },
    { key: "x2", display_name: "X two", behaviour: "Which placeholder mode is active.", data_type: "string", default: "m_a",
      allowed_values: [{ value: "m_a", label: "Mode A", effect: "Keeps the base behaviour." }, { value: "m_b", label: "Mode B", effect: "Switches to the alternate behaviour." }] },
    { key: "msg_surface", display_name: "Message surface", behaviour: "Message shown on the placeholder surface.", data_type: "json", json_schema: "$motd_payload", default: null },
  ],
  progressDefinitions: [{ key: "s1", display_name: "Step one", order_index: 1 }, { key: "s2", display_name: "Step two", order_index: 2, parent_ref: "s1" }],
  actionKeys: [{ key: "open_panel_a", display_name: "Open panel A" }],
};
const MANIFEST_B = {
  events: [{ key: "k_beta", display_name: "Beta" }, { key: "k_gamma", display_name: "Gamma", purpose: "p_two" }],
  configs: [{ key: "flag.q", behaviour: "Turns the placeholder feature on.", data_type: "boolean", default: false }],
  progressDefinitions: [{ key: "t1" }],
};

test("validateManifest accepts both vocabularies and normalises scope", () => {
  for (const m of [MANIFEST_A, MANIFEST_B]) { const r = validateManifest(m); assert.equal(r.ok, true, r.problems.join("; ")); }
});

test("validateManifest reports bad keys, types, defaults and allowed values", () => {
  const r = validateManifest({
    events: [{ key: "Bad Key" }, { key: "$x" }],
    configs: [
      { key: "c1", data_type: "integer", default: 1 },
      { key: "c2", data_type: "number", default: 9, constraints: { max: 5 }, behaviour: "b" },
      { key: "c3", data_type: "string", default: "z", behaviour: "b", allowed_values: [{ value: "a", label: "A", effect: "e" }] },
      { key: "c4", data_type: "number", default: 1, behaviour: "b", scope: { kind: "range" } },
      { key: "c4", data_type: "number", default: 1 },
    ],
  });
  assert.equal(r.ok, false);
  const all = r.problems.join("\n");
  assert.match(all, /events\[0\]/); assert.match(all, /events\[1\]/);
  assert.match(all, /c1.*data_type/); assert.match(all, /c2.*maximum/); assert.match(all, /c3.*allowed_values/);
  assert.match(all, /c4.*scope axis/); assert.match(all, /Config 'c4' is declared twice/);
  assert.ok(r.warnings.some((w) => /behaviour is missing/.test(w)));
});

test("checkValue enforces integer_only, step, regex and max_items", () => {
  assert.deepEqual(checkValue({ data_type: "number", constraints: { integer_only: true } }, 1.5), ["must be a whole number"]);
  assert.equal(checkValue({ data_type: "number", constraints: { min: 0, step: 0.5 } }, 0.75).length, 1);
  assert.equal(checkValue({ data_type: "string", constraints: { regex: "^a" } }, "b").length, 1);
  assert.equal(checkValue({ data_type: "json", constraints: { max_items: 1 } }, [1, 2]).length, 1);
  assert.deepEqual(checkValue({ data_type: "boolean" }, true), []);
});

test("register is idempotent by manifest hash and forwards to the browser mock backend", async () => {
  const seen = [];
  const backend = { sdk: { register: (m) => seen.push(m) } };
  const { gj, mock } = await setup({ backend });
  const r1 = await gj.register(MANIFEST_A);
  assert.equal(r1.ok, true); assert.equal(r1.sent, true); assert.match(r1.manifestHash, /^sha256:[0-9a-f]{64}$/);
  const r2 = await gj.register(JSON.parse(JSON.stringify(MANIFEST_A)));
  assert.equal(r2.noop, true); assert.equal(r2.sent, false);
  assert.equal(mock.registrations().length, 1);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].config_parameters[0].scope_kind, "range");
  assert.equal(seen[0].config_parameters[0].scope_axis_ref, "axis_a");
  assert.deepEqual(seen[0].user_properties, MANIFEST_A.properties);
  const r3 = await gj.register(MANIFEST_B);
  assert.equal(r3.sent, true); assert.equal(mock.registrations().length, 2);
});

test("register refuses an invalid manifest without sending", async () => {
  const { gj, mock } = await setup();
  const r = await gj.register({ configs: [{ key: "x", data_type: "nope" }] });
  assert.equal(r.ok, false); assert.equal(r.sent, false); assert.equal(mock.registrations().length, 0);
});

test("consent gate: nothing sent and nothing stored before consent; held events go out after grant", async () => {
  const { gj, mock, fx } = await setup();
  gj.track("e_alpha", { n: 1 });
  await fx.advance(5000);
  assert.equal(keys(mock).length, 0, "no events before consent");
  assert.equal(fx.storage.size, 0, "cookieless: nothing written to storage before consent");
  assert.equal(gj.consent.needsPrompt(), true);
  assert.equal(gj.consent.storagePersistent(), false);
  const anon = gj.getAnonymousId();
  gj.consent.grant("p_one", { source: "banner" });
  await fx.advance(2000);
  const got = keys(mock);
  assert.ok(got.some((e) => e.event_key === "e_alpha"), "held event delivered");
  assert.ok(got.some((e) => e.event_key === "$session_start"));
  assert.ok(got.some((e) => e.event_key === "$install"), "$install once storage is allowed");
  assert.ok(got.every((e) => e.anonymous_id === anon && e.anonymous_id_consented === true));
  assert.equal(gj.consent.storagePersistent(), true);
  assert.ok(fx.storage.size > 0);
  assert.equal(mock.consentRecords().length, 1);
  assert.equal(mock.consentRecords()[0].state, "granted");
});

test("denied purpose drops events; withdrawal wipes stored identifiers and rotates the anonymous id", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  await fx.advance(2000);
  const anon = gj.getAnonymousId();
  assert.ok(fx.storage.keys().some((k) => k.endsWith(":anon")));
  gj.consent.withdraw("p_one");
  await settle();
  assert.ok(!fx.storage.keys().some((k) => /:(anon|queue|install|snapshot)$/.test(k)), "stored ids removed");
  assert.ok(fx.storage.keys().some((k) => k.endsWith(":consent")), "the choice itself is kept");
  assert.notEqual(gj.getAnonymousId(), anon);
  const before = keys(mock).length;
  gj.track("e_alpha", {});
  await fx.advance(5000);
  assert.equal(keys(mock).length, before, "withdrawn purpose sends nothing");
  assert.ok(gj.stats().dropped.consent >= 1);
});

test("stored consent choice is reused on the next visit and the stored id is resumed", async () => {
  const storage = memoryStorage();
  const a = await setup({ storage, grant: "p_one" });
  await a.fx.advance(2000);
  const anon = a.gj.getAnonymousId();
  a.gj.destroy();
  const b = await setup({ storage });
  assert.equal(b.gj.consent.get("p_one"), "granted");
  assert.equal(b.gj.getAnonymousId(), anon);
});

test("GPC denies sale/share purposes automatically and refuses a grant", async () => {
  const { gj } = await setup({ gpc: true });
  assert.equal(gj.consent.gpc(), true);
  assert.equal(gj.consent.get("p_two"), "denied");
  assert.equal(gj.consent.get("p_one"), "unset");
  const r = gj.consent.grant(["p_one", "p_two"]);
  assert.deepEqual(r.refused, [{ purpose_id: "p_two", reason: "gpc" }]);
  assert.equal(gj.consent.get("p_one"), "granted");
});

test("region defaults and exempt purposes", async () => {
  const purposes = [
    { purpose_id: "p_r", display_name: "R", lawful_basis: "consent", exemption_class: "none", default_state_by_region: { us: "granted" } },
    { purpose_id: "p_li", display_name: "LI", lawful_basis: "legitimate_interest", exemption_class: "none" },
  ];
  const { gj, mock, fx } = await setup({ init: { consent: { purposes, defaultPurpose: "p_r", region: "us" } } });
  assert.equal(gj.consent.get("p_r"), "granted");
  gj.track("e_alpha", {}, { purpose: "p_li" });
  await fx.advance(2000);
  assert.ok(keys(mock, "e_alpha").length === 1);
  gj.consent.object("p_li");
  gj.track("e_alpha", {}, { purpose: "p_li" });
  await fx.advance(2000);
  assert.equal(keys(mock, "e_alpha").length, 1, "objection stops a legitimate-interest purpose");
});

test("batching: flush at batch size, else on the interval", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  await fx.advance(2000);
  mock.clearTraffic();
  for (let i = 0; i < 5; i++) gj.track("e_alpha", { n: i });
  await settle();
  assert.equal(mock.traffic().filter((t) => t.op === "events").length, 1, "batch of 5 sent immediately");
  gj.track("e_alpha", { n: 99 });
  await settle();
  assert.equal(mock.traffic().filter((t) => t.op === "events").length, 1);
  await fx.advance(1000);
  assert.equal(mock.traffic().filter((t) => t.op === "events").length, 2, "interval flush");
  assert.equal(keys(mock, "e_alpha").length, 6);
});

test("retry with backoff on 503 and network errors, no duplicates; 400 drops the batch", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  await fx.advance(2000);
  mock.failNext(2, 503, "events");
  mock.failNext(1, "network", "events");
  gj.track("e_alpha", { n: 1 });
  await fx.advance(1000);
  assert.equal(keys(mock, "e_alpha").length, 0);
  await fx.advance(20000);
  assert.equal(keys(mock, "e_alpha").length, 1);
  assert.equal(new Set(mock.received().map((e) => e.event_id)).size, mock.received().length);
  mock.failNext(1, 400, "events");
  gj.track("e_alpha", { n: 2 });
  await fx.advance(2000);
  assert.equal(keys(mock, "e_alpha").length, 1);
  assert.equal(gj.stats().dropped.rejected, 1);
});

test("offline queue survives a reload when storage is allowed", async () => {
  const storage = memoryStorage();
  const a = await setup({ storage, grant: "p_one" });
  await a.fx.advance(2000);
  a.mock.setOffline(true);
  a.gj.track("e_alpha", { n: 7 });
  await a.fx.advance(3000);
  assert.ok(a.gj.stats().queued >= 1);
  a.gj.destroy();
  const b = await setup({ storage });
  await b.fx.advance(2000);
  assert.ok(keys(b.mock, "e_alpha").some((e) => e.properties.n === 7), "queued event delivered by the next instance");
});

test("navigator.onLine false pauses sending; the online event resumes it", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  await fx.advance(2000);
  fx.win.navigator.onLine = false;
  gj.track("e_alpha", {});
  await fx.advance(3000);
  assert.equal(keys(mock, "e_alpha").length, 0);
  fx.win.navigator.onLine = true;
  fx.win.dispatchEvent(new Event("online"));
  await settle();
  assert.equal(keys(mock, "e_alpha").length, 1);
});

test("sessions: timeout after background starts a new session with $session_end duration", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one", init: { sessionTimeoutSeconds: 60 } });
  const first = gj.stats().session.id;
  fx.jump(30000);
  gj.track("e_alpha", {});
  fx.hide();
  fx.jump(120000);
  fx.show();
  await fx.advance(2000);
  const second = gj.stats().session.id;
  assert.notEqual(first, second);
  const end = keys(mock, "$session_end")[0];
  assert.equal(end.properties.$session_id, first);
  assert.equal(end.properties.$session_duration, 30);
  assert.equal(keys(mock, "$session_start").length, 2);
  assert.equal(keys(mock, "$session_start")[1].properties.$session_index, 2);
});

test("sessions: inactivity beyond the timeout rolls over on the next track", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one", init: { sessionTimeoutSeconds: 60 } });
  const first = gj.stats().session.id;
  fx.jump(61000);
  gj.track("e_alpha", {});
  await fx.advance(2000);
  assert.notEqual(gj.stats().session.id, first);
  assert.equal(keys(mock, "e_alpha")[0].properties.$session_id, gj.stats().session.id);
});

test("$crash from window error and unhandledrejection, deduplicated per session", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  const err = new TypeError("bad thing");
  const ev = new Event("error"); ev.error = err; ev.message = err.message;
  fx.win.dispatchEvent(ev);
  const ev2 = new Event("error"); ev2.error = err; ev2.message = err.message;
  fx.win.dispatchEvent(ev2);
  const rej = new Event("unhandledrejection"); rej.reason = "plain reason";
  fx.win.dispatchEvent(rej);
  await fx.advance(2000);
  const crashes = keys(mock, "$crash");
  assert.equal(crashes.length, 2);
  assert.equal(crashes[0].properties.$exception_type, "TypeError");
  assert.equal(crashes[0].properties.$error_kind, "crash");
  assert.equal(crashes[0].properties.$is_fatal, false);
  assert.ok(crashes[0].properties.$session_id);
  assert.equal(crashes[0].properties.$app_version, "1.0.0");
  assert.equal(crashes[1].properties.$exception_type, "UnhandledRejection");
  const handled = gj.trackCrash(new Error("handled one"), { severity: "sev_b" });
  assert.ok(handled);
  await fx.advance(2000);
  const h = keys(mock, "$crash")[2];
  assert.equal(h.properties.$error_kind, "non_fatal"); assert.equal(h.properties.$error_severity, "sev_b");
});

test("$progress and $purchase helpers validate and dedupe", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  await gj.register(MANIFEST_A);
  assert.equal(gj.trackProgress("s1", "nope"), null);
  assert.ok(gj.trackProgress("s1", "complete", { value: 12.5, attempt: 2, duration: 30 }));
  const bad = gj.trackPurchase({ amount: -1, currency: "usd" });
  assert.equal(bad.ok, false); assert.equal(bad.problems.length, 4);
  const ok = gj.trackPurchase({ amount: 2.5, currency: "EUR", transactionId: "t1", productId: "sku_a", isSandbox: true });
  assert.equal(ok.ok, true); assert.equal(ok.duplicate, false);
  assert.equal(gj.trackPurchase({ amount: 2.5, currency: "EUR", transactionId: "t1", productId: "sku_a" }).duplicate, true);
  await fx.advance(2000);
  const pr = keys(mock, "$progress")[0].properties;
  assert.deepEqual([pr.$progress_id, pr.$progress_status, pr.$progress_value, pr.$progress_attempt, pr.$progress_duration], ["s1", "complete", 12.5, 2, 30]);
  const pu = keys(mock, "$purchase");
  assert.equal(pu.length, 1); assert.equal(pu[0].properties.$is_sandbox, true); assert.equal(pu[0].properties.$transaction_id, "t1");
});

test("track rejects reserved and malformed keys", async () => {
  const errors = [];
  const { gj } = await setup({ init: { onError: (e) => errors.push(e.code) } });
  assert.equal(gj.track("$made_up", {}), null);
  assert.equal(gj.track("Not Snake", {}), null);
  assert.equal(gj.track("e_alpha", [1]), null);
  assert.deepEqual(errors, ["unknown_system_event", "bad_event_key", "bad_properties"]);
});

test("config.get: coded default, override, scope range, type mismatch, coded default required", async () => {
  const { gj, mock } = await setup({ grant: "p_one" });
  assert.throws(() => gj.config.get("x1"), TypeError);
  assert.equal(gj.config.get("x1", 1), 1);
  mock.setValue("x1", 0.8, { scope: { axis_a: [10, 20] }, source: { kind: "override", id: "ovr_a" } });
  mock.setValue("x2", "m_b", { source: { kind: "override", id: "ovr_b" } });
  mock.setValue("flag.q", "not-a-boolean");
  const r = await gj.config.refresh();
  assert.equal(r.status, "updated");
  assert.equal(gj.config.get("x1", 1, { axis_a: 15 }), 0.8);
  assert.equal(gj.config.get("x1", 1, { axis_a: 25 }), 1);
  assert.equal(gj.config.get("x1", 1), 1, "scoped value needs a scope context");
  assert.equal(gj.config.get("x2", "m_a"), "m_b");
  assert.equal(gj.config.get("flag.q", false), false, "type mismatch returns the coded default");
});

test("config: ETag 304, onConfigChange and expiry", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  const changes = [];
  gj.config.onConfigChange(["x2"], (c) => changes.push(c));
  mock.setValue("x2", "m_b");
  await gj.config.refresh();
  assert.equal((await gj.config.refresh()).status, "not_modified");
  assert.equal(mock.traffic().filter((t) => t.op === "config").slice(-1)[0].status, 304);
  assert.deepEqual(changes, [[{ key: "x2", previous: undefined, current: "m_b", scoped: false }]]);
  mock.setValue("x9", 5);
  await gj.config.refresh();
  assert.equal(changes.length, 1, "handler fires only for its keys");
  const soon = new Date(fx.now() + 60000).toISOString();
  mock.setValue("x3", 3, { expires_at: soon });
  await gj.config.refresh();
  assert.equal(gj.config.get("x3", 0), 3);
  fx.jump(61000);
  assert.equal(gj.config.get("x3", 0), 0, "expired value falls back to the coded default");
});

test("exposure: $exposure and $override_exposure once per session; coverage logged", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  mock.setValue("x2", "m_b", { source: { kind: "experiment", id: "exp_1" }, variant_key: "v1" });
  mock.setValue("x1", 1.2, { source: { kind: "override", id: "ovr_1" }, bundle_id: "bdl_1" });
  await gj.config.refresh();
  gj.config.get("x2", "m_a"); gj.config.get("x2", "m_a"); gj.config.get("x1", 1);
  await fx.advance(2000);
  assert.deepEqual(keys(mock, "$exposure").map((e) => [e.properties.experiment_key, e.properties.variant_key]), [["exp_1", "v1"]]);
  assert.deepEqual(keys(mock, "$override_exposure").map((e) => [e.properties.override_id, e.properties.bundle_id]), [["ovr_1", "bdl_1"]]);
  assert.equal(keys(mock, "$config_coverage").length, 2);
});

test("snapshot is cached across reloads when storage is allowed (synchronous get before fetch)", async () => {
  const storage = memoryStorage();
  const a = await setup({ storage, grant: "p_one" });
  a.mock.setValue("x2", "m_b");
  await a.gj.config.refresh();
  a.gj.destroy();
  const fx = fakeHost({ storage });
  const gj = createDanboru(fx.host);
  gj.init({ apiKey: "k_test", environment: "staging", transport: mockTransport({ target: null }), consent: { purposes: PURPOSES, defaultPurpose: "p_one" } });
  assert.equal(gj.config.get("x2", "m_a"), "m_b", "cached value available synchronously");
});

test("getBundles, getMotd with frequency cap, getPlacement", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  const end = new Date(fx.now() + 3600000).toISOString();
  mock.setBundle({ bundle_id: "bdl_1", label: "Label one", phase: "active", window: { start: new Date(fx.now()).toISOString(), end } });
  mock.setValue("x1", 1.5, { bundle_id: "bdl_1" });
  mock.setValue("msg_surface", { title: "T", body: "B", severity: "info", dismissible: true, frequency_cap: { max_impressions: 1, per: "session" } }, { source: { kind: "override", id: "ovr_m" } });
  await gj.config.refresh();
  assert.deepEqual(gj.getBundles(), [{ bundleId: "bdl_1", label: "Label one", phase: "active", window: { start: new Date(fx.now()).toISOString(), end }, keys: ["x1"] }]);
  assert.equal(gj.getMotd("msg_surface").title, "T");
  gj.markMotdShown("msg_surface");
  assert.equal(gj.getMotd("msg_surface"), null, "capped for this session");
  assert.equal(gj.getMotd("absent_key"), null);
  assert.equal(await gj.getPlacement("pl_a"), null);
  mock.setPlacement("pl_a", { variant_id: "v", version: "3", cells: [] });
  assert.equal((await gj.getPlacement("pl_a")).variant_id, "v");
  assert.equal((await gj.getPlacement("pl_a")).version, "3", "304 serves the cached payload");
  assert.equal(mock.traffic().filter((t) => t.op === "placement").slice(-1)[0].status, 304);
});

test("getLocation: snapshot items, context sent on resolve, cache on failure, frequency caps and overlay events", async () => {
  const { gj, mock } = await setup({ grant: "p_one" });
  const one = { item_id: "ovr_a", name: "A", fields: { title: "T1" }, frequency_cap: { max_impressions: 1, per: "session" } };
  const two = { item_id: "ovr_b", name: "B", fields: { label: "B1", go: { type: "game", key: "act_a" } } };
  mock.setValue("loc_a", [one, two], { source: { kind: "location" } });
  await gj.config.refresh();
  assert.deepEqual((await gj.getLocation("loc_a")).map((i) => i.item_id), ["ovr_a", "ovr_b"], "no context: the snapshot, best first");
  assert.deepEqual(await gj.getLocation("loc_absent"), []);
  mock.clearTraffic();
  mock.setValue("loc_a", [two], { source: { kind: "location" } });
  const withCtx = await gj.getLocation("loc_a", { axis_a: 3, Bad_Key: 1, nested: { x: 1 } });
  assert.deepEqual(withCtx.map((i) => i.item_id), ["ovr_b"], "with context: the server answer");
  const sent = mock.traffic().filter((t) => t.op === "config");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].request.identity.context, { axis_a: 3 }, "only snake_case keys with text, number or true/false values are sent");
  assert.equal(gj.config.get("loc_a", []).length, 2, "a context call does not replace the snapshot");
  mock.setOffline(true);
  assert.deepEqual((await gj.getLocation("loc_a", { axis_a: 3 })).map((i) => i.item_id), ["ovr_b"], "offline: the last answer for this context");
  assert.deepEqual((await gj.getLocation("loc_a", { axis_a: 4 })).map((i) => i.item_id), ["ovr_a", "ovr_b"], "offline, new context: the snapshot");
  mock.setOffline(false);
  const r = (await gj.getLocation("loc_a"))[0];
  r.fields.title = "changed";
  assert.equal((await gj.getLocation("loc_a"))[0].fields.title, "T1", "callers get copies");
  assert.ok(gj.markOverlayShown("loc_a", one));
  assert.deepEqual((await gj.getLocation("loc_a")).map((i) => i.item_id), ["ovr_b"], "capped for this session");
  assert.ok(gj.trackOverlayClick("loc_a", two, two.fields.go));
  assert.ok(gj.trackOverlayDismiss("loc_a", "ovr_a"));
  assert.equal(gj.trackOverlayClick("loc_a", {}), null, "an item without item_id is refused");
  await gj.flush();
  const own = (e) => Object.fromEntries(Object.entries(e.properties).filter(([k]) => !k.startsWith("$")));
  assert.deepEqual(keys(mock, "$overlay_impression").map(own), [{ location_key: "loc_a", item_id: "ovr_a" }]);
  assert.deepEqual(keys(mock, "$overlay_click").map(own), [{ location_key: "loc_a", item_id: "ovr_b", action_type: "game", action_key: "act_a", target_item_id: null }]);
  assert.deepEqual(keys(mock, "$overlay_dismiss").map(own), [{ location_key: "loc_a", item_id: "ovr_a" }]);
});

test("Locations: context reaches resolve_config through postgrestRoutes; the cache is per player; track calls before init do nothing", async () => {
  const { postgrestRoutes } = await import("../src/transports.js");
  const req = postgrestRoutes({ appKey: "app_a" }).config({ body: { identity: { anonymous_id: "x", context: { axis_a: 3 } } } });
  assert.deepEqual(req.body.p_identity, { anonymous_id: "x", context: { axis_a: 3 } });
  const bare = createDanboru(fakeHost().host);
  assert.equal(bare.markOverlayShown("loc_a", "ovr_a"), null);
  assert.equal(bare.trackOverlayClick("loc_a", "ovr_a"), null);
  const { gj, mock } = await setup({ grant: "p_one" });
  const it = (id) => ({ item_id: id, name: id, fields: { label: "L", go: { type: "dismiss" } } });
  mock.setValue("loc_a", [it("ovr_player_a")], { source: { kind: "location" } });
  assert.deepEqual((await gj.getLocation("loc_a", { axis_a: 1 })).map((i) => i.item_id), ["ovr_player_a"]);
  gj.reset();
  mock.setOffline(true);
  assert.deepEqual(await gj.getLocation("loc_a", { axis_a: 1 }), [], "after reset, another player never gets the previous player's answer");
  mock.setOffline(false);
});

test("Locations: a capped item gives its slot to the next eligible one (max_items applied after caps)", async () => {
  const { gj, mock } = await setup({ grant: "p_one" });
  const it = (id, cap) => ({ item_id: id, name: id, fields: { title: id }, ...(cap ? { frequency_cap: { max_impressions: 1, per: "session" } } : {}) });
  mock.setValue("loc_a", [it("ovr_1", true), it("ovr_2", true), it("ovr_3")], { source: { kind: "location" }, max_items: 1 });
  await gj.config.refresh();
  assert.deepEqual((await gj.getLocation("loc_a")).map((i) => i.item_id), ["ovr_1"], "at most max_items");
  gj.markOverlayShown("loc_a", "ovr_1");
  assert.deepEqual((await gj.getLocation("loc_a")).map((i) => i.item_id), ["ovr_2"], "the next eligible item takes the slot");
  gj.markOverlayShown("loc_a", "ovr_2");
  assert.deepEqual((await gj.getLocation("loc_a", { axis_a: 1 })).map((i) => i.item_id), ["ovr_3"], "the same on the context path");
});

test("Locations: image fields get a URL from assetBaseUrl, else from the endpoint, else null", async () => {
  const img = { asset_id: "ast_a", path: "app_a/ast_a", width: 4, height: 2 };
  const item = { item_id: "ovr_a", name: "A", fields: { picture: img, title: "T" } };
  const { gj, mock } = await setup({ grant: "p_one", init: { assetBaseUrl: "https://cdn.example.test/assets/" } });
  mock.setValue("loc_a", [item], { source: { kind: "location" } });
  await gj.config.refresh();
  const got = (await gj.getLocation("loc_a"))[0].fields;
  assert.equal(got.picture.url, "https://cdn.example.test/assets/app_a/ast_a");
  assert.equal(got.title, "T", "other fields are untouched");
  const plain = await setup({ grant: "p_one" });
  plain.mock.setValue("loc_a", [item], { source: { kind: "location" } });
  await plain.gj.config.refresh();
  assert.equal((await plain.gj.getLocation("loc_a"))[0].fields.picture.url, null, "a mock transport has no endpoint");
  const { fetchTransport: ft } = await import("../src/transports.js");
  assert.equal(ft({ endpoint: "https://api.example.test/", fetch: async () => ({ status: 204 }) }).endpoint, "https://api.example.test", "fetchTransport exposes its endpoint for image URLs");
});

test("Locations: an item past its own end is dropped, the others stay; non-finite context values are not sent; a session cap counts in the current session", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  const end = new Date(fx.now() + 60000).toISOString();
  mock.setValue("loc_a", [{ item_id: "ovr_soon", name: "S", fields: {}, expires_at: end }, { item_id: "ovr_later", name: "L", fields: {}, frequency_cap: { max_impressions: 1, per: "session" } }], { source: { kind: "location" }, max_items: 2, expires_at: end });
  await gj.config.refresh();
  assert.deepEqual((await gj.getLocation("loc_a")).map((i) => i.item_id), ["ovr_soon", "ovr_later"]);
  mock.setOffline(true);
  fx.jump(120000);
  assert.deepEqual((await gj.getLocation("loc_a")).map((i) => i.item_id), ["ovr_later"], "one item ending hides only that item, even before a refresh");
  mock.setOffline(false);
  mock.clearTraffic();
  await gj.getLocation("loc_a", { axis_a: NaN, axis_b: Infinity, axis_c: 2 });
  assert.deepEqual(mock.traffic().filter((t) => t.op === "config")[0].request.identity.context, { axis_c: 2 });
  fx.jump(3 * 3600 * 1000);   /* past the session timeout, with no visibility event */
  gj.markOverlayShown("loc_a", "ovr_later");
  assert.deepEqual((await gj.getLocation("loc_a")).map((i) => i.item_id), [], "the impression counts in the new session, so the session cap holds");
});

test("config values: images at any depth of a structured value get their URL", async () => {
  const { gj, mock } = await setup({ grant: "p_one", init: { assetBaseUrl: "https://cdn.example.test/a" } });
  const img = (id) => ({ asset_id: id, path: "app_a/" + id, width: 1, height: 1 });
  mock.setValue("cfg_a", { rate: 2, banner: img("ast_a"), steps: [{ n: 1, pic: img("ast_b") }] }, { shaped: true });
  const own = { asset_id: "x", path: "a/b", url: "https://other.example.test/x.png" };
  mock.setValue("cfg_plain", { thing: own });   // a json config without declared parameters: the game's own data, never rewritten
  const changes = [];
  gj.onConfigChange(null, (c) => changes.push(...c));
  await gj.config.refresh();
  assert.equal(gj.config.get("cfg_plain", {}).thing.url, "https://other.example.test/x.png", "an unshaped value keeps its own url");
  assert.equal(changes.find((c) => c.key === "cfg_a")?.current.banner.url, "https://cdn.example.test/a/app_a/ast_a", "change notifications carry the url too");
  const v = gj.config.get("cfg_a", {});
  assert.equal(v.banner.url, "https://cdn.example.test/a/app_a/ast_a");
  assert.equal(v.steps[0].pic.url, "https://cdn.example.test/a/app_a/ast_b");
  assert.equal(v.rate, 2);
  assert.equal(gj.config.get("cfg_a", {}).banner.url, "https://cdn.example.test/a/app_a/ast_a", "a fresh copy each time");
});

test("identify calls the account link hook; reset rotates identity", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  const links = [];
  gj.onAccountLink((i) => links.push(i));
  const anon = gj.getAnonymousId();
  gj.identify("acct_1", { u_band: "b1" });
  await fx.advance(2000);
  assert.deepEqual(links, [{ playerId: "acct_1", previousPlayerId: null, anonymousId: anon, anonymousIdConsented: true }]);
  assert.equal(keys(mock, "$identify")[0].player_id, "acct_1");
  assert.equal(keys(mock, "$user_properties_set")[0].properties.u_band, "b1");
  const cfg = mock.traffic().filter((t) => t.op === "config").slice(-1)[0];
  assert.equal(cfg.request.identity.player_id, "acct_1");
  assert.equal(cfg.request.identity.user_properties.u_band, "b1");
  gj.reset();
  await fx.advance(2000);
  assert.equal(gj.getPlayerId(), null);
  assert.notEqual(gj.getAnonymousId(), anon);
});

test("events tracked before init are kept and sent after init", async () => {
  const fx = fakeHost();
  const mock = mockTransport({ target: null });
  const gj = createDanboru(fx.host);
  gj.track("e_alpha", { n: 1 });
  assert.equal(gj.config.get("x1", 1), 1);
  gj.init({ apiKey: "k", environment: "production", transport: mock, consent: { purposes: PURPOSES, defaultPurpose: "p_one" } });
  gj.consent.grant("p_one");
  await fx.advance(6000);
  assert.equal(keys(mock, "e_alpha").length, 1);
});

test("init validates its options", () => {
  const gj = createDanboru({ window: null, storage: null });
  assert.throws(() => gj.init({}), /apiKey/);
  assert.throws(() => gj.init({ apiKey: "k", environment: "dev", endpoint: "x" }), /environment/);
  assert.throws(() => gj.init({ apiKey: "k", environment: "staging" }), /endpoint/);
  assert.throws(() => createDanboru({ window: null, storage: null }).init({ apiKey: "k" }), /endpoint/);   /* environment alone is optional */
});

test("environment is an optional assertion: development is accepted, and omitting it works", async () => {
  const mk = (extra) => { const gj = createDanboru({ window: null, storage: null }); return gj.init(Object.assign({ apiKey: "k_env", transport: mockTransport({ target: null }), consent: { purposes: PURPOSES, defaultPurpose: "p_one" } }, extra)).then(() => gj); };
  assert.ok(await mk({ environment: "development" }));
  assert.ok(await mk({}));
});

test("a 409 environment_mismatch is reported once, names both environments and is exposed through onError", async () => {
  const errors = [];
  const t = { kind: "stub", request: async () => ({ status: 409, body: { code: "PT409", message: "environment_mismatch", details: JSON.stringify({ expected: "development", actual: "production" }) } }) };
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: "k_env", environment: "production", transport: t, onError: (e) => errors.push(e), consent: { purposes: PURPOSES, defaultPurpose: "p_one" } });
  gj.track("e1"); await gj.flush();
  const m = errors.filter((e) => e.code === "environment_mismatch");
  assert.equal(m.length, 1);
  assert.match(m[0].message, /development/); assert.match(m[0].message, /production/);
});

test("the environment named by the server is exposed read-only", async () => {
  const t = { kind: "stub", request: async () => ({ status: 200, body: { environment: "staging", values: [], version: 1 } }) };
  const gj = createDanboru({ window: null, storage: null });
  assert.equal(gj.getEnvironment(), undefined);
  await gj.init({ apiKey: "k_env", transport: t, consent: { purposes: PURPOSES, defaultPurpose: "p_one" } });
  assert.equal(gj.getEnvironment(), "staging");
});

test("works with no window and no storage (memory only)", async () => {
  const mock = mockTransport({ target: null });
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: "k", environment: "staging", transport: mock, consent: { purposes: PURPOSES, defaultPurpose: "p_one" } });
  gj.consent.grant("p_one");
  await gj.flush();
  assert.equal(gj.consent.storagePersistent(), false);
  assert.ok(keys(mock, "$session_start").length === 1);
  gj.destroy();
});

test("mock transport dispatches danboru:traffic on its target", async () => {
  const target = new EventTarget();
  const seen = [];
  target.addEventListener("danboru:traffic", (e) => seen.push(e.detail.op));
  const mock = mockTransport({ target });
  await mock.request("events", { body: { events: [{ event_id: "a" }] } });
  assert.deepEqual(seen, ["events"]);
});

test("fetchTransport builds requests with key, environment and ETag", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => { calls.push({ url, init }); return { status: 304, headers: { get: () => '"v1"' }, json: async () => ({}) }; };
  const t = fetchTransport({ endpoint: "https://api.example.test/", apiKey: "k1", clientInfo: "danboru-web/0.4.0", fetch: fakeFetch });
  const r = await t.request("config", { environment: "staging", etag: '"v1"', body: { identity: {} } });
  assert.equal(r.status, 304); assert.equal(r.etag, '"v1"');
  assert.equal(calls[0].url, "https://api.example.test/v1/config/resolve");
  assert.equal(calls[0].init.headers["X-GJ-Api-Key"], "k1");
  assert.equal(calls[0].init.headers["X-GJ-Environment"], "staging");
  assert.equal(calls[0].init.headers["X-Client-Info"], "danboru-web/0.4.0");
  assert.equal(calls[0].init.headers["If-None-Match"], '"v1"');
  const t2 = fetchTransport({ endpoint: "https://x.test", fetch: fakeFetch, routes: { placement: (p) => ({ method: "POST", path: "/rest/v1/rpc/get_placement", body: { p_placement_key: p.placementKey } }) } });
  await t2.request("placement", { placementKey: "pl_a" });
  assert.equal(calls[1].url, "https://x.test/rest/v1/rpc/get_placement");
  assert.deepEqual(JSON.parse(calls[1].init.body), { p_placement_key: "pl_a" });
});

test("getShop: null until published, image urls added, product fields kept, etag reuse, offline answer, copies, bad keys", async () => {
  const { gj, mock } = await setup({ grant: "p_one", init: { endpoint: "https://api.example.test" } });
  assert.equal(await gj.getShop("shop_a"), null, "nothing published");
  const offer = { offer_id: "off_aaaa", layout: "lay_a", fields: { pic: { asset_id: "ast_1", path: "app_x/one two.png", width: 10, height: 10 }, pick: { sku: "sku_one", product_type: "consumable", purchase: "one_time", price: { amount_minor: 499, currency: "USD" } } } };
  const SHOP = { shop_key: "shop_a", shop_version: 1, etag: "e1", placements: { spot_a: { offers: [offer] }, spot_b: { offers: [] } } };
  mock.setShop("shop_a", SHOP);
  mock.clearTraffic();
  const s1 = await gj.getShop("shop_a");
  assert.equal(s1.shop_version, 1);
  assert.deepEqual(s1.placements.spot_b, { offers: [] }, "a placement without offers is there, empty");
  const f = s1.placements.spot_a.offers[0].fields;
  assert.equal(f.pic.url, "https://api.example.test/storage/v1/object/public/overlay-assets/app_x/one%20two.png", "the image url is built from the endpoint");
  assert.deepEqual(f.pick, offer.fields.pick, "a product field arrives as it was sent, price included");
  const req = mock.traffic().filter((t) => t.op === "shop")[0];
  assert.ok(req.request.identity.anonymous_id && req.request.identity.app_version === "1.0.0", "the player's identity is sent (events that follow Live Ops reach players)");
  f.pick.sku = "changed";
  mock.clearTraffic();
  assert.equal((await gj.getShop("shop_a")).placements.spot_a.offers[0].fields.pick.sku, "sku_one", "callers get copies; an unchanged shop is answered 304 and reused");
  assert.equal(mock.traffic().filter((t) => t.op === "shop")[0].status, 304);
  mock.setShop("shop_a", Object.assign({}, SHOP, { shop_version: 2, etag: "e2" }));
  assert.equal((await gj.getShop("shop_a")).shop_version, 2, "a newer version replaces the cached one");
  mock.setOffline(true);
  assert.equal((await gj.getShop("shop_a")).shop_version, 2, "offline: the last answer");
  assert.equal(await gj.getShop("shop_b"), null, "offline, never fetched: null");
  mock.setOffline(false);
  mock.setShop("shop_a", null);
  assert.equal(await gj.getShop("shop_a"), null, "unpublished (or not in this build) again: null");
  mock.clearTraffic();
  for (const bad of ["bad key!", "Shop_a", "1shop"]) assert.equal(await gj.getShop(bad), null, "a key that cannot be a config key: " + bad);
  assert.equal(mock.traffic().filter((t) => t.op === "shop").length, 0, "refused locally, no request");
  assert.equal(await createDanboru(fakeHost().host).getShop("shop_a"), null, "before init: null");
});

test("offer events: placement, offer and the product's SKU when it is certain; nothing without a placement or an offer", async () => {
  const { gj, mock } = await setup({ grant: "p_one" });
  const p = (sku) => ({ sku, purchase: "one_time" });
  const one = { offer_id: "off_one1", layout: "l", fields: { any: p("sku_a"), t: "x" } }, inList = { offer_id: "off_two2", layout: "l", fields: { rows: [{ q: p("sku_b") }, { q: p("sku_b") }] } };
  const two = { offer_id: "off_three", layout: "l", fields: { a: p("sku_a"), b: p("sku_b") } }, none = { offer_id: "off_four", layout: "l", fields: {} };
  gj.markOfferShown("spot_a", one); gj.trackOfferClick("spot_a", inList); gj.trackOfferDismiss("spot_a", two); gj.trackOfferClick("spot_a", two, "sku_b"); gj.markOfferShown("spot_a", none);
  assert.equal(gj.markOfferShown("", one), null); assert.equal(gj.trackOfferClick("spot_a", null), null); assert.equal(gj.trackOfferDismiss("spot_a", {}), null);
  await gj.flush();
  assert.deepEqual(mock.received().filter((e) => e.event_key.startsWith("$offer_")).map((e) => [e.event_key, Object.fromEntries(Object.entries(e.properties).filter(([k]) => k[0] !== "$"))]), [
    ["$offer_impression", { placement_key: "spot_a", offer_id: "off_one1", sku: "sku_a" }], ["$offer_click", { placement_key: "spot_a", offer_id: "off_two2", sku: "sku_b" }],
    ["$offer_dismiss", { placement_key: "spot_a", offer_id: "off_three" }], ["$offer_click", { placement_key: "spot_a", offer_id: "off_three", sku: "sku_b" }], ["$offer_impression", { placement_key: "spot_a", offer_id: "off_four" }]]);
  assert.equal(createDanboru(fakeHost().host).markOfferShown("spot_a", one), null, "before init: null");
});

test("getShop through postgrestRoutes: a POST to resolve_shop with the player's identity in the body, never in the URL", async () => {
  const { postgrestRoutes } = await import("../src/transports.js");
  const r = postgrestRoutes({ appKey: "app_a" }).shop({ shopKey: "shop.main", body: { identity: { anonymous_id: "x", player_id: "p", platform: "web", app_version: "1.2.0", locale: "en", user_properties: { a: 1 } } } });
  assert.equal(r.method, "POST");
  assert.equal(r.path, "/rest/v1/rpc/resolve_shop");
  assert.deepEqual(r.body, { p_app_key: "app_a", p_shop_key: "shop.main", p_identity: { anonymous_id: "x", player_id: "p", platform: "web", app_version: "1.2.0", locale: "en" } }, "the same identity fields as config delivery");
});

test("getShop keeps its answers per player: after reset() a new player asks again", async () => {
  const { gj, mock } = await setup({ grant: "p_one" });
  mock.setShop("shop_a", { shop_key: "shop_a", shop_version: 1, etag: "e1", placements: {} });
  await gj.getShop("shop_a");
  const first = mock.traffic().filter((t) => t.op === "shop").at(-1).request.identity.anonymous_id;
  gj.reset();
  mock.setOffline(true);
  assert.equal(await gj.getShop("shop_a"), null, "the previous player's answer is not given to the next one");
  mock.setOffline(false);
  await gj.getShop("shop_a");
  assert.notEqual(mock.traffic().filter((t) => t.op === "shop").at(-1).request.identity.anonymous_id, first);
});

test("reportStoreProducts: checks the store and the id lists, sends the anonymous id with them", async () => {
  const gj = createDanboru({ window: null, storage: null, uuid: () => "anon-12345678" });
  const mock = mockTransport();
  await gj.init({ apiKey: "app_demo", environment: "staging", transport: mock, store: "app_store" });
  assert.equal((await gj.reportStoreProducts("nowhere", ["a"])).ok, false);
  assert.equal((await gj.reportStoreProducts("app_store", Array.from({ length: 501 }, (_, i) => "x" + i))).ok, false);
  const r = await gj.reportStoreProducts("app_store", ["pack_a", 3, ""], ["pack_b"]);
  assert.equal(r.ok, true); assert.equal(r.recorded, 2);
  const sent = mock.traffic().filter((t) => t.op === "store_report").at(-1).request;
  assert.deepEqual([sent.store, sent.found, sent.missing, sent.anonymous_id], ["app_store", ["pack_a"], ["pack_b"], "anon-12345678"]);
  gj.destroy();
});

test("the send time travels with each batch, so the server can correct the device clock", async () => {
  const { postgrestRoutes } = await import("../src/transports.js");
  const r = postgrestRoutes({ appKey: "app_a" }).events({ body: { sdk: { name: "danboru-web" }, sent_at: "2026-01-02T03:04:05.000Z", events: [] } });
  assert.equal(r.body.p_batch.sent_at, "2026-01-02T03:04:05.000Z");
});
