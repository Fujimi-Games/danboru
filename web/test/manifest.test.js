import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateManifest, checkValue, validateGuardrails, hashManifest } from "../src/danboru.js";
import { normalizeManifest, canonicalJson } from "../src/manifest.js";
import manifestB from "../fixtures/manifest_b.mjs";
import { GAMES, configsOf, mistakesOf, broken } from "../testlib/screens.js";
import { expandCaptures } from "../src/captures.js";

const manifestA = JSON.parse(readFileSync(new URL("../fixtures/manifest_a.json", import.meta.url), "utf8"));
const base = (extra) => Object.assign({ key: "k1", behaviour: "b", data_type: "number", default: 1 }, extra);
const check = (def, extraManifest) => validateManifest(Object.assign({ configs: [def] }, extraManifest || {}));
const problems = (def, m) => check(def, m).problems.join("\n");
const warnings = (def, m) => check(def, m).warnings.join("\n");

test("both fixture vocabularies validate with no problems and no warnings", () => {
  for (const m of [manifestA, manifestB]) { const r = validateManifest(m); assert.deepEqual(r.problems, []); assert.deepEqual(r.warnings, []); }
});

test("key rules: reserved $, bad characters, length, lower snake_case advice", () => {
  assert.match(problems(base({ key: "$sys" })), /configs\[0\] \(\$sys\): key must be snake_case or dotted/);
  assert.match(problems(base({ key: "a b" })), /key must be/);
  assert.match(problems(base({ key: "a".repeat(256) })), /255/);
  assert.match(warnings(base({ key: "Mixed_Case" })), /lower snake_case/);
});

test("unknown fields warn, platform-assigned fields warn, _comment is ignored", () => {
  assert.match(warnings(base({ colour: "red" })), /unknown field 'colour'/);
  assert.match(warnings(base({ status: "verified" })), /status is assigned by the platform/);
  assert.equal(warnings(base({ _comment: "hi" })), "");
  assert.match(validateManifest({ configs: [], bogus: 1 }).warnings.join(), /unknown manifest section 'bogus'/);
});

test("note: console-owned, dropped from the registered manifest", () => {
  assert.match(warnings(base({ note: "hi" })), /note is written by the console only/);
  assert.match(problems(base({ note: "x".repeat(1001) })), /note must be text of at most 1000/);
  assert.equal(normalizeManifest({ configs: [base({ note: "hi" })] }).configs[0].note, undefined);
});

test("constraints: ranges, step, regex, list limits, unknown names, wrong type", () => {
  assert.match(problems(base({ constraints: { min: 5, max: 1 } })), /constraints.min \(5\) is above constraints.max \(1\)/);
  assert.match(problems(base({ constraints: { step: 0 } })), /constraints.step must be above 0/);
  assert.match(problems(base({ constraints: { min: "1" } })), /constraints.min must be a number/);
  assert.match(problems(base({ data_type: "string", default: "a", constraints: { regex: "(" } })), /not a valid regular expression/);
  assert.match(problems(base({ data_type: "json", default: [], constraints: { min_items: 3, max_items: 2 } })), /min_items \(3\) is above constraints.max_items \(2\)/);
  assert.match(warnings(base({ constraints: { colour: 1 } })), /constraints.colour is not a known constraint/);
  assert.match(warnings(base({ data_type: "string", default: "a", constraints: { min: 1 } })), /applies to number only/);
});

test("default and allowed_values are checked against the definition", () => {
  assert.match(problems(base({ default: 500, constraints: { max: 100 } })), /default is above the maximum 100/);
  assert.match(problems(base({ default: 1.5, constraints: { integer_only: true } })), /default must be a whole number/);
  assert.match(problems(base({ default: 3, constraints: { min: 0, step: 2 } })), /default is not on the step 2/);
  const av = (list, extra) => problems(base(Object.assign({ data_type: "string", default: "a", allowed_values: list }, extra || {})));
  assert.match(av([]), /non-empty list/);
  assert.match(av([{ label: "x" }]), /allowed_values\[0\].value is required/);
  assert.match(av([{ value: "a", label: "A", effect: "e" }, { value: "a", label: "B", effect: "e" }]), /allowed_values\[1\] repeats the value "a"/);
  assert.match(av([{ value: "b", label: "B", effect: "e" }]), /default is not in allowed_values/);
  assert.match(av([{ value: 5, label: "B", effect: "e" }], { default: "5" }), /allowed_values\[0\] must be a string/);
});

test("json_schema: a system schema name, keyword consistency, unsupported keywords", () => {
  const j = (schema, extra) => base(Object.assign({ data_type: "json", default: null, json_schema: schema }, extra || {}));
  assert.match(problems(j("$nope")), /json_schema '\$nope' is not a system schema/);
  assert.equal(problems(j("$motd_payload")), "");
  assert.match(problems(j({ type: "blob" })), /json_schema.type must be one of/);
  assert.match(problems(j({ type: "number", minimum: 5, maximum: 1 })), /minimum \(5\) is above maximum \(1\)/);
  assert.match(problems(j({ type: "array", minItems: 5, maxItems: 1 })), /minItems \(5\) is above maxItems \(1\)/);
  assert.match(problems(j({ type: "string", pattern: "(" })), /pattern is not a valid regular expression/);
  assert.match(problems(j({ type: "number", "x-step": 0 })), /multipleOf \/ x-step must be a number above 0/);
  assert.match(problems(j({ type: "number", localizable: true })), /localizable applies to type string only/);
  assert.match(problems(j({ type: "object", required: ["z"], properties: { a: { type: "string" } } })), /required lists 'z', which is not a property/);
  assert.match(warnings(j({ type: "object", oneOf: [] })), /keyword 'oneOf' is not understood/);
  assert.match(problems(base({ data_type: "number", json_schema: { type: "number" } })), /json_schema applies to json/);
});

test("x-ref: only known kinds on strings; content has no registry", () => {
  const j = (props) => base({ data_type: "json", default: null, json_schema: { type: "object", properties: props } });
  assert.match(problems(j({ a: { type: "string", "x-ref": "colour" } })), /x-ref must be one of product, item, entitlement, placement, audience, action_key, progress/);
  assert.match(problems(j({ a: { type: "string", "x-ref": "content" } })), /'content' has no registry; use item or entitlement/);
  assert.match(problems(j({ a: { type: "number", "x-ref": "item" } })), /x-ref applies to type string/);
  assert.equal(problems(j({ a: { type: "string", "x-ref": "item" } })), "");
});

test("x-show-if: needs a sibling, exactly one form, not itself", () => {
  const j = (sh) => base({ data_type: "json", default: null, json_schema: { type: "object", properties: { mode: { type: "string" }, extra: { type: "string", "x-show-if": sh } } } });
  assert.match(problems(j({ equals: "a" })), /x-show-if needs the name of a sibling field/);
  assert.match(problems(j({ field: "nope", equals: "a" })), /x-show-if.field 'nope' is not a sibling property/);
  assert.match(problems(j({ field: "extra", equals: "a" })), /points at the field itself/);
  assert.match(problems(j({ field: "mode", equals: "a", in: ["b"] })), /use exactly one of equals, in, not_equals/);
  assert.match(problems(j({ field: "mode", in: [] })), /x-show-if.in must be a non-empty list/);
  assert.equal(problems(j({ field: "mode", not_equals: "a" })), "");
});

test("rules and x-rules: kind, parameters, field names exist in the schema", () => {
  const schema = { type: "object", properties: { rows: { type: "array", items: { type: "object", properties: { id: { type: "string" }, w: { type: "number" } } } }, lo: { type: "number" }, hi: { type: "number" } } };
  const j = (rules, key) => base({ data_type: "json", default: null, json_schema: Object.assign({}, schema, key === "x" ? { "x-rules": rules } : {}), rules: key === "x" ? undefined : rules });
  assert.match(problems(j([{ rule: "nope" }])), /rules\[0\].rule must be one of sum_equals, compare, unique, at_least_one/);
  assert.match(problems(j([{ rule: "sum_equals", over: "rows", field: "w" }])), /equals must be a number/);
  assert.match(problems(j([{ rule: "sum_equals", over: "rows", field: "zz", equals: 100 }])), /field 'zz' is not a property in the schema \(id, w\)/);
  assert.match(problems(j([{ rule: "sum_equals", over: "nope", equals: 1 }])), /over 'nope' is not a property/);
  assert.match(problems(j([{ rule: "compare", left: "lo" }])), /right is required/);
  assert.match(problems(j([{ rule: "compare", left: "lo", right: "hi", op: "between" }])), /op must be one of lt, lte, gt, gte, eq, neq/);
  assert.match(problems(j([{ rule: "compare", left: "lo", right: "zz" }])), /right 'zz' is not a property/);
  assert.match(problems(j([{ rule: "at_least_one", fields: [] }])), /fields must be a non-empty list/);
  assert.match(problems(j([{ rule: "compare", left: "lo", right: "zz" }], "x")), /json_schema.x-rules\[0\] \(compare\): right 'zz' is not a property/);
  assert.equal(problems(j([{ rule: "unique", over: "rows", field: "id" }, { rule: "sum_equals", over: "rows", field: "w", equals: 100, tolerance: 0.5 }, { rule: "compare", left: "lo", op: "lt", right: "hi" }, { rule: "at_least_one", fields: ["lo", "hi"] }])), "");
  assert.match(problems(base({ rules: [{ rule: "unique" }] })), /rules apply to json values only/);
});

test("rules reject a default that breaks them (sum_equals, compare, unique, at_least_one)", () => {
  const schema = { type: "object", properties: { rows: { type: "array", items: { type: "object", properties: { id: { type: "string" }, w: { type: "number" } } } }, lo: { type: "number" }, hi: { type: "number" } } };
  const def = (dflt) => base({ data_type: "json", default: dflt, json_schema: schema, rules: [{ rule: "sum_equals", over: "rows", field: "w", equals: 100 }, { rule: "unique", over: "rows", field: "id" }, { rule: "compare", left: "lo", op: "lte", right: "hi" }, { rule: "at_least_one", fields: ["lo", "hi"] }] });
  assert.match(problems(def({ rows: [{ id: "a", w: 60 }, { id: "b", w: 37 }], lo: 1, hi: 2 })), /rows must add up to 100 \(now 97\) over 'w'/);
  assert.match(problems(def({ rows: [{ id: "a", w: 50 }, { id: "a", w: 50 }], lo: 1, hi: 2 })), /rows lists 'a' twice/);
  assert.match(problems(def({ rows: [{ id: "a", w: 100 }], lo: 5, hi: 2 })), /lo must be at most hi/);
  assert.match(problems(def({ rows: [{ id: "a", w: 100 }], lo: 0, hi: 0 })), /must set at least one of: lo, hi/);
  assert.equal(problems(def({ rows: [{ id: "a", w: 100 }], lo: 1, hi: 2 })), "");
});

test("schema values: keywords, nested paths, x-show-if hides fields, localizable text", () => {
  const def = base({ data_type: "json", default: undefined, json_schema: { type: "object", required: ["n", "text"], additionalProperties: false, properties: {
    n: { type: "integer", minimum: 1, maximum: 10, "x-step": 3 }, tags: { type: "array", maxItems: 2, uniqueItems: true, items: { type: "string", maxLength: 3, pattern: "^[a-z]+$" } },
    mode: { type: "string", enum: ["a", "b"] }, only_b: { type: "number", minimum: 5, "x-show-if": { field: "mode", equals: "b" } }, text: { type: "string", localizable: true, maxLength: 4 } } } });
  const ok = { n: 4, tags: ["ab"], mode: "a", text: { en: "hi" } };
  assert.deepEqual(checkValue(def, ok), []);
  assert.deepEqual(checkValue(def, Object.assign({}, ok, { only_b: 1 })), []);   /* hidden while mode is a */
  const msgs = checkValue(def, { n: 20, tags: ["ABCD", "x", "x"], mode: "c", text: "toolong", zzz: 1, only_b: 1 }).join("\n");
  assert.match(msgs, /n is above the maximum 10/); assert.match(msgs, /tags\[0\] is longer than 3/); assert.match(msgs, /tags\[0\] does not match the pattern/);
  assert.match(msgs, /tags repeats an entry/); assert.match(msgs, /mode must be one of: a, b/); assert.match(msgs, /text.* is longer than 4/); assert.match(msgs, /has a field 'zzz'/);
  assert.match(checkValue(def, { n: 2, mode: "a", text: "x" }).join(), /n is not on the step 3 from 1/);
  assert.match(checkValue(def, { n: 1, mode: "b", text: "x", only_b: 1 }).join(), /only_b is below the minimum 5/);
  assert.match(checkValue(def, { mode: "a" }).join(), /n is required/);
});

test("ref_kind: types, a list of references without a schema, dangling refs warn", () => {
  assert.match(problems(base({ ref_kind: "colour" })), /ref_kind must be one of/);
  assert.match(problems(base({ ref_kind: "content", data_type: "string", default: "a" })), /'content' has no registry/);
  assert.match(problems(base({ ref_kind: "item" })), /ref_kind applies to string \(one reference\) or json/);
  const list = base({ data_type: "json", ref_kind: "item", constraints: { min_items: 1, max_items: 2 }, default: ["item_a", "item_a"] });
  assert.match(problems(list), /default repeats an entry/);
  assert.match(problems(Object.assign({}, list, { default: ["item_a", "item_b", "item_c"] })), /default has more than 2 items/);
  const m = { items: [{ key: "item_a" }] };
  const r = check(Object.assign({}, list, { default: ["item_zzz"] }), m);
  assert.equal(r.ok, true);
  assert.match(r.warnings.join(), /refers to item 'item_zzz', which is not declared in the manifest/);
  assert.equal(check(Object.assign({}, list, { default: ["item_zzz"] })).warnings.length, 0);   /* no registry declared: nothing to check against */
  assert.match(checkValue(list, ["item_zzz"], false, { refs: { item: new Set(["item_a"]) } }).join(), /item 'item_zzz'/);
});

test("unit_scale: number only, factor above 0, unit, decimals", () => {
  assert.equal(problems(base({ unit_scale: { factor: 0.5, unit: "minutes", decimals: 1 } })), "");
  assert.match(problems(base({ unit_scale: { factor: 0, unit: "m" } })), /unit_scale.factor must be a number above 0/);
  assert.match(problems(base({ unit_scale: { factor: 1 } })), /unit_scale.unit is required/);
  assert.match(problems(base({ unit_scale: { factor: 1, unit: "m", decimals: 9 } })), /unit_scale.decimals must be a whole number from 0 to 6/);
  assert.match(problems(base({ data_type: "string", default: "a", unit_scale: { factor: 1, unit: "m" } })), /unit_scale applies to number only/);
  assert.match(problems(base({ unit_scale: 5 })), /unit_scale must be \{ factor, unit, decimals\? \}/);
});

test("feature groups: master is boolean and names its feature; one master per feature", () => {
  assert.match(problems(base({ is_master: true })), /a feature's master knob must be a boolean/);
  assert.match(problems(base({ is_master: true, data_type: "boolean", default: false })), /is_master needs the feature it switches/);
  assert.match(problems(base({ is_master: "yes" })), /is_master must be true or false/);
  assert.match(warnings(base({ feature_label: "L" })), /feature_label has no effect without feature/);
  const two = validateManifest({ configs: [base({ key: "a", feature: "f", is_master: true, data_type: "boolean", default: false }), base({ key: "b", feature: "f", is_master: true, data_type: "boolean", default: false })] });
  assert.match(two.problems.join(), /feature 'f' has 2 master knobs \(a, b\)/);
  const labels = validateManifest({ configs: [base({ key: "a", feature: "f", feature_label: "One" }), base({ key: "b", feature: "f", feature_label: "Two" })] });
  assert.match(labels.warnings.join(), /different feature_label values \(One \/ Two\)/);
});

test("since_build and until_build: version strings, order, alias min_app_version", () => {
  assert.match(problems(base({ since_build: "one" })), /since_build must be a version string such as 1.4.0/);
  assert.match(problems(base({ until_build: 3 })), /until_build must be a version string/);
  assert.match(problems(base({ since_build: "2.0.0", until_build: "1.0.0" })), /since_build \(2.0.0\) is after until_build \(1.0.0\)/);
  assert.match(problems(base({ since_build: "1.0.0", min_app_version: "1.1.0" })), /alias min_app_version differ/);
  assert.equal(problems(base({ min_app_version: "1.2.0", until_build: "1.10.0" })), "");
  assert.equal(normalizeManifest({ configs: [base({ min_app_version: "1.2.0" })] }).configs[0].since_build, "1.2.0");
});

test("scope: kind, axis required, axis must exist when scopeAxes is declared", () => {
  assert.match(problems(base({ scope: { kind: "range" } })), /a scoped config needs a scope axis/);
  assert.match(problems(base({ scope: { kind: "wide", axis: "a" } })), /scope kind must be one of none, single, range, list/);
  assert.match(problems(base({ scope: { kind: "range", axis: "zz" } }), { scopeAxes: [{ key: "axis_a" }] }), /scope axis 'zz' is not declared in scopeAxes \(axis_a\)/);
  assert.match(warnings(base({ scope: { kind: "range", axis: "zz" } })), /add it to scopeAxes/);
  assert.match(validateManifest({ scopeAxes: [{ key: "axis_a", min: 9, max: 1 }] }).problems.join(), /scopeAxes\[0\] \(axis_a\): min \(9\) is above max \(1\)/);
});

test("review policy: level, approvers 1..5 (2+ for sensitive), reason_required, why", () => {
  const rv = (review) => problems(base({ review }));
  assert.match(rv("sensitive"), /review must be an object/);
  assert.match(rv({ level: "high" }), /review.level must be one of standard, sensitive/);
  assert.match(rv({ level: "sensitive", approvers: 1 }), /sensitive knob needs review.approvers of at least 2/);
  assert.match(rv({ level: "sensitive", approvers: 6 }), /review.approvers must be a whole number from 1 to 5/);
  assert.match(rv({ level: "sensitive", approvers: 2.5 }), /whole number/);
  assert.match(rv({ level: "sensitive", reason_required: "yes" }), /reason_required must be true or false/);
  assert.match(rv({ level: "sensitive", why: 5 }), /review.why must be text/);
  assert.match(warnings(base({ review: { level: "sensitive" } })), /review.why is missing/);
  assert.match(warnings(base({ review: { level: "standard", approvers: 3 } })), /no effect at level 'standard'/);
  assert.match(warnings(base({ review: { level: "sensitive", why: "w", colour: 1 } })), /review.colour is not a known field/);
  assert.equal(rv({ level: "sensitive", approvers: 3, reason_required: true, why: "w" }), "");
});

test("max_duration and must_have_end", () => {
  assert.equal(problems(base({ max_duration: { value: 72, unit: "hours" }, must_have_end: true })), "");
  assert.match(problems(base({ max_duration: { value: 0, unit: "days" } })), /max_duration.value must be a number above 0/);
  assert.match(problems(base({ max_duration: { value: 3, unit: "weeks" } })), /max_duration.unit must be hours or days/);
  assert.match(problems(base({ max_duration: "3 days" })), /max_duration must be \{ value, unit \}/);
  assert.match(warnings(base({ max_duration: 6 })), /bare number means hours; write \{ value: 6, unit: "hours" \}/);
  assert.match(problems(base({ must_have_end: "yes" })), /must_have_end must be true or false/);
});

test("guardrails: shape checked; on a definition it is flagged as not part of a definition", () => {
  const g = { metric_ref: "m1", comparison: "control", threshold_pct: 10, window_days: 3, action: "auto_disable" };
  assert.deepEqual(validateGuardrails([g]), []);
  assert.match(validateGuardrails([Object.assign({}, g, { threshold_pct: 100 })]).join(), /threshold_pct must be a percentage above 0 and at most 99/);
  assert.match(validateGuardrails([Object.assign({}, g, { window_days: 15 })]).join(), /window_days must be a whole number from 1 to 14/);
  assert.match(validateGuardrails([Object.assign({}, g, { comparison: "x" })]).join(), /comparison must be one of control, baseline/);
  assert.match(validateGuardrails([Object.assign({}, g, { action: "x" })]).join(), /action must be one of alert, auto_disable/);
  assert.match(validateGuardrails([g, g]).join(), /already a guardrail/);
  assert.match(validateGuardrails(new Array(6).fill(0).map((_, i) => Object.assign({}, g, { metric_ref: "m" + i }))).join(), /at most 5/);
  assert.match(validateGuardrails("x").join(), /must be a list/);
  const r = check(base({ guardrails: [Object.assign({}, g, { threshold_pct: 0 })] }));
  assert.match(r.problems.join(), /guardrails: guardrails\[0\].threshold_pct/);
  assert.match(check(base({ guardrails: [g] })).warnings.join(), /authored on bundles in the console;/);
});

test("hash: canonical JSON, key order does not matter, normalisation is part of the hash", async () => {
  const a = { configs: [{ key: "k", data_type: "number", default: 1, behaviour: "b", scope: { kind: "none" } }] };
  const b = { configs: [{ behaviour: "b", default: 1, data_type: "number", key: "k", scope_kind: "none", scope_axis_ref: null, client_visible: true }] };
  assert.equal(await hashManifest(a), await hashManifest(b));
  assert.notEqual(await hashManifest(a), await hashManifest({ configs: [Object.assign({}, a.configs[0], { default: 2 })] }));
  assert.equal(await hashManifest({ _comment: "x", configs: a.configs }), await hashManifest(a));
  assert.match(await hashManifest(a), /^sha256:[0-9a-f]{64}$/);
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }), '{"a":[2,{"d":1}],"b":1}');
});

test("Layouts, Locations and config parameters are checked as the server checks them", () => {
  const BUTTONS = { key: "buttons", type: "list", item_label: "Button", max_items: 2, params: [{ key: "label", type: "text", required: true }, { key: "go", type: "action", actions: [{ key: "act_a" }] }] };
  const LAY = (params = [{ key: "title", type: "text", required: true }, BUTTONS], extra = {}) => Object.assign({ key: "lay_a", behaviour: "b", data_type: "json", schema: "$layout", layout: { params } }, extra);
  const LOC = (location = { max_items: 1, layouts: ["lay_a"] }, extra = {}) => Object.assign({ key: "loc_a", behaviour: "b", data_type: "json", default: [], schema: "$location", location }, extra);
  const m = (...configs) => validateManifest({ configs });
  assert.deepEqual(m(LAY(), LOC()).problems, []);
  for (const [name, bad] of [
    ["a v2 Location with fields", m(LAY(), LOC({ max_items: 1, fields: [] }))],
    ["a Location listing an undeclared layout", m(LAY(), LOC({ max_items: 1, layouts: ["lay_z"] }))],
    ["max_items 1.5", m(LAY(), LOC({ max_items: 1.5 }))],
    ["a Layout without params", m(LAY([]), LOC())],
    ["a Layout with a default", m(LAY(undefined, { default: { title: "x" } }), LOC())],
    ["an unknown parameter type", m(LAY([{ key: "f", type: "video" }]), LOC())],
    ["a parameter declared twice", m(LAY([{ key: "f", type: "text" }, { key: "f", type: "number" }]), LOC())],
    ["a list inside a list", m(LAY([{ key: "f", type: "list", params: [{ key: "g", type: "list", params: [{ key: "h", type: "text" }] }] }]), LOC())],
    ["min_items above max_items", m(LAY([{ key: "f", type: "list", min_items: 3, max_items: 2, params: [{ key: "g", type: "text" }] }]), LOC())],
    ["an option with an unknown attribute", m(LAY([{ key: "f", type: "choice", options: [{ value: "a", extra: 1 }] }]), LOC())],
    ["an action declared twice", m(LAY([{ key: "f", type: "action", actions: [{ key: "a" }, { key: "a" }] }]), LOC())],
    ["a context key declared twice", m(LAY(), LOC({ max_items: 1, context: [{ key: "a", data_type: "string" }, { key: "a", data_type: "number" }] }))],
    ["params on a number config", m({ key: "c", behaviour: "b", data_type: "number", default: 1, params: [{ key: "f", type: "text" }] })],
    ["a default game action with an extra key", m({ key: "c", behaviour: "b", data_type: "json", default: { a: { type: "game", key: "k", x: 1 } }, params: [{ key: "a", type: "action", actions: [{ key: "k" }] }] })],
    ["a default choice that is a tab (not blank to the server)", m({ key: "c", behaviour: "b", data_type: "json", default: { a: "\t" }, params: [{ key: "a", type: "choice", options: [{ value: "v" }] }] })],
    ["a default that does not fit its params", m({ key: "c", behaviour: "b", data_type: "json", default: { rate: 9 }, params: [{ key: "rate", type: "number", max: 5 }] })],
  ]) assert.ok(bad.problems.length > 0, name);
  assert.deepEqual(m({ key: "c", behaviour: "b", data_type: "json", default: { rate: 1, steps: [{ n: 2 }] }, params: [{ key: "rate", type: "number", required: true, max: 5 }, { key: "steps", type: "list", params: [{ key: "n", type: "number", integer: true }] }] }).problems, []);
  assert.ok(m(LAY(), LOC(undefined, { params: [{ key: "f", type: "text" }] })).warnings.some((w) => /params is ignored/.test(w)), "params on a Location only warns");
  const stray = m(LOC(undefined, { schema: undefined }));
  assert.deepEqual(stray.problems, []); assert.ok(stray.warnings.some((w) => /location is ignored/.test(w)));
});

test("Shops, placements, screens and option pictures are checked as the server checks them (two vocabularies)", () => {
  for (const V of GAMES) {
    const all = configsOf(V, { portrait: "a.png", wide: "b.webp", option: "c.jpg" });
    assert.deepEqual(validateManifest({ configs: all }), { ok: true, problems: [], warnings: [] });
    for (const [name, key, change] of mistakesOf(V)) assert.equal(validateManifest({ configs: broken(all, key, change) }).ok, false, V.shop + ": " + name);
    const old = validateManifest({ configs: broken(all, V.shop, (c) => { c.shop = { blocks: [V.big] }; }) });
    assert.ok(old.problems.some((p) => /are gone: a shop lists its screens/.test(p)), "the old format is refused with what to do instead");
    /* paths, which only the SDK sees */
    for (const [key, change] of [[V.screens[0], (c) => { c.screen.variants[0].picture = "a.gif"; }], [V.small, (c) => { c.layout.params[1].options[0].image = "f".repeat(64); }]]) assert.equal(validateManifest({ configs: broken(all, key, change) }).ok, false);
    const unmarked = validateManifest({ configs: broken(all, V.screens[1], (c) => { delete c.screen.marks; }) });
    assert.deepEqual(unmarked.problems, []); assert.equal(unmarked.warnings.length, 1); assert.match(unmarked.warnings[0], /no screen marks this placement/);
  }
});

test("a screen named by capture files: its shape, reading the files, and what goes wrong", async () => {
  const V = GAMES[0], all = configsOf(V, { portrait: "a.png", wide: "b.png", option: "c.png" });
  const withCaptures = (screen) => broken(all, V.screens[0], (c) => { c.screen = screen; });
  const names = { variants: { phone: "Phone" }, sections: { top_part: "Top" }, layers: { over: "Over" } };
  const cap = (variant, width, height, extra) => ({ danboru_capture: 1, screen: V.screens[0], variant, width, height, picture: variant + ".png", sections: { top_part: [0, 0, 30, 30] }, marks: [{ target: V.wide, section: "top_part", rect: [1, 1, 5, 5] }], ...extra });
  const files = { "m/one.json": cap("phone", 36, 80, { marks: [{ target: V.wide, section: "top_part", rect: [1, 1, 5, 5] }, { target: V.loc, layer: "over", rect: [2, 2, 6, 6] }] }), "m/two.json": cap("tablet", 128, 72) };
  const read = async (p) => { if (!(p in files)) throw Object.assign(new Error("no"), { code: "ENOENT" }); return typeof files[p] === "string" ? files[p] : JSON.stringify(files[p]); };
  const manifest = { configs: withCaptures({ captures: ["m/one.json", "m/two.json"], names }) };
  assert.deepEqual(validateManifest(manifest), { ok: true, problems: [], warnings: [] }, "before the files are read, nothing is guessed about marks");
  const x = await expandCaptures(manifest, read);
  assert.deepEqual(x.problems, []); assert.deepEqual(validateManifest(x.manifest), { ok: true, problems: [], warnings: [] });
  assert.deepEqual(x.manifest.configs.find((c) => c.key === V.screens[0]).screen, {
    variants: [{ key: "phone", display_name: "Phone", width: 36, height: 80, picture: "m/phone.png" }, { key: "tablet", width: 128, height: 72, picture: "m/tablet.png" }],
    sections: [{ key: "top_part", display_name: "Top", rects: { phone: [0, 0, 30, 30], tablet: [0, 0, 30, 30] } }],
    marks: [{ target: V.wide, section: "top_part", rects: { phone: [1, 1, 5, 5], tablet: [1, 1, 5, 5] } }, { target: V.loc, layer: { key: "over", display_name: "Over" }, rects: { phone: [2, 2, 6, 6] } }] });
  assert.ok(manifest.configs.find((c) => c.key === V.screens[0]).screen.captures, "the caller's manifest is not changed");
  for (const [why, change] of [[/cannot read the capture m\/two.json \(ENOENT\)/, () => { delete files["m/two.json"]; }], [/not valid JSON/, () => { files["m/two.json"] = "{"; }], [/not a capture file/, () => { files["m/two.json"] = {}; }],
    [/capture of the screen 'x'/, () => { files["m/two.json"] = cap("tablet", 1, 1, { screen: "x" }); }], [/already in another capture/, () => { files["m/two.json"] = cap("phone", 1, 1); }],
    [/in the same folder/, () => { files["m/two.json"] = cap("tablet", 1, 1, { picture: "../../secret.png" }); }], [/another section or layer/, () => { files["m/two.json"] = cap("tablet", 128, 72, { marks: [{ target: V.wide, rect: [1, 1, 2, 2] }] }); }]]) {
    change(); const r = await expandCaptures(manifest, read); assert.equal(r.problems.length, 1, String(why)); assert.match(r.problems[0], why);
  }
  files["m/two.json"] = cap("tablet", 128, 72);
  assert.match((await expandCaptures({ configs: withCaptures({ captures: ["m/two.json"], names }) }, read)).problems.join(), /names 'phone', which is in none/);
  /* what stands next to captures is checked on the way through both steps, as validate and publish take them */
  const both = async (screen) => { const e = await expandCaptures({ configs: withCaptures(screen) }, read); return e.problems.concat(validateManifest(e.manifest).problems); };
  const list = ["m/one.json", "m/two.json"];
  assert.deepEqual(await both({ captures: list, names }), []);
  for (const bad of [{ captures: list, marks: [{ target: "nowhere" }] }, { captures: list, foo: 1 }, { captures: list, names: { variant: { phone: "P" } } }]) assert.ok((await both(bad)).length, JSON.stringify(bad));
  assert.match((await both({ captures: ["m\\one.json"] })).join(), /with \/, not/);
  for (const bad of [{ captures: [] }, { captures: ["a.png"] }, { captures: ["a.json", "a.json"] }, { captures: ["a.json"], marks: [] }, { captures: ["a.json"], names: { other: {} } }, { captures: ["a.json"], names: { variants: { a: 1 } } }])
    assert.equal(validateManifest({ configs: withCaptures(bad) }).ok, false, JSON.stringify(bad));
});

test("the product parameter", () => {
  const m = (...configs) => validateManifest({ configs });
  const LAY = (params) => ({ key: "lay_a", behaviour: "b", data_type: "json", schema: "$layout", layout: { params } });
  assert.deepEqual(m(LAY([{ key: "pick", type: "product", required: true }])).problems, []);
  assert.ok(m(LAY([{ key: "pick", type: "product", options: [{ value: "x" }] }])).problems.length, "with options");
  assert.ok(m({ key: "c", behaviour: "b", data_type: "json", default: { pick: 3 }, params: [{ key: "pick", type: "product" }] }).problems.length, "a default that is not a SKU");
  assert.deepEqual(m({ key: "c", behaviour: "b", data_type: "json", default: { pick: "sku_one" }, params: [{ key: "pick", type: "product" }] }).problems, [], "a product default is a SKU (the server checks it is active)");
  const V = GAMES[0], all = configsOf(V, { portrait: "a.png", wide: "b.png", option: "c.png" });
  assert.ok(validateManifest({ configs: broken(all, V.shop, (c) => { c.params = [{ key: "f", type: "text" }]; }) }).warnings.some((w) => /params is ignored/.test(w)), "params on a shop only warns");
  const stray = m({ key: "c", behaviour: "b", data_type: "json", default: null, shop: { screens: ["x"] } });
  assert.deepEqual(stray.problems, []); assert.ok(stray.warnings.some((w) => /shop is ignored/.test(w)));
});

test("a Layout or a shop without a default gives no warning; another json knob without one does", () => {
  const r = validateManifest({ configs: [
    { key: "lay_x", display_name: "X", behaviour: "b", data_type: "json", schema: "$layout", layout: { params: [{ key: "t", type: "text" }] } },
    { key: "shop_x", display_name: "S", behaviour: "b", data_type: "json", schema: "$shop", shop: { screens: ["scr_x"] } },
    { key: "scr_x", display_name: "C", behaviour: "b", data_type: "json", schema: "$screen", screen: { captures: ["a.json"] } },
    { key: "k_x", display_name: "K", behaviour: "b", data_type: "number" }] });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings.filter((w) => /default is missing/.test(w)).length, 1);
});
