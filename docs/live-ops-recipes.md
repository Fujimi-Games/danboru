# Live-ops recipes

Each recipe shows **what the game declares** (the manifest), **what the operator does** in the web tool, and **what the game reads**. Names are placeholders (`item_a`, `pool_one_rates`); use your own.

Every recipe assumes the content (art, UI, logic) is already in your build, hidden behind a master switch. An event only flips values. **The operator side runs today only in the browser mock on simulated data**; the real tool and server are not built ([roadmap-and-status](roadmap-and-status.md)). In each block, `mock.setValue(...)` plays the part of the operator.

A shared shape for the blocks: declare, play the operator, refresh, read.

## 1. Change the drop rates of a gacha

Verdict: knobs only. The draw runs in your game. If pulls are decided on a server, mark the table `client_visible: false` and read it there ([security-model](security-model.md)); if the odds are shown to players, keep them visible.

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

const manifest = {
  items: [{ key: "item_a", display_name: "Item A" }, { key: "item_b", display_name: "Item B" }, { key: "item_c", display_name: "Item C" }],
  configs: [{
    key: "pool_one_rates", display_name: "Pool one rates", since_build: "1.0.0",
    behaviour: "Weighted table the first pool uses to pick a reward, and how many pulls until the guaranteed reward.",
    data_type: "json",
    default: { entries: [{ ref: "item_a", weight: 70 }, { ref: "item_b", weight: 25 }, { ref: "item_c", weight: 5 }], guarantee_after: 50 },
    json_schema: { type: "object", required: ["entries", "guarantee_after"], additionalProperties: false,
      "x-rules": [{ rule: "sum_equals", over: "entries", field: "weight", equals: 100 }, { rule: "unique", over: "entries", field: "ref" }],
      properties: {
        entries: { type: "array", title: "Entries", minItems: 2, maxItems: 4, items: { type: "object", required: ["ref", "weight"], properties: {
          ref: { type: "string", title: "Item", "x-ref": "item" }, weight: { type: "number", title: "Weight", minimum: 0, maximum: 100 } } } },
        guarantee_after: { type: "integer", title: "Guarantee after", minimum: 10, maximum: 100 } } },
    review: { level: "sensitive", approvers: 2, reason_required: true, why: "Odds change what every player receives." },
  }],
};
assert.deepEqual(validateManifest(manifest).problems, []);

const SHIPPED = manifest.configs[0].default;          // the coded default is the table that shipped
const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register(manifest);

// the operator schedules new odds
mock.setValue("pool_one_rates", { entries: [{ ref: "item_a", weight: 60 }, { ref: "item_b", weight: 25 }, { ref: "item_c", weight: 15 }], guarantee_after: 40 });
await Danboru.config.refresh();

const table = Danboru.get("pool_one_rates", SHIPPED);
assert.equal(table.guarantee_after, 40);
function pick(table, roll /* 0..100 */) { let acc = 0; for (const e of table.entries) { acc += e.weight; if (roll < acc) return e.ref; } return table.entries.at(-1).ref; }
assert.equal(pick(table, 0), "item_a");
assert.equal(pick(table, 99), "item_c");
```

Operator view: a table of rows, live total "100 of 100", save blocked until the weights add up. Not built: an exportable log of odds changes for regions that require disclosure (gap G2 in the use cases).

## 2. A new gacha: ship dark, enable with its pool and rates

Content for the second pool is in build 1.2.0 behind a master switch that defaults to off. The feature group lets the operator turn it on with its cost and rates in one step.

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

const manifest = {
  items: [{ key: "currency_x", display_name: "Currency X" }, { key: "item_a", display_name: "Item A" }],
  configs: [
    { key: "pool_two_on", feature: "pool_two", feature_label: "Pool two", is_master: true, since_build: "1.2.0",
      behaviour: "Master switch. On: the second pool is visible and playable. Off: hidden. Its content is already in the build.", data_type: "boolean", default: false },
    { key: "pool_two_cost", feature: "pool_two", since_build: "1.2.0", behaviour: "Price of one draw.", data_type: "number", default: 100,
      constraints: { min: 10, max: 500, step: 10, integer_only: true } },
    { key: "pool_two_currency", feature: "pool_two", since_build: "1.2.0", behaviour: "Currency one draw is paid in.", data_type: "string", ref_kind: "item", default: "currency_x" },
  ],
};
assert.deepEqual(validateManifest(manifest).problems, []);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock, appVersion: "1.2.0" });
await Danboru.register(manifest);
assert.equal(Danboru.get("pool_two_on", false), false);   // dark

mock.setValue("pool_two_on", true); mock.setValue("pool_two_cost", 150);
await Danboru.config.refresh();
const pool = Danboru.getKnobGroup("pool_two");
assert.equal(pool.enabled, true);
assert.equal(pool.knobs.pool_two_cost, 150);
assert.equal(pool.knobs.pool_two_currency, "currency_x");    // not scheduled: the manifest default
```

Players on builds before 1.2.0 never call `get("pool_two_on")`, so they see nothing change. The tool warns the operator about their share.

## 3. A new sale

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

const manifest = {
  products: [{ sku: "sku_a", display_name: "Product A" }, { sku: "sku_b", display_name: "Product B" }],
  configs: [
    { key: "sale_percent", display_name: "Sale percent", behaviour: "Percent taken off the listed price of the sale products.",
      data_type: "number", default: 0, unit: "percent", constraints: { min: 0, max: 90, step: 5, integer_only: true } },
    { key: "sale_products", display_name: "Sale products", behaviour: "Which products the sale applies to.",
      data_type: "json", default: [], ref_kind: "product", constraints: { max_items: 12 } },
  ],
};
assert.deepEqual(validateManifest(manifest).problems, []);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register(manifest);

mock.setValue("sale_percent", 20); mock.setValue("sale_products", ["sku_a"]);
await Danboru.config.refresh();

const price = (sku, base) => (Danboru.get("sale_products", []).includes(sku) ? Math.round(base * (1 - Danboru.get("sale_percent", 0) / 100)) : base);
assert.equal(price("sku_a", 1000), 800);
assert.equal(price("sku_b", 1000), 1000);
```

For a real-money product, the store sets the price. A knob changes what your game *displays*; the safest pattern is a `string` knob with `ref_kind: "product"` that selects a pre-created promotional product. Store rules for changing a real-money price are not researched; the purchase itself must be priced and verified on a server ([security-model](security-model.md)).

## 4. Unlock content (a character, map or mode)

A boolean master plus a feature group is all you need; it is the same shape as recipe 2. For "unlock for a window, for a segment", the operator adds a schedule and an audience in the tool; nothing changes in your code.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register({ configs: [
  { key: "c1_open", behaviour: "Shows the new content entry point and lets players enter it.", data_type: "boolean", default: false, since_build: "1.4.0" },
] });

const canEnter = () => Danboru.get("c1_open", false);
assert.equal(canEnter(), false);

const seen = [];
Danboru.onConfigChange(["c1_open"], (changes) => seen.push(changes[0].current));   // refresh the menu when it flips
mock.setValue("c1_open", true);
await Danboru.config.refresh();
assert.equal(canEnter(), true);
assert.deepEqual(seen, [true]);
```

Hiding a menu entry on the client is not enforcement. If entering the content costs a server resource or grants something, check the knob on your server too.

## 5. Double XP (or drops, or currency)

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

const manifest = { configs: [{
  key: "xp_multiplier", display_name: "XP multiplier", behaviour: "Multiplies the XP every action grants.",
  data_type: "number", default: 100, unit: "percent", constraints: { min: 50, max: 300, step: 10, integer_only: true },
  max_duration: { value: 3, unit: "days" }, must_have_end: true,
}] };
assert.deepEqual(validateManifest(manifest).problems, []);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register(manifest);

const xpFor = (base) => Math.round(base * Danboru.get("xp_multiplier", 100) / 100);
assert.equal(xpFor(40), 40);
mock.setValue("xp_multiplier", 200);
await Danboru.config.refresh();
assert.equal(xpFor(40), 80);
```

`max_duration` and `must_have_end` mean the web tool refuses an event that runs longer than three days or has no end, so a forgotten double-XP weekend cannot become permanent.

## 6. Difficulty by level range

The scope axis is the level; the operator picks a range on it. See the scope example in [declaring-knobs](declaring-knobs.md): the game reads `get("difficulty", 1, { axis_a: level })` and receives the scheduled value only for levels inside the range.

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

const manifest = {
  scopeAxes: [{ key: "level", display_name: "Level", ordered: true, min: 1, max: 200 }],
  configs: [{ key: "enemy_strength", display_name: "Enemy strength", behaviour: "Multiplier on enemy strength.", data_type: "number", default: 1,
    constraints: { min: 0.5, max: 2, step: 0.05 }, scope: { kind: "range", axis: "level" } }],
};
assert.deepEqual(validateManifest(manifest).problems, []);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register(manifest);
mock.setValue("enemy_strength", 0.8, { scope: { level: [10, 20] } });
await Danboru.config.refresh();

assert.equal(Danboru.get("enemy_strength", 1, { level: 12 }), 0.8);
assert.equal(Danboru.get("enemy_strength", 1, { level: 21 }), 1);
```

"Only for lapsed players" is an audience the operator creates in the tool from your registered properties; your code does not change.

## 7. Login calendar

```js
// doctest
import Danboru, { mockTransport, validateManifest, checkValue } from "@danboru/web-sdk";

const calendar = {
  key: "login_calendar", display_name: "Login calendar", behaviour: "One reward per consecutive login day, rendered by the calendar screen.",
  data_type: "json", default: [{ day: 1, reward: "item_a", amount: 10 }],
  json_schema: { type: "array", minItems: 1, maxItems: 31, "x-rules": [{ rule: "unique", field: "day" }],
    items: { type: "object", required: ["day", "reward", "amount"], properties: {
      day: { type: "integer", minimum: 1, maximum: 31 }, reward: { type: "string", "x-ref": "item" }, amount: { type: "integer", minimum: 1, maximum: 1000 } } } },
};
const manifest = { items: [{ key: "item_a", display_name: "Item A" }], configs: [calendar] };
assert.deepEqual(validateManifest(manifest).problems, []);
assert.match(checkValue(calendar, [{ day: 1, reward: "item_a", amount: 5 }, { day: 1, reward: "item_a", amount: 6 }]).join(), /lists '1' twice/);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register(manifest);
mock.setValue("login_calendar", [{ day: 1, reward: "item_a", amount: 20 }, { day: 2, reward: "item_a", amount: 30 }]);
await Danboru.config.refresh();

const rows = Danboru.get("login_calendar", calendar.default);
assert.equal(rows.length, 2);
assert.equal(rows.find((r) => r.day === 2).amount, 30);
```

## 8. Kill switch

Two different things share the name:

1. **A knob that is a kill switch.** A master boolean the game checks. Declare it so that "on" is the normal state, and the operator schedules `false` to stop the feature for everyone.
2. **The event kill switch in the web tool.** Every scheduled or live event can be stopped in one click; players return to your coded default at their next refresh. It needs no declaration.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register({ configs: [
  { key: "ads_on", behaviour: "Shows rewarded ads. Turn off if the ad provider has an incident.", data_type: "boolean", default: true,
    review: { level: "standard" } },
] });
assert.equal(Danboru.get("ads_on", true), true);

mock.setValue("ads_on", false);   // the operator pulls the plug
await Danboru.config.refresh();
assert.equal(Danboru.get("ads_on", true), false);

mock.removeValue("ads_on");       // the event is stopped or ends: back to the coded default
await Danboru.config.refresh();
assert.equal(Danboru.get("ads_on", true), true);
```

Limits: a kill switch works at the next refresh (session start, identify, expiry, or `configRefreshSeconds`), not instantly, and not for a player who is offline. If your coded default is the *dangerous* state, a server outage leaves the danger on. Choose the coded default that is safe when the server is unreachable.

## 9. Maintenance mode and force update

A maintenance window and a minimum supported version are knobs plus a message. The client shows the screen; **your server must also refuse the traffic**, because a modified client can ignore the knob ([security-model](security-model.md)).

```js
// doctest
import Danboru, { mockTransport, validateManifest } from "@danboru/web-sdk";

const manifest = { configs: [
  { key: "maintenance_on", behaviour: "Shows the maintenance screen instead of the game.", data_type: "boolean", default: false,
    review: { level: "sensitive", approvers: 2, reason_required: true, why: "Locks every player out." }, max_duration: { value: 12, unit: "hours" }, must_have_end: true },
  { key: "min_version", behaviour: "Oldest app version allowed to play; older builds show an update screen.", data_type: "string", default: "1.0.0",
    constraints: { regex: "^\\d+\\.\\d+\\.\\d+$" },
    review: { level: "sensitive", approvers: 2, reason_required: true, why: "Locks out every build older than the value." } },
] };
assert.deepEqual(validateManifest(manifest).problems, []);

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock, appVersion: "1.2.0" });
await Danboru.register(manifest);

const older = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
const gate = () => (Danboru.get("maintenance_on", false) ? "maintenance" : older("1.2.0", Danboru.get("min_version", "1.0.0")) ? "update" : "play");
assert.equal(gate(), "play");

mock.setValue("min_version", "1.3.0");
await Danboru.config.refresh();
assert.equal(gate(), "update");
```

For the maintenance message itself, use a message surface ([placements-and-motd](placements-and-motd.md)).

## More cases

Reward changes, store rotation, currency-pack bonuses, battle pass parameters, tournament parameters, energy costs, timers, segment win-back offers, regional variants and rollback follow the same shape: a knob (or a structured knob), a range or schema, a master switch when the content ships dark. See `docs/LIVEOPS_USE_CASES.md` for the full matrix, including the cases that **need a platform service the tool does not have** (leaderboards, compensation mail, server-side gacha logic, push messages).
