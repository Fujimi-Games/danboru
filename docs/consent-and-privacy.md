# Consent and privacy

> This page describes mechanisms for the USA and Europe (GDPR). It is not legal advice: have your own counsel review your purposes, defaults and privacy notice before launch.

The SDK enforces a **consent gate**: nothing is sent, and nothing is stored on the device, for a purpose until that purpose is allowed.

## Purposes

A **purpose** is a reason you process data, registered by the game, with a lawful basis. The only built-in is `$operations` (config fetch, registration, consent records): strictly necessary, always on, no banner.

| Field | Meaning |
|---|---|
| `purpose_id` | Required. snake_case, no `$`. Events name the purpose they belong to. |
| `display_name` | The label your banner shows. Warning when missing. |
| `description_key` | A key into your own copy for the banner text. |
| `lawful_basis` | `consent` (default), `contract`, `legitimate_interest`, `legal_obligation`. **Check with your counsel.** |
| `exemption_class` | `none` (default), `measurement_exempt`, `strictly_necessary`. Only a game that attests to the stated conditions should use an exemption. **Check with your counsel.** |
| `sale_share` | The purpose shares or sells data with third parties. Global Privacy Control denies it automatically. |
| `default_state_by_region` | Initial state per coarse region tag, used until the player chooses: `{ "us": "granted" }`. States: `granted denied withdrawn objected unset`. |
| `requires_device_access_consent` | The purpose reads or writes the device. Carried to the platform; the SDK's storage rule is below. |
| `retention_policy_id` | Reference to a retention policy on the platform. |
| `version` | Version of the purpose text. |
| `origin` | Set by the SDK: `system`, `init` or `sdk`. Do not set it. |

## States and what each does to events

| Purpose state | Event of that purpose |
|---|---|
| `granted` | sent |
| `unset` (consent-track purpose) | **held**: not sent; kept in memory, and written to storage only once the storage purpose is allowed |
| `denied`, `withdrawn`, `objected` | **dropped** (also removed from the queue if already waiting) |
| non-consent basis or exempt, not objected | sent |
| `strictly_necessary`, `$operations` | sent |

An event with no purpose is held and never sent (the SDK warns once through `onError`). Set `consent.defaultPurpose`, a per-event `purpose` in the manifest, `consent.eventPurposes`, or pass `{ purpose }` to `track`.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock,
  consent: {
    purposes: [
      { purpose_id: "gameplay_analytics", display_name: "Gameplay analytics", lawful_basis: "consent", exemption_class: "none" },
      { purpose_id: "stability", display_name: "Crash reports", lawful_basis: "consent", exemption_class: "none" },
    ],
    defaultPurpose: "gameplay_analytics",   // events without a purpose of their own
    storagePurpose: "gameplay_analytics",   // the purpose that allows device storage
    eventPurposes: { $crash: "stability" }, // a purpose per event key, including $ events
  },
});
assert.equal(Danboru.consent.needsPrompt(), true);
assert.equal(Danboru.consent.get("stability"), "unset");

Danboru.track("level_finished", { level: 1 });
Danboru.trackCrash(new Error("boom"), { kind: "non_fatal" });
assert.equal(Danboru.stats().held, 3);        // two events plus $session_start: nothing leaves before the player chooses

// the player accepts analytics but refuses crash reports
Danboru.consent.set({ gameplay_analytics: "granted", stability: "denied" }, { source: "preferences" });
await Danboru.flush();
const keys = mock.received().map((e) => e.event_key);
assert.ok(keys.includes("level_finished"));
assert.ok(!keys.includes("$crash"));             // dropped, not just held
assert.equal(Danboru.consent.needsPrompt(), false);
```

## Cookieless until consent

Before the **storage purpose** is allowed, the SDK writes nothing to `localStorage` (anonymous id, queue, config cache, session) and uses an in-memory anonymous id. The player's consent choice itself is stored once they make one (a first-party copy; check with your counsel). Withdrawal deletes the stored id, queue, cache and install marker and starts a new in-memory id.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock,
  consent: { purposes: [{ purpose_id: "analytics", display_name: "Analytics", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "analytics", storagePurpose: "analytics" },
});
assert.equal(Danboru.consent.storagePersistent(), false);   // nothing on the device yet

Danboru.consent.grant("analytics");
assert.equal(Danboru.consent.storagePersistent(), true);
const anon = Danboru.getAnonymousId();

Danboru.consent.withdraw("analytics", { source: "settings" });   // as easy as granting
assert.equal(Danboru.consent.storagePersistent(), false);
assert.notEqual(Danboru.getAnonymousId(), anon);                 // the stored id is retired
```

Not built: **coarse aggregate counts before consent**. Events are held instead, so a visitor who never chooses is not counted at all.

## Global Privacy Control

With `honorGpc` (default true) and `navigator.globalPrivacyControl === true`, every purpose marked `sale_share` is set to `denied`, and a later `grant` of it is refused with `{ refused: [{ purpose_id, reason: "gpc" }] }`. Show that in your banner instead of a toggle that does nothing.

```js
// doctest
import { createDanboru, mockTransport } from "@danboru/web-sdk";

const window = new EventTarget();
window.navigator = { language: "en", onLine: true, globalPrivacyControl: true };
window.document = new EventTarget();
const gj = createDanboru({ window, storage: null });
await gj.init({
  apiKey: "app_demo", environment: "staging", transport: mockTransport({ target: null }),
  consent: { purposes: [{ purpose_id: "ads", display_name: "Advertising", lawful_basis: "consent", exemption_class: "none", sale_share: true }] },
});
assert.equal(gj.consent.gpc(), true);
assert.equal(gj.consent.get("ads"), "denied");
const result = gj.consent.grant("ads");
assert.deepEqual(result.refused, [{ purpose_id: "ads", reason: "gpc" }]);
gj.destroy();
```

## Region

Pass a coarse region tag you know (for example from the account) as `consent.region`; a purpose's `default_state_by_region` supplies the starting state. The SDK has no geolocation and no IP access. The platform derives region at the edge. Which regions need opt-in is a legal question, not an SDK default. **Check with your counsel.**

```js
// doctest
import { createDanboru, mockTransport } from "@danboru/web-sdk";

const gj = createDanboru();
await gj.init({
  apiKey: "app_demo", environment: "staging", transport: mockTransport({ target: null }),
  consent: {
    region: "us",
    purposes: [{ purpose_id: "analytics", display_name: "Analytics", lawful_basis: "consent", exemption_class: "none", default_state_by_region: { us: "granted", eu: "unset" } }],
    defaultPurpose: "analytics",
  },
});
assert.equal(gj.consent.get("analytics"), "granted");
gj.destroy();
```

## Consent records

Every change is an append-only record sent to the platform: `purpose_id`, `state`, `ts`, `notice_version`, `source`, `region`, `ui_hash`, `gpc_signal`, `anonymous_id`, `player_id`. Withdrawal is a new record, never an overwrite. Records are stored next to the choice and retried until sent. Pass `noticeVersion` to `init` and `{ source, uiHash }` to each change so the record shows which text the player saw.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";

const mock = mockTransport();
await Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock,
  consent: { noticeVersion: "2026-11", purposes: [{ purpose_id: "analytics", display_name: "Analytics", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "analytics" },
});
Danboru.consent.grant("analytics", { source: "banner", uiHash: "ui_v1" });
Danboru.consent.withdraw("analytics", { source: "settings" });
await Danboru.flush();
const records = mock.consentRecords();
assert.deepEqual(records.map((r) => r.state), ["granted", "withdrawn"]);
assert.equal(records[0].notice_version, "2026-11");
assert.equal(records[0].ui_hash, "ui_v1");
```

## The banner

Build your own UI (the SDK ships none). Requirements: equal prominence for accept and reject, no pre-ticked boxes, a preferences panel reachable later, withdrawal as easy as consent. The calls:

```js
// no-doctest: UI wiring that needs a browser document
if (Danboru.consent.needsPrompt()) showBanner();
acceptButton.onclick = () => Danboru.consent.grant("all", { source: "banner" });
rejectButton.onclick = () => Danboru.consent.deny("all", { source: "banner" });
// preferences: one switch per Danboru.consent.purposes(), labelled with display_name
Danboru.consent.onChange((states) => renderSwitches(states));
```

`examples/vite-react` contains a working React banner component.

## Identity link

`identify(playerId)` links the anonymous id to an account and calls your `onAccountLink` handler with `anonymousIdConsented`. Rule: merge the anonymous history into the account only if the anonymous id was captured under granted purposes. Keep both consent histories.

## What to tell players

A privacy notice should say, at least, and in your own wording (your counsel writes the final text):

- what is collected: gameplay events, sessions, crash reports, device and browser basics (app version, language, time zone), an anonymous id, your account id once signed in;
- why, per purpose, and which purposes are optional;
- where it is processed and which processors are used (the self-hosted Metaru backend and its cloud region, plus any others);
- how long it is kept (contract proposal: raw events 13 months, then aggregate; **not a legal rule**);
- how to withdraw consent, export or delete their data (the deletion and export pipeline is designed, not built);
- that remote-config values are fetched at start-up (`$operations`) and may be personalised by audience.

Questions for your counsel: the lawful basis and exemption of each purpose, whether first-party analytics need consent in each region, the consent age for players aged 13 to 15, retention periods, and deletion from backups.
