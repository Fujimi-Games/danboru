// Discord links in the game's manifest: the manifest checker and the publishing step. The server side (the
// discord-studio function, action manifest) is tested with the server. Discord ids are made up (FIXTURE).
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateManifest, DISCORD_POST_KINDS } from "../src/danboru.js";
import { publishManifest } from "../src/publish.js";

const LINK = { server_id: "100000000000000001", channel_id: "100000000000000002", tag_id: "100000000000000003", posts: ["funded", "shipped"] };
const M = { discord: { links: [LINK] } };

test("the manifest checker accepts Discord links and refuses what the server would refuse", () => {
  assert.equal(validateManifest(M).ok, true, JSON.stringify(validateManifest(M).problems));
  assert.equal(validateManifest({ discord: { links: [] } }).ok, true, "an empty list removes every manifest link");
  assert.equal(validateManifest({ discord: { links: [{ server_id: LINK.server_id, channel_id: LINK.channel_id }] } }).ok, true, "tag and posts are optional");
  const bad = (m) => validateManifest(m).problems.join(" | ");
  assert.match(bad({ discord: [] }), /discord must be an object/);
  assert.match(bad({ discord: {} }), /discord.links must be a list/);
  assert.match(bad({ discord: { links: [], servers: [] } }), /'servers' is not a field/);
  assert.match(bad({ discord: { links: [{ ...LINK, server_id: 12345678 }] } }), /server_id is a Discord id as a string of digits/);
  assert.match(bad({ discord: { links: [{ ...LINK, channel_id: "#features" }] } }), /channel_id is a Discord id/);
  assert.match(bad({ discord: { links: [{ ...LINK, tag_id: "x" }] } }), /tag_id is a Discord id/);
  assert.match(bad({ discord: { links: [{ ...LINK, posts: ["nonsense"] }] } }), /'nonsense' is not a milestone kind/);
  assert.equal(validateManifest({ discord: { links: [{ ...LINK, posts: [] }] } }).ok, true, "posts: [] posts only the thread openings");
  assert.match(bad({ discord: { links: [{ ...LINK, posts: "funded" }] } }), /posts is a list/);
  assert.match(bad({ discord: { links: [LINK, { ...LINK, posts: ["funded"] }] } }), /listed twice/);
  assert.match(bad({ discord: { links: [{ ...LINK, guild: "x" }] } }), /'guild' is not a link field/);
  assert.match(bad({ discord: { links: Array.from({ length: 21 }, (_, i) => ({ ...LINK, channel_id: String(200000000000000000n + BigInt(i)) })) } }), /up to 20/);
  assert.ok(!validateManifest(M).warnings.some((w) => /unknown manifest section/.test(w)), "discord is a known section");
  assert.deepEqual([...DISCORD_POST_KINDS].sort(), ["build", "cancelled", "extended", "first_pledge", "funded", "lapsed", "progress", "reached", "shipped"]);
});

const fakeServer = (environment, discordAnswer) => {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (url.endsWith("app_environment")) return { status: 200, json: async () => ({ environment }) };
    if (url.endsWith("/functions/v1/discord-studio")) return { status: discordAnswer.status ?? 200, json: async () => discordAnswer.body };
    return { status: 200, json: async () => ({}) };
  };
  return { calls, fetch };
};
const pub = (manifest, fetch) => publishManifest({ manifest, apiUrl: "http://x", apiKey: "pub", appKey: "app_x", secret: "s3cret", fetch,
  readImage: async () => new Uint8Array(1), sha256: async () => "0", checkOnline: false });

test("publish sends the links to the server with the app secret (production), and reports links that need something", async () => {
  const s = fakeServer("production", { body: { applied: true, environment: "production", results: [
    { server_id: LINK.server_id, channel_id: LINK.channel_id, tag_id: LINK.tag_id, status: "linked", link_id: "dgl_x" },
    { server_id: "100000000000000009", channel_id: "100000000000000008", tag_id: null, status: "needs_bot", detail: "add the bot to this server first: https://shing.example.test/creator/discord" },
  ] } });
  const r = await pub({ discord: { links: [LINK, { server_id: "100000000000000009", channel_id: "100000000000000008", tag_id: null }] } }, s.fetch);
  assert.equal(r.ok, true, JSON.stringify(r));
  const call = s.calls.find((c) => c.url.endsWith("/functions/v1/discord-studio"));
  assert.deepEqual(call.body, { action: "manifest", app_key: "app_x", secret: "s3cret",
    links: [LINK, { server_id: "100000000000000009", channel_id: "100000000000000008" }] });
  assert.equal(r.steps.find((x) => x.step === "discord").status, 200);
  assert.ok(r.warnings.some((w) => /needs_bot/.test(w) && /creator\/discord/.test(w)), JSON.stringify(r.warnings));
  assert.ok(!r.skipped.includes("discord"));
});

test("a non-production key does not apply Discord links; a manifest without the section changes nothing", async () => {
  const dev = fakeServer("development", { body: {} });
  const r = await pub(M, dev.fetch);
  assert.equal(r.ok, true);
  assert.equal(r.steps.find((x) => x.step === "discord").status, "skipped");
  assert.ok(!dev.calls.some((c) => c.url.endsWith("/functions/v1/discord-studio")));
  const none = fakeServer("production", { body: {} });
  await pub({ moderation: { restrictions: [] } }, none.fetch);
  assert.ok(!none.calls.some((c) => c.url.endsWith("/functions/v1/discord-studio")), "no section, no call");
});

test("a refusal from the server fails the publish with its reason", async () => {
  const s = fakeServer("production", { status: 400, body: { error: "unknown post kinds: x" } });
  const r = await pub(M, s.fetch);
  assert.equal(r.ok, false);
  assert.match(r.error, /Discord links: unknown post kinds/);
});

test("the dry run counts the links", async () => {
  const r = await publishManifest({ manifest: M, dryRun: true, readImage: async () => new Uint8Array(1), sha256: async () => "0", checkOnline: false });
  assert.equal(r.steps[0].detail.discord_links, 1);
});
