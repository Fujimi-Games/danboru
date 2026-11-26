import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, settle, keys } from "../testlib/helpers.js";

const FEATURE = {
  scopeAxes: [{ key: "axis_a", ordered: true, min: 1, max: 50 }],
  configs: [
    { key: "f_on", feature: "feat_q", feature_label: "Feature Q", is_master: true, behaviour: "Switch.", data_type: "boolean", default: false },
    { key: "f_cap", feature: "feat_q", behaviour: "Cap.", data_type: "number", default: 10, constraints: { min: 1, max: 50 } },
    { key: "f_mode", feature: "feat_q", behaviour: "Mode.", data_type: "string", default: "m_a" },
    { key: "solo", behaviour: "Solo.", data_type: "number", default: 1 },
    { key: "f_flat", feature: "no_master", behaviour: "x", data_type: "number", default: 3 },
  ],
};

test("getKnobGroup reads the master and every knob; defaults when nothing is scheduled", async () => {
  const { gj, mock } = await setup({ grant: "all" });
  await gj.register(FEATURE);
  let g = gj.config.getKnobGroup("feat_q");
  assert.deepEqual(g, { feature: "feat_q", label: "Feature Q", master: "f_on", enabled: false, knobs: { f_on: false, f_cap: 10, f_mode: "m_a" }, keys: ["f_on", "f_cap", "f_mode"] });
  mock.setValue("f_on", true); mock.setValue("f_cap", 25);
  await gj.config.refresh();
  g = gj.getKnobGroup("feat_q");
  assert.equal(g.enabled, true); assert.deepEqual(g.knobs, { f_on: true, f_cap: 25, f_mode: "m_a" });
  assert.equal(gj.getKnobGroup("nope"), null);
  assert.equal(gj.getKnobGroup("no_master").enabled, true);   /* no master switch: the group is not gated */
  assert.equal(gj.getKnobGroup("no_master").master, null);
});

test("getKnobGroup knobs change together through onConfigChange(group.keys)", async () => {
  const { gj, mock } = await setup({ grant: "all" });
  await gj.register(FEATURE);
  const seen = [];
  gj.onConfigChange(gj.getKnobGroup("feat_q").keys, (changes) => seen.push(changes.map((c) => c.key).sort().join()));
  mock.setValue("f_on", true); mock.setValue("f_cap", 20); mock.setValue("solo", 9);
  await gj.config.refresh();
  assert.deepEqual(seen, ["f_cap,f_on"]);   /* solo is not in the group */
});

test("top-level get and onConfigChange are the same functions as config.*", async () => {
  const { gj, mock } = await setup({ grant: "all" });
  mock.setValue("x1", 7); await gj.config.refresh();
  assert.equal(gj.get("x1", 1), 7); assert.equal(gj.config.get("x1", 1), 7);
  const seen = []; const off = gj.onConfigChange("x1", (c) => seen.push(c[0].current));
  mock.setValue("x1", 8); await gj.config.refresh(); off();
  mock.setValue("x1", 9); await gj.config.refresh();
  assert.deepEqual(seen, [8]);
});

test("explain returns the source trace the server sent and sends no events", async () => {
  const { gj, mock } = await setup({ grant: "all" });
  await gj.register({ configs: [{ key: "x1", behaviour: "b", data_type: "number", default: 1 }] });
  assert.equal(gj.config.explain("x1").usedCodedDefault, true);
  assert.equal(gj.config.explain("x1").definition.key, "x1");
  assert.equal(gj.config.explain("x1").applied, null);
  mock.setSnapshot({ values: [
    { key: "x1", value: 5, source: { kind: "override", id: "ovr_a" }, bundle_id: "bnd_a", expires_at: null, trace: [{ layer: "override", id: "ovr_a" }] },
    { key: "x1", value: 2, scope: { axis_a: [10, 20] }, source: { kind: "experiment", id: "exp_a" }, variant_key: "v1" },
  ], bundles: [] });
  await gj.config.refresh();
  await settle();
  const before = gj.stats().queued;
  const e = gj.config.explain("x1");
  assert.equal(e.usedCodedDefault, false);
  assert.equal(e.applied.value, 5); assert.deepEqual(e.applied.source, { kind: "override", id: "ovr_a" }); assert.equal(e.applied.bundleId, "bnd_a");
  assert.deepEqual(e.applied.trace, [{ layer: "override", id: "ovr_a" }]);
  assert.equal(e.candidates.length, 2); assert.equal(e.candidates.filter((c) => c.applied).length, 1);
  assert.match(e.snapshot, /^mock-/); assert.ok(e.fetchedAt);
  const scoped = gj.config.explain("x1", { axis_a: 15 });
  assert.equal(scoped.applied.value, 2); assert.equal(scoped.applied.variantKey, "v1");
  assert.equal(gj.stats().queued, before, "explain must not queue exposure or coverage events");
  assert.equal(keys(mock, "$exposure").length, 0);
});

test("register is a client convenience: result status is 'observed', body says origin client_sdk, production warns once", async () => {
  const errors = [];
  const { gj, mock } = await setup({ grant: "all", init: { environment: "production", onError: (e) => errors.push(e.code) } });
  const r = await gj.register({ configs: [{ key: "x1", behaviour: "b", data_type: "number", default: 1 }] });
  assert.equal(r.status, "observed");
  assert.equal(mock.registrations().at(-1).origin, "client_sdk");
  await gj.register({ configs: [{ key: "x2", behaviour: "b", data_type: "number", default: 1 }] });
  assert.equal(errors.filter((c) => c === "register_production").length, 1);
});

test("register rejects a manifest with the new field checks and sends nothing", async () => {
  const { gj, mock } = await setup({ grant: "all" });
  const r = await gj.register({ configs: [{ key: "x1", behaviour: "b", data_type: "number", default: 1, review: { level: "sensitive", approvers: 1 } }] });
  assert.equal(r.ok, false); assert.equal(r.sent, false);
  assert.match(r.problems.join(), /needs review.approvers of at least 2/);
  assert.equal(mock.registrations().length, 0);
});

test("register strips console-owned note and underscore comments before hashing and sending", async () => {
  const { gj, mock } = await setup({ grant: "all" });
  await gj.register({ _comment: "c", configs: [{ _comment: "c", key: "x1", behaviour: "b", data_type: "number", default: 1, note: "mine", min_app_version: "1.2.0" }] });
  const sent = mock.registrations().at(-1).manifest.configs[0];
  assert.equal(sent.note, undefined); assert.equal(sent._comment, undefined); assert.equal(sent.since_build, "1.2.0"); assert.equal(sent.min_app_version, undefined);
  assert.equal(mock.registrations().at(-1).manifest._comment, undefined);
});
