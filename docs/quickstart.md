# Quickstart (web, 5 minutes)

You will declare one knob, read it in the game, and watch it change when a value is "scheduled". It runs against `mockTransport`, so you need no server. The backend that would serve real values is not built yet ([roadmap-and-status](roadmap-and-status.md)).

## 1. Get the SDK

The package is not published to npm. Copy `danboru/web` from the repository, or depend on it by path:

```bash
npm install ../path/to/metaru/sdk/web
```

No build step is needed: it is plain ES modules with no dependencies. Node 20 or later (or any current browser).

## 2. Declare a knob

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();   // a stand-in for the server

await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock, appVersion: "1.0.0" });

const result = await Danboru.register({
  configs: [
    { key: "points", display_name: "Points per action", data_type: "number", default: 10,
      behaviour: "How many points one action grants.",
      constraints: { min: 1, max: 100, step: 1, integer_only: true } },
  ],
});
assert.equal(result.ok, true);
assert.equal(result.status, "observed");   // a client can only produce observed definitions, see publishing.md
```

`register()` from a running client is a development convenience. The authoritative path is to publish the manifest with the CLI ([publishing](publishing.md)).

## 3. Read it in the game

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });

// Nothing is scheduled yet, so you get your coded default (the second argument).
assert.equal(Danboru.get("points", 10), 10);

// Simulate the web tool scheduling a value, then let the SDK fetch it.
mock.setValue("points", 25);
await Danboru.config.refresh();
assert.equal(Danboru.get("points", 10), 25);

// React when a value changes while the game runs.
const seen = [];
Danboru.onConfigChange(["points"], (changes) => seen.push(changes[0].current));
mock.setValue("points", 40);
await Danboru.config.refresh();
assert.deepEqual(seen, [40]);
```

`get()` is synchronous and reads the cache of the last fetch. The coded default is required: it is what the game uses when there is no network, no event, or no server at all.

## 4. Typed keys (optional, recommended)

```bash
danboru types manifest.mjs -o danboru.d.ts
```

With the generated file in your TypeScript project, `Danboru.get("points", 10)` is checked and autocompletes, and `get("points", "ten")` is a compile error. See [cli](cli.md).

## 5. Add consent before you send analytics

Analytics events are held until the player chooses. Without a purpose they are never sent:

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock,
  consent: {
    purposes: [{ purpose_id: "analytics", display_name: "Product analytics", lawful_basis: "consent", exemption_class: "none" }],
    defaultPurpose: "analytics",
    storagePurpose: "analytics",
  },
});

Danboru.track("level_finished", { score: 120 });
await Danboru.flush();
assert.equal(mock.received().filter((e) => e.event_key === "level_finished").length, 0);   // held: the player has not chosen

assert.equal(Danboru.consent.needsPrompt(), true);                 // show your banner
Danboru.consent.grant("all", { source: "banner" });
await Danboru.flush();
assert.equal(mock.received().filter((e) => e.event_key === "level_finished").length, 1);
```

Full treatment, including what to tell players: [consent-and-privacy](consent-and-privacy.md). Have your counsel review it: the defaults are mechanisms, not legal advice.

## Where to go from here

- Write the whole manifest: [declaring-knobs](declaring-knobs.md).
- Copy a recipe (sale, gacha, double XP, kill switch): [live-ops-recipes](live-ops-recipes.md).
- Run it in a real page: `danboru/examples/vanilla-html` (no build tool) or `danboru/examples/vite-react`.
