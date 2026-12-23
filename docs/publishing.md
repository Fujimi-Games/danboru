# Publishing your declarations (the developer publish path)

> **Status.** `danboru publish` sends every published section of the manifest to the Metaru backend: `app` (game details, with the store page `app.listing` and its media) and `profile` (`publish_app_manifest`; listing media through `listing-media`, production only), `configs` (knobs, Locations, Layouts and shops: `publish_config_definitions`), `resources` (images through `resource-images`, then `publish_resources`), `achievements`, `avatars` and `cards` (images the same way, then `publish_network_definitions`; `cards` only when the manifest has the key), `moderation` restrictions (`publish_moderation_definitions`) and `discord` links (the `discord-studio` function; production key only, see [Discord links](declaring-your-game.md#4f-discord-links-discord)). Other sections (events, properties, items, placements, …) are checked by `danboru validate` but not published; `publish` lists them as skipped. What to declare and why: [declaring-your-game](declaring-your-game.md).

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

The Unity package follows the same rule: the secret is read from `DANBORU_APP_SECRET` in CI (`PublishFromCommandLine`) and kept per computer in the editor, never in a project asset.

## Settings names

The `danboru` CLI and the MCP server read the `DANBORU_*` names below; the Unity command-line publish reads `DANBORU_APP_SECRET` (it takes the other values from the project's settings asset). The older names still work as aliases, so existing CI keeps running; use the new names in new setups.

| Setting | Name | Older aliases |
|---|---|---|
| API address of the Metaru server | `DANBORU_API_URL` | `GJ_API_URL`, `GJ_ENDPOINT` |
| The server's public API key | `DANBORU_API_KEY` | `GJ_API_KEY` |
| The game's app key for one environment | `DANBORU_APP_KEY` | `GJ_APP_KEY` |
| The app secret (never in a build) | `DANBORU_APP_SECRET` | `GJ_APP_SECRET` |

When both a new name and an alias are set, the new name wins.

## Publish from your machine

```bash
export DANBORU_API_URL=https://metaru.fujimi.games
export DANBORU_API_KEY=public-api-key
export DANBORU_APP_KEY=app_xxxxxxxx
# set DANBORU_APP_SECRET in your shell or secret manager; do not type it into a command

danboru validate manifest.mjs
danboru diff published/manifest.json manifest.mjs --fail-on-breaking
danboru publish manifest.mjs --dry-run
danboru publish manifest.mjs --env staging
```

`publish`:

1. loads and validates the manifest (a problem stops it; nothing is sent) and reads every image: resources, achievements, avatars, cards and the store page's cover, screenshots and video file (a missing or oversized file stops it; nothing is sent). With the API address and public key it also checks the store page's tags and platform keys against the server's lists, so a refusal it can foresee never leaves uploaded files behind;
2. asks which environment the app key belongs to; with `--env`, stops when it is another one;
3. sends, in order, each part the manifest has:
   - app details and profile (`publish_app_manifest`). With the production app key, the store page's media are uploaded first (`listing-media`, only files the server does not have) and `app.listing` changes the store page; with any other key the listing text is sent and ignored, and the media step is reported as skipped;
   - the pictures of screens and of `choice` options that Metaru does not have yet (`resource-images`); a screen's picture is stored privately and shown only in the console;
   - configs (`publish_config_definitions`), each picture as its SHA-256;
   - the images Metaru does not have yet for resources, achievements, avatars and cards (`resource-images`, by SHA-256, so an unchanged image is never sent again);
   - resources (`publish_resources`, each image as its SHA-256);
   - achievements, avatars and cards (`publish_network_definitions`). Cards are sent only when the manifest has a `cards` key: the list is the whole set (an empty list retires every card), and without the key the published cards are left as they are. The server checks each card image's size (portrait, at least 256 pixels wide, height 1.3 to 1.5 times the width);
   - moderation restrictions (`publish_moderation_definitions`; an empty list retires every restriction type declared before);
   - Discord links (production key only: the `discord-studio` function makes, updates and removes the game's links; a link that needs fixing is reported as a warning);
4. prints one line per step with the server's answer, and stops at the first refusal. Parts sent before a refusal stay published; publishing again is safe.

The secret is read **only** from `DANBORU_APP_SECRET` and travels only in request bodies. `--secret` is refused on purpose: command-line arguments appear in shell history and process listings. `--dry-run` sends nothing and needs no secret. An unreachable endpoint exits with code 3.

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
          DANBORU_APP_KEY: ${{ vars.DANBORU_APP_KEY }}
          DANBORU_API_URL: ${{ vars.DANBORU_API_URL }}
          DANBORU_API_KEY: ${{ vars.DANBORU_API_KEY }}
          DANBORU_APP_SECRET: ${{ secrets.DANBORU_APP_SECRET }}
```

`--fail-on-breaking` turns "a knob was removed" or "a range was narrowed" into a failed job, so a breaking change needs a conscious override (change the baseline file in the same pull request).

## What publishing does and does not do

- It makes your knobs, Locations, Layouts, shops, resources, achievements, avatars, cards and moderation restrictions appear in the console with your labels, limits and images, and (production key only) updates the game's store page. It schedules nothing and creates no product: the studio builds products from your resources.
- Publishing the same manifest twice changes nothing.
- Removing a knob, resource, achievement, avatar or card from the manifest retires it; it deletes nothing. Players keep what they own or unlocked, and backers keep their card copies. A retired achievement, avatar or card key can never be declared again. A card that a Feature open for pledges carries cannot be retired.
- It does not change a running event's values. A narrowed range flags an event whose value is now invalid.
- The server refuses what it cannot store; it never drops it silently.

## The browser mock

Metaru's browser mock of the console implements the publish step as the **Simulator** on Live Ops, "Exposed by the game". It calls the same registration code the fixtures use. It does not model the secret or the `observed` status. See [testing](testing.md).
