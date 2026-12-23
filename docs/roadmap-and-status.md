# Roadmap and status

Updated 2026-11-26. If this page and the code disagree, the code is right; please open an issue.

## Packages

| Package | Version | State |
|---|---|---|
| `@danboru/web-sdk` | 0.10.0 | Knobs, events, consent, Locations, shops, resources, achievements and avatars, player moderation, the store page and the `danboru publish` CLI work end to end against the Metaru backend in the test suite. New in 0.8.0: Discord links in the manifest (`discord`). New in 0.10.0: trading cards in the manifest, and shops as screens with placements and offers, with `danboru capture`. `register()` from a client and `getPlacement` use routes no Metaru server answers yet; only `mockTransport` answers them. |
| `@danboru/react` | 0.1.0 | Provider and hooks (`useKnob`, `useDanboru`, `useEnvironment`) over the web SDK. |
| `@danboru/mcp` | 0.5.0 | MCP server: docs, manifest checks and publishing, one environment per server. Production writes become a pending change a person approves. |
| `com.fujimi.danboru` (Unity) | 0.8.0 | Live-ops runtime (consent, events with an offline queue, remote settings, Locations, shops, live events) and optional player accounts (guest, email and password, magic link, providers the server has switched on). Accounts tested on Unity 6000.3; the runtime compiled and sent events from Unity 6000.6 in batch mode. |

All packages are pre-1.0: a minor version may break the API. Changes: [CHANGELOG.md](../CHANGELOG.md) (web SDK) and the Unity package's own changelog.

## Known gaps in the web SDK

- `getVariant()`, `purchase(sku)` and `entitlements.has()` are not implemented. Variants are delivered through `get()` and logged as `$exposure`.
- `$os_version` and `$device_model` are sent only when you pass them.
- No request signing: the API key is a public identifier.
- Sign-in methods depend on the server: today email (password and magic link) and guest are on; Google, Apple, Discord and Microsoft come as Fujimi registers them. Email can reach only approved addresses until the server's production email sending is on ([accounts](accounts.md)).
- A game server cannot yet verify a player's session token on its own ([accounts](accounts.md#games-with-their-own-backend)).
- There is no call for a game to list or equip a player's avatars.
- `fetchTransport` has no timeout or abort (the browser's fetch default applies); the CLI has a 15 s timeout.
- The `explain()` trace is whatever the server sends in `trace`.
- Rules across two different knobs ("knob B may not exceed knob A") are not expressible; use one structured knob.
- Guardrails are authored in the console and are not part of a definition; the SDK only shape-checks a list.
- The SDK has been tested in Node with a fake window, not in real browsers beyond the example pages.

## Licence

Apache-2.0, copyright 2026 Fujimi Games.
