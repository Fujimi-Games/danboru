# Declaring your game

This page is the one place to read to make a game usable in the Metaru console. It is written for a person or a coding agent working in the game's repository. Source of truth: the Metaru platform contract, sections 24, 27, 34, 35 and 36.

**The rule.** Your game declares what exists: what can be tuned, where messages can appear, what shops look like, what a player can receive. The console never invents any of it; it only schedules values, arranges layouts and builds products **inside what you declared**. A console page that says "*Game* declares no …" is waiting for one of the parts below.

| Part | What it unlocks in the console | The console says, until you declare it | Manifest |
|---|---|---|---|
| [Knobs](#1-knobs) | Live Ops events, experiments, config overrides | "This game has declared no settings", "… declares no config keys" | `configs` |
| [Locations and Layouts](#2-locations-and-layouts) | Overlays: messages of the day, banners, buttons | "… declares no locations" | `configs` with `schema: "$location"` and `"$layout"` |
| [Shops](#3-shops) | The Shop layout designer | "… declares no shops" | `configs` with `schema: "$shop"` |
| [Resources](#4-resources) | Store: products the studio builds and sells | "… declares no resources" | `resources` |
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
    // 3. a shop whose blocks are tiles that show one product
    { key: "tile", display_name: "Product tile", behaviour: "One product with its picture.", data_type: "json", schema: "$layout",
      layout: { params: [{ key: "product", display_name: "Product", type: "product", required: true }] } },
    { key: "shop_main", display_name: "Main shop", behaviour: "The shop screen.", data_type: "json", schema: "$shop", shop: { blocks: ["tile", "card"], max_pages: 3 } },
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
- **Other sections.** `app` (the game's details) and `profile` (player profile fields) are optional and published first; `events`, `properties`, `purposes` and `roleMappings` are checked but not published by this step (see [Events](#5-events)). `products` and `placements` are not for new games: products are made in the console, and placements are replaced by Locations and shops.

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

A shop (`schema: "$shop"`) has no value of its own. Operators arrange it in the Shop layout designer: pages, regions, sections and blocks, where every block is one of your Layouts. `shop.blocks` lists the Layouts allowed (all of them when left out) and `shop.max_pages` the page limit (1 to 20, default 10).

- To show products, give a Layout a parameter of type `product`. Operators pick one of the studio's live products; your game receives it with everything needed to draw the card (see [Resources](#4-resources)).
- Your game calls `getShop("shop_main")` when the shop screen opens and draws each block. The answer is per player, because parts of a shop can follow Live Ops events.

Details: [placements-and-motd](placements-and-motd.md#shops-layouts-operators-arrange-drawn-by-your-game).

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

## 4c. Store page (`app.listing`)

One set of store-page details for the game, shared with its Shing page and the Fujimi site: whatever is published here shows there, and an
edit made on Shing shows here on the next read. The last change wins. Only a publish with the **production** app key changes it; other
builds send the text and it is ignored.

```js
// no-doctest: a fragment of the manifest (the app section only)
app: {
  display_name: "Example game",
  listing: {
    pitch: "One line for cards and headers.",            // up to 300 characters
    status: "In development",                             // up to 40
    description: "The store description.",                // up to 8000
    features: ["First feature line", "Second feature line"],  // up to 10 lines, 1 to 160 characters each
    tags: ["category_key"],                               // up to 3, from the shared category list
    platforms: ["windows"],                               // platform keys
    links: { steam: "https://store.steampowered.com/app/…", itch: "https://example.itch.io/game", epic: "https://store.epicgames.com/…", website: "https://example.com" },
    cover: "images/cover.png",                            // PNG, JPEG or WebP, up to 2 MB and 3840 px
    screenshots: ["images/shot1.png", "images/shot2.png"],  // up to 5
    video: { youtube: "https://www.youtube.com/watch?v=…" }  // or { file: "video/trailer.mp4" }: up to 200 MB, plans with uploaded video only
  }
}
```

The publishing tool uploads the cover, screenshots and video file first (only files the server does not have yet), then sends each one as
its SHA-256. A store link must be on that store's own address. A field you leave out is left as it is; send an empty value to clear it.
In Unity the same fields are under **Store page** in the game details asset.

## 5. Events

Events are what your game sends with `Danboru.track("key", properties)`. The first time Metaru receives a key it lists it as *observed*, with its properties and their types; reports, audiences and metrics can then use it. Declaring `events` in the manifest lets `danboru validate` check your keys and properties, but **`danboru publish` does not send the event list yet**: events appear in the console when they arrive. Details: [events-and-roles](events-and-roles.md).

## Publish

From your machine or CI, never from a game build. The secret stays in an environment variable.

```bash
export GJ_ENDPOINT=https://api.example.invalid    # the API address of your Metaru server
export GJ_API_KEY=public-api-key                  # the public API key, the same one the game uses
export GJ_APP_KEY=app_xxxxxxxx                    # the game's key for one environment
# set GJ_APP_SECRET in your shell or CI secret store; never type it into a command

danboru validate metaru/manifest.mjs --strict
danboru publish metaru/manifest.mjs --dry-run      # needs no key or secret; lists every knob and image it read
danboru publish metaru/manifest.mjs --env development
```

Not yet supported, so plan around them: localised text in Layout fields (one language per field today), and a knob that is a bare list of numbers (use a `list` of objects).

`publish` checks the manifest, reads every image, then sends in order: app details, knobs (with Locations, Layouts and shops), missing images, resources, achievements and avatars, moderation restrictions. It prints one line per step and stops at the first refusal. The app key decides the environment; `--env` only stops the publish when the key belongs to another one. More: [publishing](publishing.md).

**Check it arrived.** Open the console for that game and environment:

| Declared | Where to look |
|---|---|
| knobs | Registry › Knobs; Live Ops › New event lists them |
| Locations and Layouts | Overlays |
| shops | Shop layout |
| resources | Store › Resources, with their images |
| moderation restrictions | Moderation › Take action lists them for that game |
| events | Registry › Events, after the game sent them |

## Checklist for an agent

1. Read the game's code for what operators should be able to change, where it shows messages, what its shop screen draws, and what a player can receive. List them before writing anything.
2. Write `metaru/manifest.mjs` with the parts above. Use the game's own words for keys and labels; no placeholder text.
3. Put one image per resource in `metaru/images/`, exported from the game's own art.
4. Make the code read the values: `get(key, default)` with the same default as the manifest, `getLocation`, `getShop`; report what each store returned (`reportStoreProducts`), and grant a product's contents when your store confirms the purchase.
5. `danboru validate --strict` until it is clean; `danboru publish --dry-run`.
6. Ask the owner before publishing to a shared environment; then publish and check the console as above.
7. Report what was declared, what was published, and anything the guide did not cover.
