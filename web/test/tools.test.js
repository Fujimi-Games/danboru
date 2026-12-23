import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { diffManifests, generateTypes, tsTypeOf } from "../src/tools.js";
import { GAMES, configsOf, broken } from "../testlib/screens.js";
import manifestB from "../fixtures/manifest_b.mjs";

const manifestA = JSON.parse(readFileSync(new URL("../fixtures/manifest_a.json", import.meta.url), "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));
const k = (over) => Object.assign({ key: "k1", behaviour: "b", data_type: "number", default: 10, constraints: { min: 1, max: 100, step: 1 } }, over);
const diff = (a, b) => diffManifests({ configs: [a] }, { configs: [b] });
const texts = (list) => list.map((c) => c.message).join("\n");

test("diff: identical manifests have no changes", () => {
  const d = diffManifests(manifestA, clone(manifestA));
  assert.deepEqual(d.summary, { breaking: 0, nonBreaking: 0 });
});

test("diff: removed knob and changed type are breaking; added knob is not", () => {
  const d = diffManifests({ configs: [k(), k({ key: "k2" })] }, { configs: [k({ data_type: "string", default: "a", constraints: undefined }), k({ key: "k3" })] });
  assert.match(texts(d.breaking), /knob 'k2' was removed/);
  assert.match(texts(d.breaking), /k1.data_type: type changed from number to string/);
  assert.match(texts(d.nonBreaking), /knob 'k3' was added/);
});

test("diff: narrowed range is breaking, widened range is not", () => {
  assert.match(texts(diff(k(), k({ constraints: { min: 5, max: 100, step: 1 } })).breaking), /minimum raised from 1 to 5/);
  assert.match(texts(diff(k(), k({ constraints: { min: 1, max: 50, step: 1 } })).breaking), /maximum lowered from 100 to 50/);
  assert.match(texts(diff(k({ constraints: { min: 1 } }), k({ constraints: { min: 1, max: 9 } })).breaking), /maximum added: 9/);
  const wide = diff(k(), k({ constraints: { min: 0, max: 200, step: 1 } }));
  assert.equal(wide.breaking.length, 0); assert.match(texts(wide.nonBreaking), /minimum lowered/); assert.match(texts(wide.nonBreaking), /maximum raised/);
});

test("diff: step added or changed is breaking, a finer step is not", () => {
  assert.match(texts(diff(k({ constraints: { min: 0, max: 100 } }), k({ constraints: { min: 0, max: 100, step: 5 } })).breaking), /step added: 5/);
  assert.match(texts(diff(k({ constraints: { min: 0, max: 100, step: 5 } }), k({ constraints: { min: 0, max: 100, step: 10 } })).breaking), /step changed from 5 to 10/);
  assert.equal(diff(k({ constraints: { min: 0, max: 100, step: 10 } }), k({ constraints: { min: 0, max: 100, step: 5 } })).breaking.length, 0);
});

test("diff: integer_only, regex, length and list limits", () => {
  assert.match(texts(diff(k(), k({ constraints: { min: 1, max: 100, step: 1, integer_only: true } })).breaking), /whole numbers only/);
  const s = (c) => k({ data_type: "string", default: "a", constraints: c });
  assert.match(texts(diff(s({ max_length: 20 }), s({ max_length: 10 })).breaking), /maximum length lowered from 20 to 10/);
  assert.match(texts(diff(s({}), s({ regex: "^a" })).breaking), /pattern added/);
  const l = (c) => k({ data_type: "json", default: [], constraints: c });
  assert.match(texts(diff(l({ max_items: 8 }), l({ max_items: 4 })).breaking), /maximum list length lowered/);
  assert.match(texts(diff(l({ min_items: 1 }), l({ min_items: 3 })).breaking), /minimum list length raised/);
});

test("diff: allowed values removed or closed are breaking; labels and additions are not", () => {
  const av = (vals, extra) => k({ data_type: "string", default: "a", constraints: undefined, allowed_values: vals.map((v) => ({ value: v, label: v, effect: "e" })) , ...(extra || {}) });
  assert.match(texts(diff(av(["a", "b", "c"]), av(["a", "b"])).breaking), /values removed: "c"/);
  assert.equal(diff(av(["a", "b"]), av(["a", "b", "c"])).breaking.length, 0);
  assert.match(texts(diff(k({ data_type: "string", default: "a", constraints: undefined }), av(["a"])).breaking), /allowed_values added: only 1 values remain valid/);
  assert.match(texts(diff(av(["a"], { open_values: true }), av(["a"])).breaking), /open_values turned off/);
  assert.match(texts(diff(av(["a"]), k({ data_type: "string", default: "a", constraints: undefined })).nonBreaking), /allowed_values removed/);
});

test("diff: schema tightened is breaking, widened is not, rules added are breaking", () => {
  const sj = (schema, rules) => k({ data_type: "json", default: null, constraints: undefined, json_schema: schema, rules });
  const obj = (props, extra) => Object.assign({ type: "object", properties: props }, extra || {});
  assert.match(texts(diff(sj(obj({ a: { type: "number", maximum: 10 } })), sj(obj({ a: { type: "number", maximum: 5 } }))).breaking), /a: maximum tightened: 5/);
  assert.match(texts(diff(sj(obj({ a: { type: "number" } })), sj(obj({ a: { type: "string" } }))).breaking), /type changed from number to string/);
  assert.match(texts(diff(sj(obj({ a: { type: "number" } })), sj(obj({}))).breaking), /property 'a' removed/);
  assert.match(texts(diff(sj(obj({ a: { type: "number" } })), sj(obj({ a: { type: "number" } }, { required: ["a"] }))).breaking), /'a' became required/);
  assert.match(texts(diff(sj(obj({ a: { type: "string", enum: ["x", "y"] } })), sj(obj({ a: { type: "string", enum: ["x"] } }))).breaking), /enum narrowed/);
  const widened = diff(sj(obj({ a: { type: "number", maximum: 5 } })), sj(obj({ a: { type: "number", maximum: 9 } })));
  assert.equal(widened.breaking.length, 0); assert.match(texts(widened.nonBreaking), /schema widened/);
  assert.match(texts(diff(sj(obj({})), sj(obj({}), [{ rule: "unique", field: "x" }])).breaking), /rule added or changed: unique/);
  assert.match(texts(diff(sj(obj({}), [{ rule: "unique", field: "x" }]), sj(obj({}))).nonBreaking), /rule removed/);
  assert.match(texts(diff(sj(obj({})), sj(obj({}, { "x-rules": [{ rule: "sum_equals", equals: 1 }] }))).breaking), /rule added or changed: sum_equals/);
});

test("diff: scope, ref_kind, build window, visibility, feature grouping", () => {
  assert.match(texts(diff(k(), k({ scope: { kind: "range", axis: "axis_a" } })).breaking), /scope changed from none to range on axis_a/);
  assert.match(texts(diff(k({ data_type: "string", default: "a", constraints: undefined, ref_kind: "item" }), k({ data_type: "string", default: "a", constraints: undefined, ref_kind: "product" })).breaking), /reference kind changed from item to product/);
  assert.match(texts(diff(k({ since_build: "1.0.0" }), k({ since_build: "1.2.0" })).breaking), /since_build raised to 1.2.0/);
  assert.match(texts(diff(k({ since_build: "1.2.0" }), k({ since_build: "1.0.0" })).nonBreaking), /since_build lowered or removed/);
  assert.match(texts(diff(k(), k({ until_build: "2.0.0" })).breaking), /until_build added: 2.0.0/);
  assert.match(texts(diff(k(), k({ client_visible: false })).breaking), /no longer sent to the client/);
  assert.match(texts(diff(k({ client_visible: false }), k()).nonBreaking), /now sent to the client/);
  assert.match(texts(diff(k(), k({ feature: "f" })).breaking), /feature grouping changed/);
});

test("diff: default and labels are non-breaking; safety loosening is flagged", () => {
  const d = diff(k({ review: { level: "sensitive", approvers: 3, why: "w" }, max_duration: { value: 2, unit: "days" }, must_have_end: true }), k({ default: 20, display_name: "New", behaviour: "c" }));
  assert.equal(d.breaking.length, 0);
  assert.match(texts(d.nonBreaking), /default changed from 10 to 20/);
  assert.match(texts(d.nonBreaking), /behaviour changed \(check the meaning did not change\)/);
  const safety = d.nonBreaking.filter((c) => c.safety).map((c) => c.message).join("\n");
  assert.match(safety, /review loosened \(sign-offs 3 to 1\)/); assert.match(safety, /max_duration loosened or removed/); assert.match(safety, /must_have_end removed/);
  const tight = diff(k(), k({ review: { level: "sensitive", approvers: 2, why: "w" }, max_duration: { value: 1, unit: "days" } }));
  assert.match(tight.nonBreaking.filter((c) => c.safety).map((c) => c.message).join(), /review tightened/);
  assert.match(texts(diff(k({ max_duration: { value: 3, unit: "days" } }), k({ max_duration: { value: 48, unit: "hours" } })).nonBreaking), /max_duration tightened/);
});

test("diff: other sections report removals as breaking and additions as non-breaking", () => {
  const d = diffManifests({ events: [{ key: "e1" }, { key: "e2" }], actionKeys: [{ key: "a1" }] }, { events: [{ key: "e1", display_name: "E" }, { key: "e3" }] });
  assert.match(texts(d.breaking), /events 'e2' was removed/); assert.match(texts(d.breaking), /actionKeys 'a1' was removed/);
  assert.match(texts(d.nonBreaking), /events 'e3' was added/); assert.match(texts(d.nonBreaking), /events 'e1' changed/);
});

test("types: both vocabularies generate typed keys, groups and axes", () => {
  const a = generateTypes(manifestA, { source: "manifest_a.json" });
  assert.match(a, /interface ConfigKeys \{/);
  assert.match(a, /points: number;/); assert.match(a, /feature_x_on: boolean;/); assert.match(a, /layout: "layout_a" \| "layout_b";/);
  assert.match(a, /featured: string\[\];/); assert.match(a, /home_message: MotdPayload \| null;/);
  assert.match(a, /interface KnobGroups \{\s+feature_x: \{\s+feature_x_on: boolean;\s+feature_x_cap: number;/);
  assert.match(a, /interface ScopeAxes \{\s+axis_a: number;/);
  assert.match(a, /table: \{[\s\S]*mode: "plain" \| "bonus";[\s\S]*bonus_ref\?: string;[\s\S]*entries: Array<\{/);
  assert.match(a, /\/\*\* How many placeholder points one action grants\. \(default 10; range 1 to 100 points; step 1; since build 1\.0\.0\) \*\//);
  assert.match(a, /server-side only: get\(\) returns the coded default/);
  const b = generateTypes(manifestB, { module: "./sdk/danboru.js" });
  assert.match(b, /declare module "\.\/sdk\/danboru\.js"/); assert.match(b, /k_speed: number;/); assert.match(b, /banner: \{/);
  assert.match(b, /k_days: Array<\{\s+day: number;\s+amount: number;/);
});

test("types: schema forms (enum, localizable, optional, show-if) and json without schema", () => {
  assert.equal(tsTypeOf({ data_type: "json" }), "Json");
  assert.equal(tsTypeOf({ data_type: "string", constraints: { enum: ["a", "b"] } }), '"a" | "b"');
  assert.equal(tsTypeOf({ data_type: "string", allowed_values: [{ value: "a" }], open_values: true }), "string");
  assert.equal(tsTypeOf({ data_type: "number", allowed_values: [{ value: 1 }, { value: 2 }] }), "1 | 2");
  assert.match(tsTypeOf({ data_type: "json", json_schema: { type: "object", required: ["t"], properties: { t: { type: "string", localizable: true }, o: { type: "number" } } } }), /t: string \| Record<string, string>;\s+o\?: number;/);
});

test("diff: what a changed placement, shop or screen takes away from running offers is breaking", () => {
  for (const V of GAMES) {
    const all = configsOf(V, { portrait: "a.png", wide: "b.png", option: "c.png" });
    const after = (key, change) => { const d = diffManifests({ configs: all }, { configs: broken(all, key, change) }); return [texts(d.breaking), texts(d.nonBreaking)]; };
    assert.deepEqual(after(V.wide, () => {}), ["", ""]);
    let [b, n] = after(V.wide, (c) => { c.placement.layouts = [V.big]; }); assert.match(b, /layouts no longer allowed/); assert.ok(b.includes(V.small)); assert.equal(n, "");
    [b] = after(V.wide, (c) => { c.placement.max_offers = 1; }); assert.match(b, /lowered from 2 to 1/);
    [b] = after(V.wide, (c) => { c.placement.shop = "elsewhere"; }); assert.match(b, /moved from the shop/);
    [b, n] = after(V.wide, (c) => { c.placement.max_offers = 3; c.placement.display = "list"; }); assert.equal(b, ""); assert.match(n, /raised from 2 to 3/); assert.match(n, /changed from rotate to list/);
    [b, n] = after(V.screens[0], (c) => { c.screen.marks.pop(); }); assert.equal(b, ""); assert.match(n, /players receive none of them/);
    [b, n] = after(V.shop, (c) => { c.shop.screens.pop(); }); assert.equal(b, ""); assert.match(n, /screens changed/);
    [b] = after(V.wide, (c) => { c.schema = "$location"; }); assert.match(b, /kind changed from \$placement to \$location/);
  }
});

test("types: what has no value is not a key of get()", () => {
  for (const V of GAMES) {
    const t = generateTypes({ configs: configsOf(V, { portrait: "a.png", wide: "b.png", option: "c.png" }) }), keys = t.slice(t.indexOf("interface ConfigKeys"));
    for (const k of [V.shop, V.wide, V.big, V.screens[0]]) assert.ok(!new RegExp('^    "?' + k.replace(".", "\\.") + '"?: ', "m").test(keys), k);
    assert.match(keys, new RegExp('^    "?' + V.loc + '"?: ', "m"));
  }
});
