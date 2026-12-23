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
| `choice` | one of your `options` (`{ value, display_name, image? }`) | the option's `value` |
| `image` | an uploaded PNG, JPEG or WebP (up to 2 MB) | `{ asset_id, path, width, height, url }` |
| `action` | one of the parameter's `actions` (`{ key, display_name }`) | `{ type: "game", key }` |
| `product` | one of the studio's live products, made in the console from your resources ([declaring-your-game](declaring-your-game.md#4-resources)); a manifest default is the SKU | `{ sku, product_type, purchase, period, display_name, description, price, image, contents }`, each content with its resource's name, quantity and image (with `url`); `price` is the base price `{ amount_minor, currency }`. When the product is retired, an offer with it, or an item that requires it, stops being delivered. |
| `list` | entries, each with the list's own `params` (`min_items`, `max_items`, `item_label`; no list inside a list) | an array of objects |

Each parameter has a `key` (snake_case), and optionally `display_name`, `description` and `required`. Empty values are left out of what your game receives. A `json` knob without `params` cannot be set in the console ("Awaiting republish").

`config.get(key)` of a knob with `params` returns the value object as delivered: images as `{ asset_id, path, width, height, url }` at any depth (list entries included) and empty values left out. Until an operator sets a value, `get` returns your coded default as you wrote it, so an image there is whatever your code put (for example an asset id or `null`): handle both shapes. Values of a `json` knob without `params` are returned untouched.

## Shops: screens with placements, filled with offers

The game owns its store: what it looks like, where things go, how a card is drawn. The studio fills the free spots. You declare three things, each a `json` knob without a value of its own:

| `schema` | What it is | Fields |
|---|---|---|
| `$placement` | A spot of a shop that takes offers | `placement: { shop, layouts, max_offers, display }`: its shop, the Layouts an offer here may use (1 to 50), how many offers the game shows (1 to 20), and what it does with several: `single` (one offer), `rotate` or `list` |
| `$screen` | One screen of the game as a picture, with its sections and where each placement or Location is | `screen: { captures, names? }`, or written out (below) |
| `$shop` | The shop: its screens in order | `shop: { screens }`, 1 to 10 |

In the console the studio sees your screen as it is, clicks a placement, picks one of the allowed Layouts, puts a product in it and fills the fields the Layout has (a frame, a key image). They set the order of offers, never more than `max_offers` at a time. Players receive only the offers, never the pictures.

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const manifest = { configs: [
  { key: "lay_tile", display_name: "Tile", behaviour: "One product in a frame.", data_type: "json", schema: "$layout", layout: { params: [
    { key: "item", display_name: "Product", type: "product", required: true },
    { key: "frame", display_name: "Frame", type: "choice", options: [{ value: "frame_a", display_name: "Frame A", image: "images/frame_a.png" }, { value: "frame_b", display_name: "Frame B" }] }] } },
  { key: "spot_top", display_name: "Top spot", behaviour: "The wide spot at the top of the shop.", data_type: "json", schema: "$placement",
    placement: { shop: "shop_main", layouts: ["lay_tile"], max_offers: 2, display: "rotate" } },
  { key: "screen_shop", display_name: "Shop", behaviour: "The shop screen.", data_type: "json", schema: "$screen",
    screen: { captures: ["screens/screen_shop.portrait.json", "screens/screen_shop.wide.json"],
      names: { variants: { portrait: "Phone", wide: "Desktop" }, sections: { part_a: "Featured" } } } },
  { key: "shop_main", display_name: "Main shop", behaviour: "The main shop.", data_type: "json", schema: "$shop", shop: { screens: ["screen_shop"] } },
] };
assert.deepEqual(validateManifest(manifest).problems, []);
```

A `choice` option may have an `image` (`.png`, `.jpg` or `.webp`, up to 1 MB and 1024 x 1024): the console shows it where the studio picks. `since_build` and `until_build` work as on any knob: a shop outside the player's build is not delivered.

### Capture the screens

The pictures and rectangles come from the running game, so nobody measures by hand. In a **development build**, tag the parts of the screen:

```html
<main data-danboru-screen="screen_shop">
  <section data-danboru-section="part_a">
    <div data-danboru-mark="spot_top">…</div>
  </section>
</main>
<!-- a popup over the screen: its marks belong to a layer -->
<div data-danboru-layer="popup_a"><div data-danboru-mark="spot_popup">…</div></div>
```

A mark's key is the key of the `$placement` (or `$location`) it shows. A game drawn on a canvas names rectangles in code instead, in CSS pixels of the window:

```js
// no-doctest: runs in a page opened by the capture tool
import { tagSection, tagMark } from "@danboru/web-sdk/capture";
tagSection("part_a", () => ({ x: 0, y: 80, width: 390, height: 240 }), { screen: "screen_shop" });
tagMark("spot_top", () => ({ x: 16, y: 96, width: 358, height: 200 }), { screen: "screen_shop", section: "part_a" });
```

Then run the tool, once per screen, with a size for each shape of the game:

```bash
danboru capture http://localhost:3000 --screen screen_shop --variant portrait=390x844 --variant wide=1280x720
```

It opens your installed Chrome (or Edge) with a fresh profile, you open the shop, and Enter captures every variant. A screen that scrolls is captured at its full height. To add a popup's marks, open it and type its layer key. Each variant becomes a picture and a `.json` file in `metaru/screens/`: commit both and name the `.json` files in `screen.captures`. Options: [cli](cli.md#capture). Unity: [Capture a screen](../unity/com.fujimi.danboru/README.md#capture-a-screen).

**The picture must show no player data.** Use a test account; the people of your studio see the picture in the console.

You can also write a screen out by hand: `screen: { variants: [{ key, display_name?, width, height, picture }], sections?: [{ key, display_name?, rects }], marks?: [{ target, section?, layer?: { key, display_name? }, rects }] }`, where `rects` is `{ <variant key>: [x, y, width, height] }` in the picture's pixels. A picture is up to 4 MB, 4096 pixels wide and 16384 high.

### Draw the offers

`getShop(shopKey)` returns the published offers by placement, or `null` while nothing is published or the shop is not in this build. A placement without an offer has an empty list: draw the spot as it is without one. An offer whose product is retired, or not confirmed on the player's store, is left out and the next one takes its place. An offer can follow a Live Ops event, so the answer is per player and changes when an event starts or ends. Call it when the shop screen opens; offline, the last answer of this session for this player is returned.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
assert.equal(await Danboru.getShop("shop_main"), null);   // nothing published yet

mock.setShop("shop_main", { shop_key: "shop_main", shop_version: 1, etag: "e1", placements: { spot_top: { offers: [
  { offer_id: "off_one", layout: "lay_tile", fields: { item: { sku: "sku_a", purchase: "one_time", price: { amount_minor: 499, currency: "USD" } }, frame: "frame_a" } }] } } });
const shop = await Danboru.getShop("shop_main");
for (const offer of shop.placements.spot_top.offers) {
  assert.equal(offer.layout, "lay_tile");                 // draw it with your lay_tile component
  assert.equal(offer.fields.item.price.amount_minor, 499);
  Danboru.markOfferShown("spot_top", offer);              // when it is on screen
}
```

- **Price.** `price` is the studio's base price in the currency's smallest unit. The store charges its own price: show the localized price the store returned for the product, and the base price only when it returned none.
- **Measure.** `markOfferShown(placementKey, offer)` when the offer is on screen, `trackOfferClick(placementKey, offer)` when the player picks it, `trackOfferDismiss(placementKey, offer)` when they close it. They send `$offer_impression`, `$offer_click` and `$offer_dismiss` with `placement_key`, `offer_id` and the product's `sku`. When an offer has several products, name the one chosen: `trackOfferClick("spot_top", offer, "sku_a")`.
- With the Metaru backend, `postgrestRoutes` sends `getShop` to `resolve_shop` as a POST (the identity stays out of the URL), which answers in full on every call (its `etag` is in the body, not a header).

**Coming from 0.8.** `shop: { blocks, max_pages }` and the answer with pages, regions, sections and blocks are gone: `danboru validate` refuses the old form. Declare placements and screens, and read `shop.placements` in place of `shop.pages`.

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

> **Superseded for new games** by [Shops](#shops-screens-with-placements-filled-with-offers) (`$shop` and `getShop`) and [Locations](#locations-and-layouts-items-operators-schedule-drawn-by-your-game). Use those; placements stay for older integrations only.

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
