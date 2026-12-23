/* publishManifest: send a game's declarations to the Metaru API with the app key and secret.
 * Used by `danboru publish` and the MCP tool manifest_publish. It calls the backend as it exists:
 *   app details and profile  -> publish_app_manifest; app.listing (the Game Listing: the store-page details shared with Shing and the Fujimi
 *                               site) has its cover, screenshots and video file uploaded first (edge function listing-media,
 *                               production app only), then goes in the same call with each file replaced by its SHA-256
 *   configs (knobs, $location, $layout, $shop, $placement, $screen) -> publish_config_definitions, after the pictures they name are
 *                               uploaded (edge function resource-images: a screen's pictures as kind "screen", option pictures as images).
 *                               A screen that names capture files is written out first; each picture path is replaced by its SHA-256
 *   resources                -> image upload (edge function resource-images, only missing images), then publish_resources
 *   achievements, avatars, cards -> image upload (same path), then publish_network_definitions; p_cards is sent only when the
 *                               manifest has a `cards` key (an empty list retires every card; no key leaves cards as they are)
 *   moderation.restrictions  -> publish_moderation_definitions
 *   discord.links            -> edge function discord-studio, action manifest (production app only; the list is the whole set)
 * Other sections (events, properties, items, entitlements, placements, products, ...) are not published by this step; they are listed as skipped.
 * The secret travels only in request bodies and is never returned. The app key decides the environment; `expectEnv` only asserts it.
 *
 * Order: the whole manifest is checked first (locally, then the listing's tags and platform keys against the server's public lists when
 * the API address and public key are known), and every file is read, before anything is written. So a refusal the SDK can foresee never
 * leaves uploaded files behind. Files are stored by SHA-256, so a file uploaded by a publish the server later refuses is reused, not
 * sent again, by the next publish.
 *
 * o = { manifest, apiUrl, apiKey, appKey, secret, readImage(path) -> Promise<Uint8Array>, sha256(bytes) -> Promise<string hex>,
 *       expectEnv?, allowProduction? (default true), dryRun?, checkOnline? (default true: needs apiUrl and apiKey), fetch? }
 * -> { ok, environment, steps: [{ step, status, detail }], skipped: [section], warnings: [text], error?, problems? }
 */
import { validateManifest, normalizeManifest, checkListingOnline, clone, SCREEN_SCHEMA, LAYOUT_SCHEMA, SPECIAL_SCHEMAS } from "./manifest.js";
import { expandCaptures, pictureInfo } from "./captures.js";

const PUBLISHED = ["app", "profile", "configs", "resources", "achievements", "avatars", "cards", "moderation", "discord"];
const FIELDS = ["key", "display_name", "description", "stackable", "max_quantity"];   /* the image is sent as its SHA-256; _comment keys stay home */
const toBase64 = (b) => { if (typeof Buffer !== "undefined") return Buffer.from(b).toString("base64"); let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };

/* every option picture of a definition: a function per picture that gives its path, or sets what replaces it (list entries included) */
function optionImages(c) {
  const out = [], walk = (ps) => (Array.isArray(ps) ? ps : []).forEach((p) => {
    (Array.isArray(p.options) ? p.options : []).forEach((op) => { if (op.image !== undefined) out.push([op.image, (x) => { op.image = x; }]); });
    walk(p.params);
  });
  if (c.schema === LAYOUT_SCHEMA) walk(c.layout && c.layout.params); else walk(c.params);   /* params next to a schema are taken out before this */
  return out;
}

export async function publishManifest(o) {
  const f = o.fetch || globalThis.fetch, steps = [], api = String(o.apiUrl || "").replace(/\/+$/, "");
  const warnings = [];
  const done = (ok, extra = {}) => ({ ok, environment: extra.environment ?? null, steps, skipped: extra.skipped ?? [], warnings, ...(extra.error ? { error: extra.error } : {}), ...(extra.problems ? { problems: extra.problems } : {}) });
  const hide = (s) => (o.secret ? String(s).split(o.secret).join("****") : String(s));
  const read = await expandCaptures(o.manifest, async (p) => new TextDecoder().decode(await o.readImage(p)));
  if (read.problems.length) return done(false, { error: "the manifest has " + read.problems.length + " problem(s)", problems: read.problems });
  const v = validateManifest(read.manifest);
  warnings.push(...v.warnings);
  if (!v.ok) return done(false, { error: "the manifest has " + v.problems.length + " problem(s)", problems: v.problems });
  const m = normalizeManifest(read.manifest);
  const skipped = Object.keys(m).filter((k) => k.charAt(0) !== "_" && PUBLISHED.indexOf(k) < 0 && (Array.isArray(m[k]) ? m[k].length : m[k] && Object.keys(m[k]).length));
  const configs = Array.isArray(m.configs) ? clone(m.configs) : [], resources = Array.isArray(m.resources) ? m.resources : [];
  const achievements = Array.isArray(m.achievements) ? m.achievements : [], avatars = Array.isArray(m.avatars) ? m.avatars : [];
  // cards: the whole list when the key is there (an empty list retires every card); null leaves the game's cards as they are
  const cards = Array.isArray(m.cards) ? m.cards : null;
  const network = achievements.length > 0 || avatars.length > 0 || cards !== null;
  const restrictions = m.moderation && Array.isArray(m.moderation.restrictions) ? m.moderation.restrictions : null;
  // Discord links: the whole list when the section is there (an empty list removes the manifest's links)
  const discordLinks = m.discord && Array.isArray(m.discord.links) ? m.discord.links : null;
  const head = { ...(m.app ? { app: m.app } : {}), ...(m.profile ? { profile: m.profile } : {}) };
  if (!head.app && !configs.length && !resources.length && !network && !restrictions && !discordLinks) return done(false, { skipped, error: "nothing to publish: the manifest has no app, configs, resources, achievements, avatars, cards, moderation restrictions or Discord links" });

  // images first: a missing file stops everything before anything is sent
  const images = [];
  const sources = [...resources.map((x) => ["resource", x]), ...achievements.map((x) => ["achievement", x]), ...avatars.map((x) => ["avatar", x]), ...(cards || []).map((x) => ["card", x])];
  for (const [kind, r] of sources) {
    let bytes; try { bytes = await o.readImage(r.image); } catch (e) { return done(false, { skipped, error: kind + " " + r.key + ": cannot read image " + r.image + " (" + (e && e.code || e && e.message) + ")" }); }
    if (!bytes || !bytes.length || bytes.length > 1048576) return done(false, { skipped, error: kind + " " + r.key + ": image " + r.image + " is 1 byte to 1 MB" });
    images.push({ kind, key: r.key, path: r.image, bytes, sha256: await o.sha256(bytes) });
  }
  // the pictures configs name: a screen's (up to 4 MB, private) and a choice option's (as a resource image). Each path becomes its SHA-256
  const pictures = [], pictureProblems = [];
  const picture = async (kind, key, path, size) => {
    const P = (x) => { pictureProblems.push("configs (" + key + "): " + path + " " + x); return null; };
    let bytes; try { bytes = await o.readImage(path); } catch (e) { return P("cannot be read (" + ((e && e.code) || (e && e.message)) + ")"); }
    const lim = kind === "screen" ? { bytes: 4194304, mb: 4, width: 4096, height: 16384 } : { bytes: 1048576, mb: 1, width: 1024, height: 1024 };
    if (!bytes || !bytes.length || bytes.length > lim.bytes) return P("is 1 byte to " + lim.mb + " MB");
    const info = pictureInfo(bytes);
    if (!info) return P("is not a PNG, JPEG or WebP picture");
    if (info.width > lim.width || info.height > lim.height) return P("is " + info.width + " x " + info.height + " pixels; up to " + lim.width + " x " + lim.height);
    if (size && (info.width !== size.width || info.height !== size.height)) return P("is " + info.width + " x " + info.height + " pixels, but the screen says " + size.width + " x " + size.height + ": capture it again");
    const sha256 = await o.sha256(bytes);
    pictures.push({ kind, key, path, bytes, sha256 });
    return sha256;
  };
  for (const c of configs) {
    if (SPECIAL_SCHEMAS.indexOf(c.schema) >= 0) delete c.params;   /* ignored, as the validator warned; the server would still look for its pictures */
    if (c.schema === SCREEN_SCHEMA) for (const x of c.screen.variants) x.picture = await picture("screen", c.key, x.picture, x);
    for (const [path, set] of optionImages(c)) set(await picture("option", c.key, path));
  }
  if (pictureProblems.length) return done(false, { skipped, error: "the pictures have " + pictureProblems.length + " problem(s)", problems: pictureProblems });
  // Game Listing media: cover and screenshots are image paths, video is {youtube: url} or {file: path}
  const listing = m.app && m.app.listing && typeof m.app.listing === "object" ? m.app.listing : null;
  // the listing's tags and platform keys against the server's lists: a read only, before any write
  if (listing && o.checkOnline !== false) {   /* without an API address and key this only warns that the keys were not checked */
    const online = await checkListingOnline({ listing, apiUrl: api, apiKey: o.apiKey, fetch: f });
    warnings.push(...online.warnings);
    if (online.problems.length) return done(false, { skipped, error: "the store page (app.listing) has " + online.problems.length + " problem(s)", problems: online.problems });
  }
  const lfiles = [];
  if (listing) {
    const img = async (field, path) => {
      let bytes; try { bytes = await o.readImage(path); } catch (e) { return "app.listing." + field + ": cannot read " + path + " (" + (e && e.code || e && e.message) + ")"; }
      if (!bytes || !bytes.length || bytes.length > 2097152) return "app.listing." + field + ": " + path + " is 1 byte to 2 MB";
      lfiles.push({ field, path, bytes, sha256: await o.sha256(bytes), video: false }); return null;
    };
    if (typeof listing.cover === "string") { const e = await img("cover", listing.cover); if (e) return done(false, { skipped, error: e }); }
    if (Array.isArray(listing.screenshots)) for (const p of listing.screenshots) { if (typeof p !== "string") continue; const e = await img("screenshots", p); if (e) return done(false, { skipped, error: e }); }
    if (listing.video && typeof listing.video === "object" && typeof listing.video.file === "string") {
      let bytes; try { bytes = await o.readImage(listing.video.file); } catch (e) { return done(false, { skipped, error: "app.listing.video: cannot read " + listing.video.file }); }
      if (!bytes || !bytes.length || bytes.length > 200 * 1048576) return done(false, { skipped, error: "app.listing.video: " + listing.video.file + " is 1 byte to 200 MB" });
      lfiles.push({ field: "video", path: listing.video.file, bytes, sha256: await o.sha256(bytes), video: true });
    }
  }
  const listingOut = () => {
    if (!listing) return undefined;
    const sh = (p) => { const f = lfiles.find((x) => x.path === p); return f ? { sha256: f.sha256 } : p; };
    const out = { ...listing };
    if (typeof listing.cover === "string") out.cover = sh(listing.cover);
    if (Array.isArray(listing.screenshots)) out.screenshots = listing.screenshots.map((p) => (typeof p === "string" ? sh(p) : p));
    if (listing.video && typeof listing.video === "object") {
      if (typeof listing.video.youtube === "string") out.video = { kind: "youtube", url: listing.video.youtube };
      else if (typeof listing.video.file === "string") out.video = { kind: "file", sha256: sh(listing.video.file).sha256 };
    } else if (typeof listing.video === "string") out.video = { kind: "youtube", url: listing.video };
    Object.keys(out).forEach((k) => { if (k.charAt(0) === "_") delete out[k]; });
    return out;
  };
  if (o.dryRun) {
    const imagesOf = (kind) => Object.fromEntries(images.filter((i) => i.kind === kind).map((i) => [i.key, { path: i.path, bytes: i.bytes.length, sha256: i.sha256 }]));
    steps.push({ step: "plan", status: "dry_run", detail: { app: !!head.app, profile: !!head.profile,
      listing_fields: listing ? Object.keys(listing).filter((k) => k.charAt(0) !== "_") : [],
      listing_files: lfiles.map((f) => ({ field: f.field, path: f.path, bytes: f.bytes.length, sha256: f.sha256 })), configs: configs.length, resources: resources.length,
      images: images.filter((i) => i.kind === "resource").length, achievements: achievements.length, avatars: avatars.length, cards: cards ? cards.length : null, moderation_restrictions: restrictions ? restrictions.length : 0,
      discord_links: discordLinks ? discordLinks.length : null,
      config_keys: configs.map((c) => c.key), pictures: pictures.map((x) => ({ kind: x.kind, key: x.key, path: x.path, bytes: x.bytes.length, sha256: x.sha256 })), resource_images: imagesOf("resource"), achievement_images: imagesOf("achievement"), avatar_images: imagesOf("avatar"), card_images: imagesOf("card") } });
    return done(true, { skipped });
  }
  if (!api || !o.apiKey) return done(false, { skipped, error: "the API address and the public API key are required" });
  if (!o.appKey) return done(false, { skipped, error: "the app key is required" });
  if (!o.secret) return done(false, { skipped, error: "the app secret is required (DANBORU_APP_SECRET)" });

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

  if (head.app && listing) {
    if (environment !== "production") {
      // the listing is the public store page: only a production publish changes it; other builds send it without files
      const { cover, screenshots, video, ...text } = listingOut();
      head.app = { ...head.app, listing: text };
      steps.push({ step: "listing_media", status: "skipped", detail: "only the production app publishes store-page media" });
    } else {
      const lm = (body) => call("/functions/v1/listing-media", { app_key: o.appKey, secret: o.secret, ...body });
      const miss = await lm({ action: "missing", hashes: Array.from(new Set(lfiles.map((x) => x.sha256))) });
      if (lfiles.length && miss.status !== 200) return done(false, { environment, skipped, error: "listing media: " + msg(miss) });
      const missing = new Set((miss.body && miss.body.missing) || []), sent = new Set();
      for (const x of lfiles) {
        if (!missing.has(x.sha256) || sent.has(x.sha256)) continue;
        if (!x.video) {
          const up = await lm({ action: "upload", sha256: x.sha256, data: toBase64(x.bytes) });
          if (up.status !== 200) return done(false, { environment, skipped, error: "listing " + x.field + " " + x.path + ": " + msg(up) });
        } else {
          const st = await lm({ action: "video_start", sha256: x.sha256, bytes: x.bytes.length });
          if (st.status !== 200) return done(false, { environment, skipped, error: "listing video " + x.path + ": " + msg(st) });
          const target = st.body.upload_path ? api + st.body.upload_path : st.body.upload_url;
          let put; try { put = await f(target, { method: "PUT", headers: { "content-type": "video/mp4" }, body: x.bytes }); } catch (e) { put = null; }
          if (!put || !put.ok) return done(false, { environment, skipped, error: "listing video " + x.path + ": the upload did not finish" });
          const fin = await lm({ action: "video_done", sha256: x.sha256, bytes: x.bytes.length });
          if (fin.status !== 200) return done(false, { environment, skipped, error: "listing video " + x.path + ": " + msg(fin) });
        }
        sent.add(x.sha256);
      }
      head.app = { ...head.app, listing: listingOut() };
      steps.push({ step: "listing_media", status: 200, detail: { uploaded: sent.size, already_there: new Set(lfiles.map((x) => x.sha256)).size - sent.size } });
    }
  }
  if (head.app) {
    const r = await rpc("publish_app_manifest", { p_app_key: o.appKey, p_secret: o.secret, p_manifest: head });
    steps.push({ step: "app", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "app details: " + msg(r) });
  }
  // sends the files the server does not have yet, each once
  const upload = async (list, kind) => {
    const fn = (body) => call("/functions/v1/resource-images", { app_key: o.appKey, secret: o.secret, ...(kind ? { kind } : {}), ...body });
    const all = Array.from(new Set(list.map((i) => i.sha256))), missing = new Set(), sent = new Set();
    for (let i = 0; i < all.length; i += 500) {   /* the server answers up to 500 at a time */
      const miss = await fn({ action: "missing", hashes: all.slice(i, i + 500) });
      if (miss.status !== 200) return { error: "images: " + msg(miss) };
      (miss.body.missing || []).forEach((h) => missing.add(h));
    }
    for (const i of list) {
      if (!missing.has(i.sha256) || sent.has(i.sha256)) continue;
      const up = await fn({ action: "upload", sha256: i.sha256, data: toBase64(i.bytes) });
      if (up.status !== 200) return { error: "image " + i.path + " (" + i.kind + " " + i.key + "): " + msg(up) };
      sent.add(i.sha256);
    }
    return { uploaded: sent.size, already_there: all.length - sent.size };
  };
  if (pictures.length) {   /* before the configs that name them */
    const sent = { uploaded: 0, already_there: 0 };
    for (const kind of ["screen", "option"]) {
      const list = pictures.filter((x) => x.kind === kind);
      if (!list.length) continue;
      const r = await upload(list, kind === "screen" ? "screen" : null);
      if (r.error) return done(false, { environment, skipped, error: r.error });
      sent.uploaded += r.uploaded; sent.already_there += r.already_there;
    }
    steps.push({ step: "pictures", status: 200, detail: sent });
  }
  if (configs.length) {
    const r = await rpc("publish_config_definitions", { p_app_key: o.appKey, p_secret: o.secret, p_configs: configs });
    steps.push({ step: "configs", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "configs: " + msg(r) });
  }
  if (images.length) {
    const r = await upload(images);
    if (r.error) return done(false, { environment, skipped, error: r.error });
    steps.push({ step: "images", status: 200, detail: r });
  }
  const shaOf = (kind) => Object.fromEntries(images.filter((i) => i.kind === kind).map((i) => [i.key, i.sha256]));
  if (resources.length) {
    const byKey = shaOf("resource");
    const r = await rpc("publish_resources", { p_app_key: o.appKey, p_secret: o.secret, p_resources: resources.map((x) => { const y = {}; FIELDS.forEach((k) => { if (x[k] !== undefined) y[k] = x[k]; }); y.image = byKey[x.key]; return y; }) });
    steps.push({ step: "resources", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "resources: " + msg(r) });
  }
  if (network) {
    const ach = shaOf("achievement"), av = shaOf("avatar"), cd = shaOf("card"), strip = (x) => { const y = {}; Object.keys(x).forEach((k) => { if (k.charAt(0) !== "_") y[k] = x[k]; }); return y; };
    const r = await rpc("publish_network_definitions", { p_app_key: o.appKey, p_secret: o.secret,
      p_achievements: achievements.map((x) => ({ ...strip(x), image: ach[x.key] })), p_avatars: avatars.map((x) => ({ ...strip(x), image: av[x.key] })),
      ...(cards ? { p_cards: cards.map((x) => ({ ...strip(x), image: cd[x.key] })) } : {}) });
    steps.push({ step: "achievements", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: (cards ? "achievements, avatars and cards: " : "achievements and avatars: ") + msg(r) });
  }
  // an empty list is sent too: it retires every type the game declared before
  if (restrictions) {
    const r = await rpc("publish_moderation_definitions", { p_app_key: o.appKey, p_secret: o.secret,
      p_restrictions: restrictions.map((x) => { const y = {}; ["key", "display_name", "description"].forEach((k) => { if (x[k] !== undefined) y[k] = x[k]; }); return y; }) });
    steps.push({ step: "moderation", status: r.status, detail: r.status === 200 ? r.body : msg(r) });
    if (r.status !== 200) return done(false, { environment, skipped, error: "moderation restrictions: " + msg(r) });
  }
  if (discordLinks) {
    if (environment !== "production") {
      steps.push({ step: "discord", status: "skipped", detail: "only the production app applies Discord links" });
    } else {
      const strip = (x) => { const y = {}; ["server_id", "channel_id", "tag_id", "posts"].forEach((k) => { if (x[k] !== undefined && x[k] !== null) y[k] = x[k]; }); return y; };
      const r = await call("/functions/v1/discord-studio", { action: "manifest", app_key: o.appKey, secret: o.secret, links: discordLinks.map(strip) });
      // the per-link results are kept even when the run stopped part way, so the output says what was applied
      steps.push({ step: "discord", status: r.status, detail: r.body && Array.isArray(r.body.results) ? r.body.results : msg(r) });
      if (r.status !== 200) return done(false, { environment, skipped, error: "Discord links: " + msg(r) });
      // a link that could not be made is a warning: the rest of the publish stands, and the result says what to do
      (r.body.results || []).filter((x) => ["linked", "relinked", "adopted", "updated", "unchanged", "removed"].indexOf(x.status) < 0)
        .forEach((x) => warnings.push("Discord link to channel " + x.channel_id + " on server " + x.server_id + ": " + x.status + (x.detail ? " (" + x.detail + ")" : "")));
    }
  }
  return done(true, { environment, skipped });
}
