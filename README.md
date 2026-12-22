# Danboru SDKs

SDKs and developer tools for connecting a game to Metaru: remote-config **knobs** the game exposes and the live-ops team schedules, analytics events, consent and messages.

> **Status.** Pre-1.0: a minor version may break the API. What works today and the known gaps: [docs/roadmap-and-status.md](docs/roadmap-and-status.md).

## Packages

| Package | Path | What it does | Install |
|---|---|---|---|
| `@danboru/web-sdk` | [web/](web/) | Knobs (`get`), events, consent, sessions, crash capture, offline queue, Locations, shops, achievements, player sign-in (`@danboru/web-sdk/accounts`); the `danboru` CLI (`validate`, `hash`, `diff`, `types`, `publish`, `init`) | `npm install @danboru/web-sdk` |
| `@danboru/react` | [react/](react/) | React and Next.js provider and hooks over the web SDK | `npm install @danboru/react @danboru/web-sdk` |
| `@danboru/mcp` | [mcp/](mcp/) | MCP server for coding agents: docs, manifest checks, publishing | `npx -y @danboru/mcp --env development` |
| `com.fujimi.danboru` | [unity/com.fujimi.danboru/](unity/com.fujimi.danboru/) | Unity live-ops runtime and optional player sign-in | `openupm add com.fujimi.danboru` |

## Documentation

All pages are in [docs/](docs/). Every JavaScript block in them is executed by the test suite.

| Page | For |
|---|---|
| [index](docs/index.md) | what Metaru is, the three ideas |
| [install](docs/install.md) | install for a person or a coding agent |
| [quickstart](docs/quickstart.md) | five minutes, web, then the real server |
| [declaring-your-game](docs/declaring-your-game.md) | everything the console needs from a game: knobs, Locations, shops, resources, store page, achievements, avatars and cards, profile, moderation |
| [accounts](docs/accounts.md) | player sign-in on the web and in Unity |
| [concepts](docs/concepts.md) | knobs, features, definitions and overrides, events, environments, builds |
| [declaring-knobs](docs/declaring-knobs.md) | the manifest, every field, constraints, schemas, rules, safety policy, versioning |
| [live-ops-recipes](docs/live-ops-recipes.md) | gacha rates, new gacha, sale, unlock, double XP, difficulty, login calendar, kill switch, maintenance |
| [events-and-roles](docs/events-and-roles.md) | events, system events, role mapping, purchases from the server |
| [consent-and-privacy](docs/consent-and-privacy.md) | purposes, GPC, cookieless until consent, what to tell players |
| [placements-and-motd](docs/placements-and-motd.md) | messages, bundles, store layouts |
| [publishing](docs/publishing.md) | the developer publish path, app key and secret, settings names, CI |
| [moderation-and-grants](docs/moderation-and-grants.md) | restrictions, warnings, appeals and grants |
| [testing](docs/testing.md) | `mockTransport`, unit tests, the in-repo console mock |
| [cli](docs/cli.md) | the `danboru` command |
| [api-reference](docs/api-reference.md) | every export, with signature and example |
| [troubleshooting](docs/troubleshooting.md) | warnings, causes, FAQ |
| [security-model](docs/security-model.md) | what a forged client can do |
| [migration](docs/migration.md) | 0.1 to 0.2 |
| [roadmap-and-status](docs/roadmap-and-status.md) | what is built and what is not |

Changes: [CHANGELOG.md](CHANGELOG.md).

## Examples

| Example | What it shows | Run |
|---|---|---|
| [examples/vanilla-html](examples/vanilla-html/) | No build tool: a knob-driven panel, consent banner and a simulated operator | `python3 -m http.server 8766` from the repository root, then open `/examples/vanilla-html/` |
| [examples/vite-react](examples/vite-react/) | React + Vite: typed knobs from a manifest, a consent banner component, a knob-driven feature | `npm install && npm run dev` |
| [examples/node-publish-ci](examples/node-publish-ci/) | A manifest and the CLI in a GitHub Actions workflow | `npm install && npm run validate` |

## Licence

Apache-2.0, copyright 2026 Fujimi Games. See `LICENSE` at the root and in each package.

## Tests

```bash
cd web
node --test            # unit, CLI and documentation tests
npm run check:types    # TypeScript strict check of the typings and generated types (downloads typescript through npx)
```
