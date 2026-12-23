/* Danboru developer tools: manifest diff, TypeScript key generation and the init scaffold.
 * Pure functions used by bin/danboru.mjs. Not imported by the browser SDK, so they add nothing to the page weight.
 * No game vocabulary lives here.
 */
import { normalizeManifest, schemaOf, compareVersions, safeStringify, VALUELESS } from "./manifest.js";

export { normalizeManifest, canonicalJson } from "./manifest.js";

const eq = (a, b) => safeStringify(a) === safeStringify(b);
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const num = (x) => typeof x === "number";

/* ------------------------------------------------------------ diff */
/**
 * diffManifests(oldManifest, newManifest) -> { breaking: Change[], nonBreaking: Change[], summary }
 * Change = { kind, section, key, field?, message, safety? }
 * Breaking = a value that was valid or a knob that existed can stop working: a knob removed, a type changed, a range narrowed,
 * allowed values removed, a rule or schema requirement added, a build window shrunk, a knob hidden from the client.
 * `safety: true` marks a loosening of the game's own safety policy (review, max_duration, must_have_end); that is not breaking for
 * clients but a reviewer should read it.
 */
export function diffManifests(a, b) {
  const O = normalizeManifest(a || {}), N = normalizeManifest(b || {});
  const breaking = [], nonBreaking = [];
  const add = (list, section, key, kind, message, extra) => list.push(Object.assign({ kind, section, key, message }, extra || {}));

  /* configs: field by field */
  const byKey = (list) => { const m = {}; (list || []).forEach((c) => { if (c && c.key) m[c.key] = c; }); return m; };
  const oc = byKey(O.configs), nc = byKey(N.configs);
  Object.keys(oc).forEach((k) => { if (!nc[k]) add(breaking, "configs", k, "removed", "knob '" + k + "' was removed (running events may still reference it; the platform retires it)"); });
  Object.keys(nc).forEach((k) => { if (!oc[k]) add(nonBreaking, "configs", k, "added", "knob '" + k + "' was added"); });
  Object.keys(nc).forEach((k) => { if (oc[k]) diffConfig(oc[k], nc[k], (list, field, msg, extra) => add(list === "b" ? breaking : nonBreaking, "configs", k, "changed", k + (field ? "." + field : "") + ": " + msg, Object.assign({ field }, extra || {}))); });

  /* other sections: removals are breaking (retired while referenced), additions and edits are not */
  [["events", "key"], ["properties", "key"], ["roleMappings", "role"], ["progressDefinitions", "key"], ["actionKeys", "key"], ["scopeAxes", "key"], ["purposes", "purpose_id"], ["items", "key"], ["entitlements", "key"], ["placements", "key"], ["products", "sku"]].forEach(([section, idf]) => {
    const idOf = (x) => (x && (x[idf] !== undefined ? x[idf] : x.key));
    const om = {}, nm = {};
    (O[section] || []).forEach((x) => { if (x) om[idOf(x) + (section === "roleMappings" ? "|" + x.source_event_key : "")] = x; });
    (N[section] || []).forEach((x) => { if (x) nm[idOf(x) + (section === "roleMappings" ? "|" + x.source_event_key : "")] = x; });
    Object.keys(om).forEach((k) => {
      if (!nm[k]) add(breaking, section, k, "removed", section + " '" + k + "' was removed (retired by the platform while anything references it)");
      else if (!eq(om[k], nm[k])) add(nonBreaking, section, k, "changed", section + " '" + k + "' changed");
    });
    Object.keys(nm).forEach((k) => { if (!om[k]) add(nonBreaking, section, k, "added", section + " '" + k + "' was added"); });
  });
  if (!eq(O.app, N.app) && (O.app || N.app)) add(nonBreaking, "app", "app", "changed", "app details changed");
  if (!eq(O.profile, N.profile) && (O.profile || N.profile)) add(nonBreaking, "profile", "profile", "changed", "profile schema changed");
  return { breaking, nonBreaking, summary: { breaking: breaking.length, nonBreaking: nonBreaking.length } };
}

function diffConfig(o, n, emit) {
  const B = (field, msg, extra) => emit("b", field, msg, extra), N = (field, msg, extra) => emit("n", field, msg, extra);
  if (o.data_type !== n.data_type) { B("data_type", "type changed from " + o.data_type + " to " + n.data_type); return; }
  if (o.schema !== n.schema) { B("schema", "kind changed from " + (o.schema || "none") + " to " + (n.schema || "none")); return; }
  if (n.schema === "$placement" && isObj(o.placement) && isObj(n.placement) && !eq(o.placement, n.placement)) {
    const op = o.placement, np = n.placement, gone = (op.layouts || []).filter((l) => (np.layouts || []).indexOf(l) < 0), more = (np.layouts || []).filter((l) => (op.layouts || []).indexOf(l) < 0);
    if (op.shop !== np.shop) B("placement.shop", "moved from the shop " + op.shop + " to " + np.shop + " (its offers stay with the old shop)");
    if (gone.length) B("placement.layouts", "layouts no longer allowed: " + gone.join(", ") + " (offers that use them are not delivered)");
    if (more.length) N("placement.layouts", "layouts added: " + more.join(", "));
    if (num(op.max_offers) && num(np.max_offers) && np.max_offers < op.max_offers) B("placement.max_offers", "lowered from " + op.max_offers + " to " + np.max_offers + " (offers past it are not delivered)");
    else if (op.max_offers !== np.max_offers) N("placement.max_offers", "raised from " + op.max_offers + " to " + np.max_offers);
    if (op.display !== np.display) N("placement.display", "changed from " + op.display + " to " + np.display);
  }
  if (n.schema === "$shop" && !eq(o.shop, n.shop)) N("shop", "screens changed");
  if (n.schema === "$screen" && !eq(o.screen, n.screen)) N("screen", "the picture, sections or marks changed (players receive none of them)");
  const oc = o.constraints || {}, nc = n.constraints || {};
  /* lower bounds (min, min_length, min_items): raising or adding narrows; upper bounds: lowering or adding narrows */
  [["min", "minimum"], ["min_length", "minimum length"], ["min_items", "minimum list length"]].forEach(([f, label]) => {
    if (eq(oc[f], nc[f])) return;
    if (nc[f] === undefined) N("constraints." + f, label + " removed (range widened)");
    else if (oc[f] === undefined || (num(oc[f]) && num(nc[f]) && nc[f] > oc[f])) B("constraints." + f, label + (oc[f] === undefined ? " added: " : " raised from " + oc[f] + " to ") + nc[f] + " (range narrowed)");
    else N("constraints." + f, label + " lowered from " + oc[f] + " to " + nc[f] + " (range widened)");
  });
  [["max", "maximum"], ["max_length", "maximum length"], ["max_items", "maximum list length"]].forEach(([f, label]) => {
    if (eq(oc[f], nc[f])) return;
    if (nc[f] === undefined) N("constraints." + f, label + " removed (range widened)");
    else if (oc[f] === undefined || (num(oc[f]) && num(nc[f]) && nc[f] < oc[f])) B("constraints." + f, label + (oc[f] === undefined ? " added: " : " lowered from " + oc[f] + " to ") + nc[f] + " (range narrowed)");
    else N("constraints." + f, label + " raised from " + oc[f] + " to " + nc[f] + " (range widened)");
  });
  if (!eq(oc.step, nc.step)) {
    if (nc.step === undefined) N("constraints.step", "step removed (any value in range is allowed)");
    else if (oc.step === undefined) B("constraints.step", "step added: " + nc.step + " (values off the step were valid before)");
    else if (num(oc.step) && num(nc.step) && nc.step > 0 && Math.abs(oc.step / nc.step - Math.round(oc.step / nc.step)) < 1e-9 && eq(oc.min, nc.min)) N("constraints.step", "step refined from " + oc.step + " to " + nc.step + " (every old value is still valid)");
    else B("constraints.step", "step changed from " + oc.step + " to " + nc.step);
  }
  if (!oc.integer_only && nc.integer_only) B("constraints.integer_only", "whole numbers only (fractions were valid before)");
  else if (oc.integer_only && !nc.integer_only) N("constraints.integer_only", "fractions now allowed");
  if (!eq(oc.regex, nc.regex)) { if (nc.regex === undefined) N("constraints.regex", "pattern removed"); else B("constraints.regex", "pattern " + (oc.regex === undefined ? "added" : "changed") + " (the diff cannot prove old values still match)"); }
  if (!eq(oc["enum"], nc["enum"])) {
    if (nc["enum"] === undefined) N("constraints.enum", "enum removed");
    else if (oc["enum"] === undefined) B("constraints.enum", "enum added (any value was valid before)");
    else { const gone = oc["enum"].filter((v) => !nc["enum"].some((w) => eq(v, w))); if (gone.length) B("constraints.enum", "values removed from enum: " + gone.map(safeStringify).join(", ")); else N("constraints.enum", "values added to enum"); }
  }
  /* allowed values */
  const oav = o.allowed_values, nav = n.allowed_values;
  if (!eq(oav, nav) || !!o.open_values !== !!n.open_values) {
    if (!oav && nav && !n.open_values) B("allowed_values", "allowed_values added: only " + nav.length + " values remain valid");
    else if (oav && !nav) N("allowed_values", "allowed_values removed (any value in range is valid)");
    else if (oav && nav) {
      const gone = oav.filter((a) => !nav.some((x) => eq(a.value, x.value)));
      if (gone.length && !n.open_values) B("allowed_values", "values removed: " + gone.map((a) => safeStringify(a.value)).join(", "));
      else if (!!o.open_values !== !!n.open_values && !n.open_values) B("open_values", "open_values turned off: values outside the list are no longer valid");
      else N("allowed_values", "labels or values added (no value was removed)");
    }
  }
  /* schema and rules */
  if (!eq(o.json_schema, n.json_schema)) {
    if (typeof o.json_schema === "string" || typeof n.json_schema === "string") B("json_schema", "schema reference changed");
    else { const sc = []; diffSchema(schemaOf(o), schemaOf(n), "", sc); sc.filter((x) => x.b).forEach((x) => B("json_schema", x.m)); if (!sc.some((x) => x.b)) N("json_schema", sc.length ? "schema widened or edited: " + sc.map((x) => x.m).join("; ") : "schema changed (labels only)"); }
  }
  if (!eq(o.rules, n.rules)) {
    const oRules = (o.rules || []).map(safeStringify), added = (n.rules || []).filter((r) => oRules.indexOf(safeStringify(r)) < 0);
    if (added.length) B("rules", "rule added or changed: " + added.map((r) => r.rule).join(", ")); else N("rules", "rule removed (value checks relaxed)");
  }
  if (o.scope_kind !== n.scope_kind || o.scope_axis_ref !== n.scope_axis_ref) B("scope", "scope changed from " + (o.scope_kind || "none") + (o.scope_axis_ref ? " on " + o.scope_axis_ref : "") + " to " + (n.scope_kind || "none") + (n.scope_axis_ref ? " on " + n.scope_axis_ref : ""));
  if (o.ref_kind !== n.ref_kind) B("ref_kind", "reference kind changed from " + (o.ref_kind || "none") + " to " + (n.ref_kind || "none"));
  /* availability by build */
  if (!eq(o.since_build, n.since_build)) {
    if (n.since_build === undefined || (o.since_build !== undefined && compareVersions(n.since_build, o.since_build) < 0)) N("since_build", "since_build lowered or removed (declares the knob in older builds: confirm they contain it)");
    else B("since_build", "since_build " + (o.since_build === undefined ? "added: " : "raised to ") + n.since_build + " (the knob no longer exists in earlier builds)");
  }
  if (!eq(o.until_build, n.until_build)) {
    if (n.until_build === undefined || (o.until_build !== undefined && compareVersions(n.until_build, o.until_build) > 0)) N("until_build", "until_build raised or removed");
    else B("until_build", "until_build " + (o.until_build === undefined ? "added: " : "lowered to ") + n.until_build + " (the knob stops existing in later builds)");
  }
  if (o.client_visible !== false && n.client_visible === false) B("client_visible", "no longer sent to the client: get() returns the coded default; read it through the server API");
  else if (o.client_visible === false && n.client_visible !== false) N("client_visible", "now sent to the client (players can read the value)");
  if (o.feature !== n.feature || !!o.is_master !== !!n.is_master) B("feature", "feature grouping changed (feature " + (o.feature || "none") + " to " + (n.feature || "none") + ", master " + !!o.is_master + " to " + !!n.is_master + ")");
  if (!eq(o.feature_label, n.feature_label)) N("feature_label", "feature label changed");
  /* safety policy: loosening is flagged */
  const lvl = (c) => (c.review && c.review.level === "sensitive" ? Math.max(2, c.review.approvers || 2) : 1);
  if (lvl(n) < lvl(o)) N("review", "review loosened (sign-offs " + lvl(o) + " to " + lvl(n) + ")", { safety: true });
  else if (lvl(n) > lvl(o)) N("review", "review tightened (sign-offs " + lvl(o) + " to " + lvl(n) + ")", { safety: true });
  const hours = (c) => (c.max_duration ? (isObj(c.max_duration) ? c.max_duration.value * (c.max_duration.unit === "days" ? 24 : 1) : c.max_duration) : Infinity);
  if (hours(n) > hours(o)) N("max_duration", "max_duration loosened or removed", { safety: true });
  else if (hours(n) < hours(o)) N("max_duration", "max_duration tightened", { safety: true });
  if (o.must_have_end && !n.must_have_end) N("must_have_end", "must_have_end removed", { safety: true });
  else if (!o.must_have_end && n.must_have_end) N("must_have_end", "must_have_end added", { safety: true });
  /* cosmetic and informational */
  if (!eq(o.default, n.default)) N("default", "default changed from " + safeStringify(o.default) + " to " + safeStringify(n.default) + " (keep the game's coded default in step)");
  ["display_name", "description", "behaviour", "unit", "unit_scale", "group", "tags", "localizable"].forEach((f) => { if (!eq(o[f], n[f])) N(f, f + " changed" + (f === "behaviour" ? " (check the meaning did not change)" : "")); });
}

/* schema diff: collects { b: boolean, m: message } for the keywords that can invalidate an old value */
function diffSchema(o, n, path, out) {
  const at = path || "(root)", B = (m) => out.push({ b: true, m: at + ": " + m }), N = (m) => out.push({ b: false, m: at + ": " + m });
  if (!o && !n) return;
  if (!o) { B("schema added"); return; }
  if (!n) { N("schema removed"); return; }
  if (o.type !== n.type) { B("type changed from " + o.type + " to " + n.type); return; }
  [["minimum", 1], ["minItems", 1], ["minLength", 1], ["maximum", -1], ["maxItems", -1], ["maxLength", -1]].forEach(([k, dir]) => {
    if (eq(o[k], n[k])) return;
    if (n[k] === undefined) N(k + " removed");
    else if (o[k] === undefined || (n[k] - o[k]) * dir > 0) B(k + " " + (o[k] === undefined ? "added" : "tightened") + ": " + n[k]);
    else N(k + " widened");
  });
  if (!eq(o["enum"], n["enum"])) { if (n["enum"] === undefined) N("enum removed"); else if (o["enum"] === undefined || o["enum"].some((v) => !n["enum"].some((w) => eq(v, w)))) B("enum narrowed"); else N("enum extended"); }
  if (!eq(o.pattern, n.pattern)) { if (n.pattern === undefined) N("pattern removed"); else B("pattern added or changed"); }
  const st = (s) => s.multipleOf || s["x-step"];
  if (!eq(st(o), st(n))) { if (st(n) === undefined) N("step removed"); else B("step added or changed"); }
  if (!eq(o["x-ref"], n["x-ref"])) { if (n["x-ref"] === undefined) N("x-ref removed"); else B("x-ref added or changed"); }
  if (!o.uniqueItems && n.uniqueItems) B("uniqueItems added");
  if (o.additionalProperties !== false && n.additionalProperties === false) B("additionalProperties turned off");
  const orx = (o["x-rules"] || []).map(safeStringify);
  (n["x-rules"] || []).forEach((r) => { if (orx.indexOf(safeStringify(r)) < 0) B("rule added or changed: " + r.rule); });
  if (n["x-show-if"] && !eq(o["x-show-if"], n["x-show-if"])) B("x-show-if changed");
  const oreq = o.required || [], nreq = n.required || [];
  nreq.filter((k) => oreq.indexOf(k) < 0).forEach((k) => B("'" + k + "' became required"));
  const op = o.properties || {}, np = n.properties || {};
  Object.keys(op).forEach((k) => { if (!(k in np)) B("property '" + k + "' removed"); else diffSchema(op[k], np[k], at === "(root)" ? k : at + "." + k, out); });
  Object.keys(np).forEach((k) => { if (!(k in op)) N("property '" + k + "' added" + (nreq.indexOf(k) >= 0 ? "" : " (optional)")); });
  if (o.items || n.items) diffSchema(o.items, n.items, at + "[]", out);
}

/* ------------------------------------------------------------ TypeScript key generation */
const ident = (s) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s) ? s : JSON.stringify(s));
const lit = (v) => JSON.stringify(v);

function schemaToTs(s, indent) {
  if (!isObj(s)) return "Json";
  const pad = "  ".repeat(indent);
  if (s["enum"] && s["enum"].length && (s.type === "string" || s.type === "number" || s.type === "integer")) return s["enum"].map(lit).join(" | ");
  switch (s.type) {
    case "string": return s.localizable ? "string | Record<string, string>" : "string";
    case "number": case "integer": return "number";
    case "boolean": return "boolean";
    case "array": return (isObj(s.items) && (s.items.type === "object" || (s.items["enum"] && s.items["enum"].length)) ? "Array<" + schemaToTs(s.items, indent) + ">" : schemaToTs(s.items, indent) + "[]");
    case "object": {
      const props = s.properties || {}, req = s.required || [], keys = Object.keys(props);
      if (!keys.length) return "{ [key: string]: Json }";
      const lines = keys.map((k) => {
        const ps = props[k], hidden = isObj(ps) && ps["x-show-if"];
        const optional = req.indexOf(k) < 0 || hidden ? "?" : "";
        return pad + "  " + ident(k) + optional + ": " + schemaToTs(ps, indent + 1) + ";";
      });
      return "{\n" + lines.join("\n") + "\n" + pad + "}";
    }
    default: return "Json";
  }
}
/** the TypeScript type of the value get() returns for a definition */
export function tsTypeOf(def) {
  const t = def.data_type;
  if (def.allowed_values && def.allowed_values.length && !def.open_values && (t === "string" || t === "number")) return def.allowed_values.map((a) => lit(a.value)).join(" | ");
  if (t === "string") return def.constraints && def.constraints["enum"] && def.constraints["enum"].length && !def.open_values ? def.constraints["enum"].map(lit).join(" | ") : "string";
  if (t === "number") return def.constraints && def.constraints["enum"] && def.constraints["enum"].length ? def.constraints["enum"].map(lit).join(" | ") : "number";
  if (t === "boolean") return "boolean";
  const sch = schemaOf(def);
  if (typeof def.json_schema === "string") return def.json_schema === "$motd_payload" ? "MotdPayload | null" : "Json";
  return sch ? schemaToTs(sch, 2) : "Json";
}
function docLine(def) {
  const bits = [];
  if (def.behaviour) bits.push(def.behaviour);
  const c = def.constraints || {}, facts = [];
  if (def.default !== undefined && def.data_type !== "json") facts.push("default " + safeStringify(def.default));
  if (c.min !== undefined || c.max !== undefined) facts.push("range " + (c.min === undefined ? "..." : c.min) + " to " + (c.max === undefined ? "..." : c.max) + (def.unit ? " " + def.unit : ""));
  if (c.step) facts.push("step " + c.step);
  if (def.since_build) facts.push("since build " + def.since_build);
  if (def.client_visible === false) facts.push("server-side only: get() returns the coded default");
  if (facts.length) bits.push("(" + facts.join("; ") + ")");
  return bits.join(" ").replace(/\*\//g, "* /");
}

/**
 * generateTypes(manifest, { module, source }) -> string: a .d.ts that augments the SDK module so get("key", default) is checked and
 * autocompletes, getKnobGroup("feature") returns typed knobs, and scope axes are typed.
 */
export function generateTypes(manifest, options) {
  const o = options || {}, mod = o.module || "@danboru/web-sdk", m = normalizeManifest(manifest || {});
  const configs = (m.configs || []).filter((c) => c && c.key && c.data_type && VALUELESS.indexOf(c.schema) < 0);   /* get() has nothing to return for a Layout, shop, placement or screen */
  const lines = [];
  lines.push("/* Generated by `danboru types`" + (o.source ? " from " + o.source : "") + ". Do not edit; regenerate when the manifest changes. */");
  lines.push("import \"" + mod + "\";");
  lines.push("");
  lines.push("declare module \"" + mod + "\" {");
  lines.push("  /** every knob the manifest declares, with the type get() returns */");
  lines.push("  interface ConfigKeys {");
  configs.forEach((c) => {
    const d = docLine(c);
    if (d) lines.push("    /** " + d + " */");
    lines.push("    " + ident(c.key) + ": " + tsTypeOf(c) + ";");
  });
  lines.push("  }");
  const feats = {};
  configs.forEach((c) => { if (c.feature) (feats[c.feature] = feats[c.feature] || []).push(c); });
  lines.push("  /** knobs per feature group, for getKnobGroup() */");
  lines.push("  interface KnobGroups {");
  Object.keys(feats).forEach((f) => {
    lines.push("    " + ident(f) + ": {");
    feats[f].forEach((c) => lines.push("      " + ident(c.key) + ": " + tsTypeOf(c).replace(/\n/g, "\n      ") + ";"));
    lines.push("    };");
  });
  lines.push("  }");
  const axes = m.scopeAxes || [];
  lines.push("  /** scope axes declared by the manifest, for the third argument of get() */");
  lines.push("  interface ScopeAxes {");
  axes.forEach((a) => lines.push("    " + ident(a.key) + ": number;"));
  lines.push("  }");
  lines.push("}");
  lines.push("");
  lines.push("export {};");
  lines.push("");
  return lines.join("\n");
}

/* ------------------------------------------------------------ init scaffold */
export const SCAFFOLD_MJS = `// Metaru manifest. The GAME declares what is configurable; the web tool only schedules values inside these limits.
// Validate:  danboru validate manifest.mjs      Types:  danboru types manifest.mjs -o danboru.d.ts
// Publish:   DANBORU_APP_KEY=... DANBORU_APP_SECRET=... danboru publish manifest.mjs --endpoint https://...   (never put the secret in a build)
// Replace every placeholder below with your own names. Delete what you do not need.

export default {
  // Optional: the axes a knob can vary along (for example a level). get("key", default, { axis_a: 12 }) reads the value for that point.
  scopeAxes: [{ key: "axis_a", display_name: "<axis label>", ordered: true, min: 1, max: 200 }],

  // Things a knob value may point at. A knob with ref_kind "item" shows a picker over these.
  items: [{ key: "item_a", display_name: "<item label>" }],

  configs: [
    // A number: the operator gets a slider between min and max, in steps.
    { key: "points", display_name: "<label>", behaviour: "<what this changes in the game, in plain words>",
      data_type: "number", default: 10, constraints: { min: 1, max: 100, step: 1, integer_only: true }, unit: "percent" },

    // A feature with a master switch. The art and code ship dark in the build; an event only flips the switch.
    { key: "feature_x_on", feature: "feature_x", feature_label: "<feature label>", is_master: true, since_build: "1.0.0",
      display_name: "<label>", behaviour: "<turns the whole feature on>", data_type: "boolean", default: false },

    // A labelled picker: the operator can only choose one of these.
    { key: "layout", display_name: "<label>", behaviour: "<what the layout changes>", data_type: "string", default: "layout_a",
      allowed_values: [
        { value: "layout_a", label: "<Layout A>", effect: "<what the player sees>" },
        { value: "layout_b", label: "<Layout B>", effect: "<what the player sees>" },
      ] },

    // A risky knob: the game suggests a second person approves it (informational unless the app turns review on), and an event may change it for at most 3 days.
    { key: "reward_multiplier", display_name: "<label>", behaviour: "<what it multiplies>", data_type: "number", default: 100,
      constraints: { min: 50, max: 200, step: 10, integer_only: true },
      review: { level: "sensitive", approvers: 2, reason_required: true, why: "<why a second person must check it>" },
      max_duration: { value: 3, unit: "days" }, must_have_end: true },
  ],
};
`;
export const SCAFFOLD_JSON = {
  _comment: "Metaru manifest. The game declares what is configurable; the tool only schedules values inside these limits. Keys starting with _comment are ignored. See danboru/docs/declaring-knobs.md.",
  scopeAxes: [{ key: "axis_a", display_name: "<axis label>", ordered: true, min: 1, max: 200 }],
  configs: [
    { _comment: "A number: a slider between min and max, in steps.", key: "points", display_name: "<label>", behaviour: "<what this changes in the game>", data_type: "number", default: 10, constraints: { min: 1, max: 100, step: 1, integer_only: true }, unit: "percent" },
    { _comment: "A feature master switch: content ships dark, an event flips it.", key: "feature_x_on", feature: "feature_x", feature_label: "<feature label>", is_master: true, since_build: "1.0.0", display_name: "<label>", behaviour: "<turns the whole feature on>", data_type: "boolean", default: false },
  ],
};
