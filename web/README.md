# @danboru/web-sdk

JavaScript SDK for web games: remote-config **knobs** your game exposes and your live-ops team schedules, analytics events, consent, messages and placements, plus the `danboru` developer CLI. ES module, zero dependencies.

> **Status.** Pre-1.0: a minor version may break the API. What works and the known gaps: [roadmap-and-status](../docs/roadmap-and-status.md).

```bash
npm install @danboru/web-sdk
```

## Documentation

The full documentation is in [`../docs/`](../docs/index.md) (start with [quickstart](../docs/quickstart.md)), and an overview of all SDKs is in [`../README.md`](../README.md). The documentation lives outside this folder, so it is not inside the npm tarball; read it in the repository.

## In 30 seconds

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();                                  // in-memory stand-in for the server
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });

assert.equal(Danboru.get("points", 10), 10);                // nothing scheduled: your coded default
mock.setValue("points", 25);                                   // the operator schedules a value
await Danboru.config.refresh();
assert.equal(Danboru.get("points", 10), 25);
```

The game declares its knobs in a manifest (`danboru init`), checks and publishes it from a developer machine or CI, and reads values with a coded default. The web tool never defines a knob; it only schedules values inside the limits the game declared.

## Player sign-in (optional)

A separate entry, so a game that does not sign players in does not load it:

```js
// no-doctest: needs a Metaru server
import Danboru from "@danboru/web-sdk";
import { createAccounts } from "@danboru/web-sdk/accounts";

const accounts = createAccounts({ apiUrl, apiKey, appKey, client: Danboru });   // keeps setLogin and identify in step
await accounts.handleRedirect();                     // on every page load: finishes a provider or emailed-link return
const { guest, providers } = await accounts.methods();   // only what the server has switched on
if (guest && !accounts.current()) await accounts.signInAsGuest();
accounts.onChange((player) => { /* fires after the game is linked to the account */ });
```

## CLI

```bash
danboru init                              # a commented manifest.mjs
danboru validate manifest.mjs             # every definition, precise messages
danboru types manifest.mjs -o danboru.d.ts   # typed get("key", default)
danboru diff published.json manifest.mjs # breaking vs non-breaking
danboru hash manifest.mjs                 # the idempotency hash
danboru publish manifest.mjs --dry-run    # what would be sent; the backend is not built yet
```

See [cli](../docs/cli.md). The app secret is read from `DANBORU_APP_SECRET` only (the older `GJ_APP_SECRET` still works) and never from an argument.

## Contents of the package

`src/danboru.js` (runtime), `src/manifest.js` (validation, hashing), `src/transports.js` (`fetchTransport`, `mockTransport`), `src/tools.js` (diff and type generation, not needed in the browser), `bin/danboru.mjs` (CLI), TypeScript declarations next to each module.

## Tests

```bash
node --test            # unit tests, CLI tests and documentation tests (every js block in the docs is executed)
npm run check:types    # TypeScript strict check of the typings and of generated types
```

Requires Node 20 or later. Browsers: any current one (ES modules, `fetch`, Web Crypto; falls back to a weaker hash without Web Crypto).

## Licence

Apache-2.0, copyright 2026 Fujimi Games (see `LICENSE` and `NOTICE`).
