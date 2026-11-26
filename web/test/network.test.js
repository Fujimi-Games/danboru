// Danboru network in the web SDK: manifest checks, the publishing step, the player's token on requests, and
// achievements / rewards through the mock and the real local backend (skipped when it is not running). FIXTURE vocabulary only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { createDanboru, mockTransport, fetchTransport, postgrestRoutes, validateManifest } from "../src/danboru.js";
import { publishManifest } from "../src/publish.js";

const crc32 = (b) => { let c, crc = 0xffffffff; for (let n = 0; n < b.length; n++) { c = (crc ^ b[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const png = (w, h, shade) => { const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, shade); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]); };
const sha = async (b) => createHash("sha256").update(b).digest("hex");

const MANIFEST = {
  events: [{ key: "stage_clear", display_name: "Stage clear", properties: [{ key: "gems_found", data_type: "integer" }] }],
  avatars: [{ key: "av_pioneer", display_name: "Pioneer", image: "img/av.png", unlock: "achievement" }],
  achievements: [
    { key: "clear_two", display_name: "Two clears", description: "Clear two stages", image: "img/a.png", points: 10, check: "rule", avatar: "av_pioneer", rule: { event: "stage_clear", measure: "count", target: 2 } },
    { key: "server_win", display_name: "Server win", description: "Reported by the game server", image: "img/a.png", points: 25, check: "server", hidden: true }],
};

test("the manifest checker accepts achievements and avatars and refuses what the server would refuse", () => {
  const ok = validateManifest(MANIFEST);
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  const bad = (patch) => validateManifest({ ...MANIFEST, ...patch }).problems.join(" | ");
  assert.match(bad({ achievements: [{ ...MANIFEST.achievements[1], check: "client" }] }), /check is server/);
  assert.match(bad({ achievements: [{ ...MANIFEST.achievements[1], points: 1001 }] }), /points is a whole number/);
  assert.match(bad({ achievements: [{ ...MANIFEST.achievements[1], points: 600 }, { ...MANIFEST.achievements[1], key: "server_win2", points: 600 }] }), /at most 1000/);
  assert.match(bad({ achievements: [{ ...MANIFEST.achievements[0], rule: { event: "stage_clear", measure: "max", target: 2 } }] }), /measure is count or sum/);
  assert.match(bad({ achievements: [{ ...MANIFEST.achievements[0], rule: { event: "stage_clear", measure: "sum", target: 2 } }] }), /numeric property/);
  assert.match(bad({ achievements: [{ ...MANIFEST.achievements[1], rule: MANIFEST.achievements[0].rule }] }), /only a rule achievement/);
  assert.match(bad({ achievements: [{ ...MANIFEST.achievements[0], avatar: "nope" }] }), /not in avatars/);
  assert.match(bad({ avatars: [{ ...MANIFEST.avatars[0], image: "img/av.jpg" }] }), /square \.png or \.webp/);
  assert.match(bad({ avatars: [{ ...MANIFEST.avatars[0], unlock: "client" }] }), /unlock is achievement/);
  assert.ok(validateManifest({ ...MANIFEST, achievements: [{ ...MANIFEST.achievements[0], rule: { event: "unlisted", measure: "count", target: 1 } }] }).warnings.some((w) => /not in events/.test(w)));
});

test("the transport sends the signed-in player's token instead of the public key, and the public key when there is none", async () => {
  const seen = [];
  const fake = async (url, init) => { seen.push(init.headers.Authorization); return { status: 200, headers: { get: () => null }, json: async () => [] }; };
  let token = "player-token";
  const t = fetchTransport({ endpoint: "http://x", fetch: fake, headers: { apikey: "pub", Authorization: "Bearer pub" }, accessToken: () => token, routes: postgrestRoutes({ appKey: "app_x" }) });
  await t.request("achievements_list", {}); await t.request("config", { body: {} }); token = null; await t.request("achievements_list", {});
  assert.deepEqual(seen, ["Bearer player-token", "Bearer pub", "Bearer pub"], "config and other calls keep the public key");
});

test("events refused with an expired player token are sent again with the public key, and carry the login they happened under", async () => {
  const seen = [];
  const fake = async (url, init) => { seen.push([init.headers.Authorization, JSON.parse(init.body)]); return { status: init.headers.Authorization === "Bearer old" ? 401 : 200, headers: { get: () => null }, json: async () => ({ accepted: 1 }) }; };
  const t = fetchTransport({ endpoint: "http://x", fetch: fake, headers: { apikey: "pub", Authorization: "Bearer pub" }, accessToken: () => "old", routes: postgrestRoutes({ appKey: "app_x" }) });
  const r = await t.request("events", { body: { events: [{ event_id: "e_12345678", event_key: "stage_clear", ts: "2026-11-25T00:00:00Z", login_id: "11111111-1111-1111-1111-111111111111", properties: {} }] } });
  assert.equal(r.status, 200);
  assert.deepEqual(seen.map((x) => x[0]), ["Bearer old", "Bearer pub"]);
  assert.equal(seen[1][1].p_batch.events[0].login_id, "11111111-1111-1111-1111-111111111111");
});

test("setLogin stamps events with the login they happened under; reset clears it", async () => {
  const transport = mockTransport({ target: null });
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: "app_mock", transport, platform: "web", appVersion: "1.0.0", consent: { purposes: [{ purpose_id: "p_one", display_name: "One", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" } });
  gj.consent.grant("p_one");
  gj.track("before_login"); gj.setLogin("22222222-2222-2222-2222-222222222222"); gj.track("after_login"); gj.setLogin("not a uuid"); gj.reset(); gj.track("after_reset");
  await gj.flush();
  const byKey = Object.fromEntries(transport.received().map((e) => [e.event_key, e.login_id]));
  assert.equal(byKey.before_login, undefined); assert.equal(byKey.after_login, "22222222-2222-2222-2222-222222222222"); assert.equal(byKey.after_reset, undefined);
});

test("achievements and rewards through the mock: list, pending, claim once", async () => {
  const transport = mockTransport({ target: null });
  transport.setAchievements([{ key: "clear_two", display_name: "Two clears", description: "d", hidden: false, points: 10, check: "rule", image: null, target: 2, progress: 1, unlocked_at: null, verified: null, rarity_pct: null }]);
  transport.setRewards([{ grant_id: "rgr_1", feature_id: "f1", feature: "Fixture feature", earned_at: "2026-11-25T00:00:00Z", reward: { kind: "resource", key: "res_x", display_name: "X", quantity: 3, image: null } }]);
  const gj = createDanboru({ window: null, storage: null });
  await gj.init({ apiKey: "app_mock", transport, platform: "web", appVersion: "1.0.0" });
  assert.equal((await gj.achievements.list())[0].progress, 1);
  const pending = await gj.rewards.pending();
  assert.equal(pending.length, 1);
  assert.deepEqual(await gj.rewards.claim(pending[0].grant_id), { ok: true });
  assert.equal((await gj.rewards.claim(pending[0].grant_id)).ok, false, "a second claim is refused");
  assert.equal((await gj.rewards.pending()).length, 0);
  assert.equal(typeof gj.achievements.unlock, "undefined", "no client unlock call exists");
});

// ---------------------------------------------------------------- the real local backend
const URL_ = process.env.GJ_URL ?? "http://127.0.0.1:56321";
const ANON = process.env.GJ_ANON ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE = process.env.GJ_SERVICE ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const DB = process.env.GJ_DB ?? "postgresql://postgres:postgres@127.0.0.1:56322/postgres";
const up = await fetch(URL_ + "/auth/v1/health", { headers: { apikey: ANON }, signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
const post = async (path, body, token = ANON, key = ANON) => { const r = await fetch(URL_ + path, { method: "POST", headers: { "Content-Type": "application/json", apikey: key, Authorization: "Bearer " + token }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };

test("end to end: publish achievements, a signed-in player's events unlock a rule achievement through the SDK", { skip: !up && "local backend not running" }, async () => {
  const stamp = Date.now() + "-" + Math.floor(Math.random() * 1e6);
  const signUp = async (tag) => (await post("/auth/v1/signup", { email: `${tag}-${stamp}@example.com`, password: "Test-password-123" })).body;
  const owner = await signUp("net-owner");
  const org = (await post("/rest/v1/rpc/create_organization", { p_display_name: "Sdk Network Org", p_slug: "sdknet-" + stamp }, owner.access_token)).body.org_id;
  const k = Object.fromEntries((await post("/rest/v1/rpc/create_game", { p_org_id: org, p_display_name: "Sdk Network Game" }, SERVICE, SERVICE)).body.map((g) => [g.environment, g])).development;
  const files = { "img/a.png": png(64, 64, 11), "img/av.png": png(256, 256, 12) };
  const res = await publishManifest({ manifest: MANIFEST, apiUrl: URL_, apiKey: ANON, appKey: k.app_key, secret: k.app_secret, readImage: async (p) => new Uint8Array(files[p]), sha256: sha });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.steps.find((s) => s.step === "achievements").detail.achievements.created, 2);

  const player = await signUp("net-player");
  await post("/rest/v1/rpc/link_game", { p_app_key: k.app_key, p_source: "signup" }, player.access_token);
  const transport = fetchTransport({ endpoint: URL_, headers: { apikey: ANON, Authorization: "Bearer " + ANON }, accessToken: () => player.access_token, routes: postgrestRoutes({ appKey: k.app_key }) });
  const gj = createDanboru({ window: null, storage: null });
  const errors = [];
  await gj.init({ apiKey: k.app_key, transport, platform: "web", appVersion: "1.0.0", onError: (e) => errors.push(e),
    consent: { purposes: [{ purpose_id: "p_one", display_name: "Purpose one", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "p_one" } });
  gj.consent.grant("p_one");
  gj.setLogin(player.user.id);
  const before = await gj.achievements.list();
  assert.equal(before.find((a) => a.key === "server_win").display_name, null, "hidden until unlocked");
  gj.track("stage_clear", { gems_found: 1 }); gj.track("stage_clear", { gems_found: 2 });
  await gj.flush();
  const after = (await gj.achievements.list()).find((a) => a.key === "clear_two");
  assert.ok(after.unlocked_at, JSON.stringify(after) + JSON.stringify(errors));
  assert.equal(after.verified, false, "a rule unlock is not marked verified");
  const own = execFileSync("psql", [DB, "-At", "-c", `select source from network_avatars where user_id = '${player.user.id}' and avatar_key = 'av_pioneer'`], { encoding: "utf8" }).trim();
  assert.equal(own, "achievement", "the achievement's avatar is granted");
  assert.deepEqual(await gj.rewards.pending(), [], "no backer rewards");
});
