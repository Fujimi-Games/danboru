# Testing

Three levels: unit-test how your game uses knobs (`mockTransport`), validate the manifest in CI (the CLI), and click through the operator side in the in-repo mock (the simulator).

## mockTransport

`mockTransport()` is an in-memory stand-in for the Metaru API. It records every request, answers `register`, `events`, `config`, `placement` and `consent`, and lets you decide what the "server" resolves.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock,
  consent: { purposes: [{ purpose_id: "analytics", display_name: "Analytics", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "analytics" },
});
Danboru.consent.grant("all");
Danboru.track("level_finished", { level: 2 });
await Danboru.flush();

assert.ok(mock.received().some((e) => e.event_key === "level_finished"));   // events the "server" got
assert.equal(mock.traffic().filter((t) => t.op === "events").length >= 1, true);   // every request and response
```

| Need | Use |
|---|---|
| set a knob value as the operator would | `mock.setValue(key, value, { scope, bundle_id, expires_at, variant_key, source })` |
| set a whole snapshot | `mock.setSnapshot({ values, bundles })` |
| remove a value (the event ended) | `mock.removeValue(key)` |
| a live event | `mock.setBundle({ bundle_id, label, phase, window })` |
| compute values from the identity (targeting) | `mockTransport({ resolver: (identity) => snapshot })` |
| a placement | `mock.setPlacement(key, payload)` |
| inspect what was sent | `mock.received()`, `mock.registrations()`, `mock.consentRecords()`, `mock.traffic()` |
| simulate a bad network | `mock.setOffline(true)`, `mock.failNext(3, 503)`, `mock.failNext(1, "network")` |

## Unit-testing your game's use of knobs

Keep the decision logic in functions that take the SDK as a parameter, then test them with a mock:

```js
// doctest
import { createDanboru, mockTransport } from "@danboru/web-sdk";

// the code under test: your game's rule for the XP of an action
const xpFor = (gj, base) => Math.round(base * gj.get("xp_multiplier", 100) / 100);

async function withKnobs(values) {
  const mock = mockTransport({ target: null });
  const gj = createDanboru();
  await gj.init({ apiKey: "app_test", environment: "staging", transport: mock });
  for (const [k, v] of Object.entries(values)) mock.setValue(k, v);
  await gj.config.refresh();
  return gj;
}

const base = await withKnobs({});
assert.equal(xpFor(base, 40), 40);                      // no event: the coded default 100 applies
const double = await withKnobs({ xp_multiplier: 200 });
assert.equal(xpFor(double, 40), 80);
base.destroy(); double.destroy();
```

Test the *coded default path* (no server, no value) as seriously as the scheduled one: it is what players get when anything goes wrong. A type-mismatched value is ignored and the default used:

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_test", environment: "staging", transport: mock });
mock.setValue("xp_multiplier", "lots");               // wrong type for a number knob
await Danboru.config.refresh();
assert.equal(Danboru.get("xp_multiplier", 100), 100);
```

### Time, storage and windows

`createDanboru(host)` accepts overrides, so tests do not need real timers or a browser: `{ window, storage, now, setTimeout, clearTimeout, uuid, sha256 }` (see `HostOverrides` in the [api-reference](api-reference.md)). The SDK's own tests use a fake window, storage and clock in `danboru/web/testlib/helpers.js`; copy it if you want the same.

### Testing with Node's test runner

```js
// no-doctest: shows a node:test file layout; the same assertions run in the doctests above
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDanboru, mockTransport } from "@danboru/web-sdk";

test("double xp", async () => {
  const mock = mockTransport({ target: null });
  const gj = createDanboru();
  await gj.init({ apiKey: "app_test", environment: "staging", transport: mock });
  mock.setValue("xp_multiplier", 200);
  await gj.config.refresh();
  assert.equal(gj.get("xp_multiplier", 100), 200);
  gj.destroy();    // clears timers so the test process can exit
});
```

Always call `destroy()` in tests: the SDK keeps a flush timer and listens to the window.

## Test the manifest

In CI (see `.github/workflows/sdk.yml` for how this repository does it):

```bash
danboru validate manifest.mjs --strict
danboru diff published/manifest.json manifest.mjs --fail-on-breaking
danboru types manifest.mjs -o src/danboru.d.ts
```

Type generation means a typo in a key or a wrong default type is a compile error in your game.

## The console mock

Metaru's own console has a browser mock that runs on **simulated players and simulated data**. It is part of the Metaru platform, not of this package, and is not needed to test a game: use `mockTransport` (above) for your own tests. Nothing the mock shows tells you anything about real players, real delivery latency or a real server.

## Unity tests

`Danboru.Init(options)` creates a `GameObject` kept across scenes (`DontDestroyOnLoad`), which Unity allows only in Play Mode, so it fails in an Edit Mode test. Test in Play Mode, or call `Danboru.Init(options, transport, store)` with your own transport and session store, which creates no `GameObject`; drive it with `Client.Tick()`.
