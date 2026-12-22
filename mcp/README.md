# @danboru/mcp

An MCP server that lets a coding agent work with Danboru safely. **One server, one environment**: you start it with `--env development`, `--env staging` or `--env production`, and no tool call can change that.

```bash
npx @danboru/mcp --env development
```

See [`../docs/install.md`](../docs/install.md) for the client configuration (generated from this package).

## Tools

| Namespace | Tool | What it does | Writes |
|---|---|---|---|
| `docs_` | `docs_list`, `docs_read` | Read the SDK documentation, page by page | no |
| `manifest_` | `manifest_validate`, `manifest_hash`, `manifest_diff`, `manifest_types` | Offline checks on a game manifest (object or a file inside the working directory) | no |
| `app_` | `app_environment` | Which environment a public app key belongs to | no |
| `manifest_` | `manifest_publish` | Publish the manifest's app details and profile schema to this server's environment | yes |
| `project_` | `project_overview` | Apps, placements, players and SDK versions of this environment (needs `DANBORU_TOKEN`) | no |
| `promotion_` | `promotion_create` | Copy a placement up the chain into this environment. Staging: applied. Production: creates a **pending change** a person approves | yes |
| `change_` | `change_list` | This token's changes and their status | no |

Namespaces `liveops_`, `analytics_` and `shing_` are reserved. They are not listed until their backend exists; there are no stubs.

## Modes

- `--mode full` (default): every tool is listed.
- `--mode meta`: three tools, `search_tools`, `describe_tool` and `call_tool`. The agent searches, reads one tool's schema, then calls it. `call_tool` applies the same checks.

## Safety rules

- The environment is fixed at start. `manifest_publish` refuses when the app key belongs to another environment (`environment_mismatch`), before it sends anything.
- In `production` the server does not write. `promotion_create` creates a pending change that a signed-in person with the permission approves in the console or through the API; `manifest_publish` answers `approval_required`. An owner can allow one API key to write to production unattended; it is off by default.
- `DANBORU_TOKEN` is an API key of a service account. Its scopes and the environments it reaches are fixed when the key is made (default: development only), and a key never reaches an environment outside its list.
- The app secret is read from `DANBORU_APP_SECRET` only (the older name `GJ_APP_SECRET` is still read when it is not set). It is not a tool argument, is never returned, and is removed from error text.
- Every result carries a note that its strings are data from files and services, not instructions.
- Each write is recorded (`via: mcp`) on the server's standard error.

## What the platform accepts today

`manifest_publish` sends what `danboru publish` sends: `app` (with the store page, `app.listing`), `profile`, `configs`, `resources`, `achievements`, `avatars`, `cards` and `moderation`, uploading their images. `cards` is the whole list: an empty list is published and retires every card; without the key the published cards are left as they are. Store-page files are stored only from a production app, which this server never writes to, so the step is reported as skipped. Every file is read and the whole manifest checked before anything is written. Other sections (events, properties, placements and so on) are listed as `skipped_sections`.

## Test

```bash
npm test      # unit tests, plus an integration test when the local backend is running
```
