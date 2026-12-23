/* Metaru manifest model: validation, value checking, normalisation and hashing. Pure functions, no DOM, no network.
 * Shared by the browser SDK (register) and the developer CLI (bin/danboru.mjs).
 * Implements the Metaru Config Definition rules. No game vocabulary lives here.
 */

export const SYSTEM_PURPOSE = "$operations";
export const CONFIG_TYPES = ["string", "number", "boolean", "json"];
export const PROPERTY_TYPES = ["string", "integer", "decimal", "boolean", "timestamp", "array", "object"];
export const SCOPE_KINDS = ["none", "single", "range", "list"];
export const REF_KINDS = ["product", "item", "entitlement", "placement", "audience", "action_key", "progress"];
export const RULE_KINDS = ["sum_equals", "compare", "unique", "at_least_one"];
export const COMPARE_OPS = ["lt", "lte", "gt", "gte", "eq", "neq"];
export const REVIEW_LEVELS = ["standard", "sensitive"];
export const DURATION_UNITS = ["hours", "days"];
export const SYSTEM_SCHEMAS = ["$motd_payload"];
export const LAWFUL_BASES = ["consent", "contract", "legitimate_interest", "legal_obligation"];
export const EXEMPTION_CLASSES = ["none", "measurement_exempt", "strictly_necessary"];
export const EVENT_KEY = /^[a-z][a-z0-9_]{0,39}$/;
export const CONFIG_KEY = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/;
export const MAX_VALUE_CHARS = 100000;

const VERSION_RE = /^\d+(\.\d+)*([-+][\w.]+)?$/;
const SCHEMA_TYPES = ["object", "array", "string", "number", "integer", "boolean"];
const CONSTRAINT_KEYS = ["min", "max", "step", "integer_only", "enum", "regex", "max_length", "min_length", "min_items", "max_items"];
const GUARDRAIL_COMPARISONS = ["control", "baseline"];
const GUARDRAIL_ACTIONS = ["alert", "auto_disable"];
const UNSUPPORTED_SCHEMA = ["$ref", "oneOf", "anyOf", "allOf", "not", "if", "then", "else", "patternProperties", "dependencies", "dependentRequired", "const", "prefixItems"];
const DEF_FIELDS = ["key", "display_name", "description", "behaviour", "data_type", "default", "constraints", "allowed_values", "open_values", "json_schema", "unit", "unit_scale",
  "localizable", "ref_kind", "scope", "scope_kind", "scope_axis_ref", "client_visible", "group", "tags", "feature", "feature_label", "is_master", "since_build", "until_build",
  "min_app_version", "review", "max_duration", "must_have_end", "rules", "guardrails", "note", "sample", "schema", "location", "layout", "params", "shop", "screen", "placement"];
/* Parameters, Layouts, Locations, Shops, Screens and Placements: the same rules check_params, check_layout, check_location, check_shop,
 * check_screen, check_placement and check_store_links apply on publish. Pictures are file paths here; `danboru publish` uploads them. */
export const LOCATION_SCHEMA = "$location";
export const LAYOUT_SCHEMA = "$layout";
export const SHOP_SCHEMA = "$shop";
export const SCREEN_SCHEMA = "$screen";
export const PLACEMENT_SCHEMA = "$placement";
export const SPECIAL_SCHEMAS = [LOCATION_SCHEMA, LAYOUT_SCHEMA, SHOP_SCHEMA, SCREEN_SCHEMA, PLACEMENT_SCHEMA];
export const VALUELESS = [LAYOUT_SCHEMA, SHOP_SCHEMA, SCREEN_SCHEMA, PLACEMENT_SCHEMA];   /* they describe the game; no value, so no default */
export const PLACEMENT_DISPLAYS = ["single", "rotate", "list"];
export const TARGET_KEY = /^[a-z][a-z0-9_.]{0,254}$/;
const PICTURE_FILE = /\.(png|jpe?g|webp)$/i;
const PARAM_TYPES = ["text", "long_text", "html", "number", "boolean", "choice", "image", "action", "list", "product"];
const PARAM_ATTRS = ["key", "display_name", "description", "type", "required", "max_length", "min", "max", "integer", "options", "actions", "params", "min_items", "max_items", "item_label"];
const MAX_LENGTH_LIMIT = { text: 2000, long_text: 20000, html: 50000 };
const DEFAULT_MAX_LENGTH = { text: 200, long_text: 5000, html: 20000 };
const chars = (x) => Array.from(x).length;   /* characters as the server counts them (code points), not UTF-16 units */
const isWhole = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
function checkParams(ps, at, P, depth) {
  if (!Array.isArray(ps) || ps.length < 1 || ps.length > 30) { P(at + " is a list of 1 to 30 parameters"); return; }
  const keys = new Set();
  ps.forEach((f, n) => {
    const where = at + "[" + n + "]" + (isObj(f) && typeof f.key === "string" ? " (" + f.key + ")" : "");
    if (!isObj(f)) { P(where + " is an object"); return; }
    if (typeof f.key !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(f.key)) P(where + ": key is snake_case");
    else if (keys.has(f.key)) P(where + ": declared twice"); else keys.add(f.key);
    if (PARAM_TYPES.indexOf(f.type) < 0) { P(where + ": type is " + PARAM_TYPES.join(", ")); return; }
    if (f.type === "list" && depth > 0) P(where + ": a list cannot contain a list");
    Object.keys(f).forEach((k) => { if (PARAM_ATTRS.indexOf(k) < 0) P(where + ": unknown attribute '" + k + "'"); });
    if (f.display_name !== undefined && (typeof f.display_name !== "string" || chars(f.display_name) > 120)) P(where + ": display_name is text up to 120 characters");
    if (f.description !== undefined && (typeof f.description !== "string" || chars(f.description) > 500)) P(where + ": description is text up to 500 characters");
    if (f.required !== undefined && typeof f.required !== "boolean") P(where + ": required is true or false");
    if (f.max_length !== undefined) {
      const lim = MAX_LENGTH_LIMIT[f.type];
      if (!lim) P(where + ": max_length applies to text, long_text and html");
      else if (!isWhole(f.max_length, 1, lim)) P(where + ": max_length is a whole number from 1 to " + lim);
    }
    if ((f.min !== undefined || f.max !== undefined || f.integer !== undefined) && f.type !== "number") P(where + ": min, max and integer apply to number");
    if ((f.min !== undefined && (typeof f.min !== "number" || !isFinite(f.min))) || (f.max !== undefined && (typeof f.max !== "number" || !isFinite(f.max)))) P(where + ": min and max are numbers");
    else if (typeof f.min === "number" && typeof f.max === "number" && f.min > f.max) P(where + ": min is above max");
    if (f.integer !== undefined && typeof f.integer !== "boolean") P(where + ": integer is true or false");
    if ((f.type === "choice") !== (f.options !== undefined)) P(where + ": options belong to a choice parameter, and a choice parameter needs them");
    if (f.type === "choice" && f.options !== undefined) {
      if (!Array.isArray(f.options) || f.options.length < 1 || f.options.length > 50) P(where + ": options is a list of 1 to 50");
      else {
        const vals = new Set();
        f.options.forEach((o) => {
          if (!isObj(o) || Object.keys(o).some((k) => ["value", "display_name", "image"].indexOf(k) < 0)) { P(where + ": an option is {value, display_name, image}"); return; }
          if (o.image !== undefined && (typeof o.image !== "string" || !PICTURE_FILE.test(o.image))) P(where + ": an option image is a .png, .jpg or .webp file");
          if (typeof o.value !== "string" || chars(o.value) < 1 || chars(o.value) > 200) P(where + ": an option value is text up to 200 characters");
          else if (vals.has(o.value)) P(where + ": option " + o.value + " is declared twice"); else vals.add(o.value);
          if (o.display_name !== undefined && (typeof o.display_name !== "string" || chars(o.display_name) > 120)) P(where + ": an option display_name is text up to 120 characters");
        });
      }
    }
    if (f.actions !== undefined && f.type !== "action") P(where + ": actions belong to an action parameter");
    if (f.type === "action" && f.actions !== undefined) {
      if (!Array.isArray(f.actions) || f.actions.length > 50) P(where + ": actions is a list of up to 50");
      else {
        const seen = new Set();
        f.actions.forEach((a) => {
          if (!isObj(a) || Object.keys(a).some((k) => k !== "key" && k !== "display_name")) { P(where + ": an action is {key, display_name}"); return; }
          if (typeof a.key !== "string" || !/^[a-z][a-z0-9_.]{0,63}$/.test(a.key)) P(where + ": an action key is snake_case");
          else if (seen.has(a.key)) P(where + ": action " + a.key + " is declared twice"); else seen.add(a.key);
          if (a.display_name !== undefined && (typeof a.display_name !== "string" || chars(a.display_name) > 120)) P(where + ": an action display_name is text up to 120 characters");
        });
      }
    }
    if ((f.params !== undefined || f.min_items !== undefined || f.max_items !== undefined || f.item_label !== undefined) && f.type !== "list") P(where + ": params, min_items, max_items and item_label belong to a list");
    if (f.type === "list") {
      if (depth === 0) checkParams(f.params, where + ".params", P, depth + 1);
      if (f.min_items !== undefined && !isWhole(f.min_items, 0, 50)) P(where + ": min_items is a whole number from 0 to 50");
      if (f.max_items !== undefined && !isWhole(f.max_items, 1, 50)) P(where + ": max_items is a whole number from 1 to 50");
      if (isWhole(f.min_items, 0, 50) && isWhole(f.max_items, 1, 50) && f.min_items > f.max_items) P(where + ": min_items is above max_items");
      if (f.item_label !== undefined && (typeof f.item_label !== "string" || chars(f.item_label) < 1 || chars(f.item_label) > 60)) P(where + ": item_label is text up to 60 characters");
    }
  });
}
/* a value against declared parameters (game defaults): images and open targets are only known to the server */
function paramValueProblems(ps, v, at, inLayout) {
  const out = [];
  if (!isObj(v)) return [at + " is an object of parameters"];
  Object.keys(v).forEach((k) => { if (!ps.some((p) => p && p.key === k)) out.push(at + ": there is no parameter " + k); });
  ps.forEach((p) => {
    if (!isObj(p)) return;
    const x = v[p.key], where = at + "." + p.key;
    if (p.type === "list") {
      const l = x === undefined || x === null ? [] : x;
      if (!Array.isArray(l)) { out.push(where + " is a list"); return; }
      if ((p.required && !l.length) || l.length < (p.min_items || 0) || l.length > (p.max_items || 50)) out.push(where + " has " + (p.min_items || 0) + " to " + (p.max_items || 50) + " entries");
      l.forEach((el, n) => out.push(...paramValueProblems(p.params || [], el, where + "[" + n + "]", inLayout)));
      return;
    }
    /* blank as the server sees it: btrim removes spaces only */
    if (x === undefined || x === null || (typeof x === "string" && !x.replace(/^ +| +$/g, ""))) { if (p.required) out.push(where + " is required"); return; }
    if (["text", "long_text", "html"].indexOf(p.type) >= 0) { if (typeof x !== "string") out.push(where + " is text"); else if (chars(x) > (p.max_length || DEFAULT_MAX_LENGTH[p.type])) out.push(where + " is too long"); }
    else if (p.type === "number") { if (typeof x !== "number" || !isFinite(x) || (typeof p.min === "number" && x < p.min) || (typeof p.max === "number" && x > p.max) || (p.integer && !Number.isInteger(x))) out.push(where + " is not a number the parameter allows"); }
    else if (p.type === "boolean") { if (typeof x !== "boolean") out.push(where + " is true or false"); }
    else if (p.type === "choice") { if (!(p.options || []).some((o) => o && o.value === x)) out.push(where + " is one of the declared options"); }
    else if (p.type === "image") { if (typeof x !== "string") out.push(where + " is an image id"); }
    else if (p.type === "product") { if (typeof x !== "string") out.push(where + " is the SKU of an active product"); }   /* whether it is active is known to the server only */
    else if (p.type === "action") {
      const only = (keys) => Object.keys(x).every((k) => keys.indexOf(k) >= 0);
      const ok = isObj(x) && ((x.type === "game" && only(["type", "key"]) && (p.actions || []).some((a) => a && a.key === x.key))
        || (inLayout && x.type === "dismiss" && only(["type"])) || (inLayout && x.type === "open" && only(["type", "item_id"]) && typeof x.item_id === "string"));
      if (!ok) out.push(where + " is an action the parameter declares");
    }
  });
  return out;
}
/* a list of 1 to `max` different keys; false when it is not one */
function keyList(l, max, at, what, P) {
  if (!Array.isArray(l) || l.length < 1 || l.length > max || l.some((x) => typeof x !== "string" || !TARGET_KEY.test(x))) { P(at + " is a list of 1 to " + max + " " + what + " keys"); return false; }
  if (new Set(l).size !== l.length) { P(at + " lists a " + what + " twice"); return false; }
  return true;
}
const onlyKeys = (o, keys, at, P) => Object.keys(o).forEach((k) => { if (keys.indexOf(k) < 0) P(at + " has " + keys.join(", ") + " only ('" + k + "' is not one)"); });
/* a $shop: the screens it is drawn on, in order */
function checkShop(sh, P) {
  if (!isObj(sh)) { P("a $shop needs a shop object: { screens: [...] }"); return; }
  if (sh.blocks !== undefined || sh.max_pages !== undefined) { P("shop.blocks and shop.max_pages are gone: a shop lists its screens, and each spot is a $placement"); return; }
  onlyKeys(sh, ["screens"], "shop", P);
  keyList(sh.screens, 10, "shop.screens", "screen", P);
}
/* a $placement: a spot of a shop, with the Layouts it accepts and how many offers it shows */
function checkPlacement(pl, P) {
  if (!isObj(pl)) { P("a $placement needs a placement object"); return; }
  onlyKeys(pl, ["shop", "layouts", "max_offers", "display"], "placement", P);
  if (typeof pl.shop !== "string") P("placement.shop names the shop it belongs to");
  keyList(pl.layouts, 50, "placement.layouts", "layout", P);
  if (!isWhole(pl.max_offers, 1, 20)) P("placement.max_offers is a whole number from 1 to 20");
  if (PLACEMENT_DISPLAYS.indexOf(pl.display) < 0) P("placement.display is " + PLACEMENT_DISPLAYS.join(", "));
  else if (pl.display === "single" && pl.max_offers !== 1) P("a single placement has max_offers 1");
}
/* {key, display_name?}: the shared start of a variant, a section and a layer; false when it cannot be read further */
function checkNamed(x, at, allowed, P) {
  if (!isObj(x)) { P(at + " is an object"); return false; }
  onlyKeys(x, allowed, at, P);
  if (typeof x.key !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(x.key)) { P(at + ": key is snake_case, up to 64 characters"); return false; }
  if (x.display_name !== undefined && (typeof x.display_name !== "string" || !x.display_name.trim() || chars(x.display_name.trim()) > 120)) P(at + ": display_name is 1 to 120 characters");
  return true;
}
/* sc[name] as a list of `min` to `max` parts, each read by one(part, where); no list reads as none */
function parts(sc, name, min, max, P, one) {
  const l = sc[name], at = "screen." + name;
  if (l === undefined && !min) return;
  if (!Array.isArray(l) || l.length < min || l.length > max) P(at + " is a list of " + min + " to " + max);
  else l.forEach((x, n) => one(x, at + "[" + n + "]"));
}
/* {<variant>: [x, y, width, height]}, inside the picture of that variant */
function checkRects(rects, at, sizes, P) {
  if (!isObj(rects) || !Object.keys(rects).length) { P(at + ": rects names at least one variant"); return; }
  Object.keys(rects).forEach((v) => {
    const r = rects[v], size = sizes.get(v);
    if (!size) P(at + ": rects names the variant " + v + ", which this screen does not have");
    else if (!Array.isArray(r) || r.length !== 4 || r.some((n) => typeof n !== "number" || !isFinite(n))) P(at + ": a rectangle is [x, y, width, height] in pixels");
    else if (r[0] < 0 || r[1] < 0 || r[2] <= 0 || r[3] <= 0 || r[0] + r[2] > size.width || r[1] + r[3] > size.height) P(at + ": the rectangle for " + v + " is outside the picture");
  });
}
/* a $screen: written out (variants, sections, marks), or named by its capture files, which `danboru capture` writes and publish reads */
export function checkScreen(sc, P) {
  if (!isObj(sc)) { P("a $screen needs a screen object"); return; }
  if (sc.captures !== undefined) {
    onlyKeys(sc, ["captures", "names"], "a screen read from captures", P);
    if (!Array.isArray(sc.captures) || sc.captures.length < 1 || sc.captures.length > 6 || sc.captures.some((c) => typeof c !== "string" || !/\.json$/i.test(c))) P("screen.captures is a list of 1 to 6 capture files (.json)");
    else if (new Set(sc.captures).size !== sc.captures.length) P("screen.captures lists a file twice");
    if (sc.names !== undefined) {
      if (!isObj(sc.names)) P("screen.names is { variants, sections, layers }");
      else {
        onlyKeys(sc.names, ["variants", "sections", "layers"], "screen.names", P);
        Object.keys(sc.names).forEach((k) => { if (!isObj(sc.names[k]) || Object.keys(sc.names[k]).some((n) => typeof sc.names[k][n] !== "string")) P("screen.names." + k + " maps a key to its display name"); });
      }
    }
    return;
  }
  onlyKeys(sc, ["variants", "sections", "marks"], "screen", P);
  const sizes = new Map(), secs = new Set(), targets = new Set(), layers = new Map();
  const once = (seen, key, at) => { if (seen.has(key)) P(at + " is declared twice"); };
  parts(sc, "variants", 1, 6, P, (v, where) => {
    if (!checkNamed(v, where, ["key", "display_name", "width", "height", "picture"], P)) return;
    const at = "variant " + v.key;
    once(sizes, v.key, at);
    sizes.set(v.key, v);
    if (!isWhole(v.width, 1, 4096) || !isWhole(v.height, 1, 16384)) P(at + ": width is a whole number from 1 to 4096 and height from 1 to 16384");
    if (typeof v.picture !== "string" || !PICTURE_FILE.test(v.picture)) P(at + ": picture is a .png, .jpg or .webp file");
  });
  parts(sc, "sections", 0, 30, P, (x, where) => {
    if (!checkNamed(x, where, ["key", "display_name", "rects"], P)) return;
    const at = "section " + x.key;
    once(secs, x.key, at);
    secs.add(x.key);
    checkRects(x.rects, at, sizes, P);
  });
  parts(sc, "marks", 0, 60, P, (x, where) => {
    if (!isObj(x)) { P(where + " is an object"); return; }
    onlyKeys(x, ["target", "section", "layer", "rects"], where, P);
    if (typeof x.target !== "string" || !TARGET_KEY.test(x.target)) { P(where + ".target is a placement or location key"); return; }
    const at = "mark " + x.target, layer = x.layer;
    if (targets.has(x.target)) P(x.target + " is marked twice on this screen");
    targets.add(x.target);
    if (x.section !== undefined && !secs.has(x.section)) P(at + ": section names a section of this screen");
    if (layer !== undefined && checkNamed(layer, at + ": layer", ["key", "display_name"], P) && layer.display_name !== undefined) {
      if (layers.has(layer.key) && layers.get(layer.key) !== layer.display_name) P("the layer " + layer.key + " has two names");
      layers.set(layer.key, layer.display_name);
    }
    checkRects(x.rects, at, sizes, P);
  });
}
/* what one definition cannot show alone: keys that name other definitions of the manifest */
function checkStoreLinks(configs, problems, warnings) {
  const defs = new Map(configs.filter((c) => isObj(c) && SPECIAL_SCHEMAS.indexOf(c.schema) >= 0).map((c) => [c.key, c]));
  const is = (k, schema) => defs.has(k) && defs.get(k).schema === schema;
  const list = (o, k) => (isObj(o) && Array.isArray(o[k]) ? o[k] : []);
  const marked = new Set(); let unread = false;
  defs.forEach((c) => {
    const P = (m) => problems.push("configs (" + c.key + "): " + m);
    const names = (at, keys, schema) => keys.forEach((k) => { if (!is(k, schema)) P(at + " names '" + k + "', which is not a " + schema + " of this manifest"); });
    if (c.schema === LOCATION_SCHEMA) names("location.layouts", list(c.location, "layouts"), LAYOUT_SCHEMA);
    if (c.schema === SHOP_SCHEMA) names("shop.screens", list(c.shop, "screens"), SCREEN_SCHEMA);
    if (c.schema === PLACEMENT_SCHEMA && isObj(c.placement)) {
      if (typeof c.placement.shop === "string") names("placement.shop", [c.placement.shop], SHOP_SCHEMA);
      names("placement.layouts", list(c.placement, "layouts"), LAYOUT_SCHEMA);
    }
    if (c.schema === SCREEN_SCHEMA) {
      if (isObj(c.screen) && c.screen.captures !== undefined) unread = true;
      list(c.screen, "marks").forEach((x) => {
        const t = isObj(x) ? x.target : undefined;
        if (typeof t !== "string") return;
        marked.add(t);
        if (is(t, PLACEMENT_SCHEMA)) {
          const pl = defs.get(t).placement, shop = isObj(pl) ? defs.get(pl.shop) : undefined;
          if (shop && list(shop.shop, "screens").indexOf(c.key) < 0) P("it marks the placement '" + t + "', but the shop of that placement does not list this screen");
        } else if (!is(t, LOCATION_SCHEMA)) P("a mark names '" + t + "', which is not a $placement or a $location of this manifest");
      });
    }
  });
  if (!unread) defs.forEach((c) => { if (c.schema === PLACEMENT_SCHEMA && !marked.has(c.key)) warnings.push("configs (" + c.key + "): no screen marks this placement"); });
}
function checkLayout(lay, P) {
  if (!isObj(lay)) { P("a $layout needs a layout object"); return; }
  Object.keys(lay).forEach((k) => { if (k !== "params") P("layout has params only ('" + k + "' is not)"); });
  checkParams(lay.params, "layout.params", P, 0);
}
function checkLocation(loc, P) {
  if (!isObj(loc)) { P("a $location needs a location object"); return; }
  if (["fields", "actions", "accepts", "presentations", "blocks"].some((k) => loc[k] !== undefined)) { P("a location has max_items, context and layouts only"); return; }
  Object.keys(loc).forEach((k) => { if (["max_items", "context", "layouts"].indexOf(k) < 0) P("location has max_items, context and layouts only ('" + k + "' is not one)"); });
  if (!isWhole(loc.max_items, 1, 20)) P("location.max_items is a whole number from 1 to 20");
  if (loc.context !== undefined) {
    if (!Array.isArray(loc.context)) P("location.context is a list");
    else {
      const seen = new Set();
      loc.context.forEach((x) => {
        if (!isObj(x) || typeof x.key !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(x.key)) P("location.context[].key is snake_case");
        else if (seen.has(x.key)) P("location.context: " + x.key + " is declared twice"); else seen.add(x.key);
        if (isObj(x) && ["string", "number", "boolean"].indexOf(x.data_type) < 0) P("location.context[].data_type is string, number or boolean");
      });
    }
  }
  if (loc.layouts !== undefined) keyList(loc.layouts, 50, "location.layouts", "layout", P);
}
const PLATFORM_FIELDS = ["config_id", "status", "origin", "schema_version", "manifest_hash"];
const MANIFEST_SECTIONS = ["app", "events", "properties", "roleMappings", "configs", "progressDefinitions", "actionKeys", "scopeAxes", "purposes", "items", "entitlements", "placements", "products", "resources", "achievements", "avatars", "cards", "moderation", "profile", "discord"];

/* ------------------------------------------------------------ small helpers */
export function safeStringify(o) { try { return JSON.stringify(o); } catch (e) { return undefined; } }
export function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
function isObj(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
function isEmpty(v) { return v === undefined || v === null || v === ""; }
function isSet(v) {   /* at_least_one: not empty, not false, not 0 or NaN, not an empty list or object */
  if (isEmpty(v) || v === false) return false;
  if (typeof v === "number") return isFinite(v) && v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (isObj(v)) return Object.keys(v).length > 0;
  return true;
}
export function compareVersions(a, b) {
  const x = String(a).split(/[.-]/), y = String(b).split(/[.-]/);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const p = +x[i] || 0, q = +y[i] || 0; if (p !== q) return p < q ? -1 : 1; }
  return 0;
}
export function normScope(c) {
  const s = isObj(c.scope) ? c.scope : {};
  return { scope_kind: c.scope_kind || s.kind || "none", scope_axis_ref: c.scope_axis_ref || s.axis || null };
}
function validRegex(src) { try { new RegExp(src); return true; } catch (e) { return false; } }
function showIf(ps, obj) {   /* x-show-if: shown, required and validated only while a sibling has the given value */
  const sh = ps && ps["x-show-if"]; if (!isObj(sh) || !sh.field) return true;
  const cur = obj ? obj[sh.field] : undefined;
  if (sh.equals !== undefined) return safeStringify(cur) === safeStringify(sh.equals);
  if (Array.isArray(sh.in)) return sh.in.some((x) => safeStringify(x) === safeStringify(cur));
  if (sh.not_equals !== undefined) return safeStringify(cur) !== safeStringify(sh.not_equals);
  return !isEmpty(cur) && cur !== false;
}

/* ------------------------------------------------------------ definition-time checks of a JSON schema and of rules */
function ruleFieldNodes(node, rule) {
  /* the property map that `field`, `left`, `right`, `fields` refer to: the array's item properties (with `over`) or the node's own */
  if (!isObj(node)) return null;
  if (rule.over !== undefined) { const arr = node.properties && node.properties[rule.over]; return arr && arr.items && arr.items.properties ? arr.items.properties : null; }
  if (node.type === "array") return node.items && node.items.properties ? node.items.properties : null;
  return node.properties || null;
}
function checkRuleDefs(rules, node, at, out) {
  if (!Array.isArray(rules)) { out.problems.push(at + " must be a list of rules"); return; }
  rules.forEach((r, i) => {
    const p = at + "[" + i + "]";
    if (!isObj(r) || RULE_KINDS.indexOf(r.rule) < 0) { out.problems.push(p + ".rule must be one of " + RULE_KINDS.join(", ")); return; }
    const known = ruleFieldNodes(node, r);
    const needField = (name) => { if (typeof r[name] !== "string" || !r[name]) { out.problems.push(p + " (" + r.rule + "): " + name + " is required"); return false; } return true; };
    const inSchema = (name, value) => { if (known && !(value in known)) out.problems.push(p + " (" + r.rule + "): " + name + " '" + value + "' is not a property in the schema (" + Object.keys(known).join(", ") + ")"); };
    if (r.over !== undefined && typeof r.over !== "string") out.problems.push(p + ": over must be the name of an array field");
    if (r.over !== undefined && isObj(node) && node.properties && typeof r.over === "string" && !node.properties[r.over]) out.problems.push(p + " (" + r.rule + "): over '" + r.over + "' is not a property in the schema");
    if (r.message !== undefined && typeof r.message !== "string") out.problems.push(p + ": message must be text");
    if (r.rule === "sum_equals") {
      if (typeof r.equals !== "number" || !isFinite(r.equals)) out.problems.push(p + " (sum_equals): equals must be a number");
      if (r.tolerance !== undefined && !(typeof r.tolerance === "number" && r.tolerance >= 0)) out.problems.push(p + " (sum_equals): tolerance must be a number of at least 0");
      if (r.field !== undefined) { if (needField("field")) inSchema("field", r.field); }
    } else if (r.rule === "compare") {
      if (needField("left")) inSchema("left", r.left);
      if (needField("right")) inSchema("right", r.right);
      if (r.op !== undefined && COMPARE_OPS.indexOf(r.op) < 0) out.problems.push(p + " (compare): op must be one of " + COMPARE_OPS.join(", "));
    } else if (r.rule === "unique") {
      if (r.field !== undefined && needField("field")) inSchema("field", r.field);
    } else if (r.rule === "at_least_one") {
      if (!Array.isArray(r.fields) || !r.fields.length || r.fields.some((f) => typeof f !== "string")) out.problems.push(p + " (at_least_one): fields must be a non-empty list of field names");
      else r.fields.forEach((f) => inSchema("fields entry", f));
    }
  });
}
function checkSchemaDef(s, path, out) {
  if (!isObj(s)) { out.problems.push(path + " must be an object"); return; }
  if (s.type !== undefined && SCHEMA_TYPES.indexOf(s.type) < 0) out.problems.push(path + ".type must be one of " + SCHEMA_TYPES.join(", "));
  UNSUPPORTED_SCHEMA.forEach((k) => { if (s[k] !== undefined) out.warnings.push(path + ": keyword '" + k + "' is not understood by the form and is ignored"); });
  const pair = (lo, hi) => { if (s[lo] !== undefined && s[hi] !== undefined && +s[lo] > +s[hi]) out.problems.push(path + ": " + lo + " (" + s[lo] + ") is above " + hi + " (" + s[hi] + ")"); };
  pair("minimum", "maximum"); pair("minItems", "maxItems"); pair("minLength", "maxLength");
  ["minimum", "maximum", "minItems", "maxItems", "minLength", "maxLength"].forEach((k) => { if (s[k] !== undefined && (typeof s[k] !== "number" || !isFinite(s[k]))) out.problems.push(path + "." + k + " must be a number"); });
  const stp = s.multipleOf !== undefined ? s.multipleOf : s["x-step"];
  if (stp !== undefined && !(typeof stp === "number" && stp > 0)) out.problems.push(path + ": multipleOf / x-step must be a number above 0");
  if (s.pattern !== undefined && (typeof s.pattern !== "string" || !validRegex(s.pattern))) out.problems.push(path + ".pattern is not a valid regular expression");
  if (s["enum"] !== undefined && (!Array.isArray(s["enum"]) || !s["enum"].length)) out.problems.push(path + ".enum must be a non-empty list");
  if (s.localizable !== undefined && s.type !== "string") out.problems.push(path + ": localizable applies to type string only");
  if (s["x-ref"] !== undefined) {
    if (REF_KINDS.indexOf(s["x-ref"]) < 0) out.problems.push(path + ": x-ref must be one of " + REF_KINDS.join(", ") + (s["x-ref"] === "content" ? " ('content' has no registry; use item or entitlement)" : ""));
    if (s.type !== "string") out.problems.push(path + ": x-ref applies to type string; for a list use an array whose items carry x-ref");
  }
  if (s["x-unit"] !== undefined && typeof s["x-unit"] !== "string") out.problems.push(path + ": x-unit must be text");
  if (s.required !== undefined) {
    if (!Array.isArray(s.required)) out.problems.push(path + ".required must be a list of field names");
    else if (isObj(s.properties)) s.required.forEach((k) => { if (!(k in s.properties)) out.problems.push(path + ".required lists '" + k + "', which is not a property"); });
  }
  if (s.additionalProperties !== undefined && typeof s.additionalProperties !== "boolean") out.problems.push(path + ".additionalProperties must be true or false");
  if (s.type === "array" && !isObj(s.items)) out.warnings.push(path + ": an array schema without items accepts anything");
  if (s["x-rules"] !== undefined) checkRuleDefs(s["x-rules"], s, path + ".x-rules", out);
  if (isObj(s.properties)) Object.keys(s.properties).forEach((k) => {
    const ps = s.properties[k], at = path + ".properties." + k;
    const sh = isObj(ps) ? ps["x-show-if"] : undefined;
    if (sh !== undefined) {
      if (!isObj(sh) || typeof sh.field !== "string" || !sh.field) out.problems.push(at + ".x-show-if needs the name of a sibling field: { field, equals | in | not_equals }");
      else {
        if (!(sh.field in s.properties)) out.problems.push(at + ".x-show-if.field '" + sh.field + "' is not a sibling property (" + Object.keys(s.properties).join(", ") + ")");
        if (sh.field === k) out.problems.push(at + ".x-show-if.field points at the field itself");
        const forms = ["equals", "in", "not_equals"].filter((f) => sh[f] !== undefined);
        if (forms.length > 1) out.problems.push(at + ".x-show-if uses " + forms.join(" and ") + "; use exactly one of equals, in, not_equals");
        if (sh["in"] !== undefined && (!Array.isArray(sh["in"]) || !sh["in"].length)) out.problems.push(at + ".x-show-if.in must be a non-empty list");
      }
    }
    checkSchemaDef(ps, at, out);
  });
  else if (s.properties !== undefined) out.problems.push(path + ".properties must be an object");
  if (s.items !== undefined) checkSchemaDef(s.items, path + ".items", out);
}

/* ------------------------------------------------------------ value checking (type, constraints, allowed values, schema, rules) */
function msg(path, m) { return path ? path + " " + m : m; }
function applyRules(rules, v, path, out, s) {
  (rules || []).forEach((r) => {
    if (!isObj(r)) return;
    const arr = Array.isArray(v) ? v : (isObj(v) && r.over ? v[r.over] : null);
    const pick = (x) => (r.field ? (isObj(x) ? x[r.field] : undefined) : x);
    const where = path + (r.over ? (path ? "." : "") + r.over : "");
    if (r.rule === "sum_equals") {
      if (!Array.isArray(arr)) return;
      let tot = 0; arr.forEach((x) => { const y = pick(x); if (typeof y === "number" && isFinite(y)) tot += y; });
      tot = Math.round(tot * 1e6) / 1e6;
      if (Math.abs(tot - +r.equals) > (r.tolerance === undefined ? 1e-6 : +r.tolerance)) out.push(r.message || msg(where, "must add up to " + r.equals + " (now " + tot + ")" + (r.field ? " over '" + r.field + "'" : "")));
    } else if (r.rule === "compare") {
      if (!isObj(v)) return;
      const a = v[r.left], b = v[r.right]; if (isEmpty(a) || isEmpty(b)) return;
      const op = r.op || "lte";
      const ok = { lt: a < b, lte: a <= b, gt: a > b, gte: a >= b, eq: a === b, neq: a !== b }[op];
      if (ok === false) out.push(r.message || msg(path ? path + "." + r.left : r.left, "must be " + { lt: "below", lte: "at most", gt: "above", gte: "at least", eq: "equal to", neq: "different from" }[op] + " " + r.right));
    } else if (r.rule === "unique") {
      if (!Array.isArray(arr)) return;
      const seen = new Set(); let dup;
      arr.forEach((x) => { const y = pick(x); if (isEmpty(y)) return; const k = safeStringify(y); if (seen.has(k)) dup = y; seen.add(k); });
      if (dup !== undefined) out.push(r.message || msg(where, "lists '" + dup + "' twice" + (r.field ? " ('" + r.field + "' must be unique)" : "")));
    } else if (r.rule === "at_least_one") {
      if (!isObj(v)) return;
      if (!(r.fields || []).some((f) => isSet(v[f]))) out.push(r.message || msg(path, "must set at least one of: " + (r.fields || []).join(", ")));
    }
  });
}
function checkRef(kind, v, path, o, out) {
  if (isEmpty(v) || !o.refs) return;
  const list = o.refs[kind];
  if (!list || !list.size) return;   /* no registry declared in this manifest: nothing to check against */
  if (!list.has(String(v))) (o.refSink || out).push(msg(path, "refers to " + kind + " '" + v + "', which is not declared in the manifest"));
}
function checkSchemaValue(s, v, path, out, o) {
  if (!isObj(s)) return;
  const t = s.type;
  if (s.localizable && t === "string") {
    if (typeof v === "string") v = { _: v };
    if (!isObj(v)) { out.push(msg(path, "must be text or an object of texts per locale")); return; }
    Object.keys(v).forEach((l) => { if (typeof v[l] !== "string") out.push(msg(path + "." + l, "must be text")); else if (s.maxLength && v[l].length > s.maxLength) out.push(msg(path + "." + l, "is longer than " + s.maxLength + " characters")); });
    return;
  }
  if (t === "object") {
    if (!isObj(v)) { out.push(msg(path, "must be an object")); return; }
    const props = s.properties || {};
    (s.required || []).forEach((k) => { const ps = props[k]; if (ps && !showIf(ps, v)) return; if (isEmpty(v[k]) && !(ps && ps.localizable)) out.push(msg(path ? path + "." + k : k, "is required")); });
    Object.keys(props).forEach((k) => {
      if (!showIf(props[k], v) || v[k] === undefined || v[k] === null || v[k] === "") return;
      checkSchemaValue(props[k], v[k], path ? path + "." + k : k, out, o);
    });
    if (s.additionalProperties === false) Object.keys(v).forEach((k) => { if (!(k in props)) out.push(msg(path, "has a field '" + k + "' that is not in the schema")); });
    applyRules(s["x-rules"], v, path, out, s);
    return;
  }
  if (t === "array") {
    if (!Array.isArray(v)) { out.push(msg(path, "must be a list")); return; }
    if (s.maxItems !== undefined && v.length > s.maxItems) out.push(msg(path, "has more than " + s.maxItems + " items"));
    if (s.minItems !== undefined && v.length < s.minItems) out.push(msg(path, "has fewer than " + s.minItems + " items"));
    if (s.uniqueItems) { const seen = new Set(); v.forEach((x) => { const k = safeStringify(x); if (seen.has(k)) out.push(msg(path, "repeats an entry (entries must be different)")); seen.add(k); }); }
    v.forEach((x, i) => { if (s.items) checkSchemaValue(s.items, x, path + "[" + i + "]", out, o); });
    applyRules(s["x-rules"], v, path, out, s);
    return;
  }
  if (t === "string") {
    if (typeof v !== "string") { out.push(msg(path, "must be text")); return; }
    if (s.maxLength !== undefined && v.length > s.maxLength) out.push(msg(path, "is longer than " + s.maxLength + " characters"));
    if (s.minLength !== undefined && v.length < s.minLength) out.push(msg(path, "is shorter than " + s.minLength + " characters"));
    if (s.pattern && validRegex(s.pattern) && !new RegExp(s.pattern).test(v)) out.push(msg(path, "does not match the pattern"));
    if (Array.isArray(s["enum"]) && s["enum"].indexOf(v) < 0) out.push(msg(path, "must be one of: " + s["enum"].join(", ")));
    if (s["x-ref"]) checkRef(s["x-ref"], v, path, o, out);
    return;
  }
  if (t === "number" || t === "integer") {
    if (typeof v !== "number" || !isFinite(v)) { out.push(msg(path, "must be a number")); return; }
    if (t === "integer" && !Number.isInteger(v)) out.push(msg(path, "must be a whole number"));
    if (s.minimum !== undefined && v < s.minimum) out.push(msg(path, "is below the minimum " + s.minimum));
    if (s.maximum !== undefined && v > s.maximum) out.push(msg(path, "is above the maximum " + s.maximum));
    const stp = s.multipleOf || s["x-step"];
    if (stp > 0) { const base = s.minimum === undefined ? 0 : s.minimum, q = (v - base) / stp; if (Math.abs(q - Math.round(q)) > 1e-9) out.push(msg(path, "is not on the step " + stp + (base ? " from " + base : ""))); }
    if (Array.isArray(s["enum"]) && s["enum"].indexOf(v) < 0) out.push(msg(path, "must be one of: " + s["enum"].join(", ")));
    return;
  }
  if (t === "boolean" && typeof v !== "boolean") out.push(msg(path, "must be true or false"));
}
/* the effective schema of a definition: a list of references needs no schema (ref_kind) */
export function schemaOf(def) {
  if (!def) return null;
  if (isObj(def.json_schema)) return def.json_schema;
  if (def.data_type === "json" && def.ref_kind && !def.json_schema) {
    const k = def.constraints || {};
    return { type: "array", items: { type: "string", "x-ref": def.ref_kind }, minItems: k.min_items, maxItems: k.max_items, uniqueItems: true };
  }
  return null;
}

/**
 * checkValue(def, value, skipAllowed?, options?) -> string[]: problems with a value against a config definition
 * (type, constraints, allowed values, json schema keywords, x-show-if, rules, reference lists). Empty list = valid.
 * options.refs = { item: Set, product: Set, ... } also checks x-ref / ref_kind values against registries.
 */
export function checkValue(def, v, skipAllowed, options) {
  const o = options || {}, out = [], c = def.constraints || {}, t = def.data_type;
  if (t === "string" && typeof v !== "string") return ["must be a string"];
  if (t === "number" && (typeof v !== "number" || !isFinite(v))) return ["must be a finite number"];
  if (t === "boolean" && typeof v !== "boolean") return ["must be true or false"];
  if (t === "json" && (v === undefined || safeStringify(v) === undefined)) return ["must be JSON"];
  const s = safeStringify(v);
  if (s && s.length > MAX_VALUE_CHARS) out.push("is longer than " + MAX_VALUE_CHARS + " characters");
  if (t === "number") {
    if (c.integer_only && !Number.isInteger(v)) out.push("must be a whole number");
    if (c.min !== undefined && v < c.min) out.push("is below the minimum " + c.min);
    if (c.max !== undefined && v > c.max) out.push("is above the maximum " + c.max);
    if (c.step && c.min !== undefined && Math.abs(((v - c.min) / c.step) - Math.round((v - c.min) / c.step)) > 1e-9) out.push("is not on the step " + c.step);
    else if (c.step && c.min === undefined && Math.abs((v / c.step) - Math.round(v / c.step)) > 1e-9) out.push("is not on the step " + c.step);
  }
  if (t === "string") {
    if (c.max_length !== undefined && v.length > c.max_length) out.push("is longer than " + c.max_length + " characters");
    if (c.min_length !== undefined && v.length < c.min_length) out.push("is shorter than " + c.min_length + " characters");
    if (c.regex) { if (!validRegex(c.regex)) out.push("has an invalid pattern in constraints"); else if (!new RegExp(c.regex).test(v)) out.push("does not match the pattern"); }
    if (def.ref_kind) checkRef(def.ref_kind, v, "", o, out);
  }
  if (t === "json") {
    if (Array.isArray(v) && c.max_items !== undefined && v.length > c.max_items) out.push("has more than " + c.max_items + " items");
    if (Array.isArray(v) && c.min_items !== undefined && v.length < c.min_items) out.push("has fewer than " + c.min_items + " items");
    const sch = schemaOf(def);
    if (sch && v !== null) checkSchemaValue(sch, v, "", out, o);
    if (Array.isArray(def.rules) && def.rules.length && v !== null) applyRules(def.rules, v, "", out, sch);
  }
  if (Array.isArray(c.enum) && !c.enum.some((x) => safeStringify(x) === s)) out.push("is not one of the allowed values");
  if (!skipAllowed && Array.isArray(def.allowed_values) && !def.open_values && !def.allowed_values.some((a) => a && safeStringify(a.value) === s)) out.push("is not in allowed_values");
  return out;
}

/* ------------------------------------------------------------ Config Definition */
function checkConfigDef(c, i, ctx, out) {
  const at = "configs[" + i + "]" + (c && c.key ? " (" + c.key + ")" : "");
  const P = (m) => out.problems.push(at + ": " + m), W = (m) => out.warnings.push(at + ": " + m);
  if (!isObj(c)) { out.problems.push("configs[" + i + "] must be an object"); return; }
  if (typeof c.key !== "string" || !CONFIG_KEY.test(c.key) || c.key.length > 255) { P("key must be snake_case or dotted (letters, digits, underscore, dot), at most 255 characters"); return; }
  if (!/^[a-z]/.test(c.key) || c.key !== c.key.toLowerCase()) W("key is not lower snake_case or dotted");
  if (CONFIG_TYPES.indexOf(c.data_type) < 0) { P("data_type must be one of " + CONFIG_TYPES.join(", ")); return; }
  Object.keys(c).forEach((k) => {
    if (k.charAt(0) === "_") return;
    if (PLATFORM_FIELDS.indexOf(k) >= 0) W(k + " is assigned by the platform and is ignored");
    else if (DEF_FIELDS.indexOf(k) < 0) W("unknown field '" + k + "' is ignored");
  });
  if (c.schema !== undefined && SPECIAL_SCHEMAS.indexOf(c.schema) < 0) W("schema '" + c.schema + "' is not known; only " + SPECIAL_SCHEMAS.join(", ") + " have a meaning, so this knob is an ordinary value");
  SPECIAL_SCHEMAS.forEach((x) => { const f = x.slice(1); if (c[f] !== undefined && c.schema !== x) W(f + " is ignored without schema '" + x + "'"); });
  if (c.params !== undefined && SPECIAL_SCHEMAS.indexOf(c.schema) >= 0) W("params is ignored with schema '" + c.schema + "' (a Layout declares its parameters in layout.params)");
  if (SPECIAL_SCHEMAS.indexOf(c.schema) >= 0) {
    if (c.data_type !== "json") P("a " + c.schema + " is data_type json");
    else ({ [LOCATION_SCHEMA]: checkLocation, [LAYOUT_SCHEMA]: checkLayout, [SHOP_SCHEMA]: checkShop, [SCREEN_SCHEMA]: checkScreen, [PLACEMENT_SCHEMA]: checkPlacement })[c.schema](c[c.schema.slice(1)], P);
    if (VALUELESS.indexOf(c.schema) >= 0 && c.default !== undefined && c.default !== null) P("a " + c.schema + " has no value, so no default");
  } else if (c.params !== undefined) {
    if (c.data_type !== "json") P("params apply to json configs");
    else {
      const before = out.problems.length;
      checkParams(c.params, "params", P, 0);
      /* the game's own default must fit its own parameters */
      if (out.problems.length === before && c.default !== undefined && c.default !== null) paramValueProblems(c.params, c.default, "default", false).forEach(P);
    }
  }
  if (!c.behaviour) W("behaviour is missing (what this key changes in the game)");
  if (c.display_name !== undefined && typeof c.display_name !== "string") P("display_name must be text");
  if (c.note !== undefined) { if (typeof c.note !== "string" || c.note.length > 1000) P("note must be text of at most 1000 characters"); else W("note is written by the console only; the value in the manifest is dropped"); }
  /* constraints */
  const k = c.constraints;
  if (k !== undefined && !isObj(k)) P("constraints must be an object");
  else if (k) {
    Object.keys(k).forEach((n) => { if (CONSTRAINT_KEYS.indexOf(n) < 0) W("constraints." + n + " is not a known constraint (" + CONSTRAINT_KEYS.join(", ") + ") and is ignored"); });
    const num = (n) => { if (k[n] !== undefined && (typeof k[n] !== "number" || !isFinite(k[n]))) { P("constraints." + n + " must be a number"); return false; } return true; };
    ["min", "max", "step", "max_length", "min_length", "min_items", "max_items"].forEach(num);
    if (typeof k.min === "number" && typeof k.max === "number" && k.min > k.max) P("constraints.min (" + k.min + ") is above constraints.max (" + k.max + ")");
    if (typeof k.step === "number" && !(k.step > 0)) P("constraints.step must be above 0");
    if (typeof k.min_items === "number" && typeof k.max_items === "number" && k.min_items > k.max_items) P("constraints.min_items (" + k.min_items + ") is above constraints.max_items (" + k.max_items + ")");
    if (k.regex !== undefined && (typeof k.regex !== "string" || !validRegex(k.regex))) P("constraints.regex is not a valid regular expression");
    if (k["enum"] !== undefined && (!Array.isArray(k["enum"]) || !k["enum"].length)) P("constraints.enum must be a non-empty list");
    if (k.integer_only !== undefined && typeof k.integer_only !== "boolean") P("constraints.integer_only must be true or false");
    const only = (names, types, label) => names.forEach((n) => { if (k[n] !== undefined && types.indexOf(c.data_type) < 0) W("constraints." + n + " applies to " + label + " only and is ignored for " + c.data_type); });
    only(["min", "max", "step", "integer_only"], ["number"], "number"); only(["max_length", "min_length", "regex"], ["string"], "string"); only(["min_items", "max_items"], ["json"], "json");
  }
  /* json schema and rules */
  if (c.json_schema !== undefined) {
    if (c.data_type !== "json" && c.data_type !== "string") P("json_schema applies to json (and string, as a format hint)");
    else if (typeof c.json_schema === "string") { if (SYSTEM_SCHEMAS.indexOf(c.json_schema) < 0) P("json_schema '" + c.json_schema + "' is not a system schema (" + SYSTEM_SCHEMAS.join(", ") + "); give a schema object instead"); }
    else if (c.data_type === "json") checkSchemaDef(c.json_schema, at + ".json_schema", out);
  }
  if (c.rules !== undefined) {
    if (c.data_type !== "json") P("rules apply to json values only");
    else checkRuleDefs(c.rules, isObj(c.json_schema) ? c.json_schema : null, at + ".rules", out);
  }
  /* ref_kind */
  if (c.ref_kind !== undefined) {
    if (REF_KINDS.indexOf(c.ref_kind) < 0) P("ref_kind must be one of " + REF_KINDS.join(", ") + (c.ref_kind === "content" ? " ('content' has no registry; use item or entitlement)" : ""));
    else if (c.data_type !== "string" && c.data_type !== "json") P("ref_kind applies to string (one reference) or json (a list of references)");
  }
  /* unit and unit_scale */
  if (c.unit !== undefined && typeof c.unit !== "string") P("unit must be text");
  if (c.unit_scale !== undefined) {
    const u = c.unit_scale;
    if (c.data_type !== "number") P("unit_scale applies to number only");
    if (!isObj(u)) P("unit_scale must be { factor, unit, decimals? }");
    else {
      if (!(typeof u.factor === "number" && u.factor > 0 && isFinite(u.factor))) P("unit_scale.factor must be a number above 0");
      if (typeof u.unit !== "string" || !u.unit) P("unit_scale.unit is required: the unit the operator sees");
      if (u.decimals !== undefined && !(Number.isInteger(u.decimals) && u.decimals >= 0 && u.decimals <= 6)) P("unit_scale.decimals must be a whole number from 0 to 6");
    }
  }
  /* feature group */
  if (c.feature !== undefined && (typeof c.feature !== "string" || !CONFIG_KEY.test(c.feature))) P("feature must be a key (snake_case or dotted)");
  if (c.feature_label !== undefined && typeof c.feature_label !== "string") P("feature_label must be text");
  if (c.feature_label && !c.feature) W("feature_label has no effect without feature");
  if (c.is_master !== undefined) {
    if (typeof c.is_master !== "boolean") P("is_master must be true or false");
    else if (c.is_master) {
      if (c.data_type !== "boolean") P("a feature's master knob must be a boolean (data_type 'boolean', not '" + c.data_type + "')");
      if (!c.feature) P("is_master needs the feature it switches (feature: '<key>')");
    }
  }
  /* availability by build */
  const since = c.since_build !== undefined ? c.since_build : c.min_app_version;
  if (c.since_build !== undefined && c.min_app_version !== undefined && c.since_build !== c.min_app_version) P("since_build and its alias min_app_version differ (" + c.since_build + " vs " + c.min_app_version + "); declare one");
  [["since_build", since], ["until_build", c.until_build]].forEach(([n, v]) => { if (v !== undefined && (typeof v !== "string" || !VERSION_RE.test(v))) P(n + " must be a version string such as 1.4.0"); });
  if (typeof since === "string" && typeof c.until_build === "string" && VERSION_RE.test(since) && VERSION_RE.test(c.until_build) && compareVersions(since, c.until_build) > 0) P("since_build (" + since + ") is after until_build (" + c.until_build + ")");
  /* scope */
  const sc = normScope(c);
  if (SCOPE_KINDS.indexOf(sc.scope_kind) < 0) P("scope kind must be one of " + SCOPE_KINDS.join(", "));
  else if (sc.scope_kind !== "none") {
    if (!sc.scope_axis_ref) P("a scoped config needs a scope axis (scope: { kind, axis })");
    else if (ctx.axisKeys.size && !ctx.axisKeys.has(sc.scope_axis_ref)) P("scope axis '" + sc.scope_axis_ref + "' is not declared in scopeAxes (" + Array.from(ctx.axisKeys).join(", ") + ")");
    else if (!ctx.axisKeys.size) W("scope axis '" + sc.scope_axis_ref + "' is not declared: add it to scopeAxes");
  }
  if (c.client_visible !== undefined && typeof c.client_visible !== "boolean") P("client_visible must be true or false");
  if (c.group !== undefined && typeof c.group !== "string") P("group must be text");
  if (c.tags !== undefined && (!Array.isArray(c.tags) || c.tags.some((t) => typeof t !== "string"))) P("tags must be a list of texts");
  if (c.open_values !== undefined && typeof c.open_values !== "boolean") P("open_values must be true or false");
  if (c.localizable !== undefined && typeof c.localizable !== "boolean") P("localizable must be true or false");
  /* safety policy */
  if (c.review !== undefined && c.review !== null) {
    const r = c.review;
    if (!isObj(r)) P("review must be an object { level, approvers, reason_required, why }");
    else {
      Object.keys(r).forEach((n) => { if (["level", "approvers", "reason_required", "why"].indexOf(n) < 0) W("review." + n + " is not a known field and is ignored"); });
      if (REVIEW_LEVELS.indexOf(r.level) < 0) P("review.level must be one of " + REVIEW_LEVELS.join(", "));
      if (r.approvers !== undefined && !(Number.isInteger(r.approvers) && r.approvers >= 1 && r.approvers <= 5)) P("review.approvers must be a whole number from 1 to 5 (the author is the first)");
      else if (r.level === "sensitive" && r.approvers !== undefined && r.approvers < 2) P("a sensitive knob needs review.approvers of at least 2, so with review on nobody schedules a change alone");
      else if (r.level === "standard" && r.approvers !== undefined && r.approvers > 1) W("review.approvers has no effect at level 'standard'");
      if (r.reason_required !== undefined && typeof r.reason_required !== "boolean") P("review.reason_required must be true or false");
      if (r.why !== undefined && typeof r.why !== "string") P("review.why must be text: the sentence the reviewer reads");
      if (r.level === "sensitive" && !r.why) W("review.why is missing; a reviewer sees no reason why this knob needs a second person");
    }
  }
  if (c.max_duration !== undefined && c.max_duration !== null) {
    const d = c.max_duration;
    if (typeof d === "number") { if (!(d > 0 && isFinite(d))) P("max_duration must be above 0"); else W("max_duration as a bare number means hours; write { value: " + d + ", unit: \"hours\" }"); }
    else if (!isObj(d)) P("max_duration must be { value, unit } with unit hours or days, as { value: 3, unit: \"days\" }");
    else {
      if (!(typeof d.value === "number" && d.value > 0 && isFinite(d.value))) P("max_duration.value must be a number above 0");
      if (DURATION_UNITS.indexOf(d.unit) < 0) P("max_duration.unit must be hours or days");
    }
  }
  if (c.must_have_end !== undefined && typeof c.must_have_end !== "boolean") P("must_have_end must be true or false");
  if (c.guardrails !== undefined) {
    W("guardrails are authored on bundles in the console; a definition-level guardrails list is only checked for shape and is not used");
    validateGuardrails(c.guardrails).forEach((m) => P("guardrails: " + m));
  }
  /* allowed values and default */
  if (c.allowed_values !== undefined) {
    if (!Array.isArray(c.allowed_values) || !c.allowed_values.length) P("allowed_values must be a non-empty list of {value, label, effect}");
    else {
      const seen = new Set();
      c.allowed_values.forEach((a, j) => {
        if (!isObj(a) || a.value === undefined) { P("allowed_values[" + j + "].value is required"); return; }
        if (!String(a.label || "").trim()) W("allowed_values[" + j + "].label is missing");
        if (!a.effect) W("allowed_values[" + j + "].effect is missing (what this value does)");
        const sk = safeStringify(a.value); if (seen.has(sk)) P("allowed_values[" + j + "] repeats the value " + sk); seen.add(sk);
        checkValue(c, a.value, true, ctx.opts).forEach((m) => P("allowed_values[" + j + "] " + m));
      });
    }
  }
  if (c["default"] === undefined) { if (VALUELESS.indexOf(c.schema) < 0) W("default is missing"); }
  else checkValue(c, c["default"], false, ctx.opts).forEach((m) => P("default " + m));
  ctx.refWarn.forEach((m) => out.warnings.push(at + ": " + m)); ctx.refWarn.length = 0;
}

/**
 * validateGuardrails(list) -> string[]: shape of a bundle's guardrail list:
 * 0 to 5 of { metric_ref, comparison: control | baseline, threshold_pct (above 0, at most 99), window_days (1 to 14), action: alert | auto_disable }.
 * Whether a metric exists in the registry is the platform's check, not this one.
 */
export function validateGuardrails(list) {
  const out = [];
  if (!Array.isArray(list)) return ["must be a list"];
  if (list.length > 5) out.push("at most 5 guardrails (got " + list.length + ")");
  const seen = new Set();
  list.forEach((g, i) => {
    const at = "guardrails[" + i + "]";
    if (!isObj(g)) { out.push(at + " must be an object"); return; }
    if (typeof g.metric_ref !== "string" || !g.metric_ref) out.push(at + ".metric_ref must name a metric from the registry");
    else if (seen.has(g.metric_ref)) out.push(at + ".metric_ref '" + g.metric_ref + "' is already a guardrail"); else seen.add(g.metric_ref);
    if (!(typeof g.threshold_pct === "number" && g.threshold_pct > 0 && g.threshold_pct <= 99)) out.push(at + ".threshold_pct must be a percentage above 0 and at most 99");
    if (!(Number.isInteger(g.window_days) && g.window_days >= 1 && g.window_days <= 14)) out.push(at + ".window_days must be a whole number from 1 to 14");
    if (GUARDRAIL_COMPARISONS.indexOf(g.comparison) < 0) out.push(at + ".comparison must be one of " + GUARDRAIL_COMPARISONS.join(", "));
    if (GUARDRAIL_ACTIONS.indexOf(g.action) < 0) out.push(at + ".action must be one of " + GUARDRAIL_ACTIONS.join(", "));
  });
  return out;
}

/* registries the manifest itself declares, for reference checks (a warning only: the platform checks references when a value is saved) */
function buildRefs(m) {
  const set = (list, f) => new Set((Array.isArray(list) ? list : []).map((x) => x && (f ? f(x) : x.key)).filter((x) => typeof x === "string"));
  return { item: set(m.items), entitlement: set(m.entitlements), resource: set(m.resources), placement: set(m.placements), product: set(m.products, (x) => x.sku || x.key), action_key: set(m.actionKeys), progress: set(m.progressDefinitions) };
}

/**
 * validateManifest(manifest) -> { ok, problems, warnings }. Every Config Definition field and schema keyword is checked.
 * `problems` block publishing; `warnings` do not. Each message starts with where it is, for example "configs[2] (points): default is above the maximum 100".
 */
export function validateManifest(m) {
  const out = { problems: [], warnings: [] }, problems = out.problems, warnings = out.warnings;
  if (!isObj(m)) return { ok: false, problems: ["manifest must be an object"], warnings };
  Object.keys(m).forEach((k) => { if (k.charAt(0) !== "_" && MANIFEST_SECTIONS.indexOf(k) < 0) warnings.push("unknown manifest section '" + k + "' is ignored (sections: " + MANIFEST_SECTIONS.join(", ") + ")"); });
  const dup = (list, field, label) => { const seen = new Set(); (list || []).forEach((x) => { const k = x && x[field]; if (seen.has(k)) problems.push(label + " '" + k + "' is declared twice"); seen.add(k); }); };
  const arr = (k) => { if (m[k] !== undefined && !Array.isArray(m[k])) problems.push(k + " must be a list"); return Array.isArray(m[k]) ? m[k] : []; };
  const purposes = arr("purposes"), events = arr("events"), props = arr("properties"), roles = arr("roleMappings"), configs = arr("configs"), progress = arr("progressDefinitions"), actions = arr("actionKeys"), axes = arr("scopeAxes");
  const purposeIds = new Set([SYSTEM_PURPOSE].concat(purposes.map((p) => p && p.purpose_id)));
  purposes.forEach((p, i) => {
    const at = "purposes[" + i + "]";
    if (!p || typeof p.purpose_id !== "string" || !EVENT_KEY.test(p.purpose_id)) problems.push(at + ": purpose_id must be snake_case (and not start with $)");
    if (p && p.lawful_basis !== undefined && LAWFUL_BASES.indexOf(p.lawful_basis) < 0) problems.push(at + ": lawful_basis must be one of " + LAWFUL_BASES.join(", "));
    if (p && p.exemption_class !== undefined && EXEMPTION_CLASSES.indexOf(p.exemption_class) < 0) problems.push(at + ": exemption_class must be one of " + EXEMPTION_CLASSES.join(", "));
    if (p && !p.display_name) warnings.push(at + ": display_name is missing");
  });
  dup(purposes, "purpose_id", "Purpose");
  events.forEach((e, i) => {
    const at = "events[" + i + "]";
    if (!e || typeof e.key !== "string" || !EVENT_KEY.test(e.key)) { problems.push(at + ": key must be snake_case, up to 40 characters, without $"); return; }
    if (!e.display_name) warnings.push(at + " (" + e.key + "): display_name is missing");
    if (e.purpose && !purposeIds.has(e.purpose)) warnings.push(at + " (" + e.key + "): purpose '" + e.purpose + "' is not in purposes; it must be passed to init()");
    (e.properties || []).forEach((p, j) => { if (!p || !p.key || PROPERTY_TYPES.indexOf(p.data_type) < 0) problems.push(at + ".properties[" + j + "]: needs key and data_type (" + PROPERTY_TYPES.join(", ") + ")"); });
  });
  dup(events, "key", "Event");
  props.forEach((p, i) => { if (!p || !p.key || PROPERTY_TYPES.indexOf(p.data_type) < 0) problems.push("properties[" + i + "]: needs key and data_type (" + PROPERTY_TYPES.join(", ") + ")"); });
  dup(props, "key", "Property");
  roles.forEach((r, i) => {
    if (!r || typeof r.role !== "string" || r.role[0] !== "$") problems.push("roleMappings[" + i + "]: role must be a $ role");
    if (!r || typeof r.source_event_key !== "string") problems.push("roleMappings[" + i + "]: source_event_key is required");
    else if (r.source_event_key[0] !== "$" && events.length && !events.some((e) => e && e.key === r.source_event_key)) warnings.push("roleMappings[" + i + "]: source event '" + r.source_event_key + "' is not in events");
  });
  axes.forEach((a, i) => {
    if (!a || typeof a.key !== "string" || !EVENT_KEY.test(a.key)) problems.push("scopeAxes[" + i + "]: key must be snake_case");
    else if (typeof a.min === "number" && typeof a.max === "number" && a.min > a.max) problems.push("scopeAxes[" + i + "] (" + a.key + "): min (" + a.min + ") is above max (" + a.max + ")");
  });
  dup(axes, "key", "Scope axis");
  const ctx = { axisKeys: new Set(axes.map((a) => a && a.key).filter(Boolean)), refWarn: [], opts: null };
  ctx.opts = { refs: buildRefs(m), refSink: ctx.refWarn };
  configs.forEach((c, i) => checkConfigDef(c, i, ctx, out));
  dup(configs, "key", "Config");
  checkStoreLinks(configs, problems, warnings);
  /* feature groups: one master per feature */
  const features = {};
  configs.forEach((c) => { if (c && c.feature && typeof c.feature === "string") (features[c.feature] = features[c.feature] || []).push(c); });
  Object.keys(features).forEach((f) => {
    const masters = features[f].filter((c) => c.is_master === true);
    if (masters.length > 1) problems.push("feature '" + f + "' has " + masters.length + " master knobs (" + masters.map((c) => c.key).join(", ") + "); a feature has one on/off switch");
    const labels = Array.from(new Set(features[f].map((c) => c.feature_label).filter(Boolean)));
    if (labels.length > 1) warnings.push("feature '" + f + "' has different feature_label values (" + labels.join(" / ") + "); the console shows one");
  });
  progress.forEach((p, i) => { if (!p || typeof p.key !== "string" || !CONFIG_KEY.test(p.key)) problems.push("progressDefinitions[" + i + "]: key is required (snake_case or dotted)"); });
  dup(progress, "key", "Progress definition");
  progress.forEach((p, i) => { if (p && p.parent_ref && !progress.some((q) => q && q.key === p.parent_ref)) warnings.push("progressDefinitions[" + i + "]: parent_ref '" + p.parent_ref + "' is not declared"); });
  actions.forEach((a, i) => { if (!a || typeof a.key !== "string" || !CONFIG_KEY.test(a.key)) problems.push("actionKeys[" + i + "]: key is required"); });
  dup(actions, "key", "Action key");
  checkResources(arr("resources"), out);
  checkNetwork(arr("achievements"), arr("avatars"), events, out);
  checkCards(arr("cards"), out);
  checkModeration(m.moderation, out);
  checkDiscord(m.discord, out);
  checkApp(m.app, out);
  if (arr("products").length) warnings.push("products: the studio creates products in the console; this section is not published");
  return { ok: problems.length === 0, problems, warnings };
}

/* Resources: anything a player can receive, with an id and a quantity. The image is a file path relative to the manifest;
 * `danboru publish` uploads it and sends its SHA-256. Same rules as the server's publish_resources. */
const RESOURCE_KEY = /^[a-z][a-z0-9_.]{0,39}$/;
const RESOURCE_FIELDS = ["key", "display_name", "description", "stackable", "max_quantity", "image"];
export const RESOURCE_IMAGE = /\.(png|jpe?g|webp)$/i;
function checkResources(list, out) {
  const P = (x) => out.problems.push(x), seen = new Set();
  if (list.length > 500) P("resources: up to 500");
  list.forEach((r, i) => {
    let at = "resources[" + i + "]";
    if (!isObj(r)) { P(at + ": each resource is an object"); return; }
    if (typeof r.key !== "string" || !RESOURCE_KEY.test(r.key)) P(at + ": key is lowercase letters, digits, underscore or dot, up to 40, starting with a letter");
    else { at += " (" + r.key + ")"; if (seen.has(r.key)) P("Resource '" + r.key + "' is declared twice"); seen.add(r.key); }
    Object.keys(r).forEach((k) => { if (k.charAt(0) !== "_" && RESOURCE_FIELDS.indexOf(k) < 0) P(at + ": '" + k + "' is not a resource field (" + RESOURCE_FIELDS.join(", ") + ")"); });
    if (typeof r.display_name !== "string" || !r.display_name.trim() || r.display_name.trim().length > 80) P(at + ": display_name is 1 to 80 characters");
    if (r.description !== undefined && (typeof r.description !== "string" || r.description.length > 500)) P(at + ": description is up to 500 characters");
    if (typeof r.stackable !== "boolean") P(at + ": stackable is true (a quantity) or false (owned or not)");
    if (r.max_quantity !== undefined && (r.stackable !== true || !isWhole(r.max_quantity, 1, 1e12))) P(at + ": max_quantity is a whole number from 1 to 1,000,000,000,000, for a stackable resource only");
    if (typeof r.image !== "string" || !RESOURCE_IMAGE.test(r.image)) P(at + ": image is the path of a .png, .jpg or .webp file, relative to the manifest");
  });
}

/* Player moderation: restriction types only the game can enforce, as `moderation: { restrictions: [{ key, display_name,
 * description? }] }`. The names are the game's own. Same rules as the server's publish_moderation_definitions; `$access` is built in. */
const MODERATION_FIELDS = ["key", "display_name", "description"];
function checkModeration(mod, out) {
  const P = (x) => out.problems.push(x);
  if (mod === undefined) return;
  if (!isObj(mod)) { P("moderation must be an object with a restrictions list"); return; }
  Object.keys(mod).forEach((k) => { if (k.charAt(0) !== "_" && k !== "restrictions") P("moderation: '" + k + "' is not a field (restrictions)"); });
  if (mod.restrictions === undefined) return;
  if (!Array.isArray(mod.restrictions)) { P("moderation.restrictions must be a list"); return; }
  if (mod.restrictions.length > 50) P("moderation.restrictions: up to 50");
  const seen = new Set();
  mod.restrictions.forEach((r, i) => {
    let at = "moderation.restrictions[" + i + "]";
    if (!isObj(r)) { P(at + ": each restriction is an object"); return; }
    if (typeof r.key !== "string" || !RESOURCE_KEY.test(r.key)) P(at + ": key is lowercase letters, digits, underscore or dot, up to 40, starting with a letter");
    else { at += " (" + r.key + ")"; if (seen.has(r.key)) P("Restriction '" + r.key + "' is declared twice"); seen.add(r.key); }
    Object.keys(r).forEach((k) => { if (k.charAt(0) !== "_" && MODERATION_FIELDS.indexOf(k) < 0) P(at + ": '" + k + "' is not a restriction field (" + MODERATION_FIELDS.join(", ") + ")"); });
    if (typeof r.display_name !== "string" || !r.display_name.trim() || r.display_name.trim().length > 80) P(at + ": display_name is 1 to 80 characters");
    if (r.description !== undefined && (typeof r.description !== "string" || r.description.length > 300)) P(at + ": description is up to 300 characters");
  });
}

/* Discord links: the forum channels on the studio's Discord servers where the game's Shing features get their
 * threads, as `discord: { links: [{ server_id, channel_id, tag_id?, posts? }] }`. Only a production publish applies them; the list is
 * the whole set (a link left out is removed; `links: []` removes them all). The post kinds are the platform's milestone kinds. */
export const DISCORD_POST_KINDS = ["first_pledge", "progress", "reached", "funded", "build", "shipped", "lapsed", "extended", "cancelled"];
const DISCORD_ID = /^[0-9]{5,25}$/;
const DISCORD_LINK_FIELDS = ["server_id", "channel_id", "tag_id", "posts"];
function checkDiscord(d, out) {
  const P = (x) => out.problems.push(x);
  if (d === undefined) return;
  if (!isObj(d)) { P("discord must be an object with a links list"); return; }
  Object.keys(d).forEach((k) => { if (k.charAt(0) !== "_" && k !== "links") P("discord: '" + k + "' is not a field (links)"); });
  if (!Array.isArray(d.links)) { P("discord.links must be a list (empty removes every link the manifest made)"); return; }
  if (d.links.length > 20) P("discord.links: up to 20");
  const seen = new Set();
  d.links.forEach((l, i) => {
    const at = "discord.links[" + i + "]";
    if (!isObj(l)) { P(at + ": each link is an object"); return; }
    Object.keys(l).forEach((k) => { if (k.charAt(0) !== "_" && DISCORD_LINK_FIELDS.indexOf(k) < 0) P(at + ": '" + k + "' is not a link field (" + DISCORD_LINK_FIELDS.join(", ") + ")"); });
    ["server_id", "channel_id"].forEach((k) => { if (typeof l[k] !== "string" || !DISCORD_ID.test(l[k])) P(at + ": " + k + " is a Discord id as a string of digits (copy it from Shing Creator > Discord)"); });
    if (l.tag_id !== undefined && l.tag_id !== null && (typeof l.tag_id !== "string" || !DISCORD_ID.test(l.tag_id))) P(at + ": tag_id is a Discord id as a string of digits");
    if (l.posts !== undefined) {
      if (!Array.isArray(l.posts)) P(at + ": posts is a list of milestone kinds (" + DISCORD_POST_KINDS.join(", ") + "); leave it out for all of them, or [] for thread openings only");
      else l.posts.forEach((k) => { if (DISCORD_POST_KINDS.indexOf(k) < 0) P(at + ": '" + k + "' is not a milestone kind (" + DISCORD_POST_KINDS.join(", ") + ")"); });
    }
    const key = [l.server_id, l.channel_id, l.tag_id || ""].join("/");
    if (seen.has(key)) P(at + ": the same server, channel and tag are listed twice");
    seen.add(key);
  });
}

/* Achievements and avatars: declared by the game, unlocked only by a server check: `check: "server"` (the
 * studio's game server reports it with its API key) or `check: "rule"` (Metaru counts or sums an event). Same rules as the server's
 * publish_network_definitions; the per-game points cap is the server's setting (1,000 by default). */
const NETWORK_KEY = RESOURCE_KEY;
const ACHIEVEMENT_FIELDS = ["key", "display_name", "description", "image", "hidden", "points", "check", "rule", "target", "avatar"];
const AVATAR_FIELDS = ["key", "display_name", "image", "unlock"];
const RULE_FIELDS = ["event", "where", "measure", "property", "target"];
const RULE_OPS = ["eq", "neq", "gt", "gte", "lt", "lte"];
export const POINTS_CAP = 1000;
function checkNetwork(achievements, avatars, events, out) {
  const P = (x) => out.problems.push(x), W = (x) => out.warnings.push(x), seenV = new Map(), seenA = new Set(); let total = 0;
  const evKey = /^\$?[a-z][a-z0-9_]{0,39}$/;
  if (avatars.length > 500) P("avatars: up to 500");
  avatars.forEach((v, i) => {
    let at = "avatars[" + i + "]";
    if (!isObj(v)) { P(at + ": each avatar is an object"); return; }
    if (typeof v.key !== "string" || !NETWORK_KEY.test(v.key)) P(at + ": key is lowercase letters, digits, underscore or dot, up to 40, starting with a letter");
    else { at += " (" + v.key + ")"; if (seenV.has(v.key)) P("Avatar '" + v.key + "' is declared twice"); seenV.set(v.key, v.unlock); }
    Object.keys(v).forEach((k) => { if (k.charAt(0) !== "_" && AVATAR_FIELDS.indexOf(k) < 0) P(at + ": '" + k + "' is not an avatar field (" + AVATAR_FIELDS.join(", ") + ")"); });
    if (typeof v.display_name !== "string" || !v.display_name.trim() || v.display_name.trim().length > 80) P(at + ": display_name is 1 to 80 characters");
    if (["achievement", "reward", "game_call"].indexOf(v.unlock) < 0) P(at + ": unlock is achievement, reward (from Shing) or game_call (your game server)");
    if (typeof v.image !== "string" || !/\.(png|webp)$/i.test(v.image)) P(at + ": image is the path of a square .png or .webp file, relative to the manifest (256 to 1024 pixels)");
  });
  if (achievements.length > 500) P("achievements: up to 500");
  achievements.forEach((a, i) => {
    let at = "achievements[" + i + "]";
    if (!isObj(a)) { P(at + ": each achievement is an object"); return; }
    if (typeof a.key !== "string" || !NETWORK_KEY.test(a.key)) P(at + ": key is lowercase letters, digits, underscore or dot, up to 40, starting with a letter");
    else { at += " (" + a.key + ")"; if (seenA.has(a.key)) P("Achievement '" + a.key + "' is declared twice"); seenA.add(a.key); }
    Object.keys(a).forEach((k) => { if (k.charAt(0) !== "_" && ACHIEVEMENT_FIELDS.indexOf(k) < 0) P(at + ": '" + k + "' is not an achievement field (" + ACHIEVEMENT_FIELDS.join(", ") + ")"); });
    if (typeof a.display_name !== "string" || !a.display_name.trim() || a.display_name.trim().length > 80) P(at + ": display_name is 1 to 80 characters");
    if (typeof a.description !== "string" || !a.description.trim() || a.description.trim().length > 300) P(at + ": description is 1 to 300 characters");
    if (a.hidden !== undefined && typeof a.hidden !== "boolean") P(at + ": hidden is true or false");
    if (!isWhole(a.points, 0, 1000)) P(at + ": points is a whole number from 0 to 1000"); else total += a.points;
    if (typeof a.image !== "string" || !RESOURCE_IMAGE.test(a.image)) P(at + ": image is the path of a .png, .jpg or .webp file, relative to the manifest");
    if (a.avatar !== undefined && seenV.get(a.avatar) !== "achievement") P(at + ": avatar '" + a.avatar + "' is not in avatars with unlock achievement");
    if (a.check === "server") {
      if (a.rule !== undefined) P(at + ": only a rule achievement has a rule");
      if (a.target !== undefined && !(typeof a.target === "number" && a.target > 0)) P(at + ": target is a number above 0");
    } else if (a.check === "rule") {
      if (a.target !== undefined) P(at + ": a rule achievement keeps its target inside the rule");
      const r = a.rule;
      if (!isObj(r)) { P(at + ": a rule achievement declares rule: {event, measure, target, where?, property?}"); return; }
      Object.keys(r).forEach((k) => { if (RULE_FIELDS.indexOf(k) < 0) P(at + ": rule field '" + k + "' is not one of " + RULE_FIELDS.join(", ")); });
      if (typeof r.event !== "string" || !evKey.test(r.event)) P(at + ": rule.event is an event key");
      else if (r.event[0] !== "$" && events.length && !events.some((e) => e && e.key === r.event)) W(at + ": rule.event '" + r.event + "' is not in events");
      if (r.measure !== "count" && r.measure !== "sum") P(at + ": rule.measure is count or sum");
      if (r.measure === "sum" && (typeof r.property !== "string" || !evKey.test(r.property))) P(at + ": a sum rule names a numeric property");
      if (r.measure === "count" && r.property !== undefined) P(at + ": only a sum rule names a property");
      if (!(typeof r.target === "number" && r.target > 0 && r.target <= 1e12)) P(at + ": rule.target is a number above 0");
      if (r.where !== undefined) {
        if (!Array.isArray(r.where) || r.where.length > 5) P(at + ": rule.where is a list of up to 5 conditions");
        else r.where.forEach((c, j) => {
          const ct = at + ": rule.where[" + j + "]";
          if (!isObj(c) || typeof c.property !== "string" || !evKey.test(c.property)) { P(ct + " names a property"); return; }
          if (RULE_OPS.indexOf(c.op) < 0) P(ct + ": op is one of " + RULE_OPS.join(", "));
          if (["string", "number", "boolean"].indexOf(typeof c.value) < 0) P(ct + ": value is a string, number or boolean");
          if (["gt", "gte", "lt", "lte"].indexOf(c.op) >= 0 && typeof c.value !== "number") P(ct + ": a comparison needs a number");
        });
      }
    } else P(at + ": check is server (your game server reports it) or rule (checked from events)");
  });
  if (total > POINTS_CAP) P("achievements add up to " + total + " points; a game may have at most " + POINTS_CAP);
}

/* Cards: declared by the game, published with achievements and avatars. A studio attaches one to each Shing Feature;
 * each backer gets a numbered copy, shown on the platform and listed to the game in rewards.pending() (kind "card", with its serial).
 * The image is a portrait .png or .webp; its pixel size (at least 256 wide, height 1.3 to 1.5 times the width, at most 1024 a side)
 * is checked by the server, which reads the uploaded file: this checker does not read image files. The list is the whole set:
 * a card left out is retired (refused while a Feature open for pledges carries it); without a `cards` key cards are left as they are. */
const CARD_FIELDS = ["key", "display_name", "image"];
function checkCards(cards, out) {
  const P = (x) => out.problems.push(x), seen = new Set();
  if (cards.length > 500) P("cards: up to 500");
  cards.forEach((c, i) => {
    let at = "cards[" + i + "]";
    if (!isObj(c)) { P(at + ": each card is an object"); return; }
    if (typeof c.key !== "string" || !NETWORK_KEY.test(c.key)) P(at + ": key is lowercase letters, digits, underscore or dot, up to 40, starting with a letter");
    else { at += " (" + c.key + ")"; if (seen.has(c.key)) P("Card '" + c.key + "' is declared twice"); seen.add(c.key); }
    Object.keys(c).forEach((k) => { if (k.charAt(0) !== "_" && CARD_FIELDS.indexOf(k) < 0) P(at + ": '" + k + "' is not a card field (" + CARD_FIELDS.join(", ") + ")"); });
    if (typeof c.display_name !== "string" || !c.display_name.trim() || c.display_name.trim().length > 80) P(at + ": display_name is 1 to 80 characters");
    if (typeof c.image !== "string" || !/\.(png|webp)$/i.test(c.image)) P(at + ": image is the path of a portrait .png or .webp file, relative to the manifest (256 pixels wide or more, 1.3 to 1.5 times as tall, up to 1024)");
  });
}

/* App details and the store page (app.listing). The listing rules are the server's; the tag and platform keys come from two public lists
 * (rpc/shing_categories and rpc/listing_platforms), checked by checkListingOnline when an API address is known. */
export const APP_FIELDS = ["display_name", "description", "icon", "website_url", "platforms", "listing"];
export const LISTING_FIELDS = ["pitch", "status", "description", "features", "tags", "platforms", "links", "cover", "screenshots", "video"];
export const LISTING_LINKS = { steam: "store.steampowered.com", itch: "<name>.itch.io", epic: "store.epicgames.com", website: "any https address" };
export const LISTING_LIMITS = { pitch: 300, status: 40, description: 8000, features: 10, featureChars: 160, screenshots: 5, tags: 3, platforms: 20 };
const LISTING_IMAGE = /\.(png|jpe?g|webp)$/i;
const linkHostOk = { steam: (h) => h === "store.steampowered.com", itch: (h) => /^[a-z0-9-]+\.itch\.io$/.test(h), epic: (h) => h === "store.epicgames.com", website: () => true };
const YOUTUBE_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"];
function httpsHost(u) { try { const x = new URL(u); return x.protocol === "https:" && x.hostname ? x.hostname.toLowerCase() : null; } catch (e) { return null; } }
function checkApp(app, out) {
  const P = (x) => out.problems.push(x), W = (x) => out.warnings.push(x);
  if (app === undefined) return;
  if (!isObj(app)) { P("app must be an object"); return; }
  Object.keys(app).forEach((k) => { if (k.charAt(0) !== "_" && APP_FIELDS.indexOf(k) < 0) W("app: '" + k + "' is not an app field and is ignored (fields: " + APP_FIELDS.join(", ") + ")"); });
  if (app.listing !== undefined) checkListing(app.listing, P, W);
}
function checkListing(l, P, W) {
  const at = "app.listing";
  if (!isObj(l)) { P(at + " must be an object"); return; }
  Object.keys(l).forEach((k) => { if (k.charAt(0) !== "_" && LISTING_FIELDS.indexOf(k) < 0) P(at + ": '" + k + "' is not a listing field (fields: " + LISTING_FIELDS.join(", ") + ")"); });
  ["pitch", "status", "description"].forEach((k) => {
    if (l[k] === undefined) return;
    if (typeof l[k] !== "string") P(at + "." + k + " is text");
    else if (l[k].length > LISTING_LIMITS[k]) P(at + "." + k + " is up to " + LISTING_LIMITS[k] + " characters (it has " + l[k].length + ")");
  });
  if (l.features !== undefined) {
    if (!Array.isArray(l.features)) P(at + ".features is a list of lines");
    else {
      if (l.features.length > LISTING_LIMITS.features) P(at + ".features: up to " + LISTING_LIMITS.features + " lines (it has " + l.features.length + ")");
      l.features.forEach((f, i) => { if (typeof f !== "string" || !f.trim() || f.length > LISTING_LIMITS.featureChars) P(at + ".features[" + i + "] is 1 to " + LISTING_LIMITS.featureChars + " characters"); });
    }
  }
  const keyList = (k, max, what) => {
    if (l[k] === undefined) return;
    if (!Array.isArray(l[k])) { P(at + "." + k + " is a list of " + what + " keys"); return; }
    if (l[k].length > max) P(at + "." + k + ": up to " + max + " (it has " + l[k].length + ")");
    const seen = new Set();
    l[k].forEach((t, i) => {
      if (typeof t !== "string" || !t.trim()) P(at + "." + k + "[" + i + "] is a " + what + " key (text)");
      else { if (seen.has(t)) P(at + "." + k + ": '" + t + "' is listed twice"); seen.add(t); }
    });
  };
  keyList("tags", LISTING_LIMITS.tags, "category");
  keyList("platforms", LISTING_LIMITS.platforms, "platform");
  if (l.links !== undefined) {
    if (!isObj(l.links)) P(at + ".links is an object (keys: " + Object.keys(LISTING_LINKS).join(", ") + ")");
    else Object.keys(l.links).forEach((k) => {
      if (!linkHostOk[k]) { P(at + ".links: '" + k + "' is not a link key (keys: " + Object.keys(LISTING_LINKS).join(", ") + ")"); return; }
      const v = l.links[k];
      if (v === "" || v === null) return;   /* clears the link */
      const host = typeof v === "string" ? httpsHost(v) : null;
      if (!host) P(at + ".links." + k + " is an https:// address");
      else if (!linkHostOk[k](host)) P(at + ".links." + k + " must be on " + LISTING_LINKS[k] + " (it is on " + host + ")");
    });
  }
  if (l.cover !== undefined && (typeof l.cover !== "string" || !LISTING_IMAGE.test(l.cover))) P(at + ".cover is the path of a .png, .jpg or .webp file, relative to the manifest");
  if (l.screenshots !== undefined) {
    if (!Array.isArray(l.screenshots)) P(at + ".screenshots is a list of image paths");
    else {
      if (l.screenshots.length > LISTING_LIMITS.screenshots) P(at + ".screenshots: up to " + LISTING_LIMITS.screenshots + " (it has " + l.screenshots.length + ")");
      l.screenshots.forEach((s, i) => { if (typeof s !== "string" || !LISTING_IMAGE.test(s)) P(at + ".screenshots[" + i + "] is the path of a .png, .jpg or .webp file, relative to the manifest"); });
    }
  }
  if (l.video !== undefined) {
    const v = l.video, shape = at + ".video is { youtube: \"https://...\" } or { file: \"path/to/video.mp4\" }";
    const yt = (u) => { const h = httpsHost(u); if (!h) P(at + ".video.youtube is an https:// address"); else if (YOUTUBE_HOSTS.indexOf(h) < 0) W(at + ".video.youtube is on " + h + ", not a YouTube address"); };
    if (typeof v === "string") yt(v);
    else if (!isObj(v)) P(shape);
    else {
      const keys = Object.keys(v).filter((k) => k.charAt(0) !== "_");
      if (keys.length !== 1 || (keys[0] !== "youtube" && keys[0] !== "file")) P(shape);
      else if (keys[0] === "youtube") { if (typeof v.youtube !== "string") P(shape); else yt(v.youtube); }
      else if (typeof v.file !== "string" || !/\.mp4$/i.test(v.file)) P(at + ".video.file is the path of an .mp4 file, relative to the manifest");
    }
  }
}

/**
 * checkListingOnline({ listing, apiUrl, apiKey, fetch? }) -> { problems, warnings }: the listing's tags and platform keys against the
 * server's two public lists (rpc/shing_categories and rpc/listing_platforms). A list that cannot be read is a warning, not a problem.
 */
export async function checkListingOnline(o) {
  const out = { problems: [], warnings: [] }, l = o && o.listing;
  if (!isObj(l)) return out;
  const f = o.fetch || globalThis.fetch, api = String(o.apiUrl || "").replace(/\/+$/, "");
  const want = [["tags", "shing_categories", "category_key", "category"], ["platforms", "listing_platforms", "platform_key", "platform"]]
    .filter(([field]) => Array.isArray(l[field]) && l[field].some((x) => typeof x === "string" && x));
  if (!want.length) return out;
  if (!api || !o.apiKey) { out.warnings.push("app.listing: tags and platforms were not checked online (no API address or public API key)"); return out; }
  for (const [field, fn, keyName, what] of want) {
    let res, body = null;
    try { res = await f(api + "/rest/v1/rpc/" + fn, { method: "POST", headers: { "Content-Type": "application/json", apikey: o.apiKey, Authorization: "Bearer " + o.apiKey }, body: "{}" }); try { body = await res.json(); } catch (e) { /* not JSON */ } }
    catch (e) { out.warnings.push("app.listing." + field + ": not checked online, cannot reach " + api); continue; }
    if (res.status !== 200 || !Array.isArray(body)) { out.warnings.push("app.listing." + field + ": not checked online (" + fn + " answered HTTP " + res.status + ")"); continue; }
    const allowed = body.map((x) => x && x[keyName]).filter((x) => typeof x === "string");
    l[field].forEach((k) => {
      if (typeof k !== "string" || allowed.indexOf(k) >= 0) return;
      out.problems.push("app.listing." + field + ": '" + k + "' is not a " + what + " key; " + (allowed.length ? "choose from " + allowed.join(", ") : "the server's list is empty"));
    });
  }
  return out;
}

/* ------------------------------------------------------------ normalisation, canonical JSON and hash */
export function normalizeManifest(m) {
  const out = clone(m);
  const strip = (o) => { if (isObj(o)) delete o._comment; return o; };
  strip(out);
  Object.keys(out).forEach((k) => { if (Array.isArray(out[k])) out[k].forEach(strip); });
  if (out.configs) out.configs = out.configs.map((c) => {
    const n = Object.assign({}, c, normScope(c));
    delete n.scope; delete n.note;
    if (n.min_app_version !== undefined) { if (n.since_build === undefined) n.since_build = n.min_app_version; delete n.min_app_version; }
    if (n.client_visible === undefined) n.client_visible = true;
    return n;
  });
  return out;
}
export function canonicalJson(o) {
  if (o === null || typeof o !== "object") return JSON.stringify(o);
  if (Array.isArray(o)) return "[" + o.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(o[k])).join(",") + "}";
}
export function fnv(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
export async function defaultSha256(text) {
  const c = globalThis.crypto;
  if (c && c.subtle) { const d = await c.subtle.digest("SHA-256", new TextEncoder().encode(text)); return "sha256:" + Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, "0")).join(""); }
  return "fnv1a:" + fnv(text);   /* no Web Crypto (insecure context): weaker hash, still stable */
}
/** hashManifest(manifest, sha256?) -> "sha256:<hex>": the idempotency hash register() uses and `danboru hash` prints */
export function hashManifest(manifest, sha256) { return (sha256 || defaultSha256)(canonicalJson(normalizeManifest(manifest))); }
