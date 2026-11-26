# Concepts

Terms are the ones the Metaru platform uses. Where the web tool uses a friendlier word, both are given.

## Knobs

A **knob** is a config key your game exposes. The platform calls it a *Config Definition*; the operator sees a knob. A knob has:

- a **key** you type in your code (`points`), unique and immutable;
- a **type**: `number`, `string`, `boolean` or `json`;
- a **default** and **limits**: a range and step for a number, `allowed_values` for a labelled picker, a schema for structured data;
- **behaviour**: one plain sentence saying what changes in the game. The operator reads it above every form;
- optional **safety**: a review policy, a maximum duration, a required end date ([declaring-knobs](declaring-knobs.md)).

The game declares knobs; the tool never creates one. The console never offers to define what the game should send.

## Features and master switches

Knobs can be grouped into a **feature** with one boolean **master switch** (`is_master: true`). The operator picks the feature and gets the master on plus the other knobs at your defaults. In code:

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register({ configs: [
  { key: "feature_x_on", feature: "feature_x", feature_label: "Feature X", is_master: true, behaviour: "Turns Feature X on.", data_type: "boolean", default: false },
  { key: "feature_x_cap", feature: "feature_x", behaviour: "Highest level in Feature X.", data_type: "number", default: 10, constraints: { min: 1, max: 50, integer_only: true } },
] });

let group = Danboru.getKnobGroup("feature_x");
assert.equal(group.enabled, false);

mock.setValue("feature_x_on", true);
await Danboru.config.refresh();
group = Danboru.getKnobGroup("feature_x");
assert.equal(group.enabled, true);
assert.equal(group.knobs.feature_x_cap, 10);   // not scheduled: the manifest default
```

## Definitions versus overrides

| | Definition | Override |
|---|---|---|
| Written by | the game (manifest) | the operator (web tool) |
| Says | what can change, within which limits | a value for a knob, for whom, from when to when |
| Can the tool widen it | never | n/a |
| Where the SDK sees it | `register()` / `publish` | the snapshot `get()` reads |

An override is validated against the definition at the time it is saved: a value outside the range cannot be scheduled. The SDK still checks types on read, and ignores a value whose type does not match your coded default.

## Events (bundles)

In the web tool an **event** is a named setting of several knobs plus a schedule and an audience. The contract's word is **bundle**. A sale, a content unlock and a message of the day are all bundles over your knobs; the platform ships none of those words. `getBundles()` tells the game which bundles are live for this player (label, phase, window, keys), so the game can show a banner or a countdown. The game decides what a phase means.

## Resolution: who wins

For each knob the server resolves one value per player: an A/B test variant beats a live override; an override with higher priority beats a lower one; with nothing live, nothing is delivered and `get()` returns your **coded default**. The registered `default` in your manifest is **not** delivered: it is used by the tool for validation and for a drift alert when it differs from the coded default your game passes. Keep the two equal.

## Environments

A game has three environments, `"development"`, `"staging"` and `"production"`, each with its own app key and players. The app key decides the environment; `init({ environment })` is only an optional check that must match the key. Events, config snapshots and consent records are separated by environment. A development or staging build can try events safely; production values never reach it, and only a production publish changes the public store page.

## Builds (app versions) and `since_build`

Content ships in a build. A knob exists only in builds that contain its content, so you declare `since_build: "1.4.0"` (and `until_build` when content is removed). The tool then warns an operator who schedules an event for players still on older builds, and builds that lack the knob ignore the value. Pass your own version to `init({ appVersion })`: the server targets and the tool measures by it.

An old client build that has never heard of a knob simply never calls `get()` for it: it keeps behaving as shipped. That is why adding knobs is always safe and removing them is breaking ([declaring-knobs](declaring-knobs.md), versioning).

## Coded default

Every `get(key, codedDefault)` takes the value the game uses when nothing else applies. It is the fallback when the player is offline, when the server is down, and when no event is scheduled. A game that works with only coded defaults works without Metaru.

## Identity

Before sign-in the SDK uses an **anonymous id** (in memory until the player consents to storage). `identify(playerId)` links the account; `reset()` on sign-out starts a new anonymous identity. See [events-and-roles](events-and-roles.md) and [consent-and-privacy](consent-and-privacy.md).

## What the SDK never does

It never decides what is configurable (the game does), never widens a published range, never contains game vocabulary, and never lets a client publish authoritative definitions ([security-model](security-model.md)).
