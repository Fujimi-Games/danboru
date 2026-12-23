# Declaring your game

This page is the one place to read to make a game usable in the Metaru console. It is written for a person or a coding agent working in the game's repository.

**The rule.** Your game declares what exists: what can be tuned, where messages can appear, what shops look like, what a player can receive. The console never invents any of it; it only schedules values, arranges layouts and builds products **inside what you declared**. A console page that says "*Game* declares no …" is waiting for one of the parts below.

| Part | What it unlocks in the console | The console says, until you declare it | Manifest |
|---|---|---|---|
| [Knobs](#1-knobs) | Live Ops events, experiments, config overrides | "This game has declared no settings", "… declares no config keys" | `configs` |
| [Locations and Layouts](#2-locations-and-layouts) | Overlays: messages of the day, banners, buttons | "… declares no locations" | `configs` with `schema: "$location"` and `"$layout"` |
| [Shops](#3-shops) | The shop on its canvas, with its placements | "… declares no shops" | `configs` with `schema: "$shop"`, `"$screen"` and `"$placement"` |
| [Resources](#4-resources) | Store: products the studio builds and sells | "… declares no resources" | `resources` |
| [Moderation](#4b-moderation-restrictions-and-grants) | Moderation › Take action: restriction types only your game can enforce | only the built-in access suspension and ban | `moderation` |
| [App details and store page](#4c-app-details-and-store-page-app) | The game's name, icon and platforms; the store page shared with Shing and the Fujimi site | the game's name only | `app`, `app.listing` |
| [Achievements and avatars](#4d-achievements-and-avatars) | Registry › Achievements and Avatars; the player network | empty lists | `achievements`, `avatars` |
| [Cards](#cards) | Shing pledge rewards: the card a studio attaches to each Feature; each backer gets a numbered copy | no card to attach, so a Feature cannot open for pledges | `cards` |
| [Player profile](#4e-player-profile) | Profile fields kept per player in your game, and how a guest's profile merges | no profile fields | `profile` |
| [Discord links](#4f-discord-links-discord) | Your game's Shing features get threads, milestone posts and comments in your Discord forum channels | links are made by hand in Shing Creator › Discord, or not at all | `discord` |
| [Events](#5-events) | Reports, audiences, metrics | empty charts | sent with `track()` |

Keys, labels and values on this page are placeholders. Your manifest supplies your own words; the platform contains none.

## The whole manifest at a glance

One file in your repository, for example `metaru/manifest.mjs`, with resource images next to it. This example declares one of each part (the keys are placeholders, the shape is real):

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const manifest = {
  configs: [
    // 1. a knob: a number operators may change between 1 and 5
    { key: "reward_multiplier", display_name: "Reward multiplier", behaviour: "Multiplies the reward of one round.",
      data_type: "number", default: 1, constraints: { min: 1, max: 5, step: 0.5 } },
    // 2. a Layout (the shape of an item) and a Location (where items show)
    { key: "card", display_name: "Card", behaviour: "A card with a title and a picture.", data_type: "json", schema: "$layout",
      layout: { params: [{ key: "title", display_name: "Title", type: "text", required: true, max_length: 60 }, { key: "picture", display_name: "Picture", type: "image" }] } },
    { key: "home.top", display_name: "Home, top", behaviour: "Items at the top of the home screen.", data_type: "json", default: null,
      schema: "$location", location: { max_items: 1, layouts: ["card"] } },
    // 3. a shop: a spot that takes offers with one product, the screen it is on, and the shop
    { key: "tile", display_name: "Product tile", behaviour: "One product with its picture.", data_type: "json", schema: "$layout",
      layout: { params: [{ key: "product", display_name: "Product", type: "product", required: true }] } },
    { key: "shop_main", display_name: "Main shop", behaviour: "The shop screen.", data_type: "json", schema: "$shop", shop: { screens: ["shop_screen"] } },
    { key: "shop_top", display_name: "Shop, top", behaviour: "The spot at the top of the shop.", data_type: "json", schema: "$placement",
      placement: { shop: "shop_main", layouts: ["tile"], max_offers: 1, display: "single" } },
    { key: "shop_screen", display_name: "Shop screen", behaviour: "The shop as the player sees it.", data_type: "json", schema: "$screen",
      screen: { captures: ["screens/shop_screen.portrait.json"] } },   // written by `danboru capture`
  ],
  // 4. what a player can receive; each image is a file next to the manifest
  resources: [
    { key: "res_soft", display_name: "Soft resource", stackable: true, max_quantity: 1000000, image: "images/res_soft.png" },
    { key: "unlock_a", display_name: "Unlock A", description: "Opens area A.", stackable: false, image: "images/unlock_a.png" },
  ],
};
assert.deepEqual(validateManifest(manifest).problems, []);
```

Check it with `danboru validate metaru/manifest.mjs --strict`, then [publish it](#publish). Nothing reaches the console until you publish.

- **Keep it in its own file.** If your game already bundles an older Danboru SDK (or the older `gamejarvis` copy) that checks its own manifest, keep the Metaru manifest in `metaru/manifest.mjs` (it may import your existing events and purposes) and check it with the current CLI. An older checker refuses sections it does not know (`resources`, `schema`, `layout`).
- **Other sections.** `app` (the game's details and store page, section 4c) and `profile` (player profile fields, section 4e) are optional and published first; `achievements`, `avatars`, `cards` (section 4d) and `moderation` (section 4b) are published after the resources; `events`, `properties`, `purposes` and `roleMappings` are checked but not published by this step (see [Events](#5-events)). `products` and `placements` are not for new games: products are made in the console, and placements are replaced by Locations and shops.

## 1. Knobs

A knob is one value your code reads with a coded default: `Danboru.get("reward_multiplier", 1)`. Operators change it inside your limits, on a schedule and for an audience. When nothing is scheduled your code gets its own default, so the game works with or without a server.

- Required: `key` (lower snake_case or dotted, never changes), `display_name`, `behaviour` (plain words: what changes in the game), `data_type` (`number`, `boolean`, `string`, `json`), `default`.
- Limits: `constraints` (`min`, `max`, `step`, `integer_only`, `max_length`, …) or `allowed_values` (a labelled picker). A value outside them is refused when saved.
- Content that ships dark: a feature's art and code go into the build behind a master switch (`feature`, `is_master: true`); events only flip it.
- A structured value is a `json` knob with `params` (see [Parameters](placements-and-motd.md#parameters-the-shape-of-structured-values)), and its value is **an object** with those parameters. A table (rows of prices, a reward schedule) goes inside the object as a parameter of type `list`, whose entries are objects with their own `params`: `{ rows: [{ day: 1, amount: 5 }, …] }`. A list of plain numbers is written as a list of one-field objects. The console builds the form from `params`; a `json` knob without `params` is shown as "awaits republish" and cannot be set there.
- **Units.** Declare a value in the unit a person thinks in (hours, minutes, percent) with `unit`, and convert in your code; or keep your code's unit and add `unit_scale` so the console shows a friendlier one ([declaring-knobs](declaring-knobs.md)). Say which in `behaviour`.
- **Values your server enforces.** If prices or rewards are checked on your game's server, the server must read them too, per player, and never trust a value a client sends: it calls `resolve_config(p_app_key, p_identity)` with the player's identity (the request `postgrestRoutes` makes for the SDK) and uses the values it returns.

Every field, with examples: [declaring-knobs](declaring-knobs.md). Recipes (sales, double rewards, kill switch): [live-ops-recipes](live-ops-recipes.md).

## 2. Locations and Layouts

- A **Layout** (`schema: "$layout"`, `layout: { params }`) is the shape of an item: the fields operators fill in. It has no value of its own.
- A **Location** (`schema: "$location"`, `location: { max_items, context?, layouts? }`) is a place on a screen where items show: how many at once (1 to 20), values your game passes for targeting, and which Layouts it accepts.
- Your game asks `getLocation("home.top", context)` and draws each item with the Layout it names. Report `markOverlayShown`, `trackOverlayClick` and `trackOverlayDismiss` so the console can count them.

Details and a runnable example: [placements-and-motd](placements-and-motd.md#locations-and-layouts-items-operators-schedule-drawn-by-your-game).

## 3. Shops

Your game draws its store; the studio fills its free spots with offers. Declare, each as a `json` knob without a value:

- each spot (`schema: "$placement"`): its shop, the Layouts an offer there may use, how many offers fit (`max_offers`, 1 to 20) and how several are shown (`single`, `rotate`, `list`);
- each screen (`schema: "$screen"`): a picture of the real screen in every shape (phone, desktop) with its sections and where the spots are. `danboru capture` writes it from your running game;
- the shop (`schema: "$shop"`): its screens, in order.

To sell something, give a Layout a parameter of type `product`: the studio picks one of its live products, and your game receives it with everything needed to draw the card (see [Resources](#4-resources)). Other parameters are what the studio may dress the offer with, for example a `choice` of frames (each option can have an `image`) or a key `image`.

Your game calls `getShop("shop_main")` when the shop opens, draws the offers of each placement, and reports `markOfferShown`, `trackOfferClick` and `trackOfferDismiss`.

Details: [placements-and-motd](placements-and-motd.md#shops-screens-with-placements-filled-with-offers).

## 4. Resources

A resource is anything a player can receive, with an id and a quantity: a currency, a material, a piece of content, an unlock. **You declare the resources; the studio builds the products.** In the console, the studio creates a product (one-time or recurring every week, month or year), puts resources in it with quantities, and places it in shops. Your game never declares products or prices.

| Field | Rule |
|---|---|
| `key` | lowercase letters, digits, `_` or `.`, up to 40, starting with a letter; never changes |
| `display_name` | 1 to 80 characters; what the studio and the shop show |
| `description` | optional, up to 500 characters |
| `stackable` | `true`: a quantity (a currency, a material). `false`: owned or not (an unlock, a skin); always quantity 1 |
| `max_quantity` | stackable only, optional: the most one product may contain (1 to 1,000,000,000,000) |
| `image` | **required**: a `.png`, `.jpg` or `.webp` file, path relative to the manifest; up to 1 MB and 1024 × 1024 pixels. Square, 256 to 512 pixels, on a transparent or your own tile background, reads best in the console and shops. A resource without art cannot be declared yet. |

- **Images.** `danboru publish` reads each file, uploads the ones Metaru does not have yet (by content hash, so an unchanged image is never sent twice), and serves them. Keep the files in your repository next to the manifest.
- **Changing a resource.** Publish again with the new name, description or image. `stackable` cannot change once a product contains the resource or a player received it: declare a new key instead.
- **Art you did not make.** You are responsible for the licence of every image you publish. The console does not show credits yet, so art that needs an attribution (CC BY, for example) needs your own credit in the game and store pages.
- **Removing a resource.** Leave it out of the list and publish: it is retired. What players already own is your game's; products that contain it show a problem in the console until the studio removes it.

What your game receives in a `product` field (shops, overlay items, events):

```js
// no-doctest: the shape of a delivered product value (placeholder values)
{ sku: "pack_one", product_type: "consumable", purchase: "one_time", period: null,
  display_name: "Pack one", description: null,
  image: null,                                   // the studio's own picture, or null: then draw the contents' images
  contents: [
    { resource: "res_soft", display_name: "Soft resource", quantity: 500, stackable: true,
      image: { sha256: "…", path: "resources/app_…/….png", width: 256, height: 256, url: "https://…" } },
    { resource: "unlock_a", display_name: "Unlock A", quantity: 1, stackable: false, image: { … } } ] }
```

**Selling is your game's job.** Metaru is a configuration tool, not a payment processor: it describes products and hands them to your game, which shows them, sells them through its stores (Steam, App Store, Google Play, itch.io, your own) and grants the contents.

1. Your game receives the product as above, in a shop or another `product` field.
2. It maps `sku` to its own store product (the same id, or a table in your code) and runs the store's purchase flow.
3. When the store confirms, your game checks the purchase its own way (locally, or on your server) and adds the `contents` to the player: each `resource` with its `quantity`. For a recurring product it does so again at each renewal the store reports.
4. It sends a `$purchase` event (through a `roleMappings` entry on your own purchase event, see [events-and-roles](events-and-roles.md)), so revenue appears in the console's reports.

Metaru keeps no record of what a player bought or owns, and never sees a receipt or a payment. Prices are set in each store.

**Products reach shops only after your game confirms them.** A product the studio publishes waits for the game, then becomes available on each store that has it; a shop gives it only to players of those stores, so your game is never handed a product it cannot sell.

- **Say which store the build sells through:** `init({ ..., store: "steam" })` (web) or `DanboruOptions.Store` (Unity; set for you on iOS as `app_store` and on Android as `google_play`). Values: `steam`, `app_store`, `google_play`, `epic`, `stripe`.
- **Report what the store returned**, after your game loads its products from it (StoreKit, Google Play Billing, Steam Inventory, Epic's offers): `Danboru.reportStoreProducts(store, foundIds, missingIds)` (Unity: `Danboru.ReportStoreProducts`). A store counts once **3 different devices** agree.
- **From your server or build tool** with the app secret, the report counts at once: the Postgres function `report_store_products_server(p_app_key, p_secret, p_store, p_found, p_missing)`. Use it for Stripe (its catalog needs your secret key) and for Steam microtransactions (they have no catalog: your server confirms it can sell the id).
- **Store ids.** Each product has an id per store, the SKU unless the studio sets another on the Store page. A delivered product carries `store_id` for the player's store: use it to find the product in that store.
- **Setting products up in a store:** the Store page exports, per store, a list of ids, names, descriptions and how each is bought, to copy into that store's dashboard.

## 4b. Moderation (restrictions and grants)

The studio moderates players per game on the console's Moderation page. Two things reach your game:

- **Restrictions.** A suspension or ban of access is enforced by Metaru: signing in to your game is refused. Anything only your game can enforce (muting chat, blocking matchmaking, hiding a player from leaderboards) you declare as a restriction type, in your game's own words:

  ```js
  // no-doctest: a fragment of the manifest above
  moderation: { restrictions: [{ key: "chat_mute", display_name: "Chat mute", description: "The player cannot send chat messages." }] },
  ```

  The full guide is [moderation-and-grants](moderation-and-grants.md). Read the player's restrictions and warnings with `Danboru.moderation.status()` (Unity: `ModerationStatus()`), apply the ones you declared, and show each entry's `notice`. Let players report others (`moderation.report`) and appeal decisions (`moderation.appeal`) from your game. A warning stays until the player has read it: call `moderation.acknowledgeWarning`.
- **Grants.** The studio may give a player your declared resources, a product's contents or an avatar, as compensation. They arrive in `rewards.pending()` with `source: "grant"` (one player) or `"campaign"` (everyone or an audience) and a `note` to show; give them your own way and confirm with `rewards.claim`, exactly as backer rewards.

## 4c. App details and store page (`app`)

### App details

| Field | Rule |
|---|---|
| `display_name` | **required**, 1 to 80 characters: the game's name in the console, on Shing and on the Fujimi site |
| `description` | optional, up to 500 characters: a short description for the console (the store description is `listing.description`) |
| `icon` | optional, `{ content_type: "image/png", data_base64 }`: a square PNG, 128 to 1024 pixels, up to 256 KB, inlined as base64 |
| `website_url` | optional, an `https://` address |
| `platforms` | optional, up to 50 entries `{ platform_key, store_identifier?, store_url? }`: where the game is released. `platform_key` is lowercase letters, digits and `_`, up to 40, each once; `store_identifier` 1 to 200 characters (the game's id in that store); `store_url` an `https://` address |
| `listing` | optional: the store page, below |

Any other field in `app` is refused by the server. The icon, `description`, `website_url` and `platforms` are replaced by each publish: leave a field out and it is cleared.

### Store page (`app.listing`)

One set of store-page details for the game, shared with its Shing page and the Fujimi site: whatever is published here shows there, and an
edit made on Shing shows here on the next read. The last change wins.

**Only a publish with the production app key changes the store page.** A development or staging publish sends the text and the server ignores it (and uploads no media), so check the store page only after a production publish.

```js
// no-doctest: a fragment of the manifest (the app section only)
app: {
  display_name: "Example game",
  listing: {
    pitch: "One line for cards and headers.",            // up to 300 characters
    status: "In development",                             // up to 40
    description: "The store description.",                // up to 8000
    features: ["First feature line", "Second feature line"],  // up to 10 lines, 1 to 160 characters each
    tags: ["category_key"],                               // up to 3 category keys, from rpc/shing_categories
    platforms: ["platform_key"],                          // up to 20 platform keys, from rpc/listing_platforms
    links: { steam: "https://store.steampowered.com/app/…", itch: "https://example.itch.io/game", epic: "https://store.epicgames.com/…", website: "https://example.com" },
    cover: "images/cover.png",                            // PNG, JPEG or WebP, up to 2 MB and 3840 px
    screenshots: ["images/shot1.png", "images/shot2.png"],  // up to 5
    video: { youtube: "https://www.youtube.com/watch?v=…" }  // or { file: "video/trailer.mp4" }: up to 200 MB, see below
  }
}
```

The publishing tool uploads the cover, screenshots and video file first (only files the server does not have yet), then sends each one as
its SHA-256. A store link must be on that store's own address. A field you leave out is left as it is; send an empty value to clear it.
In Unity the same fields are under **Store page** in the game details asset.

**Tags and platforms come from two shared lists.** Read them from the server (public, the public API key is enough) and use their keys:

```bash
curl -s -X POST "https://metaru.fujimi.games/rest/v1/rpc/shing_categories" \
  -H "apikey: $DANBORU_API_KEY" -H "Content-Type: application/json" -d '{}'
# [{"category_key": "…", "display_name": "…"}, …]   keys for listing.tags (up to 3; any other key is refused)

curl -s -X POST "https://metaru.fujimi.games/rest/v1/rpc/listing_platforms" \
  -H "apikey: $DANBORU_API_KEY" -H "Content-Type: application/json" -d '{}'
# [{"platform_key": "…", "display_name": "…"}, …]   keys for listing.platforms
```

`danboru publish` checks both against these lists before it sends or uploads anything (when it has the API address and public key), and stops on a key that is not in them, naming the allowed keys. Check without publishing:

```bash
danboru validate metaru/manifest.mjs --check-online --endpoint https://metaru.fujimi.games --api-key public-api-key
```

(The server itself refuses an unknown tag, and accepts a well-formed platform key that is not in the list but shows it as the bare key.)

**"Platform" means three different things.** Do not mix them:

| Where | What it is | Example shape |
|---|---|---|
| `$platform` on every event | the kind of device the build runs on, sent by the SDK (the web SDK sends `web` unless you pass `init({ platform })`; the Unity package sends values such as `pc` on desktops) | `"web"`, `"pc"` |
| `app.platforms` | where the game is released, with its id in each store | `[{ platform_key: "…", store_identifier: "…", store_url: "https://…" }]` (objects) |
| `app.listing.platforms` | the platform names the store page shows | `["…"]` (keys from `rpc/listing_platforms`) |

**Uploaded video.** `video: { file }` uploads your own trailer; it needs the studio's subscription plan to include uploaded store-page video. Without it the publish is refused with `not in your plan: feature.listing_video_upload`. A YouTube link works on every plan.

**Check the published store page.** After a production publish, read the public network directory (the list the Fujimi site shows):

```bash
curl -s -X POST "https://metaru.fujimi.games/rest/v1/rpc/network_games_directory" \
  -H "apikey: $DANBORU_API_KEY" -H "Content-Type: application/json" -d '{}'
```

Each row is one game with its listing fields (`name`, `pitch`, `tags` with names, `platforms`, `links`, `cover`, `screenshots`, `video`), `app_key`, `studio`, `players`, `achievements_count`, `points_possible`, `avatars_count` and `shing_page_id`. Your game appears only once it has a production app and its listing has a cover. `shing_page_id` stays `null` until the studio publishes the game's Shing page, and Shing publishes a page only when it has at least one Feature with a price.

## 4d. Achievements and avatars

Achievements and avatars belong to the player network: a signed-in player collects them across every game on Metaru and shows them on their profile. **Your game declares them; nothing in a game client unlocks one.** An achievement unlocks by one of two checks, both on the server:

- `check: "server"`: your game server reports the unlock with a service-account API key holding `network.achievement.grant` (`rpc/network_server_unlock` with the app key, the player's login id, the achievement key and optional progress). It is shown as verified. Use it for anything valuable.
- `check: "rule"`: Metaru counts or sums one event your game already sends, as the events arrive. The events come from the client, so a modified client can forge them: see [security-model](security-model.md).

```js
// no-doctest: a fragment of the manifest (the achievements and avatars sections)
avatars: [
  { key: "avatar_a", display_name: "Avatar A", image: "images/avatar_a.png", unlock: "achievement" },
  { key: "avatar_b", display_name: "Avatar B", image: "images/avatar_b.webp", unlock: "game_call" },
],
achievements: [
  // counted from events: 10 matches won on the hard difficulty
  { key: "wins_hard", display_name: "Hard winner", description: "Win 10 matches on hard.", image: "images/wins_hard.png",
    points: 50, check: "rule", avatar: "avatar_a",
    rule: { event: "match_end", measure: "count", target: 10, where: [{ property: "result", op: "eq", value: "win" }, { property: "difficulty", op: "eq", value: "hard" }] } },
  // summed from events: a numeric property adds up to 100000
  { key: "distance", display_name: "Long road", description: "Travel 100,000 metres.", image: "images/distance.png",
    points: 20, check: "rule", rule: { event: "run_end", measure: "sum", property: "metres", target: 100000 } },
  // reported by your game server; progress up to target
  { key: "final_boss", display_name: "The end", description: "Defeat the final opponent.", image: "images/final_boss.jpg",
    points: 100, hidden: true, check: "server", target: 1 },
],
```

**Achievement fields**

| Field | Rule |
|---|---|
| `key` | lowercase letters, digits, `_` or `.`, up to 40, starting with a letter. A retired key can never be used again |
| `display_name` | 1 to 80 characters |
| `description` | 1 to 300 characters |
| `image` | **required**: a `.png`, `.jpg` or `.webp` file, path relative to the manifest, up to 1 MB |
| `points` | a whole number from 0 to 1000. All active achievements of a game add up to **at most 1,000 points** |
| `hidden` | optional, `true` or `false`: a hidden achievement's name and description are shown to the player only once it unlocks |
| `check` | `server` or `rule` |
| `target` | `server` only, optional: a number above 0. Without it one report unlocks; with it your server reports progress and the achievement unlocks when progress reaches the target |
| `rule` | `rule` only, required: `{ event, measure, target, where?, property? }` (below) |
| `avatar` | optional: the key of an avatar with `unlock: "achievement"`, given when this achievement unlocks |

**Rule fields**

| Field | Rule |
|---|---|
| `event` | the event key to watch: one of your events, or a `$` system event |
| `measure` | `count` (each matching event adds 1) or `sum` (each matching event adds the value of `property`) |
| `property` | `sum` only: a numeric property of that event; an event without it, or with a value of 0 or less, adds nothing |
| `target` | a number above 0 (up to 1,000,000,000,000); the achievement unlocks when the count or sum reaches it |
| `where` | optional, up to 5 conditions `{ property, op, value }`, all of which must hold. `op` is `eq`, `neq`, `gt`, `gte`, `lt` or `lte`; `value` is a string, number or boolean; `gt`, `gte`, `lt` and `lte` need a number. Once your game has sent the event, the server also checks that each value has the type the property has |

How rules count:

- **Per player.** Progress is kept per signed-in login. A guest is a login too, and keeps its progress after upgrading to a full account.
- **Only events from a signed-in player count**, and only from the moment the rule is published. Events from before sign-in, and events sent before the achievement was published, are not counted later: nothing is retroactive. See [accounts](accounts.md#events-count-only-after-sign-in-completes).
- **Every matching event counts.** There is no "distinct" count: 10 events of the same level count as 10. If you need distinct values, send an event only the first time (your game knows), or use `check: "server"`.
- **When.** A rule is checked when the event reaches the server, so an unlock appears after the SDK sends its next batch (call `flush()` after an important event if the player should see it at once).

**Avatar fields**

| Field | Rule |
|---|---|
| `key` | as for achievements; a retired key can never be used again |
| `display_name` | 1 to 80 characters |
| `image` | **required**: a square `.png` or `.webp`, 256 to 1024 pixels, up to 1 MB |
| `unlock` | `achievement` (given by an achievement that names it in `avatar`), `reward` (a Shing backer reward or a studio grant) or `game_call` (your game server grants it with `rpc/network_server_grant_avatar` and a service-account API key) |

Your game reads the player's achievements with `achievements.list()` (Unity: `AchievementsList`), which needs a signed-in player ([accounts](accounts.md)). There is no call yet for a game to list or equip a player's avatars; the player chooses one on their network profile.

Removing an achievement or avatar from the manifest retires it: players keep what they unlocked, and its key cannot be declared again.

### Cards

A card is a pledge reward on Shing that **your game makes**. The studio attaches exactly one card to each Shing Feature, and may add `reward` avatars; a Feature cannot open for pledges without its card. **Each card and each reward avatar belongs to one Feature**: for every new pledge, add a new card (and avatar, if wanted) to the manifest and run `danboru publish`. This is a data update; the game itself does not need a new release, as long as it shows rewards from `rewards.pending()` generically (image, name, number). **Once backers have pledged for a card, its `display_name` and `image` are frozen:** a publish that changes them is refused, so check the art before the Feature opens; for new art, declare a new card key. When a backer's pledge is charged they receive a numbered copy of the card (copy *n* of the Feature's copies). The copy is shown on their Shing and network profiles, and your game is told about it so the backer can use the card in the game too.

```js
// no-doctest: a fragment of the manifest (the cards section); keys and labels are placeholders
cards: [
  { key: "card_a", display_name: "Card A", image: "images/card_a.png" },
  { key: "card_b", display_name: "Card B", image: "images/card_b.webp" },
],
```

**Card fields**

| Field | Rule |
|---|---|
| `key` | as for achievements; a retired key can never be used again |
| `display_name` | 1 to 80 characters |
| `image` | **required**: a portrait `.png` or `.webp`, at least 256 pixels wide, its height 1.3 to 1.5 times its width (for example 512 × 716), at most 1024 pixels a side and 1 MB |

- **Image size is checked by the server.** `danboru validate` checks the file type by its name only; the server reads the uploaded file and refuses a card whose image is not portrait in that ratio (`card <key>: the image is a portrait PNG or WebP …`).
- **Published with achievements and avatars** (one `publish_network_definitions` call). The `cards` list is the whole set: a card left out is retired (backers keep their copies; the key can never be declared again), and publishing refuses to retire a card that a Feature open for pledges carries. `cards: []` retires every card. A manifest **without** a `cards` key leaves the published cards as they are, so an older SDK keeps working.
- **Honour it in the game.** Each copy also appears in `rewards.pending()` (Unity: `RewardsPending`) with `reward.kind: "card"`, `reward.key` (your card key), `quantity: 1` and `reward.serial` (the backer's copy number). Give the card to the player your game's way, then confirm with `rewards.claim(grant_id)`, exactly as for a resource reward ([api-reference](api-reference.md#rewards)).

## 4e. Player profile

`profile` declares the fields your game keeps per player on their account, and how a guest's fields merge when the guest signs in to an existing account. It is published with the app details.

```js
// no-doctest: a fragment of the manifest (the profile section)
profile: {
  schema: [
    { key: "best_score", display_name: "Best score", data_type: "integer", constraints: { min: 0 } },
    { key: "nickname", display_name: "Nickname", data_type: "string", constraints: { max_length: 24 } },
  ],
  merge_strategy: "field_rule",                   // keep_existing (default), keep_guest or field_rule
  merge_rules: { best_score: "max", nickname: "latest" },
},
```

| Field | Rule |
|---|---|
| `schema` | up to 100 fields `{ key, display_name, data_type, unit?, constraints? }`. `key`: lowercase letters, digits and `_`, up to 40. `data_type`: `integer`, `decimal`, `boolean`, `string`, `timestamp`, `array` or `object`. `constraints`: `min`/`max` for numbers, `max_length` (1 to 100,000) for strings and timestamps. A published field cannot change its `data_type` or disappear |
| `merge_strategy` | `keep_existing` (default: the existing account's values win), `keep_guest`, or `field_rule` (per field, below) |
| `merge_rules` | per declared field: `max`, `min`, `sum` (number fields only) or `latest` |

Unity reads and saves the profile with `GJ.Profile.Get()` and `GJ.Profile.Save(patch)`.

## 4f. Discord links (`discord`)

If your game has a page on Shing, each of its open features can get its own thread in a **forum channel** on your Discord server. Funding milestones are posted there, and comments go both ways (players choose, in their Shing settings). Declare where in the manifest, and every production publish keeps the links as declared.

1. **Add the Fujimi bot to your server, once.** In Shing Creator › Discord, press **Add the bot to a Discord server**. Discord asks you to confirm on its own page; no SDK can skip that step.
2. **Copy the ids.** In Shing Creator › Discord, link a channel by hand once and press **Manifest code**: it gives the link's entry for `discord.links`. On the next production publish the manifest takes that link over, threads included. Discord's Developer Mode (*Copy ID* on the server, the forum channel and a tag) works too.
3. **Declare the links** and publish with the production app key.

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const manifest = {
  discord: {
    links: [
      // one forum channel for this game, every milestone posted
      { server_id: "100000000000000001", channel_id: "100000000000000002" },
      // a shared channel on a studio server: this game's tag, fewer posts
      { server_id: "100000000000000003", channel_id: "100000000000000004", tag_id: "100000000000000005", posts: ["reached", "funded", "shipped"] },
    ],
  },
};
assert.deepEqual(validateManifest(manifest).problems, []);
```

| Field | Rule |
|---|---|
| `server_id`, `channel_id` | **required**: Discord ids, as strings of digits. The channel must be a forum channel on that server |
| `tag_id` | optional: a tag of that forum channel, so several games can share one channel (required when the channel asks for a tag on every post) |
| `posts` | optional: the milestones to post, from `first_pledge`, `progress`, `reached`, `funded`, `build`, `shipped`, `lapsed`, `extended`, `cancelled` (`DISCORD_POST_KINDS`). Left out: all of them; `[]`: only the thread openings |

- **The list is the whole set** of this app's links. A publish creates the links that are missing, updates `posts`, and removes the manifest's links you took out; `links: []` removes them all. A manifest without the section changes nothing. Keep every entry in the list: one pasted over the others removes them.
- **Links made by hand.** An entry for the same server, channel and tag as a link made in Shing Creator takes that link over, with its threads. Other links made by hand are never touched.
- **Several apps, one game.** If the game has several production apps (one per platform), each manages only the links its own manifest declares.
- **Production only**, like the store page. Other keys report the step as skipped.
- **One server per game or one for the studio** both work: list as many links as you need (up to 20).
- **What the publish answers**, per link: `linked`, `relinked`, `adopted`, `updated`, `unchanged`, `removed`, or what to fix: `needs_bot` (add the bot first), `channel_not_found`, `not_a_forum`, `tag_not_found`, `missing_permission` (give the bot its permissions on that channel), `no_shing_page` (tie your Shing page to the game first), `failed`. A link that needs fixing is a warning; the rest of the publish stands. The MCP tool never publishes with the production key, so it reports this step as skipped.

## 5. Events

Events are what your game sends with `Danboru.track("key", properties)`. The first time Metaru receives a key it lists it as *observed*, with its properties and their types; reports, audiences and metrics can then use it. Declaring `events` in the manifest lets `danboru validate` check your keys and properties, but **`danboru publish` does not send the event list yet**: events appear in the console when they arrive. Details: [events-and-roles](events-and-roles.md).

## Publish

From your machine or CI, never from a game build. The secret stays in an environment variable.

```bash
export DANBORU_API_URL=https://metaru.fujimi.games   # the API address of your Metaru server
export DANBORU_API_KEY=public-api-key                 # the public API key, the same one the game uses
export DANBORU_APP_KEY=app_xxxxxxxx                   # the game's key for one environment
# set DANBORU_APP_SECRET in your shell or CI secret store; never type it into a command

danboru validate metaru/manifest.mjs --strict
danboru publish metaru/manifest.mjs --dry-run      # needs no key or secret; lists every knob and image it read
danboru publish metaru/manifest.mjs --env development
```

Not yet supported, so plan around them: localised text in Layout fields (one language per field today), and a knob that is a bare list of numbers (use a `list` of objects).

`publish` checks the manifest, reads every image, then sends in order: app details and profile (with the store page's media first, production only), the pictures of screens and options, knobs (with Locations, Layouts, placements, screens and shops), missing images, resources, achievements, avatars and cards, moderation restrictions. It prints one line per step and stops at the first refusal. The app key decides the environment; `--env` only stops the publish when the key belongs to another one. More: [publishing](publishing.md).

**Check it arrived.** Open the console for that game and environment:

| Declared | Where to look |
|---|---|
| knobs | Registry › Knobs; Live Ops › New event lists them |
| Locations and Layouts | Overlays |
| shops | Shop layout |
| resources | Store › Resources, with their images |
| moderation restrictions | Moderation › Take action lists them for that game |
| achievements and avatars | Registry › Achievements and Registry › Avatars |
| cards | the `achievements` step's result: `cards: {created, updated, unchanged, retired}` |
| store page (production only) | the game's Shing page, and `rpc/network_games_directory` ([section 4c](#4c-app-details-and-store-page-app)) |
| events | Registry › Events, after the game sent them |

## Checklist for an agent

1. Read the game's code for what operators should be able to change, where it shows messages, what its shop screen draws, and what a player can receive. List them before writing anything.
2. Write `metaru/manifest.mjs` with the parts above. Use the game's own words for keys and labels; no placeholder text.
3. Put one image per resource, achievement, avatar and card in `metaru/images/`, exported from the game's own art.
4. Make the code read the values: `get(key, default)` with the same default as the manifest, `getLocation`, `getShop`; report what each store returned (`reportStoreProducts`), and grant a product's contents when your store confirms the purchase.
5. `danboru validate --strict` until it is clean; `danboru publish --dry-run`.
6. Ask the owner before publishing to a shared environment; then publish and check the console as above.
7. Report what was declared, what was published, and anything the guide did not cover.
