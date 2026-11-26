/* Server context: everything a tool needs, fixed when the server starts.
 * The environment is set by the operator at start and is NEVER a tool argument, so a model cannot choose it.
 * The app secret is read from the environment only and is never returned in a result. */
import { fileURLToPath } from "node:url";
import { dirname, join, resolve, sep } from "node:path";
import { realpathSync } from "node:fs";
import { readSetting } from "@danboru/web-sdk/src/settings.js";

export const ENVIRONMENTS = ["development", "staging", "production"];

/** The server's settings from the environment: DANBORU_* first, then the older GJ_* names. */
export function settingsFromEnv(env) {
  return { apiUrl: readSetting(env, "apiUrl"), apiKey: readSetting(env, "apiKey"), secret: readSetting(env, "appSecret"), token: env.DANBORU_TOKEN };
}

export function makeContext(o = {}) {
  const env = o.env;
  if (!ENVIRONMENTS.includes(env)) throw new Error("--env is required: development, staging or production");
  const mode = o.mode || "full";
  if (mode !== "full" && mode !== "meta") throw new Error("--mode must be full or meta");
  const here = dirname(fileURLToPath(import.meta.url));
  return {
    env, mode,
    apiUrl: (o.apiUrl || "").replace(/\/+$/, ""),
    apiKey: o.apiKey || "",
    secret: o.secret || "",
    token: o.token || "",          /* an API key secret (gjk_...) of a service account; scopes and environments are set when the key is made */
    docsDir: o.docsDir || join(here, "..", "docs"),
    cwd: o.cwd || process.cwd(),
    fetch: o.fetch || globalThis.fetch,
    log: o.log || ((line) => process.stderr.write(JSON.stringify(line) + "\n")),
    audit: [],
  };
}

/** A path from a tool argument must stay inside the working directory. */
export function insideCwd(ctx, p) {
  const root = realpathSync(resolve(ctx.cwd)) + sep;
  let full = resolve(ctx.cwd, p);
  try { full = realpathSync(full); } catch (e) { /* missing file: the read reports it */ }   /* follows symlinks, so a link out of the directory is refused */
  if (!full.startsWith(root)) throw new Error("path must stay inside the working directory");
  return full;
}

/** Call a Postgres function of the Metaru API (PostgREST). The key is the public API key; the secret travels only in the body of the one call that needs it. */
export async function rpc(ctx, name, args) {
  if (!ctx.apiUrl) throw new Error("no API URL: start the server with --api-url or DANBORU_API_URL");
  const res = await ctx.fetch(ctx.apiUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ctx.apiKey, Authorization: "Bearer " + ctx.apiKey },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15000),
  });
  let body = null; try { body = await res.json(); } catch (e) { /* no body */ }
  return { status: res.status, body };
}

export function redact(ctx, text) {
  let t = String(text);
  if (ctx.secret) t = t.split(ctx.secret).join("****");
  if (ctx.token) t = t.split(ctx.token).join("****");
  return t;
}
