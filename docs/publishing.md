# Publishing your declarations (the developer publish path)

> **Status.** `danboru publish` calls the Metaru backend as it exists: `publish_app_manifest` (app details and profile), `publish_config_definitions` (knobs, including Locations, Layouts and shops) and, for resources, the `resource-images` upload and `publish_resources`. Other manifest sections (events, properties, items, placements, …) are checked by `danboru validate` but not published by this step; `publish` lists them as skipped. What to declare and why: [declaring-your-game](declaring-your-game.md).

## Why a separate publish step

A game build is public. Anything a build sends can be forged, so a build must not be able to **define** knobs or **widen** their limits: an attacker could declare `price_percent` with a range up to 100000. The contract therefore splits the two:

| Path | Who | What it can do |
|---|---|---|
| **Publish** (authoritative) | The developer, from their machine or CI, with the **app secret** | Validate and store the whole manifest: knobs, limits, features, items, safety policy. An invalid definition rejects the whole manifest. |
| **`register()` from a client** | Any running build | A development and staging convenience. Produces definitions with status `observed` only. Can never widen a range, add an allowed value or change a type of a published definition. |
| **Runtime reads** | Any running build | `get()` and friends read **resolved values** only. |

## Keys

- The platform issues an **app key** (`app_` + 8 characters) per game and environment when someone creates the game in the console. It is public, never changes, and decides the environment a publish goes to.
- It also issues an **app secret** (`gjsk_` + 43 characters), shown once and stored only as a hash. It can be rotated (the old one stops working at once). **The secret never goes into a game build, a repository, a front-end environment variable (`VITE_*`, `NEXT_PUBLIC_*`), a log or an issue.** It lives in your CI's secret store and, for local use, in your shell.
- The **public API key** of the server (the one your game's `fetchTransport` sends as `apikey`) is needed to reach the API at all. It is not a secret.

The Unity package follows the same rule: the secret is read from `GJ_APP_SECRET` in CI (`PublishFromCommandLine`) and kept per computer in the editor, never in a project asset.

## Publish from your machine

```bash
export GJ_ENDPOINT=https://api.example.invalid
export GJ_API_KEY=public-api-key
export GJ_APP_KEY=app_xxxxxxxx
# set GJ_APP_SECRET in your shell or secret manager; do not type it into a command

danboru validate manifest.mjs
danboru diff published/manifest.json manifest.mjs --fail-on-breaking
danboru publish manifest.mjs --dry-run
danboru publish manifest.mjs --env staging
```

`publish`:

1. loads and validates the manifest (a problem stops it; nothing is sent) and reads every resource image (a missing or oversized file stops it; nothing is sent);
2. asks which environment the app key belongs to; with `--env`, stops when it is another one;
3. sends, in order, each part the manifest has: app details and profile (`publish_app_manifest`), configs (`publish_config_definitions`), the images Metaru does not have yet (`resource-images`, by SHA-256, so an unchanged image is never sent again), then resources (`publish_resources`, each image as its SHA-256);
4. prints one line per step with the server's answer, and stops at the first refusal. Parts sent before a refusal stay published; publishing again is safe.

The secret is read **only** from `GJ_APP_SECRET` and travels only in request bodies. `--secret` is refused on purpose: command-line arguments appear in shell history and process listings. `--dry-run` sends nothing and needs no secret. An unreachable endpoint exits with code 3.

### Hashes

`danboru hash` prints the SHA-256 of the canonical JSON (sorted keys, no spacing) of the normalised manifest: a quick "did anything change" check. Publishing is idempotent on the server side: an unchanged knob or resource stays unchanged.

## Publish from CI

The example `danboru/examples/node-publish-ci` contains a manifest and this workflow. Publish only from your main branch, never from a pull request from a fork (forks cannot read secrets, and you do not want them to).

```yaml
name: Publish knobs
on:
  push:
    branches: [main]
    paths: [manifest.mjs]
jobs:
  publish:
    runs-on: ubuntu-latest
    environment: staging          # a protected environment can require approval
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci
      - run: npx danboru validate manifest.mjs --strict
      - run: npx danboru diff published/manifest.json manifest.mjs --fail-on-breaking
      - run: npx danboru publish manifest.mjs --env staging
        env:
          GJ_APP_KEY: ${{ vars.GJ_APP_KEY }}
          GJ_ENDPOINT: ${{ vars.GJ_ENDPOINT }}
          GJ_API_KEY: ${{ vars.GJ_API_KEY }}
          GJ_APP_SECRET: ${{ secrets.GJ_APP_SECRET }}
```

`--fail-on-breaking` turns "a knob was removed" or "a range was narrowed" into a failed job, so a breaking change needs a conscious override (change the baseline file in the same pull request).

## What publishing does and does not do

- It makes your knobs, Locations, Layouts, shops and resources appear in the console with your labels, limits and images. It schedules nothing and creates no product: the studio builds products from your resources.
- Publishing the same manifest twice changes nothing.
- Removing a knob or a resource from the manifest retires it; it deletes nothing. Players keep resources they own.
- It does not change a running event's values. A narrowed range flags an event whose value is now invalid.
- The server refuses what it cannot store; it never drops it silently.

## The browser mock

Metaru's browser mock of the console implements the publish step as the **Simulator** on Live Ops, "Exposed by the game". It calls the same registration code the fixtures use. It does not model the secret or the `observed` status. See [testing](testing.md).
