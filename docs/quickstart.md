# Quickstart (web, 5 minutes)

You will declare one knob, read it in the game, and watch it change when a value is scheduled. Steps 2 to 5 run against `mockTransport`, an in-memory stand-in for the server, so you can try them with no account. Step 6 connects the same code to the real Metaru server.

## 1. Get the SDK

```bash
npm install @danboru/web-sdk
```

Plain ES modules with no dependencies and no build step. Node 20 or later for the `danboru` command line tool; any current browser for the game. React and Next.js: also `npm install @danboru/react` ([install](install.md)).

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

## 6. Connect to the real server

Swap `mockTransport` for `fetchTransport` with the Metaru routes. You need three values from Fujimi or your studio's console: the server address, the server's **public API key**, and your game's **app key** for one environment (development while you build). None of them is a secret; the app secret is never used in a game.

```js
// no-doctest: needs the real Metaru server and your own keys
import { createDanboru, fetchTransport, postgrestRoutes } from "@danboru/web-sdk";

const API_URL = "https://metaru.fujimi.games";
const API_KEY = "public-api-key";   // the server's public API key
const APP_KEY = "app_xxxxxxxx";     // your game's key for one environment

export const danboru = createDanboru();   // one client per game; survives hot reload when kept in its own module
await danboru.init({
  apiKey: APP_KEY,
  appVersion: "1.0.0",
  transport: fetchTransport({
    endpoint: API_URL,
    headers: { apikey: API_KEY, Authorization: "Bearer " + API_KEY },
    routes: postgrestRoutes({ appKey: APP_KEY }),
    // accessToken: () => accounts.accessToken(),   // add once players sign in: see accounts.md
  }),
});
```

- The app key decides the environment; `environment` in `init` is only an optional check.
- In React or with a hot-reloading dev server, prefer `createDanboru()` in a module of its own (or the `@danboru/react` provider) over the shared default instance, so a reload does not start a second client.
- Events reach reports, and knob values reach the game, once the knobs are published: [declaring-your-game](declaring-your-game.md) and [publishing](publishing.md).
- Signing players in, so events, achievements and rewards are credited to them: [accounts](accounts.md).

## Where to go from here

- Declare everything the console needs: [declaring-your-game](declaring-your-game.md).
- Write the whole manifest: [declaring-knobs](declaring-knobs.md).
- Copy a recipe (sale, gacha, double XP, kill switch): [live-ops-recipes](live-ops-recipes.md).
- Run it in a real page: `examples/vanilla-html` (no build tool) or `examples/vite-react` in the SDK repository.
