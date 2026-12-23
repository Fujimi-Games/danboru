# Declaring knobs

A **manifest** is the object that tells Metaru what your game exposes. You write it in your game project (`manifest.json`, or `manifest.mjs` with comments), check it with `danboru validate`, and publish it from your machine or CI ([publishing](publishing.md)).

```js
// no-doctest: shape of a manifest, placeholder values; the runnable examples are below and in live-ops-recipes.md
export default {
  scopeAxes: [],            // ordered axes a knob can vary along (a level, a day number)
  items: [], entitlements: [],   // things a knob value may point at (ref_kind); what a player receives is `resources`
  resources: [],            // what a player can receive, with images: see declaring-your-game.md (products are made in the console)
  actionKeys: [], progressDefinitions: [],
  configs: [],              // the knobs
  events: [], properties: [], roleMappings: [], purposes: [],  // analytics and consent, see other pages
};
```

`danboru init` writes a commented starting point.

## A first knob, field by field

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const manifest = {
  configs: [{
    key: "points",                        // what get() reads; lower snake_case or dotted; immutable
    display_name: "Points per action",    // what the operator sees
    behaviour: "How many points one action grants.",   // plain words: what changes in the game
    data_type: "number",
    default: 10,                          // the shipped value; keep equal to your coded default
    constraints: { min: 1, max: 100, step: 1, integer_only: true },
    unit: "points",
  }],
};
const r = validateManifest(manifest);
assert.deepEqual(r.problems, []);
assert.deepEqual(r.warnings, []);
```

## Field reference (Config Definition)

Every field the SDK checks. "Problem" blocks publishing; "warning" does not. The messages always start with where the issue is, for example `configs[2] (points): default is above the maximum 100`.

| Field | Type | Meaning and rules |
|---|---|---|
| `key` | string | Required. Letters, digits, underscore, dot; at most 255 characters; must not start with `$` (reserved). Lower snake_case is advised (warning otherwise). Immutable: renaming is a new knob. |
| `display_name` | string | Label shown in forms. |
| `description` | string | Longer text shown in every form that edits the key. |
| `behaviour` | string | What in the game this key controls. Warning when missing: required for `verified` status in the tool. |
| `data_type` | `string` `number` `boolean` `json` | Required. Integer or decimal is a constraint of `number` (`integer_only`). |
| `default` | any | The value the game ships. Checked against type, constraints, allowed values, schema and rules; a default that breaks the definition's own rule is a problem. Warning when missing. |
| `constraints` | object | See the constraint vocabulary below. Unknown names are warned about. |
| `allowed_values` | `[{value, label, effect}]` | Non-empty. Turns the form into a labelled picker. A repeated value is a problem; a missing `label` or `effect` is a warning. Each value is checked against type and constraints. |
| `open_values` | boolean | With `allowed_values`: other values inside `constraints` are also allowed. |
| `json_schema` | object or `"$motd_payload"` | For `json` (and a format hint for `string`). A schema object is checked keyword by keyword (below). The only system schema is `$motd_payload`. |
| `rules` | list | Cross-field rules on a `json` value (below). `json` only. |
| `unit` | string | Free text unit label (`seconds`, `percent`). |
| `unit_scale` | `{factor, unit, decimals?}` | `number` only. Display = stored x `factor`. `factor` above 0, `unit` required, `decimals` 0 to 6. Ranges, steps and values stay in stored units. |
| `localizable` | boolean | The value is text per locale. |
| `ref_kind` | `product` `item` `entitlement` `placement` `audience` `action_key` `progress` | On a `string`: one reference. On `json` without a schema: a list of references (`min_items` / `max_items`). `content` is not valid: it has no registry, use `item` or `entitlement`. |
| `scope` / `scope_kind` + `scope_axis_ref` | `none` `single` `range` `list` | Lets an override apply to part of the game. A scoped knob needs an axis, and the axis must be in `scopeAxes`. `scope: {kind, axis}` is shorthand. |
| `client_visible` | boolean | Default true. `false`: the value is not sent to the client; read it on your server (see [security-model](security-model.md)). |
| `group`, `tags` | string, list | Free grouping for lists. |
| `feature`, `feature_label` | string | Puts the knob in a feature group. A feature has at most one master. Different labels in one feature are warned about. |
| `is_master` | boolean | The feature's on/off switch. Must be `boolean` and name its `feature`. |
| `since_build`, `until_build` | version string | First and last app version that has the knob (`1.4.0`, `2.0.0-beta`). `since_build` after `until_build` is a problem. |
| `min_app_version` | version string | Alias of `since_build`; if both are given they must be equal. |
| `review` | `{level, approvers, reason_required, why}` | Safety policy, below. |
| `max_duration` | `{value, unit}` | Safety limit, below. `unit` is `hours` or `days`. A bare number means hours (warning). |
| `must_have_end` | boolean | No event that changes this knob may lack an end date. |
| `guardrails` | list | **Not part of a definition.** Guardrails are authored on events in the console. The field is checked for shape (and warned about) so a typo does not pass silently. See below. |
| `note` | string | Written by the console only (an operator note). Accepted up to 1,000 characters but dropped from the registered manifest, with a warning. |
| `sample` | boolean | Marks fixture data. |
| `schema` | `"$location"`, `"$layout"`, `"$shop"`, `"$placement"` or `"$screen"` | Makes this `json` knob a Location (where items show), a Layout (the shape of items and offers), a shop, a placement (a spot of a shop that takes offers) or a screen (its picture, sections and spots). Any other value is ignored with a warning. |
| `location` | object | With `schema: "$location"`: `{ max_items, context?, layouts? }`. See [Locations and Layouts](placements-and-motd.md#locations-and-layouts-items-operators-schedule-drawn-by-your-game). |
| `layout` | object | With `schema: "$layout"`: `{ params }`. A Layout has no default. |
| `shop` | object | With `schema: "$shop"`: `{ screens }`, the keys of its screens. A shop has no default. See [Shops](placements-and-motd.md#shops-screens-with-placements-filled-with-offers) |
| `placement` | object | With `schema: "$placement"`: `{ shop, layouts, max_offers, display }`. No default. A placement no screen marks is a warning: the studio cannot find it on the canvas. |
| `screen` | object | With `schema: "$screen"`: `{ captures, names? }`, or `{ variants, sections?, marks? }` written out. No default. |
| `params` | list | For a `json` knob: its parameters, so the console builds a form and checks every value. See [Parameters](placements-and-motd.md#parameters-the-shape-of-structured-values). |

Fields the platform assigns (`config_id`, `status`, `origin`, `schema_version`, `manifest_hash`) are ignored with a warning. Keys starting with `_` (such as `_comment`) are ignored everywhere in the manifest.

### Constraint vocabulary (`constraints`)

| Name | Applies to | Meaning |
|---|---|---|
| `min`, `max` | number | Inclusive range. `min` above `max` is a problem. |
| `step` | number | Values must be `min + n x step` (from 0 when there is no `min`). Above 0. |
| `integer_only` | number | Whole numbers only. |
| `enum` | string, number | Closed list (a simpler form of `allowed_values`, without labels). |
| `regex` | string | The value must match. An invalid expression is a problem. |
| `min_length`, `max_length` | string | Length bounds. |
| `min_items`, `max_items` | json | Length bounds of a list. Also for a `ref_kind` list. |

A constraint on the wrong type is ignored with a warning. Value size is limited to 100,000 characters (a proposal).

## Choices

```js
// doctest
import { validateManifest, checkValue } from "@danboru/web-sdk";

const layout = {
  key: "layout", behaviour: "Which layout the panel uses.", data_type: "string", default: "layout_a",
  allowed_values: [
    { value: "layout_a", label: "Layout A", effect: "Keeps the base layout." },
    { value: "layout_b", label: "Layout B", effect: "Moves the panel to the side." },
  ],
};
assert.deepEqual(validateManifest({ configs: [layout] }).problems, []);
assert.deepEqual(checkValue(layout, "layout_b"), []);
assert.deepEqual(checkValue(layout, "layout_z"), ["is not in allowed_values"]);
```

## Structured data with a schema

Use `json` plus `json_schema` for tables, lists and objects. The schema is a JSON Schema subset the operator form is generated from (one control per type), plus Metaru keywords.

| Schema keyword | Meaning |
|---|---|
| `type` | `object` `array` `string` `number` `integer` `boolean` |
| `title`, `description` | Labels. |
| `properties`, `required`, `additionalProperties` | Object shape. A `required` name that is not a property is a problem. |
| `items`, `minItems`, `maxItems`, `uniqueItems` | Arrays. `minItems` above `maxItems` is a problem. |
| `minimum`, `maximum`, `multipleOf` or `x-step` | Numbers. The step counts from `minimum`. |
| `minLength`, `maxLength`, `pattern` | Strings. An invalid `pattern` is a problem. |
| `enum` | Closed list. |
| `localizable` | A string per locale (type `string` only). |
| `multiline` | A text area in the form, for a long string. |
| `x-ref` | A reference kind (see `ref_kind`), per field or per list item. String type only. |
| `x-show-if` | `{field, equals}` or `{field, in}` or `{field, not_equals}`: shown, required and validated only while a sibling has that value. The field must be a sibling, and not the field itself. Use exactly one form. |
| `x-rules` | Cross-field rules on an object or array node (below). |
| `x-unit` | Unit label of a field. |

Keywords the form does not understand (`$ref`, `oneOf`, `anyOf`, `allOf`, `not`, `if`, `patternProperties`, ...) are warned about and ignored.

### References to your own things

A knob value can point at registered items, products, entitlements, placements, action keys or progress steps, so an operator picks from a list instead of typing a name:

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const manifest = {
  items: [{ key: "item_a", display_name: "Item A" }, { key: "item_b", display_name: "Item B" }],
  configs: [
    // one reference
    { key: "reward_item", behaviour: "Item granted by the daily reward.", data_type: "string", ref_kind: "item", default: "item_a" },
    // a list of references: no schema needed, a list of pickers is generated
    { key: "featured", behaviour: "Items the shelf highlights.", data_type: "json", ref_kind: "item", default: ["item_a"], constraints: { min_items: 1, max_items: 3 } },
  ],
};
assert.deepEqual(validateManifest(manifest).problems, []);

// A default that points at an item the manifest does not declare is a warning (references are checked again when a value is saved).
manifest.configs[1].default = ["item_zzz"];
assert.match(validateManifest(manifest).warnings.join(), /refers to item 'item_zzz', which is not declared in the manifest/);
```

### Cross-field rules

`rules` (on the definition) and `x-rules` (inside a schema) share four rules:

| Rule | Parameters | Passes when |
|---|---|---|
| `sum_equals` | `over` (array field), `field`, `equals`, `tolerance?` | the numbers add up to `equals` (weights adding to 100) |
| `compare` | `left`, `op` (`lt lte gt gte eq neq`, default `lte`), `right` | the two fields compare as stated (min not above max) |
| `unique` | `over?`, `field?` | no repeated value |
| `at_least_one` | `fields` | at least one field is set (not empty, not false, not 0) |

Field names must exist in the schema (a typo is a problem). A rule may carry a `message` shown instead of the generated sentence.

```js
// doctest
import { validateManifest, checkValue } from "@danboru/web-sdk";

const table = {
  key: "table", behaviour: "Weighted table.", data_type: "json", client_visible: false,
  default: { entries: [{ ref: "item_a", weight: 70 }, { ref: "item_b", weight: 30 }] },
  json_schema: {
    type: "object", required: ["entries"],
    "x-rules": [{ rule: "sum_equals", over: "entries", field: "weight", equals: 100 }, { rule: "unique", over: "entries", field: "ref" }],
    properties: { entries: { type: "array", minItems: 2, maxItems: 5, items: { type: "object", required: ["ref", "weight"], properties: {
      ref: { type: "string", "x-ref": "item" }, weight: { type: "number", minimum: 0, maximum: 100 } } } } },
  },
};
assert.deepEqual(validateManifest({ configs: [table] }).problems, []);
assert.deepEqual(checkValue(table, { entries: [{ ref: "item_a", weight: 60 }, { ref: "item_b", weight: 37 }] }), ["entries must add up to 100 (now 97) over 'weight'"]);
assert.deepEqual(checkValue(table, { entries: [{ ref: "item_a", weight: 50 }, { ref: "item_a", weight: 50 }] }), ["entries lists 'item_a' twice ('ref' must be unique)"]);
```

### Dependent fields

```js
// doctest
import { checkValue } from "@danboru/web-sdk";

const def = {
  key: "offer", behaviour: "An offer.", data_type: "json",
  json_schema: { type: "object", required: ["mode"], properties: {
    mode: { type: "string", enum: ["plain", "bonus"] },
    bonus_amount: { type: "integer", minimum: 1, "x-show-if": { field: "mode", equals: "bonus" } },
  } },
};
assert.deepEqual(checkValue(def, { mode: "plain", bonus_amount: -5 }), []);   // hidden while mode is plain: not validated
assert.match(checkValue(def, { mode: "bonus", bonus_amount: -5 }).join(), /bonus_amount is below the minimum 1/);
```

## Scope: part of the game

A scope axis is an ordered quantity the game reads along (a level). The game registers the axis; a knob declares which axis it varies along; the game reads with the point on the axis.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register({
  scopeAxes: [{ key: "axis_a", display_name: "Level", ordered: true, min: 1, max: 200 }],
  configs: [{ key: "difficulty", behaviour: "Multiplier on enemy strength.", data_type: "number", default: 1,
    constraints: { min: 0.5, max: 2, step: 0.05 }, scope: { kind: "range", axis: "axis_a" } }],
});
// the tool schedules 0.8 for levels 10 to 20
mock.setValue("difficulty", 0.8, { scope: { axis_a: [10, 20] } });
await Danboru.config.refresh();
assert.equal(Danboru.get("difficulty", 1, { axis_a: 15 }), 0.8);
assert.equal(Danboru.get("difficulty", 1, { axis_a: 40 }), 1);   // outside the range: the coded default
```

## Safety policy: review, duration, end date

The game decides which knobs are dangerous. **Review is off by default**: a `review` declaration is information ("the game suggests review for this knob") and no change waits for a second person. It is enforced only when the app sets `review_policy` to `game_declared`; then the console can only be stricter, never weaker. Everything is logged either way: who, when, reason optional. `max_duration`, `must_have_end`, the kill switch, impact preview and guardrails apply regardless of `review_policy`.

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";

const odds = {
  key: "payout_multiplier", display_name: "Payout multiplier", behaviour: "Multiplier on payouts.",
  data_type: "number", default: 100, constraints: { min: 50, max: 200, step: 10, integer_only: true },
  review: { level: "sensitive", approvers: 2, reason_required: true, why: "A mistake changes what every player receives." },
  max_duration: { value: 3, unit: "days" },
  must_have_end: true,
};
assert.deepEqual(validateManifest({ configs: [odds] }).problems, []);

// A sensitive knob needs a second person when review is on; one approver is rejected.
odds.review.approvers = 1;
assert.match(validateManifest({ configs: [odds] }).problems.join(), /needs review.approvers of at least 2/);
```

| Field | Meaning |
|---|---|
| `review.level` | `standard` (default when absent) or `sensitive`. Sensitive means a change is never scheduled by one person **when the app turns review on** (`review_policy: game_declared`); with review off it is only shown as a suggestion. |
| `review.approvers` | People who must sign off, **the author counting as the first**: 2 means one other person approves. 1 to 5; at least 2 for sensitive (default 2). |
| `review.reason_required` | A written reason with each submission and approval. Defaults to true for sensitive. |
| `review.why` | The sentence the reviewer reads. Warning when missing on a sensitive knob. |
| `max_duration` | The longest one event may keep this knob changed. For a recurring event it is judged per run. |
| `must_have_end` | An event that changes the knob must have an end date. |

`review` is enforced only under `review_policy: game_declared`; `max_duration` and `must_have_end` always. They are enforced by the **web tool**, not by the SDK: the SDK validates and publishes your declaration. The tool's enforcement exists today only in a browser mock, on simulated data ([roadmap-and-status](roadmap-and-status.md)).

### Guardrails

Guardrails (automatic stop when a metric gets worse for exposed players) are a property of an **event** (bundle) authored in the console, not of a knob definition. `validateGuardrails(list)` checks the shape of such a list: 0 to 5 entries of `{metric_ref, comparison: control | baseline, threshold_pct (above 0, at most 99), window_days (1 to 14), action: alert | auto_disable}`. A `guardrails` field on a definition is shape-checked and warned about, because the platform does not define it there.

```js
// doctest
import { validateGuardrails } from "@danboru/web-sdk";

assert.deepEqual(validateGuardrails([{ metric_ref: "metric_a", comparison: "control", threshold_pct: 10, window_days: 3, action: "auto_disable" }]), []);
assert.deepEqual(validateGuardrails([{ metric_ref: "metric_a", comparison: "control", threshold_pct: 100, window_days: 3, action: "alert" }]),
  ["guardrails[0].threshold_pct must be a percentage above 0 and at most 99"]);
```

## `since_build` and old client builds

Declare the first build that contains the content a knob controls. Consequences:

- The tool estimates how many targeted players are on builds without the knob and warns the operator.
- A value scheduled for a build that lacks the knob is ignored by that build: it never calls `get()` for the key.
- Declare `until_build` when you remove the content. Removing a knob from the manifest is a breaking change ([versioning](#versioning-and-compatibility-rules)).

## Versioning and compatibility rules

Publishing is idempotent by manifest hash: the same manifest is a no-op, a changed one creates a new manifest version (history is kept). Removed knobs are **retired**, not deleted, while any event references them.

`danboru diff old.json new.json` classifies changes ([cli](cli.md)):

| Breaking (can stop working) | Non-breaking |
|---|---|
| a knob removed | a knob added |
| `data_type` changed | range widened, finer step |
| range narrowed (`min` up, `max` down, step added or coarser, `integer_only` added) | `allowed_values` added to the list |
| allowed values removed, `open_values` turned off | label, description, behaviour edits |
| schema tightened, a rule added | a schema widened, a rule removed |
| scope or `ref_kind` changed | `default` changed (keep your coded default in step) |
| `since_build` raised, `until_build` lowered | `since_build` lowered (confirm the build has it) |
| `client_visible` turned off | `client_visible` turned on |
| feature grouping changed | safety policy tightened or loosened (listed with a `[safety policy]` tag) |

Rules of thumb: add knobs freely; never reuse a key for a different meaning; narrow a range only after checking that no scheduled event holds a value outside it; a loosened safety policy deserves a second pair of eyes.

## Checking and typing

```bash
danboru validate manifest.mjs
danboru types manifest.mjs -o danboru.d.ts
```
