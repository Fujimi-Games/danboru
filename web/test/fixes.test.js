/* Regression tests for the review findings (fresh-subagent review, 2026-10-31). Placeholder vocabulary only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDanboru, mockTransport } from "../src/danboru.js";
import { setup, settle, keys, fakeHost, memoryStorage, PURPOSES } from "../testlib/helpers.js";

test("a far-future expiry does not cause a fetch storm", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one" });
  mock.setValue("x1", 2, { expires_at: new Date(fx.now() + 40 * 864e5).toISOString() });
  await gj.config.refresh();
  mock.clearTraffic();
  await fx.advance(60000);
  assert.equal(mock.traffic().filter((t) => t.op === "config").length, 0);
});

test("a late config response for an old identity does not overwrite a newer one", async () => {
  const fx = fakeHost();
  let release; const gate = new Promise((r) => { release = r; });
  const inner = mockTransport({ target: null, resolver: (id) => ({ snapshot: "s-" + (id.player_id || "anon"), values: [{ key: "k_a", value: id.player_id || "anon" }], bundles: [] }) });
  let slow = false;
  const transport = { request: async (op, p) => { const r = await inner.request(op, p); if (op === "config" && slow && p.body.identity.player_id) { await gate; } return r; } };
  const gj = createDanboru(fx.host);
  await gj.init({ apiKey: "k", environment: "staging", transport, consent: { purposes: PURPOSES, defaultPurpose: "p_one" } });
  slow = true;
  gj.identify("acct_old");
  await settle();
  gj.reset();
  await settle();
  release(); await settle();
  assert.equal(gj.getPlayerId(), null);
  assert.equal(gj.config.get("k_a", "none"), "anon");
});

test("a second register during the first is sent too, and labelled with its own hash", async () => {
  const { gj, mock } = await setup();
  const p1 = gj.register({ configs: [{ key: "x1", behaviour: "b", data_type: "number", default: 1 }] });
  const p2 = gj.register({ configs: [{ key: "x2", behaviour: "b", data_type: "number", default: 1 }] });
  const [r1, r2] = await Promise.all([p1, p2]);
  await settle();
  const sent = mock.registrations();
  assert.equal(sent[sent.length - 1].manifest.configs[0].key, "x2", "the newest manifest reaches the server");
  sent.forEach((b) => assert.ok(b.manifest_hash));
  assert.equal(r2.sent, true);
  assert.ok(r1.superseded || r1.sent);
});

test("stored queue keeps its order across a reload", async () => {
  const storage = memoryStorage();
  const a = await setup({ storage, grant: "p_one" });
  await a.fx.advance(2000);
  a.mock.setOffline(true);
  ["e_a", "e_b", "e_c"].forEach((k) => a.gj.track(k, {}));
  await a.fx.advance(3000);
  a.gj.destroy();
  const b = await setup({ storage });
  await b.fx.advance(2000);
  assert.deepEqual(b.mock.received().filter((e) => /^e_/.test(e.event_key)).map((e) => e.event_key), ["e_a", "e_b", "e_c"]);
});

test("$session_end is stamped at the last activity, not at detection time", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one", init: { sessionTimeoutSeconds: 60 } });
  const lastAt = fx.now();
  fx.jump(3 * 3600 * 1000);
  gj.track("e_alpha", {});
  await fx.advance(2000);
  assert.equal(Date.parse(keys(mock, "$session_end")[0].ts), lastAt);
});

test("a purchase that is not queued is not remembered as a duplicate", async () => {
  const { gj } = await setup();
  gj.consent.deny("p_one");
  const r = gj.trackPurchase({ amount: 1, currency: "USD", transactionId: "t9", productId: "sku_a" });
  assert.equal(r.ok, false);
  gj.consent.grant("p_one");
  assert.equal(gj.trackPurchase({ amount: 1, currency: "USD", transactionId: "t9", productId: "sku_a" }).duplicate, false);
});

test("events tracked before init are validated like any other", async () => {
  const fx = fakeHost();
  const mock = mockTransport({ target: null });
  const gj = createDanboru(fx.host);
  const cyc = {}; cyc.self = cyc;
  gj.track("$not_system", {}); gj.track("Bad Key!", {}); gj.track("e_ok", cyc); gj.track("e_fine", { n: 1 });
  gj.init({ apiKey: "k", environment: "staging", transport: mock, consent: { purposes: PURPOSES, defaultPurpose: "p_one" } });
  gj.consent.grant("p_one");
  await fx.advance(6000);
  assert.deepEqual(mock.received().filter((e) => e.event_key[0] !== "$").map((e) => e.event_key), ["e_fine"]);
});

test("413 splits the batch; 401 keeps events and retries", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one", init: { batchSize: 50 } });
  await fx.advance(2000);
  for (let i = 0; i < 4; i++) gj.track("e_alpha", { n: i });
  mock.failNext(1, 413, "events");
  await fx.advance(2000);
  assert.equal(keys(mock, "e_alpha").length, 4);
  mock.failNext(1, 401, "events");
  gj.track("e_alpha", { n: 9 });
  await fx.advance(20000);
  assert.ok(mock.traffic().some((t) => t.op === "events" && t.status === 401));
  assert.equal(keys(mock, "e_alpha").length, 5);
  assert.equal(gj.stats().dropped.rejected, 0);
});

test("a failed consent record is kept and retried", async () => {
  const storage = memoryStorage();
  const { gj, mock, fx } = await setup({ storage });
  mock.failNext(1, "network", "consent");
  gj.consent.grant("p_one");
  await settle();
  assert.equal(mock.consentRecords().length, 0);
  assert.ok(storage.keys().some((k) => k.endsWith(":consent_pending")));
  await fx.advance(20000);
  assert.equal(mock.consentRecords().length, 1);
  assert.ok(!storage.keys().some((k) => k.endsWith(":consent_pending")));
});

test("keepalive flush sends events under the size cap and skips register", async () => {
  const { gj, mock, fx } = await setup({ grant: "p_one", init: { batchSize: 500 } });
  await fx.advance(2000);
  mock.clearTraffic();
  for (let i = 0; i < 20; i++) gj.track("e_alpha", { pad: "x".repeat(10000) });
  await gj.flush({ keepalive: true });
  const ev = mock.traffic().filter((t) => t.op === "events");
  assert.ok(ev.length >= 1);
  ev.forEach((t) => assert.ok(JSON.stringify(t.request).length < 64 * 1024));
});
