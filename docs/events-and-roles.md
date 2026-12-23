# Events, system events and roles

Analytics in Metaru are **events your game sends** plus a few `$`-prefixed **system events** the SDK sends for you. The platform ships no event names of its own; the only built-in names start with `$`.

## Sending your own events

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock,
  consent: { purposes: [{ purpose_id: "analytics", display_name: "Analytics", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "analytics" },
});
Danboru.consent.grant("all", { source: "banner" });

const id = Danboru.track("level_finished", { level: 3, score: 120 });
assert.ok(id);                                           // the event id; null means the event was refused
await Danboru.flush();
const sent = mock.received().find((e) => e.event_key === "level_finished");
assert.equal(sent.properties.level, 3);
assert.equal(sent.properties.$platform, "web");          // context the SDK adds
assert.ok(sent.properties.$session_id);

assert.equal(Danboru.track("Bad Key"), null);         // keys are snake_case, at most 40 characters
assert.equal(Danboru.track("$made_up"), null);        // $ is reserved for system events
```

Rules: an event key is `snake_case`, up to 40 characters, and does not start with `$`. Properties are a JSON object; an event over 32,000 characters is dropped. Unknown keys are accepted and appear as `observed` in the tool; declare them in `events` to give them labels and types.

### Declare events and properties (optional but recommended)

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const manifest = {
  events: [{ key: "level_finished", display_name: "Level finished", purpose: "analytics",
    properties: [{ key: "level", data_type: "integer", display_name: "Level" }, { key: "score", data_type: "decimal" }] }],
  properties: [{ key: "player_band", data_type: "string", display_name: "Player band" }],   // user-scope properties for audiences
};
assert.deepEqual(validateManifest(manifest).problems, []);
```

Property types: `string integer decimal boolean timestamp array object`. `purpose` ties the event to a consent purpose ([consent-and-privacy](consent-and-privacy.md)). Declared properties are what the tool offers in audience filters and report breakdowns.

## Sessions and other system events

The SDK sends these without being asked: `$install` (first visit where storage is allowed), `$session_start` and `$session_end` (with `$session_duration`), `$crash` for uncaught errors and unhandled promise rejections, `$exposure` and `$override_exposure` (the first time `get` returns a scheduled value in a session), `$config_coverage` (once per knob per session, with the coded default, for drift checks), `$identify` and `$user_properties_set`.

You may send these yourself with `track`: `$attribution`, `$ad_revenue`, `$performance`, `$resource_flow`, `$bundle_join`, `$progress`, `$purchase`, `$crash` (helpers exist for the last three), and `$overlay_impression`, `$overlay_click`, `$overlay_dismiss`, `$offer_impression`, `$offer_click`, `$offer_dismiss` (use `markOverlayShown`, `trackOverlayClick` and `trackOverlayDismiss`, which add `location_key` and `item_id` and keep the frequency cap; see [Locations](placements-and-motd.md#locations-and-layouts-items-operators-schedule-drawn-by-your-game)). Any other `$` name is refused. `$identify`, `$user_properties_set` and `$config_coverage` are SDK proposals the platform does not define yet.

A web session ends after `sessionTimeoutSeconds` (default 1800) of inactivity or absence. Without storage permission, closing the page ends the session.

## Roles: mapping your events to the platform's reports

The five report suites (overview, acquisition, retention, monetization, crashes) are generic: they read **roles**, never your event names. A role is a named slot such as `$purchase` or `$session_start`. You fill a role either by sending the `$` event directly, or by **mapping** one of your own events to it.

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const manifest = {
  events: [
    { key: "iap_done", display_name: "In-app purchase done", properties: [{ key: "price", data_type: "decimal" }, { key: "cur", data_type: "string" }, { key: "tx", data_type: "string" }, { key: "sku", data_type: "string" }] },
    { key: "soft_error", display_name: "Handled error", properties: [{ key: "op", data_type: "string" }] },
  ],
  roleMappings: [
    { role: "$purchase", source_event_key: "iap_done", property_map: {
        $amount: { from: "property", key: "price" }, $currency: { from: "property", key: "cur" },
        $transaction_id: { from: "property", key: "tx" }, $product_id: { from: "property", key: "sku" } } },
    { role: "$crash", source_event_key: "soft_error", property_map: {
        $error_kind: { from: "constant", value: "non_fatal" }, $exception_type: { from: "property", key: "op" } } },
  ],
};
assert.deepEqual(validateManifest(manifest).problems, []);

// A mapping to an event that is not declared is a warning, not an error:
manifest.roleMappings[0].source_event_key = "not_declared";
assert.match(validateManifest(manifest).warnings.join(), /source event 'not_declared' is not in events/);
```

Mapping fields: `role` (a `$` role), `source_event_key`, optional `filters`, `property_map` (per role property: `{from: "property", key}`, `{from: "constant", value}` or `{from: "system", key}`), optional `transform` (scale, unit conversion, value map). The SDK only validates the shape; the platform applies the mapping at ingest and shows what each missing role costs. The web tool lets you confirm a mapping with a dry run on your last observed events; that exists only in the browser mock.

## Helpers for common roles

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock,
  consent: { purposes: [{ purpose_id: "analytics", display_name: "Analytics", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "analytics", storagePurpose: "analytics" },
});
Danboru.consent.grant("all");

// progress: a registered progress definition, a status, optional numbers
Danboru.trackProgress("step_one", "start", { attempt: 1 });
Danboru.trackProgress("step_one", "complete", { value: 120, attempt: 1, duration: 45 });
assert.equal(Danboru.trackProgress("step_one", "paused"), null);   // status is start, complete or fail

// errors: uncaught errors are captured automatically; handled ones you report
Danboru.trackCrash(new Error("boom"), { kind: "non_fatal" });

// purchase: dedupe by transactionId
const first = Danboru.trackPurchase({ amount: 4.99, currency: "USD", transactionId: "tx_1", productId: "sku_a" });
const again = Danboru.trackPurchase({ amount: 4.99, currency: "USD", transactionId: "tx_1", productId: "sku_a" });
assert.equal(first.ok, true);
assert.equal(again.duplicate, true);
assert.equal(Danboru.trackPurchase({ amount: -1, currency: "usd" }).ok, false);

await Danboru.flush();
const keys = mock.received().map((e) => e.event_key);
assert.ok(keys.includes("$progress") && keys.includes("$crash") && keys.includes("$purchase"));
```

Declare progress steps in the manifest (`progressDefinitions: [{ key, display_name, parent_ref?, order_index? }]`) so the Progression dashboard and funnels have labels; an unknown id is accepted and warns once.

## Purchases: report from the server, not the client

`trackPurchase` is a **client report**, not a validated purchase. A player can edit it, replay it, or skip it, and the browser has no store receipt. For revenue you can trust, send `$purchase` from your **server**, from the payment provider's webhook, where the amount, currency and transaction id are known. That server-side ingest call does **not exist yet** (no backend); until it does, the Monetization suite for such a game stays off or reduced ([roadmap-and-status](roadmap-and-status.md)). Treat any revenue figure built from client `trackPurchase` calls as an estimate. Never grant an entitlement because the client said it bought something.

## Identity

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });

const links = [];
Danboru.onAccountLink((info) => links.push(info));   // for your account module: merge rules live there
const anon = Danboru.getAnonymousId();
Danboru.identify("player_123", { player_band: "b1" });
assert.equal(Danboru.getPlayerId(), "player_123");
assert.equal(links[0].anonymousId, anon);
assert.equal(links[0].anonymousIdConsented, false);   // nothing was stored: no storage consent yet

Danboru.reset();                                    // on sign-out: new anonymous id, new session, config cache cleared
assert.equal(Danboru.getPlayerId(), null);
assert.notEqual(Danboru.getAnonymousId(), anon);
```

Send only an opaque player id, never an email. An anonymous id captured without consent must not be merged into an account ([consent-and-privacy](consent-and-privacy.md)); `anonymousIdConsented` is there so your account module can decide.
