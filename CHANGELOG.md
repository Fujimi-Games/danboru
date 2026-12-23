# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/); before 1.0.0 a minor version may break. This file covers the web SDK (`@danboru/web-sdk`). The Unity package keeps its own changelog in `unity/com.fujimi.danboru/CHANGELOG.md`.

## [Unreleased]

## [0.10.0] - 2026-12-23

Shops as the game draws them: the game sends its screens and spots, the studio fills the spots with offers.

### Changed
- **Breaking:** a `$shop` is `shop: { screens }`. The old `blocks` and `max_pages` are refused by `validateManifest`, which says what to declare instead.
- **Breaking:** `getShop` returns `{ shop_key, shop_version, etag, placements: { <key>: { offers } } }`; pages, regions, menus, sections and blocks are gone, with the types `ShopPage`, `ShopSection`, `ShopSectionLayout`, `ShopBlock` and `ShopMenuItem`.

### Added
- `schema: "$placement"` (a spot of a shop: allowed Layouts, `max_offers`, `display`) and `schema: "$screen"` (the picture of a screen per variant, its sections, and where each placement or Location is), checked as the server checks them. A placement no screen marks is a warning.
- `danboru capture`: opens a development build in the installed Chrome, takes the pictures at full height and measures the parts tagged with `data-danboru-*` attributes or with `@danboru/web-sdk/capture` (`tagSection`, `tagMark`, `captureScreen`). The manifest names its files in `screen.captures`.
- `image` on the options of a `choice` parameter.
- `danboru publish` uploads the pictures of screens and options before the definitions.
- `markOfferShown`, `trackOfferClick`, `trackOfferDismiss`: `$offer_impression`, `$offer_click` and `$offer_dismiss` with the placement, the offer and the product's SKU.
- A product field carries `price` (`{ amount_minor, currency }`), the studio's base price; the store's own price is the one to show when there is one.
- `danboru diff` reports changed placements, shops and screens; a Layout no longer allowed, a lower `max_offers` or another shop is breaking.
- `@danboru/mcp` 0.5.0 (requires `@danboru/web-sdk` ^0.10.0): `manifest_validate` and `manifest_publish` read a screen's capture files, inside the working directory.

## [0.9.0] - 2026-12-22

Not published to npm; its changes are part of 0.10.0.

Trading cards in the manifest, and event times that survive a wrong device clock.

### Fixed
- Each event batch carries the time it was sent, so the server can correct events from a device whose clock is wrong.

### Added
- Manifest section `cards` (`[{ key, display_name, image }]`): the cards a studio attaches to its Shing Features as pledge rewards; each backer gets a numbered copy. `validateManifest` checks keys, labels and fields and that the image is a `.png` or `.webp` file; the server checks the image size (portrait, at least 256 pixels wide, height 1.3 to 1.5 times the width, at most 1024 a side). `danboru publish` uploads card images on the same path as avatars and sends them with achievements and avatars (`publish_network_definitions` `p_cards`). The list is the whole set: an empty list retires every card, and a manifest without `cards` sends no `p_cards`, so the published cards are left as they are. The dry-run plan lists `cards` and `card_images`. Types: `Manifest.cards`, `CardDefinition`. Docs: `declaring-your-game.md` section 4d (Cards), `publishing.md`.
- `rewards.pending()` also lists card rewards: `reward.kind: "card"` with `quantity: 1` and `serial` (the backer's copy number). Honour the card in the game, then confirm with `rewards.claim`, as for a resource. `PendingReward.reward` is now a union of the resource and card shapes.
- `@danboru/mcp` 0.4.0: `manifest_publish` publishes `cards` (an empty list counts as a section to publish). Requires `@danboru/web-sdk` ^0.9.0.

## [0.8.0] - 2026-11-28

Discord links for the game's Shing features, declared in the manifest.

### Added
- Manifest section `discord` (`links: [{ server_id, channel_id, tag_id?, posts? }]`): the forum channels on the studio's Discord servers where the game's Shing features get threads, milestone posts and comments. `validateManifest` checks it; `danboru publish` applies it with the production app key (the list is the whole set: links left out are removed) and reports each link's result, with a warning for a link that needs fixing. `DISCORD_POST_KINDS` and the `DiscordPostKind` type list the milestone kinds. Docs: `declaring-your-game.md` section 4f.
- `@danboru/mcp` 0.3.0: `manifest_publish` knows the `discord` section (reported as skipped: only the production key applies it, and the MCP server never writes to production). Requires `@danboru/web-sdk` ^0.8.0.

## [0.7.0] - 2026-11-26

Player sign-in for web games, one set of settings names, and the fixes the first six game integrations asked for.

### Added
- `@danboru/web-sdk/accounts` (`createAccounts`): player sign-in on the Metaru server with email and password, magic link, Google, Apple, Discord and Microsoft, and guest play; `upgradeGuest` keeps a guest's progress; `methods()` lists only what the server has switched on. After every sign-in it links the player to the game (`link_game`) and, with `client`, calls `setLogin` and `identify` so events are credited; `onChange` fires only after that. Errors are `AccountsError` with a plain sentence. No new dependency. See `docs/accounts.md`.
  - Every return through the page address uses PKCE, including sign-up confirmation and guest upgrade. `handleRedirect` accepts a return only while this browser holds the sign-in it started and never takes tokens from the address fragment, so a crafted link cannot sign a player in to someone else's account.
  - A guest who signs in to an existing account (password, magic link, or `signInWithProvider(p, { existingAccount: true })`) keeps its progress through a merge; `mergePrompt` lets the player choose when both hold progress. A failed merge restores the guest; one left unfinished by a closed page is settled on the next load.
  - Guest upgrade sets the email first. When the server asks to confirm the address it answers `check_email` without sending the password; call `setPassword(password)` after the confirmation return.
  - A different person signing in without signing out first resets the Danboru client before the new login is set.
  - Tabs share the session: one refresh at a time (Web Lock when available), a token another tab refreshed is reused, and sign-in or sign-out in another tab is followed (`destroy()` stops listening).
- `danboru validate --check-online`, and the same check before any upload in `publish`: the store page's `tags` and `platforms` against the server's lists (`rpc/shing_categories`, `rpc/listing_platforms`), naming the allowed keys.
- `validateManifest` checks the `app` section and `app.listing` (lengths, counts, link hosts, file types), and warns about unknown `app` fields.
- `NetworkImage.url` on achievement and reward images, built like resource image URLs.
- Settings names `DANBORU_API_URL`, `DANBORU_API_KEY`, `DANBORU_APP_KEY`, `DANBORU_APP_SECRET` for the CLI and the MCP server; `GJ_API_URL`, `GJ_ENDPOINT`, `GJ_API_KEY`, `GJ_APP_KEY` and `GJ_APP_SECRET` still work as aliases.
- Docs: `accounts.md`; in `declaring-your-game.md` the `app` fields, achievements and avatars (fields, rule grammar, how rules count, points cap, images, unlock kinds), the player profile, and how to check the published store page.

### Changed
- `danboru publish` checks the whole manifest, the store page's keys and every file before it writes anything, so a foreseeable refusal leaves no uploaded files behind.
- `danboru publish` prints `skipped` (not `failed`) for a step it skips, such as store-page media from a non-production key; `--dry-run` lists the store page, achievements, avatars and moderation restrictions with their files.
- `flush()` counts events sent by a send already in progress (for example one started by a consent change) instead of answering `{ sent: 0 }`.
- `@danboru/mcp` 0.2.0: `manifest_publish` publishes every section the CLI publishes, through the same code (store-page files are reported as skipped, since only production stores them and the MCP server never writes to production). Requires `@danboru/web-sdk` ^0.7.0.

### Fixed
- Docs: versions agree (0.7.0); `quickstart.md` uses the published package and the real server; `postgrestRoutes` lists the routes it covers; `Environment` includes `development`; `publishing.md` lists every published section; `security-model.md` explains what rule achievements trust.

## [0.6.0] - 2026-11-26

Store page: one set of store-page details per game, shared with its Shing page and the Fujimi site.

### Added
- Manifest `app.listing`: `pitch`, `status`, `description`, `features`, `tags`, `platforms`, `links` (`steam`, `itch`, `epic`, `website`), `cover`, `screenshots` (up to 5) and `video` (`{ youtube: url }` or `{ file: path }`). See `docs/declaring-your-game.md`, section 4c.
- `publishManifest` / `danboru publish` upload the cover, screenshots and video file first (only files the server does not have), then send each as its SHA-256. Only a publish with the production app key changes the store page; other builds send the text only.

## [0.5.0] - 2026-11-26

Locations, Layouts and parameters: your game declares where items show (Locations), what shape they have (Layouts) and the parameters of structured settings; operators fill them in on the console; your game draws.

### Added
- Manifest: `schema: "$layout"` with `layout: { params }`, and `schema: "$location"` with `location: { max_items, context?, layouts? }`. A `json` knob may declare `params`. Parameter types: text, long_text, html, number, boolean, choice, image, action (with its own `actions`), list (one level). `validateManifest` checks the declarations as the server does, and the game's default against its own parameters (an image default must be an image uploaded for the game, which only the server can check).
- `getLocation(key, context?)` returns `{ item_id, name, layout, fields, frequency_cap?, expires_at? }`, best first, with device frequency caps applied before the `max_items` cut and each item hidden after its own end.
- Image values gain a `url`, in Location items and in values of configs with `params` (at any depth; other json values are untouched), built from the new `init()` option `assetBaseUrl` or, by default, the endpoint. `fetchTransport` exposes its `endpoint`.
- `markOverlayShown`, `trackOverlayClick`, `trackOverlayDismiss` and the system events `$overlay_impression`, `$overlay_click`, `$overlay_dismiss` (with `location_key` and `item_id`).
- `postgrestRoutes` passes the identity's `context` to `resolve_config`.
- Shops: manifest `schema: "$shop"` with `shop: { blocks?, max_pages? }` and the parameter type `product` (a SKU in a default; delivered as `{ sku, product_type }`), checked as the server checks them. `getShop(shopKey)` returns the published layout (pages, regions, menus, sections, blocks with their fields; image fields gain `url`) or `null`; it sends the player's identity (sections and blocks can follow Live Ops events), keeps answers per player and returns the last one offline. `postgrestRoutes` sends it to `resolve_shop` as a POST (answered in full each time); `mockTransport` gains `setShop`.
- Resources: the manifest's `resources` (`key`, `display_name`, `description?`, `stackable`, `max_quantity?`, `image` as a file path) are checked as the server checks them. Products are made by the studio in the console; a `products` section now gives a warning and is not published.
- A `product` field now arrives with what the game draws: `purchase`, `period`, `display_name`, `description`, `image` and `contents` (each resource with its name, quantity and image, whose `url` the SDK adds).
- `danboru publish` calls the real backend: app details (`publish_app_manifest`), configs (`publish_config_definitions`), missing resource images (`resource-images`) and resources (`publish_resources`), in that order, stopping at the first refusal. New option `--api-key` (or `GJ_API_KEY`); `--env` now only checks the key's environment and accepts `development`. `publishManifest` (`src/publish.js`) is the same step as a function; the MCP tool `manifest_publish` publishes resources too.
- Docs: `declaring-your-game.md`, one page for everything the console needs from a game.

### Changed
- `danboru publish` no longer posts the proposed `/v1/publish` route, and `--dry-run` now prints what would be published instead of a request.

## [0.4.0] - 2026-11-19

Environments. A game has a development, a staging and a production environment, each with its own app key and players.

### Changed
- `environment` in `init()` is now an **optional assertion**. The server derives the environment from the key. A different value is refused with `409 environment_mismatch`; the SDK reports it once through `onError` and `debug`, naming both environments, and nothing is written. Existing code that passes `staging` or `production` keeps working while it matches its key.

### Added
- `environment: "development"` is accepted.
- `getEnvironment()` returns the environment the key belongs to, once the server has named it.
- Every request carries `X-Client-Info: danboru-web/<version>` so the platform can show which SDK version a game runs.

## [0.3.0] - 2026-11-18

Renamed. The SDK is now **Danboru** and the platform it connects to is **Metaru** (formerly GameJarvis). No behaviour change.

### Changed (breaking)
- Package `@gamejarvis/web-sdk` is now `@danboru/web-sdk`; update imports, including `@danboru/web-sdk/tools`.
- `createGameJarvis` is now `createDanboru`; the default export is `Danboru`; the type `GameJarvisClient` is now `DanboruClient`.
- The CLI binary `gamejarvis` is now `danboru`; the entry file `src/gamejarvis.js` is now `src/danboru.js`.
- The mock transport's event `gamejarvis:traffic` is now `danboru:traffic`.
- The `sdk.name` sent with events and publishes is now `danboru-web` and `danboru-cli`.

## [0.2.0] - 2026-11-01

Status: built and tested against mocks; the Metaru backend does not exist yet.

### Added
- Manifest validation for every Config Definition field: `feature`, `feature_label`, `is_master`, `since_build`, `until_build`, `min_app_version`, `rules`, `unit_scale`, `ref_kind` (seven kinds), `review`, `max_duration`, `must_have_end`, `note`, a shape check for `guardrails`; schema keywords `x-ref`, `x-show-if`, `x-rules`, `x-step`, `x-unit`, `minItems`, `maxItems`, `uniqueItems`, `multipleOf`, `localizable`; constraints `min_length`, `min_items`, `max_items`. Messages name their location.
- `checkValue` checks json values against `json_schema`, `rules`, list limits and (optionally) reference registries; `validateGuardrails`; `hashManifest`.
- Runtime: `config.getKnobGroup(feature)`, `config.explain(key)`, top-level `get`, `onConfigChange`, `getKnobGroup`, `explain`.
- The `danboru` CLI: `validate`, `hash`, `diff`, `types`, `publish` (with `--dry-run`), `init`. Manifests may be `.json` or `.mjs`.
- Typed `get()`: `ConfigKeys`, `KnobGroups`, `ScopeAxes` generated by `danboru types`; typings for the safety policy, rules and schemas.
- Subpath export `@danboru/web-sdk/tools` (diff, type generation, scaffolds).
- Documentation (`danboru/docs`, 16 pages) with executed code blocks, three examples (`vanilla-html`, `vite-react`, `node-publish-ci`), GitHub Actions workflow.
- `LICENSE` (Apache-2.0, copied from the Unity package) and `NOTICE`. Licence: Apache-2.0, copyright Fujimi Games.

### Changed
- `register()` results carry `status: "observed"`; the request body has `origin: "client_sdk"`; a production client warns once (`register_production`). The authoritative path is `danboru publish`.
- `note`, `_comment` keys are dropped and `min_app_version` is rewritten to `since_build` before hashing, so the first register after upgrading is sent again once.
- `ref_kind: "content"` is rejected (no registry; use `item` or `entitlement`).
- Unknown fields, constraint names and manifest sections are warned about (they were silently accepted). A scoped knob whose axis is missing from a declared `scopeAxes` is a problem (it was a warning). Defaults are now checked against schemas, rules and list limits.
- Validation moved to `src/manifest.js`; `validateManifest` and `checkValue` are still exported from `src/danboru.js`.
- `engines.node` is `>=20`.
- `SDK_VERSION` is `0.2.0`.

### Not built
Backend, publish endpoint for knobs, server `resolve`, `getVariant`, `purchase`, `entitlements.has`, aggregate counts before consent. See `docs/roadmap-and-status.md`.

## [0.1.0] - 2026-10-31

### Added
- Analytics events, sessions, crash capture, offline queue with retry, Remote Config reads with ETag, exposure logging, bundles, MOTD with frequency cap, placements, consent gate with purposes and GPC, identity link hook, `mockTransport` and `fetchTransport`, manifest validation (first version), tests.
