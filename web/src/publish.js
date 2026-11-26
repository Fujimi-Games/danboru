/* publishManifest: send a game's declarations to the Metaru API with the app key and secret.
 * Used by `danboru publish` and the MCP tool manifest_publish. It calls the backend as it exists:
 *   app details and profile  -> publish_app_manifest
 *   configs (knobs, $location, $layout, $shop) -> publish_config_definitions
 *   resources                -> image upload (edge function resource-images, only missing images), then publish_resources
 *   achievements, avatars    -> image upload (same path), then publish_network_definitions
 *   moderation.restrictions  -> publish_moderation_definitions
 * Other sections (events, properties, items, entitlements, placements, products, ...) are not published by this step; they are listed as skipped.
 * The secret travels only in request bodies and is never returned. The app key decides the environment; `expectEnv` only asserts it.
 *
 * o = { manifest, apiUrl, apiKey, appKey, secret, readImage(path) -> Promise<Uint8Array>, sha256(bytes) -> Promise<string hex>,
 *       expectEnv?, allowProduction? (default true), dryRun?, fetch? }
 * -> { ok, environment, steps: [{ step, status, detail }], skipped: [section], error? }
 */
import { validateManifest, normalizeManifest } from "./manifest.js";

const PUBLISHED = ["app", "profile", "configs", "resources", "achievements", "avatars", "moderation"];
const FIELDS = ["key", "display_name", "description", "stackable", "max_quantity"];   /* the image is sent as its SHA-256; _comment keys stay home */
const toBase64 = (b) => { if (typeof Buffer !== "undefined") return Buffer.from(b).toString("base64"); let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };

export async function publishManifest(o) {
  const f = o.fetch || globalThis.fetch, steps = [], api = String(o.apiUrl || "").replace(/\/+$/, "");
  const done = (ok, extra = {}) => ({ ok, environment: extra.environment ?? null, steps, skipped: extra.skipped ?? [], ...(extra.error ? { error: extra.error } : {}), ...(extra.problems ? { problems: extra.problems } : {}) });
  const hide = (s) => (o.secret ? String(s).split(o.secret).join("****") : String(s));
  const v = validateManifest(o.manifest);
  if (!v.ok) return done(false, { error: "the manifest has " + v.problems.length + " problem(s)", problems: v.problems });
  const m = normalizeManifest(o.manifest);
  const skipped = Object.keys(m).filter((k) => k.charAt(0) !== "_" && PUBLISHED.indexOf(k) < 0 && (Array.isArray(m[k]) ? m[k].length : m[k] && Object.keys(m[k]).length));
  const configs = Array.isArray(m.configs) ? m.configs : [], resources = Array.isArray(m.resources) ? m.resources : [];
  const achievements = Array.isArray(m.achievements) ? m.achievements : [], avatars = Array.isArray(m.avatars) ? m.avatars : [];
  const network = achievements.length > 0 || avatars.length > 0;
  const restrictions = m.moderation && Array.isArray(m.moderation.restrictions) ? m.moderation.restrictions : null;
  const head = { ...(m.app ? { app: m.app } : {}), ...(m.profile ? { profile: m.profile } : {}) };
  if (!head.app && !configs.length && !resources.length && !network && !restrictions) return done(false, { skipped, error: "nothing to publish: the manifest has no app, configs, resources, achievements, avatars or moderation restrictions" });

  // images first: a missing file stops everything before anything is sent
  const images = [];
  const sources = [...resources.map((x) => ["resource", x]), ...achievements.map((x) => ["achievement", x]), ...avatars.map((x) => ["avatar", x])];
  for (const [kind, r] of sources) {
    let bytes; try { bytes = await o.readImage(r.image); } catch (e) { return done(false, { skipped, error: kind + " " + r.key + ": cannot read image " + r.image + " (" + (e && e.code || e && e.message) + ")" }); }
    if (!bytes || !bytes.length || bytes.length > 1048576) return done(false, { skipped, error: kind + " " + r.key + ": image " + r.image + " is 1 byte to 1 MB" });
    images.push({ kind, key: r.key, path: r.image, bytes, sha256: await o.sha256(bytes) });
  }
  if (o.dryRun) {
    steps.push({ step: "plan", status: "dry_run", detail: { app: !!head.app, profile: !!head.profile, configs: configs.length, resources: resources.length, images: images.length,
      achievements: achievements.length, avatars: avatars.length, moderation_restrictions: restrictions ? restrictions.length : 0,
      config_keys: configs.map((c) => c.key), resource_images: Object.fromEntries(images.filter((i) => i.kind === "resource").map((i) => [i.key, { path: i.path, bytes: i.bytes.length, sha256: i.sha256 }])) } });
    return done(true, { skipped });
  }
  if (!api || !o.apiKey) return done(false, { skipped, error: "the API address and the public API key are required" });
  if (!o.appKey) return done(false, { skipped, error: "the app key is required" });
  if (!o.secret) return done(false, { skipped, error: "the app secret is required (GJ_APP_SECRET)" });

  const call = async (path, body) => {
    let res; try { res = await f(api + path, { method: "POST", headers: { "Content-Type": "application/json", apikey: o.apiKey, Authorization: "Bearer " + o.apiKey }, body: JSON.stringify(body) }); }
    catch (e) { return { status: 0, body: { message: "cannot reach " + api + " (" + (e && (e.cause && e.cause.code || e.message)) + ")" } }; }
    let b = null; try { b = await res.json(); } catch (e) { /* not JSON */ }
    return { status: res.status, body: b };
  };
  const msg = (r) => hide((r.body && (r.body.message || r.body.error)) || "HTTP " + r.status);
  const rpc = (name, args) => call("/rest/v1/rpc/" + name, args);

  const env = await rpc("app_environment", { p_app_key: o.appKey });
  if (env.status !== 200) return done(false, { skipped, error: "app_environment: " + msg(env) });
  if (!env.body) return done(false, { skipped, error: "no app has the key " + o.appKey });
  const environment = env.body.environment;
  if (o.expectEnv && o.expectEnv !== environment) return done(false, { environment, skipped, error: "the key belongs to " + environment + ", not " + o.expectEnv + "; nothing was published" });
  if (environment === "production" && o.allowProduction === false) return done(false, { environment, skipped, error: "production is not published from here" });

  if (head.app) {
    const r = await rpc("publish_app_manifest", { p_app_key: o.appKey, p_secret: o.secret, p_manifest: head });
    steps.push({ step: "app", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "app details: " + msg(r) });
  }
  if (configs.length) {
    const r = await rpc("publish_config_definitions", { p_app_key: o.appKey, p_secret: o.secret, p_configs: configs });
    steps.push({ step: "configs", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "configs: " + msg(r) });
  }
  if (images.length) {
    const fn = (body) => call("/functions/v1/resource-images", { app_key: o.appKey, secret: o.secret, ...body });
    const miss = await fn({ action: "missing", hashes: Array.from(new Set(images.map((i) => i.sha256))) });
    if (miss.status !== 200) return done(false, { environment, skipped, error: "images: " + msg(miss) });
    const missing = new Set(miss.body.missing || []), sent = new Set();
    for (const i of images) {
      if (!missing.has(i.sha256) || sent.has(i.sha256)) continue;
      const up = await fn({ action: "upload", sha256: i.sha256, data: toBase64(i.bytes) });
      if (up.status !== 200) return done(false, { environment, skipped, error: "image " + i.path + " (" + i.kind + " " + i.key + "): " + msg(up) });
      sent.add(i.sha256);
    }
    steps.push({ step: "images", status: 200, detail: { uploaded: sent.size, already_there: new Set(images.map((i) => i.sha256)).size - sent.size } });
  }
  const shaOf = (kind) => Object.fromEntries(images.filter((i) => i.kind === kind).map((i) => [i.key, i.sha256]));
  if (resources.length) {
    const byKey = shaOf("resource");
    const r = await rpc("publish_resources", { p_app_key: o.appKey, p_secret: o.secret, p_resources: resources.map((x) => { const y = {}; FIELDS.forEach((k) => { if (x[k] !== undefined) y[k] = x[k]; }); y.image = byKey[x.key]; return y; }) });
    steps.push({ step: "resources", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "resources: " + msg(r) });
  }
  if (network) {
    const ach = shaOf("achievement"), av = shaOf("avatar"), strip = (x) => { const y = {}; Object.keys(x).forEach((k) => { if (k.charAt(0) !== "_") y[k] = x[k]; }); return y; };
    const r = await rpc("publish_network_definitions", { p_app_key: o.appKey, p_secret: o.secret,
      p_achievements: achievements.map((x) => ({ ...strip(x), image: ach[x.key] })), p_avatars: avatars.map((x) => ({ ...strip(x), image: av[x.key] })) });
    steps.push({ step: "achievements", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "achievements and avatars: " + msg(r) });
  }
  // an empty list is sent too: it retires every type the game declared before
  if (restrictions) {
    const r = await rpc("publish_moderation_definitions", { p_app_key: o.appKey, p_secret: o.secret,
      p_restrictions: restrictions.map((x) => { const y = {}; ["key", "display_name", "description"].forEach((k) => { if (x[k] !== undefined) y[k] = x[k]; }); return y; }) });
    steps.push({ step: "moderation", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "moderation restrictions: " + msg(r) });
  }
  return done(true, { environment, skipped });
}
