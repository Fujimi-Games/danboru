// Integration against the local Metaru backend (supabase start). Skipped when it is not running.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { createClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";

const URL = process.env.GJ_URL ?? "http://127.0.0.1:56321";
const ANON = process.env.GJ_ANON ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE = process.env.GJ_SERVICE ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const up = await fetch(URL + "/auth/v1/health", { headers: { apikey: ANON }, signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);

const rpc = async (key, fn, args) => (await fetch(URL + "/rest/v1/rpc/" + fn, { method: "POST", headers: { "Content-Type": "application/json", apikey: key, Authorization: "Bearer " + key }, body: JSON.stringify(args) })).json();
const call = async (client, name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
async function connect(env, secret) {
  const server = createServer({ env, apiUrl: URL, apiKey: ANON, secret, log: () => {} });
  const [a, b] = InMemoryTransport.createLinkedPair(); const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]); return client;
}

test("against the real backend: app_environment, publish into development, mismatch refused", { skip: !up && "local backend not running" }, async () => {
  const studio = await rpc(SERVICE, "create_studio", { p_display_name: "MCP Test Studio" });
  const org = studio[0].org_id;
  const games = Object.fromEntries((await rpc(SERVICE, "create_game", { p_org_id: org, p_display_name: "MCP Test Game" })).map((g) => [g.environment, g]));
  const manifest = { app: { display_name: "MCP Test Game", description: "Fixture" }, profile: { schema: [{ key: "p1", display_name: "Progress one", data_type: "integer", constraints: { min: 0 } }] } };

  const dev = await connect("development", games.development.app_secret);
  const e = await call(dev, "app_environment", { app_key: games.development.app_key });
  assert.equal(e.data.environment, "development"); assert.equal(e.data.matches_server, true);

  const pub = await call(dev, "manifest_publish", { app_key: games.development.app_key, manifest });
  assert.equal(pub.ok, true, JSON.stringify(pub)); assert.equal(pub.data.manifest_version, 1); assert.equal(pub.data.changed, true);
  const again = await call(dev, "manifest_publish", { app_key: games.development.app_key, manifest });
  assert.equal(again.data.changed, false, "publishing the same manifest again changes nothing");

  const wrong = await call(dev, "manifest_publish", { app_key: games.staging.app_key, manifest });
  assert.equal(wrong.error.code, "environment_mismatch");
  const wrongSecret = await connect("development", games.staging.app_secret);
  const bad = await call(wrongSecret, "manifest_publish", { app_key: games.development.app_key, manifest });
  assert.equal(bad.ok, false); assert.ok(!JSON.stringify(bad).includes(games.staging.app_secret));

  // project, promotion and change tools with a real API key: staging applies, production waits for a person
  const owner = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  await owner.auth.signUp({ email: `mcp-${Date.now()}@example.com`, password: "Test-password-123" });
  const org2 = (await owner.rpc("create_organization", { p_display_name: "Mcp Org", p_slug: "mcp-" + Date.now() })).data.org_id;
  const roles2 = Object.fromEntries((await owner.rpc("org_roles", { p_org: org2 })).data.map((r) => [r.template_key, r.role_id]));
  const sa = (await owner.rpc("create_service_account", { p_org: org2, p_name: "mcp", p_role: roles2.admin })).data;
  const token = (await owner.rpc("create_api_key", { p_org: org2, p_service_account: sa, p_name: "mcp", p_scopes: ["liveops.event.publish"], p_environments: ["development", "staging", "production"] })).data.secret;
  const poolOf = Object.fromEntries(execFileSync("psql", [process.env.GJ_DB ?? "postgresql://postgres:postgres@127.0.0.1:56322/postgres", "-At", "-c", `select environment || ':' || pool_key from player_pools where org_id = '${org2}'`], { encoding: "utf8" }).trim().split("\n").map((l) => l.split(":")));
  const cell = { id: "c", order: 0, slot_type: "banner", content: { resolved: { title: { en: "t" } } }, rules: {} };
  await rpc(SERVICE, "publish_placement", { p_pool_key: poolOf.development, p_placement_key: "pl_mcp", p_environment: "development", p_published_by: "t",
    p_payload: { default_variant_id: "d", variants: [{ variant_id: "d", layout: { mode: "flow", sections: [{ id: "s", cells: [cell] }] } }] } });
  const withToken = async (env) => { const server = createServer({ env, apiUrl: URL, apiKey: ANON, token, log: () => {} }); const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: "t", version: "0" }); await Promise.all([server.connect(a), c.connect(b)]); return c; };
  const stg = await withToken("staging"), prd = await withToken("production");
  assert.equal((await call(stg, "project_overview", {})).data.environment.placements.length, 0);
  const toStaging = await call(stg, "promotion_create", { placement_key: "pl_mcp" });
  assert.equal(toStaging.data.applied, true, JSON.stringify(toStaging));
  assert.equal((await call(stg, "project_overview", {})).data.environment.placements[0].promoted_from.environment, "development");
  const toProd = await call(prd, "promotion_create", { placement_key: "pl_mcp" });
  assert.equal(toProd.data.applied, false); assert.match(toProd.data.pending_change, /^chg_/);
  assert.equal((await call(prd, "project_overview", {})).data.environment.placements.length, 0, "nothing was written to production");
  assert.equal((await call(prd, "change_list", {})).data.changes[0].status, "pending");
  assert.ok(!JSON.stringify(toProd).includes(token));
  const noToken = await connect("staging", "");
  assert.equal((await call(noToken, "project_overview", {})).error.code, "no_token");

  const prod = await connect("production", games.production.app_secret);
  const blocked = await call(prod, "manifest_publish", { app_key: games.production.app_key, manifest });
  assert.equal(blocked.error.code, "approval_required");
  assert.equal((await rpc(SERVICE, "environment_summary", { p_pool_key: games.production.pool_key })).apps[0].manifest_version, 0, "production was not written");
});
