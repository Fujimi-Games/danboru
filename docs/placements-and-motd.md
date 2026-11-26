# Messages of the day, bundles and placements

## Messages of the day (MOTD)

A MOTD is not a special object. It is a knob whose value is a message, using the system schema `$motd_payload`. The game registers one knob per message surface; the surface **is** the definition.

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

const manifest = {
  actionKeys: [{ key: "open_panel_a", display_name: "Open panel A" }],
  configs: [{ key: "home_message", display_name: "Home message", behaviour: "Message shown on the home screen.",
    data_type: "json", json_schema: "$motd_payload", default: null }],
};
assert.deepEqual(validateManifest(manifest).problems, []);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register(manifest);
assert.equal(Danboru.getMotd("home_message"), null);   // nothing scheduled

mock.setValue("home_message", {
  title: "Placeholder title", body: "Placeholder body.", severity: "info", dismissible: true,
  call_to_action: { label: "Open", action_key: "open_panel_a" },
  frequency_cap: { max_impressions: 1, per: "day" },
});
await Danboru.config.refresh();

const motd = Danboru.getMotd("home_message");
assert.equal(motd.severity, "info");
Danboru.markMotdShown("home_message");                  // counts one impression
assert.equal(Danboru.getMotd("home_message"), null);    // the cap of one per day is reached
```

The payload: `title` and `body` (localizable text: a string or an object of strings per locale), `severity` (`info promo warning critical`), `call_to_action` with `label`, an `action_key` your game registered in `actionKeys`, and `action_params`, `dismissible`, and `frequency_cap { max_impressions, per }` where `per` is `session`, `day`, `week` or `lifetime`.

- `getMotd(key)` returns the payload or `null`; it is `get(key, null)` plus the cap. It also returns `null` when the cap is reached.
- The SDK counts impressions only when you call `markMotdShown(key)` (per message, stored when storage is allowed). **The game renders the message and decides what the action does.**
- The cap is enforced by the SDK and the game, on the client. It is a courtesy to players, not a security control.

## Locations and Layouts: items operators schedule, drawn by your game

Your game declares **Locations** (where items show) and **Layouts** (what shape an item has). Operators pick a Location, then one of its Layouts, and fill in the Layout's parameters on the Overlays page; your game receives the items as data and draws them however it wants. The SDK picks the items for this player, applies frequency caps and counts impressions, clicks and dismissals.

- A **Layout** is a `json` knob with `schema: "$layout"` and `layout: { params }`: the parameters of the items that use it (see [Parameters](#parameters-the-shape-of-structured-values)). A Layout has no value or default of its own.
- A **Location** is a `json` knob with `schema: "$location"` and `location: { max_items, context?, layouts? }`: how many items it shows at once (1 to 20), the values your game passes when it asks (for targeting), and the Layout keys it accepts (every Layout of the manifest when left out).
- In a Layout, an `action` parameter also allows `{ type: "dismiss" }` and `{ type: "open", item_id }` (another item of the game), besides the game actions it lists.

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

// placeholder vocabulary (FIXTURE): your game declares its own keys, parameters and actions
const manifest = {
  configs: [
    { key: "layout_a.card", display_name: "Card", behaviour: "A card with a headline, a banner and buttons.", data_type: "json", schema: "$layout", layout: { params: [
      { key: "headline", display_name: "Headline", type: "text", required: true, max_length: 60 },
      { key: "banner", display_name: "Banner", type: "image" },
      { key: "buttons", display_name: "Buttons", type: "list", item_label: "Button", max_items: 2, params: [
        { key: "label", display_name: "Label", type: "text", required: true, max_length: 24 },
        { key: "action", display_name: "Action", type: "action", required: true, actions: [{ key: "open_panel_a", display_name: "Open panel A" }] },
      ] },
    ] } },
    { key: "screen_a.top", display_name: "Screen A, top", behaviour: "Items shown at the top of screen A.", data_type: "json", default: null,
      schema: "$location", location: { max_items: 1, context: [{ key: "axis_a", data_type: "number" }], layouts: ["layout_a.card"] } },
  ],
};
assert.deepEqual(validateManifest(manifest).problems, []);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock, assetBaseUrl: "https://assets.example.test" });
await Danboru.register(manifest);

// what the platform delivers: every eligible item by priority, and how many the Location shows (FIXTURE values)
mock.setValue("screen_a.top", [
  { item_id: "item_1", name: "Item 1", layout: "layout_a.card", frequency_cap: { max_impressions: 1, per: "session" },
    fields: { headline: "Placeholder headline", banner: { asset_id: "ast_1", path: "app_demo/ast_1", width: 640, height: 240 },
      buttons: [{ label: "Open", action: { type: "game", key: "open_panel_a" } }, { label: "Close", action: { type: "dismiss" } }] } },
  { item_id: "item_2", name: "Item 2", layout: "layout_a.card", fields: { headline: "Second placeholder" } },
], { max_items: 1 });
await Danboru.config.refresh();

// without context: the config snapshot; with context: one resolve call that carries it (targeting reads context.axis_a)
const [item] = await Danboru.getLocation("screen_a.top", { axis_a: 3 });
assert.equal(item.layout, "layout_a.card");                     // which shape to draw
assert.equal(item.fields.banner.url, "https://assets.example.test/app_demo/ast_1");
assert.equal(item.fields.buttons[1].action.type, "dismiss");

Danboru.markOverlayShown("screen_a.top", item);                               // counts toward the cap; sends $overlay_impression
Danboru.trackOverlayClick("screen_a.top", item, item.fields.buttons[0].action); // $overlay_click with the action
const next = await Danboru.getLocation("screen_a.top");
assert.deepEqual(next.map((i) => i.item_id), ["item_2"]);                    // item_1 reached its cap, so item_2 takes the slot
Danboru.destroy();
```

- Items come best first, at most `max_items`, each as `{ item_id, name, layout, fields, frequency_cap?, expires_at? }`. When an item reaches its cap, the next eligible item takes its place; the SDK stops returning an item after its `expires_at`.
- `markOverlayShown` when the item is on screen, `trackOverlayClick` with the action the player chose, `trackOverlayDismiss` when it is closed. Each event carries `location_key` and `item_id`; the Overlays page counts them per item.
- Image URLs: `assetBaseUrl` in `init()`, else your endpoint plus `/storage/v1/object/public/overlay-assets`. With a mock transport and no `assetBaseUrl`, `url` is `null`.
- Frequency caps are kept on the device (`per`: session, day or lifetime). Context keys are snake_case and values are text, numbers or true/false; anything else is dropped with a warning.

## Parameters: the shape of structured values

A `json` knob that declares `params` gets a form in the console built from them, and every value operators set is checked against them. The same parameter list shapes a Layout's items.

| type | operators fill in | your game receives |
|---|---|---|
| `text`, `long_text` | text (`max_length` up to 2,000 and 20,000) | a string |
| `html` | HTML text (`max_length` up to 50,000) | a string. The platform does not check or clean it: render it safely, for example in a sandboxed frame. |
| `number` | a number (`min`, `max`, `integer`) | a number |
| `boolean` | yes or no | `true` or `false` |
| `choice` | one of your `options` (`{ value, display_name }`) | the option's `value` |
| `image` | an uploaded PNG, JPEG or WebP (up to 2 MB) | `{ asset_id, path, width, height, url }` |
| `action` | one of the parameter's `actions` (`{ key, display_name }`) | `{ type: "game", key }` |
| `product` | one of the studio's live products, made in the console from your resources ([declaring-your-game](declaring-your-game.md#4-resources)); a manifest default is the SKU | `{ sku, product_type, purchase, period, display_name, description, image, contents }`, each content with its resource's name, quantity and image (with `url`). Price and store listings stay with the store. When the product is retired, a shop block or item that requires it stops being delivered. |
| `list` | entries, each with the list's own `params` (`min_items`, `max_items`, `item_label`; no list inside a list) | an array of objects |

Each parameter has a `key` (snake_case), and optionally `display_name`, `description` and `required`. Empty values are left out of what your game receives. A `json` knob without `params` cannot be set in the console ("Awaiting republish").

`config.get(key)` of a knob with `params` returns the value object as delivered: images as `{ asset_id, path, width, height, url }` at any depth (list entries included) and empty values left out. Until an operator sets a value, `get` returns your coded default as you wrote it, so an image there is whatever your code put (for example an asset id or `null`): handle both shapes. Values of a `json` knob without `params` are returned untouched.

## Shops: layouts operators arrange, drawn by your game

A shop is a `json` knob with `schema: "$shop"`. It has no value of its own: operators arrange it on the console's **Shop layout** page (pages, header, sidebar and footer regions, menus, sections on a 12-column grid laid out as a grid, carousel, tabs or list) and publish versions. Every block is one of your Layouts with its fields filled in, so your game draws every block itself.

```js
// no-doctest: a manifest entry, not a script
// a shop whose blocks may be two of your Layouts, with at most 5 pages
{ key: "shop_main", display_name: "Main shop", behaviour: "The main shop screen.", data_type: "json", schema: "$shop",
  shop: { blocks: ["lay_tile", "lay_banner"], max_pages: 5 } }
```

`shop` is optional: without `blocks` every Layout of your game may be a block, and without `max_pages` a shop has up to 10 pages (1 to 20). Every key in `blocks` must be a `$layout` of the same manifest. `since_build` and `until_build` work as on any knob: a shop outside the player's build is not delivered.

`getShop(shopKey)` returns the published version, or `null` while nothing is published or the shop is not in this build. Hidden sections and blocks are left out, and so is a block that no longer fits what your game declares (its Layout gone, a field that no longer fits, a required product retired); its section stays. Image fields, and the resource images inside a product, gain `url` as in Locations. Operators can make a section or block follow a Live Ops event (shown only during it, or hidden during it), so the answer is per player: the request carries the player's identity as config delivery does, and the answer changes when an event starts or ends. Call `getShop` when the shop screen opens; offline, the last answer of this session for this player is returned. Send your own exposure event when a page renders.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
assert.equal(await Danboru.getShop("shop_main"), null);   // nothing published yet

mock.setShop("shop_main", { shop_key: "shop_main", shop_version: 1, etag: "e1", grid: { columns: 12, reflow: "scale_tablet_stack_phone" }, default_page: "pge_home",
  pages: [{ page_id: "pge_home", route_key: "home", regions: {}, sections: [{ section_id: "sec_top", width: 12, layout: { kind: "grid", columns: 3 },
    blocks: [{ block_id: "blk_one", layout: "lay_tile", fields: { item: { sku: "sku_a", product_type: "consumable" } } }] }] }], regions: {} });
const shop = await Danboru.getShop("shop_main");
const page = shop.pages.find((p) => p.page_id === shop.default_page);
assert.equal(page.sections[0].blocks[0].fields.item.sku, "sku_a");   // draw it with your lay_tile component
```

With the Metaru backend, `postgrestRoutes` sends `getShop` to `resolve_shop` as a POST (the identity stays out of the URL), which answers in full on every call (its `etag` is in the body, not a header).

## Bundles: which events are live

An event in the web tool is a bundle of knob values. `getBundles()` tells the game which are live for this player, for a banner, a countdown or a "new!" badge:

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });

mock.setValue("sale_percent", 20, { bundle_id: "bnd_1" });
mock.setValue("sale_products", ["sku_a"], { bundle_id: "bnd_1" });
mock.setBundle({ bundle_id: "bnd_1", label: "Weekend sale", phase: "active", window: { start: "2026-11-01T00:00:00Z", end: "2999-01-01T00:00:00Z" } });
await Danboru.config.refresh();

const [b] = Danboru.getBundles();
assert.equal(b.bundleId, "bnd_1");
assert.equal(b.label, "Weekend sale");
assert.equal(b.phase, "active");
assert.deepEqual(b.keys.sort(), ["sale_percent", "sale_products"]);
```

`label` is the client-visible name the operator chose (may be `null`); `phase` is a label (`preview`, `active`, `ending_soon`, `review`, `concluded`) and **what a phase means is up to your game**. A bundle whose window has ended disappears at the next refresh (the SDK schedules a refresh at the earliest expiry).

## Placements (store layouts)

> **Superseded for new games** by [Shops](#shops-layouts-operators-arrange-drawn-by-your-game) (`$shop` and `getShop`) and [Locations](#locations-and-layouts-items-operators-schedule-drawn-by-your-game). Use those; placements stay for older integrations only.

`getPlacement(placementKey, { locale })` fetches a resolved layout for the player from the platform: a grid or flow of sections and cells that reference products, bundles and banners, with state (available, ends at, sold out). **The platform returns structure and references; your game maps references to its art and text.** The designer exists in a browser mock; the delivery API does not exist yet, so on the SDK side this is `mockTransport` only.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });

mock.setPlacement("slot_a", { placement_id: "slot_a", variant_id: "v1", version: "3", layout: { mode: "grid", columns: 2, sections: [{ id: "s1", cells: [{ id: "c1", col: 1, row: 1, slot_type: "product", content: { sku_ref: "sku_a" } }] }] } });
const layout = await Danboru.getPlacement("slot_a", { locale: "en" });
assert.equal(layout.layout.sections[0].cells[0].content.sku_ref, "sku_a");

assert.equal(await Danboru.getPlacement("unknown_slot"), null);   // 404 is null
```

Responses are cached by ETag; if the network fails, the last good layout is returned. The payload shape is a proposal. The placement key is a surface your game registers (`placements` in the manifest).
