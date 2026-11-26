// Player moderation in the web SDK: manifest checks for declared restriction types, the publishing step, the routes
// and the player's token, and status / acknowledge / report / appeal through the mock. The server side is tested in backend/tests/player_moderation.mjs.
// FIXTURE vocabulary only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDanboru, mockTransport, fetchTransport, postgrestRoutes, validateManifest } from "../src/danboru.js";
import { publishManifest } from "../src/publish.js";
import { fakeHost } from "../testlib/helpers.js";

const MOD = { moderation: { restrictions: [{ key: "mute_x", display_name: "Mute X", description: "Fixture type" }, { key: "queue.y", display_name: "Queue Y" }] } };

test("the manifest checker accepts restriction types and refuses what the server would refuse", () => {
  assert.equal(validateManifest(MOD).ok, true, JSON.stringify(validateManifest(MOD).problems));
  const bad = (m) => validateManifest(m).problems.join(" | ");
  assert.match(bad({ moderation: [] }), /moderation must be an object/);
  assert.match(bad({ moderation: { restrictions: [{ key: "Bad Key", display_name: "x" }] } }), /key is lowercase/);
  assert.match(bad({ moderation: { restrictions: [{ key: "a", display_name: "" }] } }), /display_name is 1 to 80/);
  assert.match(bad({ moderation: { restrictions: [{ key: "a", display_name: "A" }, { key: "a", display_name: "B" }] } }), /declared twice/);
  assert.match(bad({ moderation: { restrictions: [{ key: "a", display_name: "A", lasts: 3 }] } }), /not a restriction field/);
  assert.match(bad({ moderation: { bans: [] } }), /'bans' is not a field/);
  assert.ok(!validateManifest(MOD).warnings.some((w) => /unknown manifest section/.test(w)), "moderation is a known section");
});

test("publish sends the restriction types with the app secret, and an empty list retires them", async () => {
  const calls = [];
  const fake = async (url, init) => { const body = JSON.parse(init.body); calls.push([url.split("/rpc/")[1], body]);
    const out = url.endsWith("app_environment") ? { environment: "development" } : { created: 2, updated: 0, retired: 0 };
    return { status: 200, json: async () => out }; };
  const r = await publishManifest({ manifest: MOD, apiUrl: "http://x", apiKey: "pub", appKey: "app_x", secret: "s3cret", fetch: fake, readImage: async () => new Uint8Array(1), sha256: async () => "0" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const pub = calls.find((c) => c[0] === "publish_moderation_definitions");
  assert.deepEqual(pub[1].p_restrictions.map((x) => x.key), ["mute_x", "queue.y"]);
  assert.equal(pub[1].p_secret, "s3cret");
  calls.length = 0;
  const r2 = await publishManifest({ manifest: { moderation: { restrictions: [] } }, apiUrl: "http://x", apiKey: "pub", appKey: "app_x", secret: "s3cret", fetch: fake, readImage: async () => new Uint8Array(1), sha256: async () => "0" });
  assert.equal(r2.ok, true);
  assert.deepEqual(calls.find((c) => c[0] === "publish_moderation_definitions")[1].p_restrictions, []);
});

test("the moderation calls go to their functions with the player's token", async () => {
  const seen = [];
  const fake = async (url, init) => { seen.push([url.split("/rpc/")[1], init.headers.Authorization, JSON.parse(init.body)]); return { status: 200, headers: { get: () => null }, json: async () => ({}) }; };
  const t = fetchTransport({ endpoint: "http://x", fetch: fake, headers: { apikey: "pub", Authorization: "Bearer pub" }, accessToken: () => "player-token", routes: postgrestRoutes({ appKey: "app_x" }) });
  await t.request("moderation_status", {});
  await t.request("moderation_ack", { body: { action_id: "mac_1" } });
  await t.request("moderation_report", { body: { player_id: "p1", reason: "spam", note: null, context: { match: "m1" } } });
  await t.request("moderation_appeal", { body: { action_id: "mac_1", statement: "Not me" } });
  assert.deepEqual(seen.map((s) => s[0]), ["get_my_moderation", "acknowledge_moderation_warning", "report_player", "appeal_moderation"]);
  assert.ok(seen.every((s) => s[1] === "Bearer player-token"), "every moderation call carries the player's token");
  assert.deepEqual(seen[2][2], { p_app_key: "app_x", p_player: "p1", p_reason: "spam", p_note: null, p_context: { match: "m1" } });
});

test("status, acknowledge, report and appeal through the mock", async () => {
  const dan = createDanboru(fakeHost());
  const mock = mockTransport();
  await dan.init({ apiKey: "app_x", environment: "development", transport: mock });
  assert.deepEqual(await dan.moderation.status(), { restrictions: [], warnings: [] });
  const warn = { action_id: "mac_w", kind: "warning", type: null, scope: "game", starts_at: null, ends_at: null, type_label: null, reason_label: "Harassment", facts: "Fixture facts.", notice: { subject: "A warning", body: "Body" }, appeal: null };
  mock.setModeration({ restrictions: [], warnings: [warn] });
  assert.equal((await dan.moderation.status()).warnings[0].action_id, "mac_w");
  assert.equal((await dan.moderation.acknowledgeWarning("mac_w")).ok, true);
  assert.equal((await dan.moderation.status()).warnings.length, 0);
  assert.equal((await dan.moderation.acknowledgeWarning("mac_w")).ok, false, "a warning is acknowledged once");
  const rep = await dan.moderation.report("p2", "cheating", null, { match: "m9" });
  assert.equal(rep.ok, true); assert.match(rep.report_id, /^prp_/);
  assert.equal((await dan.moderation.report("", "spam")).ok, false, "a report needs a player id");
  assert.equal((await dan.moderation.report("p2", "spam", null, ["not", "an", "object"])).ok, false, "context is an object");
  const ap = await dan.moderation.appeal("mac_w", "It was not me.");
  assert.equal(ap.ok, true); assert.match(ap.appeal_id, /^apl_/);
  assert.equal((await dan.moderation.appeal("mac_w", "   ")).ok, false, "an appeal needs a statement");
});
