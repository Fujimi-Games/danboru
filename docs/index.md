# Danboru SDK

The Danboru SDK connects a game to Metaru, the self-hosted live-ops platform: remote-config **knobs**, analytics events, consent and messages. This is the JavaScript SDK for web games (`@danboru/web-sdk`).

> **Status, honestly.** The Metaru backend exists and the SDK talks to it through `postgrestRoutes`: events, knobs, consent, Locations, shops, achievements, rewards, moderation and publishing work end to end against a local backend in the tests. Player sign-in is the `@danboru/web-sdk/accounts` module. `register()` from a client and `getPlacement` still use routes only `mockTransport` answers. See [roadmap-and-status](roadmap-and-status.md).

## The idea in three sentences

1. **The game declares what is configurable.** You list your knobs (a number with a range, a switch, a labelled picker, a structured table) in a **manifest**, with plain-words descriptions and safe limits. The web tool never invents a knob, a type or a range.
2. **The tool schedules values.** A live-ops person opens the web tool, picks a knob (or a whole feature), sets a value inside your limits, chooses when and for whom. They do not need an engineer.
3. **Content ships dark.** Art, UI and code for a sale, a gacha, a new mode go into a build once, hidden behind a master switch. After that, turning it on, off and tuning it is only knob values.

Your game code reads a value with a coded default, `Danboru.get("points", 10)`. When nothing is scheduled you get your coded default, so the game always works, with or without a server.

## What is in the package

| Piece | What it is | Page |
|---|---|---|
| `src/danboru.js` | The runtime for the browser: `init`, `get`, `track`, consent, sessions, crash capture, offline queue. Zero dependencies, ES module. | [quickstart](quickstart.md), [api-reference](api-reference.md) |
| `bin/danboru.mjs` | The developer CLI: `validate`, `hash`, `diff`, `types`, `publish`, `init`. Runs on your machine or in CI, never in a game build. | [cli](cli.md), [publishing](publishing.md) |
| `src/tools.js` | The same diff and type generation as importable functions. | [api-reference](api-reference.md) |
| `mockTransport` | An in-memory server for tests and demos. | [testing](testing.md) |

## Where to read next

| If you want to... | Read |
|---|---|
| install it (a person or an agent) | [install](install.md) |
| see it work in five minutes | [quickstart](quickstart.md) |
| understand knobs, features, events, builds | [concepts](concepts.md) |
| make your game usable in the console (knobs, locations, shops, resources, store page, achievements, events) | [declaring-your-game](declaring-your-game.md) |
| let players sign in (web and Unity) | [accounts](accounts.md) |
| write your knobs, field by field | [declaring-knobs](declaring-knobs.md) |
| see sales, gacha, double XP, kill switch, ... as manifest plus code | [live-ops-recipes](live-ops-recipes.md) |
| send analytics and map them to reports | [events-and-roles](events-and-roles.md) |
| handle GDPR consent | [consent-and-privacy](consent-and-privacy.md) |
| show a message of the day or a store layout | [placements-and-motd](placements-and-motd.md) |
| publish your declarations from your machine or CI | [publishing](publishing.md) |
| test your game's use of knobs | [testing](testing.md) |
| look up a function or an option | [api-reference](api-reference.md) |
| fix something | [troubleshooting](troubleshooting.md) |
| know what a hacked client can do | [security-model](security-model.md) |
| upgrade from 0.1 | [migration](migration.md) |
| know what is built and what is not | [roadmap-and-status](roadmap-and-status.md) |

## How the code blocks in these pages are tested

Every `js` block starts with `// doctest` (it is executed against `mockTransport` by `danboru/web/test/docs.test.js`) or `// no-doctest: <reason>` (it needs a real server or a build tool). A block that stops working fails the test suite, so the examples cannot rot. Lines such as `assert.equal(...)` inside a block state the result you should see.

## Names in these pages

Keys and labels in the examples (`points`, `feature_x_on`, `item_a`, `axis_a`) are placeholders. The platform itself contains no game words; your manifest supplies all of them. Terms: a **knob** is a config key the game exposes; an **event** in the web tool is a named setting of knobs plus a schedule and an audience (the platform calls it a *bundle*); a **build** is an app version.

## Licence

Apache-2.0, copyright 2026 Fujimi Games, for every package.

**Moderation and grants:** what your game exposes so the studio can moderate players and give them things, and how it receives bans, restrictions, warnings, appeals and grants: [moderation-and-grants](moderation-and-grants.md).
