import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { DanboruProvider, useKnob, useEnvironment, useDanboru } from "../src/index.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/* a stand-in client with the three methods the hooks use */
function fakeClient(initial = {}, env) {
  const values = { ...initial }; const subs = new Set();
  return {
    get: (k, d) => (k in values ? values[k] : d),
    onConfigChange: (keys, fn) => { const s = { keys, fn }; subs.add(s); return () => subs.delete(s); },
    getEnvironment: () => env,
    set(k, v) { values[k] = v; subs.forEach((s) => s.keys.includes(k) && s.fn()); },
    setEnv(e) { env = e; },
    subs,
  };
}

test("useKnob returns the coded default, then the platform value, and re-renders on change", async () => {
  const c = fakeClient();
  const seen = [];
  const Probe = () => { seen.push(useKnob("k_one", 5)); return null; };
  let r;
  await act(async () => { r = TestRenderer.create(h(DanboruProvider, { client: c }, h(Probe))); });
  assert.equal(seen.at(-1), 5);
  await act(async () => { c.set("k_one", 9); });
  assert.equal(seen.at(-1), 9);
  await act(async () => { r.unmount(); });
  assert.equal(c.subs.size, 0, "the subscription is removed on unmount");
});

test("useKnob reads an already-delivered value on the first render", async () => {
  const c = fakeClient({ k_two: "x" });
  const seen = [];
  const Probe = () => { seen.push(useKnob("k_two", "d")); return null; };
  await act(async () => { TestRenderer.create(h(DanboruProvider, { client: c }, h(Probe))); });
  assert.equal(seen[0], "x");
});

test("useDanboru returns the provider's client", async () => {
  const c = fakeClient(); let got;
  const Probe = () => { got = useDanboru(); return null; };
  await act(async () => { TestRenderer.create(h(DanboruProvider, { client: c }, h(Probe))); });
  assert.equal(got, c);
});

test("useEnvironment is undefined until the server names the environment, then follows it", async () => {
  const c = fakeClient({}, undefined); const seen = [];
  const Probe = () => { seen.push(useEnvironment()); return null; };
  let r;
  await act(async () => { r = TestRenderer.create(h(DanboruProvider, { client: c }, h(Probe))); });
  assert.equal(seen.at(-1), undefined);
  c.setEnv("staging");
  await act(async () => { await new Promise((res) => setTimeout(res, 400)); });
  assert.equal(seen.at(-1), "staging");
  await act(async () => { r.unmount(); });
});
