#!/usr/bin/env node
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../src/server.js";
import { settingsFromEnv } from "../src/context.js";

const HELP = `danboru-mcp: Danboru MCP server (stdio)

  danboru-mcp --env <development|staging|production> [--mode full|meta] [--api-url <url>]

The environment is fixed when the server starts; a tool call cannot change it. Start one server per environment.
  --api-url   or DANBORU_API_URL   the Metaru API
  DANBORU_API_KEY                  the public API key of that API
  DANBORU_TOKEN                    an API key (gjk_...) of a service account, for project_, promotion_ and change_ tools
  DANBORU_APP_SECRET               the app secret, only for manifest_publish; it is never returned in a result
  The older names GJ_API_URL, GJ_ENDPOINT, GJ_API_KEY and GJ_APP_SECRET are still read when the DANBORU_ name is not set.
  --mode meta                      three tools (search_tools, describe_tool, call_tool) instead of the full list
`;
let v;
try { v = parseArgs({ options: { env: { type: "string" }, mode: { type: "string" }, "api-url": { type: "string" }, help: { type: "boolean", short: "h" } } }).values; }
catch (e) { process.stderr.write(e.message + "\n\n" + HELP); process.exit(2); }
if (v.help) { process.stdout.write(HELP); process.exit(0); }
let server;
try {
  const st = settingsFromEnv(process.env);
  server = createServer({ env: v.env, mode: v.mode, apiUrl: v["api-url"] || st.apiUrl, apiKey: st.apiKey, secret: st.secret, token: st.token });
} catch (e) { process.stderr.write(e.message + "\n\n" + HELP); process.exit(2); }
await server.connect(new StdioServerTransport());
process.stderr.write(JSON.stringify({ started: "danboru-mcp", environment: v.env, mode: v.mode || "full" }) + "\n");
