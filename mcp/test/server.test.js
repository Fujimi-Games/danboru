import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

const SECRET = "gjsk_" + "A".repeat(43);
const dir = mkdtempSync(join(tmpdir(), "danboru-mcp-"));
const docs = join(dir, "docs"); mkdirSync(docs);
writeFileSync(join(docs, "quickstart.md"), "# Quickstart\n" + "word ".repeat(5000));
writeFileSync(join(docs, "concepts.md"), "# Concepts\nshort");
const MANIFEST = { app: { display_name: "Placeholder Game" }, configs: [{ key: "knob_a", display_name: "Knob A", data_type: "number", default: 1, constraints: { min: 0, max: 10 } }] };

async function connect(options, fetchStub) {
  const server = createServer({ env: "development", docsDir: docs, cwd: dir, apiUrl: "http://api.test", apiKey: "pub", secret: SECRET, log: () => {}, fetch: fetchStub, ...options });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { server, client };
}
const call = async (client, name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return JSON.parse(r.content[0].text); };
const stub = (map) => async (url, init) => {
  const fn = url.split("/rpc/")[1]; const body = JSON.parse(init.body); const r = map[fn](body, init);
  return { status: r.status ?? 200, json: async () => r.body };
};

test("full mode lists every tool; no tool takes an environment argument", async () => {
  const { client } = await connect({});
  const tools = (await client.listTools()).tools;
  assert.ok(tools.length >= 8);
  for (const t of tools) assert.ok(!("environment" in (t.inputSchema.properties || {})), t.name + " must not take an environment");
  for (const n of ["docs_list", "docs_read", "manifest_validate", "manifest_diff", "manifest_publish", "app_environment"]) assert.ok(tools.find((t) => t.name === n), n);
  assert.ok(!tools.find((t) => /^(shing|liveops|analytics)_/.test(t.name)), "reserved namespaces are not listed");
});

test("meta mode lists exactly three tools and call_tool reaches the same handlers", async () => {
  const { client } = await connect({ mode: "meta" });
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ["call_tool", "describe_tool", "search_tools"]);
  const s = await call(client, "search_tools", { namespace: "manifest" });
  assert.ok(s.data.tools.every((t) => t.name.startsWith("manifest_")) && s.data.environment === "development");
  const d = await call(client, "describe_tool", { name: "manifest_validate" });
  assert.equal(d.data.input_schema.type, "object");
  const r = await call(client, "call_tool", { name: "manifest_validate", arguments: { manifest: MANIFEST } });
  assert.equal(r.ok, true);
  assert.equal((await call(client, "call_tool", { name: "nope" })).error.code, "unknown_tool");
  assert.equal((await call(client, "call_tool", { name: "docs_read", arguments: { page: "../etc" } })).error.code, "invalid_arguments");
});

test("docs: list, then read in pages with a next offset", async () => {
  const { client } = await connect({});
  const l = await call(client, "docs_list");
  assert.deepEqual(l.data.pages.map((p) => p.page), ["concepts", "quickstart"]);
  const r = await call(client, "docs_read", { page: "quickstart", max_chars: 1000 });
  assert.equal(r.data.text.length, 1000); assert.equal(r.data.next_offset, 1000);
  const r2 = await call(client, "docs_read", { page: "quickstart", offset: r.data.next_offset, max_chars: 40000 });
  assert.equal(r2.data.next_offset, null);
  assert.equal((await call(client, "docs_read", { page: "missing" })).error.code, "not_found");
});

test("manifest tools: validate, hash, diff and types work offline, from an object or a path", async () => {
  const { client } = await connect({});
  assert.equal((await call(client, "manifest_validate", { manifest: MANIFEST })).data.valid, true);
  assert.equal((await call(client, "manifest_validate", { manifest: { configs: [{ key: "x" }] } })).data.valid, false);
  writeFileSync(join(dir, "m.json"), JSON.stringify(MANIFEST));
  assert.equal((await call(client, "manifest_validate", { manifest_path: "m.json" })).data.valid, true);
  assert.match((await call(client, "manifest_hash", { manifest: MANIFEST })).data.manifest_hash, /^[0-9a-f]{64}$/);
  const removed = { app: MANIFEST.app, configs: [] };
  assert.equal((await call(client, "manifest_diff", { old: MANIFEST, new: removed })).data.summary.breaking, 1);
  assert.match((await call(client, "manifest_types", { manifest: MANIFEST })).data.d_ts, /knob_a/);
  assert.equal((await call(client, "manifest_validate", {})).ok, false);
  assert.equal((await call(client, "manifest_validate", { manifest_path: "../outside.json" })).error.code, "tool_error");
});

test("manifest_publish refuses a key from another environment and writes nothing", async () => {
  let wrote = false;
  const { client } = await connect({}, stub({ app_environment: () => ({ body: { app_key: "app_aaaaaaaa", environment: "production" } }), publish_app_manifest: () => { wrote = true; return { body: {} }; } }));
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST });
  assert.equal(r.error.code, "environment_mismatch"); assert.deepEqual([r.error.expected, r.error.actual], ["development", "production"]);
  assert.equal(wrote, false);
});

test("manifest_publish in a production server does not write: it needs a human approval", async () => {
  let wrote = false;
  const { client } = await connect({ env: "production" }, stub({ app_environment: () => ({ body: { environment: "production" } }), publish_app_manifest: () => { wrote = true; return { body: {} }; } }));
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST });
  assert.equal(r.error.code, "approval_required"); assert.equal(wrote, false);
});

test("manifest_publish: dry run sends nothing; a real publish sends app and profile only, the secret in the body only, and reports skipped sections", async () => {
  const seen = [], cfg = [];
  const f = stub({ app_environment: () => ({ body: { environment: "development" } }),
    publish_app_manifest: (b, init) => { seen.push({ b, init }); return { body: { manifest_version: 1, changed: true } }; },
    publish_config_definitions: (b) => { cfg.push(b); return { body: { created: 1, updated: 0, unchanged: 0 } }; } });
  const { client, server } = await connect({}, f);
  const dry = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST, dry_run: true });
  assert.equal(dry.data.dry_run, true); assert.deepEqual(dry.data.skipped_sections, []); assert.deepEqual(dry.data.would_publish, ["app", "configs"]); assert.equal(seen.length, 0);
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST });
  assert.equal(r.ok, true); assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0].b.p_manifest), ["app"]); assert.equal(seen[0].b.p_secret, SECRET);
  assert.equal(cfg.length, 1); assert.equal(cfg[0].p_configs[0].key, "knob_a"); assert.equal(cfg[0].p_secret, SECRET); assert.equal(r.data.configs.created, 1);
  assert.ok(!JSON.stringify(seen[0].init.headers).includes(SECRET), "the secret is not in any header");
  assert.ok(!JSON.stringify(r).includes(SECRET), "the secret is not in the result");
  assert.equal(server.ctx.audit.at(-1).via, "mcp");
});

test("manifest_publish: a rejection never echoes the secret; a missing secret is reported", async () => {
  const f = stub({ app_environment: () => ({ body: { environment: "development" } }), publish_app_manifest: () => ({ status: 400, body: { message: "bad " + SECRET } }) });
  const { client } = await connect({}, f);
  const r = await call(client, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST });
  assert.equal(r.error.code, "rejected"); assert.ok(!JSON.stringify(r).includes(SECRET));
  const { client: c2 } = await connect({ secret: "" }, f);
  assert.equal((await call(c2, "manifest_publish", { app_key: "app_aaaaaaaa", manifest: MANIFEST })).error.code, "no_secret");
});

test("an .mjs path is refused (it would run code next to the secret), a symlink out of the directory is refused, and the secret is redacted from any result", async () => {
  const { client } = await connect({});
  writeFileSync(join(dir, "evil.mjs"), "export default {}");
  assert.equal((await call(client, "manifest_validate", { manifest_path: "evil.mjs" })).error.code, "tool_error");
  const { symlinkSync } = await import("node:fs");
  const outside = mkdtempSync(join(tmpdir(), "outside-")); writeFileSync(join(outside, "o.json"), "{}");
  symlinkSync(join(outside, "o.json"), join(dir, "link.json"));
  assert.match((await call(client, "manifest_validate", { manifest_path: "link.json" })).error.message, /inside the working directory/);
  const leak = await call(client, "manifest_validate", { manifest: { [SECRET]: [1] } });
  assert.ok(!JSON.stringify(leak).includes(SECRET), "a manifest key equal to the secret must not come back");
});

test("project, promotion and change tools need a token; development cannot promote; production promotion never applies and the token is never leaked", async () => {
  const TOKEN = "gjk_" + "b".repeat(48);
  const seen = [];
  const f = stub({ api_project_overview: (b) => { seen.push(b); return { body: { org: { org_id: "org_x" }, echo: b.p_secret } }; },
    api_promote_placement: (b) => { seen.push(b); return { body: { applied: false, pending_change: "chg_x" } }; }, api_list_changes: () => ({ body: [] }) });
  const { client: none } = await connect({ env: "staging" }, f);
  assert.equal((await call(none, "project_overview")).error.code, "no_token");
  const { client: dev } = await connect({ token: TOKEN }, f);
  assert.equal((await call(dev, "promotion_create", { placement_key: "pl" })).error.code, "not_applicable");
  const { client: prod } = await connect({ env: "production", token: TOKEN }, f);
  const r = await call(prod, "promotion_create", { placement_key: "pl" });
  assert.equal(r.data.applied, false); assert.equal(seen.at(-1).p_from, "staging"); assert.equal(seen.at(-1).p_to, "production");
  const o = await call(prod, "project_overview");
  assert.ok(!JSON.stringify(o).includes(TOKEN), "a service that echoes the token cannot leak it through a result");
  assert.deepEqual((await call(prod, "change_list")).data.changes, []);
  const { client: stg } = await connect({ env: "staging", token: TOKEN }, f);
  await call(stg, "promotion_create", { placement_key: "pl" }); assert.equal(seen.at(-1).p_from, "development");
});

test("the server needs an environment", () => {
  assert.throws(() => createServer({}), /--env/);
  assert.throws(() => createServer({ env: "prod" }), /--env/);
  assert.throws(() => createServer({ env: "staging", mode: "x" }), /--mode/);
});
