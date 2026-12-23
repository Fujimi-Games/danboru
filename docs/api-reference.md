# API reference

Everything the package exports, with signatures, parameters, results, errors and an example. The authoritative declarations are `danboru/web/src/danboru.d.ts` and `danboru/web/src/tools.d.ts`; `danboru/web/test/docs.test.js` fails if an export, a client member or an option listed there is missing from this page.

Import:

```js
// doctest
import Danboru, { createDanboru, mockTransport, fetchTransport, validateManifest, checkValue, validateGuardrails, hashManifest, toMockManifest, SDK_VERSION } from "@danboru/web-sdk";
import { diffManifests, generateTypes } from "@danboru/web-sdk/tools";
assert.equal(typeof Danboru.init, "function");
assert.equal(SDK_VERSION, "0.10.0");
assert.equal(Danboru.version, SDK_VERSION);
```

## Module exports

### `default` (the default instance)

`import Danboru from "@danboru/web-sdk"` is one shared client created with `createDanboru()`. Use it in pages. Use `createDanboru(host)` when you need your own instance (tests, several games on a page).

### `SDK_VERSION`

`const SDK_VERSION: string`. The package version, `"0.10.0"`. Also `client.version`.

### `createDanboru(host?)`

`createDanboru(host?: HostOverrides): DanboruClient`. Returns an independent client. `host` replaces the environment for tests: see `HostOverrides` below. No side effects until you call `init`.

```js
// doctest
import { createDanboru, mockTransport } from "@danboru/web-sdk";
const gj = createDanboru();
await gj.init({ apiKey: "app_demo", environment: "staging", transport: mockTransport({ target: null }) });
assert.equal(gj.get("x", 1), 1);
gj.destroy();
```

### `validateManifest(manifest)`

`validateManifest(manifest: Manifest): { ok: boolean; problems: string[]; warnings: string[] }`. Pure. `ok` is true when there are no problems. Every message starts with its location (`configs[2] (points): ...`). Non-object input returns `{ ok: false, problems: ["manifest must be an object"] }`. Never throws. Field rules: [declaring-knobs](declaring-knobs.md).

```js
// doctest
import { validateManifest } from "@danboru/web-sdk";
const r = validateManifest({ configs: [{ key: "points", data_type: "number", default: 500, behaviour: "b", constraints: { max: 100 } }] });
assert.equal(r.ok, false);
assert.deepEqual(r.problems, ["configs[0] (points): default is above the maximum 100"]);
```

### `DISCORD_POST_KINDS`, `DiscordPostKind`

The milestone kinds a Discord link in the manifest may post (`discord.links[].posts`): `first_pledge`, `progress`, `reached`, `funded`, `build`, `shipped`, `lapsed`, `extended`, `cancelled`. Leave `posts` out to post all of them. See [declaring-your-game](declaring-your-game.md#4f-discord-links-discord).

### `checkValue(definition, value, skipAllowed?, options?)`

`checkValue(definition: ConfigDefinition, value: Json, skipAllowed?: boolean, options?: { refs?: Partial<Record<RefKind, Set<string>>> }): string[]`. Problems with one value against one definition: type, constraints, allowed values (unless `skipAllowed`), schema keywords, `x-show-if`, `rules`, list limits; with `options.refs`, reference values against registries. Empty list means valid. Used to validate a manifest default; use it in tests to check a value you plan to schedule.

```js
// doctest
import { checkValue } from "@danboru/web-sdk";
const def = { key: "points", data_type: "number", constraints: { min: 0, max: 100, step: 5 } };
assert.deepEqual(checkValue(def, 50), []);
assert.deepEqual(checkValue(def, 52), ["is not on the step 5"]);
assert.deepEqual(checkValue(def, 500), ["is above the maximum 100"]);
```

### `validateGuardrails(list)`

`validateGuardrails(list: Guardrail[]): string[]`. Shape of an event's guardrail list. Empty list means valid. Example: [declaring-knobs](declaring-knobs.md#guardrails).

### `hashManifest(manifest, sha256?)`

`hashManifest(manifest: Manifest, sha256?: (text: string) => Promise<string>): Promise<string>`. The idempotency hash: `"sha256:<hex>"` of the canonical JSON of the normalised manifest (without `note`, `_comment`; `min_app_version` rewritten to `since_build`; `scope` expanded; `client_visible` defaulting to true). Without Web Crypto (insecure context) it falls back to `fnv1a:<hash>`, which is stable but weaker. Same value as `danboru hash`.

### `postgrestRoutes(options)`

`postgrestRoutes({ appKey: string })`. Routes for `fetchTransport` that call the Metaru backend. `appKey` is your game's app key for one environment (the same key you pass to `init({ apiKey })`); it names the game and, with it, the environment. Put the server's public API key in the transport's `headers` (`apikey` and `Authorization`). Throws `TypeError` without an `appKey`.

| Operation | Backend call |
|---|---|
| events (`track`, `flush`) | `rpc/ingest_events` |
| knobs (`get`, `config.refresh`) | `rpc/resolve_config` |
| consent records | `rpc/record_consent` |
| `getLocation` | the Location items of `rpc/resolve_config` |
| `getShop` | `rpc/resolve_shop` |
| `reportStoreProducts` | `rpc/report_store_products` |
| `achievements.list` | `rpc/network_achievements_list` |
| `rewards.pending`, `rewards.claim` | `rpc/network_rewards_pending`, `rpc/network_rewards_claim` |
| `moderation.status`, `.acknowledgeWarning`, `.report`, `.appeal` | `rpc/get_my_moderation`, `rpc/acknowledge_moderation_warning`, `rpc/report_player`, `rpc/appeal_moderation` |

`getBundles` and `getMotd` read the knob answer. `register` and `getPlacement` keep the default routes below, which no Metaru server answers yet (publish with `danboru publish`; use Locations instead of placements). Player sign-in is a separate module: [accounts](accounts.md).

```js
// doctest
import { fetchTransport, postgrestRoutes } from "@danboru/web-sdk";
const transport = fetchTransport({
  endpoint: "https://api.example.test",
  headers: { apikey: "public-api-key", Authorization: "Bearer public-api-key" },
  routes: postgrestRoutes({ appKey: "app_demo" }),
});
assert.equal(typeof transport.request, "function");
```

### `fetchTransport(options)`

`fetchTransport(options): Transport`. A transport that talks to a Metaru API over `fetch`. With `routes: postgrestRoutes(...)` it calls the Metaru backend; without it, it uses the default routes below. Throws `TypeError` without `endpoint`, or without `fetch`. Resolves for any HTTP status; rejects only when the network is unreachable.

| Option | Meaning |
|---|---|
| `endpoint` | Base URL of the API. Required. |
| `apiKey` | Sent as `X-GJ-Api-Key`. |
| `fetch` | A `fetch` implementation (default: the global one). |
| `headers` | Extra headers on every request, for example a gateway key. |
| `routes` | Per-operation request builders `(params) => { method, path, body?, headers?, keepalive? }` replacing the default route of `register`, `events`, `config`, `placement` or `consent`. A `path` starting with `http` is used as is. |
| `accessToken` | `() => string \| null \| Promise<string \| null>`: the signed-in player's session token. When it returns one, it is sent as the `Authorization` bearer instead of the public key on events, `achievements.list` and `rewards.*` (config, shops and placements keep the public key), so Metaru credits events, achievements and backer rewards to that player's login. Call `setLogin` too. If the server refuses the token on events (an expired session), they are sent again with the public key: kept, not credited. |

Default routes: `POST /v1/register`, `/v1/events`, `/v1/config/resolve` (with `If-None-Match`), `/v1/placements/<key>/resolve`, `/v1/consent`. Headers `X-GJ-Api-Key` and `X-GJ-Environment`.

```js
// doctest
import { fetchTransport } from "@danboru/web-sdk";
const calls = [];
const t = fetchTransport({ endpoint: "https://api.example.invalid/", apiKey: "app_demo",
  fetch: async (url, init) => { calls.push({ url, init }); return { status: 200, headers: { get: () => '"v1"' }, json: async () => ({ ok: true }) }; } });
const res = await t.request("config", { environment: "staging", body: { identity: {} } });
assert.equal(calls[0].url, "https://api.example.invalid/v1/config/resolve");
assert.equal(calls[0].init.headers["X-GJ-Api-Key"], "app_demo");
assert.equal(res.etag, '"v1"');
```

### `mockTransport(options?)`

`mockTransport(options?: { backend?: any; resolver?: (identity) => snapshot; target?: EventTarget | null; latencyMs?: number }): MockTransport`. An in-memory stand-in for the API for tests and pages. `backend` merges `register()` into the browser console mock (`window.GJ`); `resolver` computes a snapshot from the identity; `target` receives `danboru:traffic` CustomEvents (default: `window` when present, pass `null` to disable); `latencyMs` delays each answer. Methods:

#### `mock.traffic()`
`traffic(): TrafficEntry[]`. Every request and response so far (last 500): `{ at, op, request, status, response }`.

#### `mock.onTraffic(fn)`
`onTraffic(fn: (entry: TrafficEntry) => void): () => void`. Subscribes; returns an unsubscribe function.

#### `mock.clearTraffic()`
`clearTraffic(): void`.

#### `mock.received()`
`received(): any[]`. The events the "server" accepted (deduplicated by `event_id`).

#### `mock.registrations()`
`registrations(): any[]`. The register request bodies.

#### `mock.consentRecords()`
`consentRecords(): any[]`. The consent records received.

#### `mock.setOffline(offline)`
`setOffline(offline: boolean): void`. While true every request rejects like a network failure.

#### `mock.failNext(count?, status?, op?)`
`failNext(count = 1, status: number | "network" = 503, op = "*"): void`. The next `count` requests (of operation `op`) fail with that status, or with a network error for `"network"`.

#### `mock.setValue(key, value, meta?)`
`setValue(key: string, value: Json | undefined, meta?: { scope?, source?, bundle_id?, variant_key?, expires_at? }): void`. Sets what the "server" resolves for a key (replacing an entry with the same scope); `undefined` removes it. This is how a test plays the operator. Default source: `{ kind: "override", id: "ovr_mock<n>" }`.

#### `mock.removeValue(key)`
`removeValue(key: string): void`. Removes every entry for the key.

#### `mock.setBundle(bundle)`
`setBundle(bundle: { bundle_id, label?, phase?, window? }): void`.

#### `mock.setSnapshot(snapshot)`
`setSnapshot(snapshot: { values?, bundles? }): void`. Replaces all values and bundles. A value entry is `{ key, value, scope?, source?, bundle_id?, variant_key?, expires_at?, trace? }`.

#### `mock.setPlacement(key, payload)`
`setPlacement(key: string, payload: any): void`.

#### `mock.setShop(key, payload)`
`setShop(key: string, payload: Shop | null): void`. The answer `getShop(key)` receives; `null` means nothing is published.

#### `mock.setAchievements(list)`
`setAchievements(list: AchievementState[]): void`. What `achievements.list()` answers.

#### `mock.setRewards(list)`
`setRewards(list: PendingReward[]): void`. What `rewards.pending()` answers; a reward leaves the list once `rewards.claim` confirms it.

#### `mock.setModeration(status)`
`setModeration(status: ModerationStatus): void`. What `moderation.status()` answers; a warning leaves it once `moderation.acknowledgeWarning` confirms it.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";
const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
mock.failNext(1, 503, "config");                        // the next config fetch fails
assert.equal((await Danboru.config.refresh()).status, "error");
mock.setValue("x1", 3);
assert.equal((await Danboru.config.refresh()).status, "updated");
assert.equal(Danboru.get("x1", 0), 3);
mock.setOffline(true);
assert.equal((await Danboru.config.refresh()).status, "error");
assert.equal(Danboru.get("x1", 0), 3);               // cached values stay in use
```

### `toMockManifest(manifest)`

`toMockManifest(manifest: Manifest): Record<string, unknown>`. Translates the SDK manifest to the snake_case shape the browser console mock reads (`configs` becomes `config_parameters`, and so on). Used by `mockTransport({ backend })`; purposes are not forwarded.

### `diffManifests(oldManifest, newManifest)`, `generateTypes(manifest, options?)`, `tsTypeOf(definition)`, `normalizeManifest(manifest)`, `canonicalJson(value)`, `SCAFFOLD_MJS`, `SCAFFOLD_JSON`

From `@danboru/web-sdk/tools` (not part of the page weight). `diffManifests(a, b): ManifestDiff` returns `{ breaking, nonBreaking, summary }` of `ManifestChange`. `generateTypes(manifest, { module?, source? }): string` returns the `.d.ts` text. `tsTypeOf(def): string` is the TypeScript type `get()` returns for one definition. `normalizeManifest` and `canonicalJson` are the steps behind the hash. `SCAFFOLD_MJS` (string) and `SCAFFOLD_JSON` (object) are what `danboru init` writes. Examples: [cli](cli.md).

## The client (`DanboruClient`)

### `init(options)`

`init(options: InitOptions): Promise<DanboruClient>`. Synchronous setup, then the returned promise resolves with the client after any pending registration and the first config fetch. **It never rejects.** Throws `TypeError` synchronously when `apiKey` is missing, `environment` is given and is not `"development"`, `"staging"` or `"production"`, or neither `endpoint` nor `transport` is given. A second call warns (`double_init`) and returns the same promise. Starts a session, installs error and visibility listeners, resumes a stored session still inside the timeout. Call it once, outside UI effects.

| Option | Meaning |
|---|---|
| `apiKey` | Required. Your game's **app key** for one environment (`app_` + 8 characters), the same one you pass to `postgrestRoutes({ appKey })`. Not the server's public API key (that goes in the transport's `headers`), and **never the app secret**. |
| `environment` | Optional assertion: `"development"`, `"staging"` or `"production"`. The environment belongs to the app key; the server answers `409 environment_mismatch` (nothing is written, `onError` receives `environment_mismatch`) when it differs. Leave it out to accept whatever the key says. |
| `endpoint` | Base URL of the API; required unless `transport` is given. |
| `transport` | A `Transport` (`mockTransport()` or `fetchTransport(...)` or your own with `request(op, params)`). |
| `consent` | `ConsentOptions`, below. |
| `appVersion` | Your build's version string, for targeting and `since_build`. |
| `osVersion` | Sent as `$os_version` when given. The SDK does not parse the user agent. |
| `deviceModel` | Sent as `$device_model` when given. |
| `platform` | Value of `$platform`. Default `"web"`. |
| `store` | The store this build sells through: `steam`, `app_store`, `google_play`, `epic` or `stripe`. Shops then give only products that store has confirmed. |
| `sessionTimeoutSeconds` | Inactivity that ends a session. Default 1800. |
| `batchSize` | Queued events that trigger a send. Default 20. |
| `flushIntervalMs` | Longest wait before a send. Default 5000. |
| `assetBaseUrl` | Where image fields of Location items are served from. Default: the endpoint plus `/storage/v1/object/public/overlay-assets`. |
| `maxQueue` | Events kept while unsent; oldest dropped first. Default 1000. |
| `maxBatch` | Events per request. Default 100. |
| `retryBaseMs` | First retry delay; doubles with jitter. Default 1000. |
| `maxBackoffMs` | Longest retry delay. Default 60000. |
| `captureErrors` | Listen to `window` `error` and `unhandledrejection`. Default true. |
| `crashKind` | `$error_kind` of uncaught errors: `crash`, `anr`, `oom` or `non_fatal`. Default `"crash"`. |
| `autoInstall` | Send `$install` on the first visit where storage is allowed. Default true. |
| `configRefreshSeconds` | Periodic config refresh. Default 0: only at session start, `identify`, expiry and manual `refresh`. |
| `debug` | Log warnings to `console.warn`. Default false. |
| `onError` | `(e: { code, message }) => void`, called for every warning (codes in [troubleshooting](troubleshooting.md)). |

#### `ConsentOptions`

| Option | Meaning |
|---|---|
| `purposes` | `Purpose[]` registered with `init` (fields in [consent-and-privacy](consent-and-privacy.md)). |
| `defaultPurpose` | Purpose of events with none of their own. Without one, such events are held and never sent. |
| `storagePurpose` | Purpose that allows device storage. Defaults to `defaultPurpose`. |
| `eventPurposes` | Purpose per event key, including `$` events. |
| `region` | Coarse region tag your game knows; `"unknown"` when absent. |
| `noticeVersion` | Version of the notice text, copied into each consent record. |
| `honorGpc` | Honour Global Privacy Control for `sale_share` purposes. Default true. |

#### `HostOverrides`

| Option | Meaning |
|---|---|
| `window` | A window-like object (`navigator`, `document`, event target) or `null`. |
| `storage` | A `getItem/setItem/removeItem` object or `null`. |
| `now` | `() => number` clock. |
| `setTimeout` | Timer function. |
| `clearTimeout` | Its counterpart. |
| `uuid` | `() => string` id generator. |
| `sha256` | `(text) => Promise<string>` hash used for the manifest hash. |

### `register(manifest)`

`register(manifest: Manifest): Promise<RegisterResult>`. Validates, normalises and hashes the manifest; sends it unless the hash equals the last one sent. **A client can only produce `observed` definitions** (`result.status`), and in `production` the SDK warns once (`register_production`). The authoritative path is `danboru publish`. Result: `{ ok, problems, warnings, manifestHash?, noop?, sent, manifestVersion?, superseded?, status? }`. An invalid manifest resolves `ok: false` with `problems`, sends nothing, and calls `onError` with `manifest_invalid`. Safe to call before `init`; it is sent at init. It also registers the manifest's purposes, event purposes, config definitions (for `getKnobGroup` and `explain`), progress definitions and action keys locally.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";
const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
const manifest = { configs: [{ key: "points", behaviour: "b", data_type: "number", default: 10 }] };
const first = await Danboru.register(manifest);
assert.equal(first.sent, true);
const second = await Danboru.register(manifest);
assert.equal(second.noop, true);        // same hash: not sent again
const bad = await Danboru.register({ configs: [{ key: "x", data_type: "nope" }] });
assert.equal(bad.ok, false);
assert.match(bad.problems[0], /data_type must be one of string, number, boolean, json/);
```

### `track(eventKey, properties?, options?)`

`track(eventKey: string, properties?: Record<string, Json | undefined>, options?: { purpose?: string }): string | null`. Queues an event; returns its id, or `null` if refused (bad key, `$` name that is not a system event, properties not a JSON object, over 32,000 characters, or a denied purpose). Before `init` up to 100 events are kept and sent after it. Adds `$platform`, `$app_version`, `$locale`, `$timezone`, `$session_id`.

### `flush(options?)`

`flush(options?: { keepalive?: boolean }): Promise<{ sent: number }>`. Sends what is queued and allowed now (registration and consent records first, unless `keepalive`). One request at a time. `keepalive` limits the body to about 60 KB and sends events only.

### `identify(playerId, userProperties?)`

`identify(playerId: string, userProperties?: Record<string, Json>): void`. Links the anonymous id to a player id, sends `$identify`, calls `onAccountLink` handlers, refreshes config for the new identity. Warns `bad_player_id` for an empty id.

### `setUserProperties(properties)`

`setUserProperties(properties: Record<string, Json>): void`. Merges user-scope properties and sends `$user_properties_set`. They go to targeting only if the analytics purpose allows it.

### `reset()`

`reset(): void`. Sign-out: flushes, ends the session, clears player id and user properties, new anonymous id, clears the config cache, starts a new session.

### `destroy()`

`destroy(): void`. Removes window listeners and clears timers. Call it in tests and when unmounting.

### `trackCrash(error, options?)`

`trackCrash(error: unknown, options?: { kind?, fatal?, severity?, properties? }): string | null`. Sends `$crash` with name, message-derived stack (4 KB) and `$is_fatal`. Duplicates in a session are removed; at most 25 per session. `kind` is `crash`, `anr`, `oom` or `non_fatal` (default `non_fatal`).

### `trackProgress(progressId, status, options?, extra?)`

`trackProgress(progressId: string, status: "start" | "complete" | "fail", options?: { value?, attempt?, duration? }, extra?: Record<string, Json>): string | null`. Sends `$progress`. Returns `null` and warns for a bad status or an empty id. An id not in `progressDefinitions` warns once and registers as observed.

### `trackPurchase(purchase)`

`trackPurchase(purchase: PurchaseInput): { ok: boolean; problems?: string[]; duplicate?: boolean; eventId?: string | null }`. Validates `amount` (at least 0), `currency` (ISO 4217, three capitals), `transactionId`, `productId`. A repeated `transactionId` returns `{ ok: true, duplicate: true }`. A client report, not a validated purchase ([events-and-roles](events-and-roles.md)).

### `getEnvironment()`

`getEnvironment(): "development" | "staging" | "production" | undefined`. The environment the key belongs to, once a server response has named it. Read-only. In any environment other than production the SDK also reports it once through `onError` (code `environment`, and to the console when `debug` is on).

### `getAnonymousId()`, `getPlayerId()`

`getAnonymousId(): string | null`, `getPlayerId(): string | null`. `null` before `init`.

### `onAccountLink(handler)`

`onAccountLink(handler: (info: AccountLinkInfo) => void): () => void`. Called when `identify` links a new player id with `{ playerId, previousPlayerId, anonymousId, anonymousIdConsented }`. Returns an unsubscribe function.

### `config.get(key, codedDefault, scopeContext?)`

`get(key, codedDefault, scopeContext?)`: the resolved value or the coded default. **Synchronous**, from the cache. `codedDefault` is required (`TypeError` otherwise). A value whose type differs from the coded default is ignored with a warning. With `scopeContext` (`{ axis: value }`) a scoped value is matched by range `[lo, hi]`, `{ in: [...] }` list or equality; unscoped values apply otherwise. Logs `$config_coverage` once per key per session and `$exposure` / `$override_exposure` once per source per session. After `danboru types`, declared keys are typed. Returns a copy: mutating it does not change the cache.

### `config.refresh()`

`refresh(): Promise<{ status: "updated" | "not_modified" | "error" | "superseded"; changed?: string[] }>`. Fetches the snapshot now (ETag aware). Never rejects. `changed` lists keys whose resolved value changed and fires `onConfigChange` handlers.

### `config.onConfigChange(keys, handler)`

`onConfigChange(keys: string | string[] | null, handler: (changes: ConfigChange[]) => void): () => void`. `keys` `null` (or `"*"`) means all keys. `ConfigChange` is `{ key, previous, current, scoped }` (unscoped values). Returns an unsubscribe function. Handler errors are caught and reported as `handler_error`.

### `config.getKnobGroup(feature)`

`getKnobGroup(feature: string): KnobGroup | null`. Needs the manifest registered (`register()`), as it reads the definitions. Returns `{ feature, label, master, enabled, knobs, keys }`: `master` is the master knob's key (or `null`), `enabled` is the master's value (`true` when the feature has no master), `knobs` maps every key of the feature to its value (read with `get()`, using the manifest `default` as the coded default; the game's shipped defaults must match), `keys` lists them (pass it to `onConfigChange`). `null` for an unknown feature.

### `config.explain(key, scopeContext?)`

`explain(key: string, scopeContext?): ExplainResult`. Which override, experiment or bundle gave the value, as the server sent it. `{ key, snapshot, fetchedAt, definition, usedCodedDefault, applied, candidates }`; each entry has `value`, `scope`, `source` (`{ kind, id }`), `bundleId`, `variantKey`, `expiresAt`, `trace` (the server's own trace, if it sends one: a proposal) and `applied`. Sends no events. It cannot show sources the server did not deliver, such as audiences you were excluded from.

### `config.definitions()`

`definitions(): ConfigDefinition[]`. The normalised definitions registered in this session.

### `config.snapshotVersion()`

`snapshotVersion(): string | null`. Version of the cached snapshot.

### `get`, `onConfigChange`, `getKnobGroup`, `explain`

Aliases of the four `config.*` functions on the client itself (`get` and `onConfigChange` are also at the top level).

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";
const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
await Danboru.register({ configs: [
  { key: "f_on", feature: "f", is_master: true, behaviour: "b", data_type: "boolean", default: false },
  { key: "f_cap", feature: "f", behaviour: "b", data_type: "number", default: 5 },
] });
mock.setSnapshot({ values: [{ key: "f_on", value: true, source: { kind: "override", id: "ovr_1" }, bundle_id: "bnd_1" }] });
await Danboru.config.refresh();
assert.equal(Danboru.get("f_on", false), true);
assert.deepEqual(Danboru.getKnobGroup("f").knobs, { f_on: true, f_cap: 5 });
const why = Danboru.explain("f_on");
assert.equal(why.usedCodedDefault, false);
assert.deepEqual(why.applied.source, { kind: "override", id: "ovr_1" });
assert.equal(why.applied.bundleId, "bnd_1");
assert.equal(Danboru.explain("f_cap").usedCodedDefault, true);
const stop = Danboru.onConfigChange(["f_on"], () => {});
stop();
```

### `getBundles()`

`getBundles(): Bundle[]`. Live bundles for this player: `{ bundleId, label, phase, window, keys }`. Ended windows are filtered out.

### `getMotd(key)`

`getMotd(key: string): MotdPayload | null`. The message payload for a surface or `null` (nothing scheduled, not an object, or its `frequency_cap` reached).

### `markMotdShown(key)`

`markMotdShown(key: string): void`. Records one impression toward the cap of the current message.

### `getLocation(key, context?)`

`getLocation(key: string, context?: LocationContext): Promise<OverlayItem[]>`. The items to show at a Location, best first, at most `max_items`; a capped item gives its slot to the next eligible one. Without context, from the snapshot; with context, one resolve call that carries it, with the last answer for that context (else the snapshot) when the call fails. `[]` before `init`.

### `markOverlayShown(key, item)`

`markOverlayShown(key: string, item: OverlayItem | string): string | null`. One impression toward the item's `frequency_cap`, and a `$overlay_impression` event. Returns the event id.

### `trackOverlayClick(key, item, action?)`

`trackOverlayClick(key: string, item: OverlayItem | string, action?: OverlayAction): string | null`. Sends `$overlay_click` with the action type (`dismiss`, `open`, `game`), the game action key or the item it opens.

### `trackOverlayDismiss(key, item)`

`trackOverlayDismiss(key: string, item: OverlayItem | string): string | null`. Sends `$overlay_dismiss`.

### `getShop(shopKey)`

`getShop(shopKey: string): Promise<Shop | null>`. The published offers of a shop your game declared (`schema: "$shop"`), by placement: `{ shop_key, shop_version, etag, placements: { <key>: { offers: [{ offer_id, layout, fields }] } } }`, in the studio's order, at most the placement's `max_offers`. `null` while nothing is published, when the shop is not in this build, before `init`, or for a key that cannot be a config key. Image fields gain `url`. Sends the player's identity like config delivery (an offer that follows a Live Ops event is in the answer only while that event reaches the player); answers are kept per player, and offline the last answer of this session for this player is returned. Where the route supports `If-None-Match`, an unchanged shop is answered 304 and the kept copy reused; with `postgrestRoutes` (a POST) each call returns the shop in full. See [Shops](placements-and-motd.md#shops-screens-with-placements-filled-with-offers).

### `markOfferShown(placementKey, offer)`

`markOfferShown(placementKey: string, offer: ShopOffer): string | null`. Call it when the offer is on screen: sends `$offer_impression` with `placement_key`, `offer_id` and the product's `sku`. Returns the event id, or `null` without a placement key or an offer.

### `trackOfferClick(placementKey, offer, sku?)`

`trackOfferClick(placementKey: string, offer: ShopOffer, sku?: string): string | null`. Sends `$offer_click`. `sku` names the product the player chose; it is needed only when the offer has several, because otherwise none is sent.

### `trackOfferDismiss(placementKey, offer)`

`trackOfferDismiss(placementKey: string, offer: ShopOffer): string | null`. Sends `$offer_dismiss`.

### `reportStoreProducts(store, found, missing?)`

`reportStoreProducts(store, found: string[], missing?: string[]): Promise<{ ok, recorded? }>`. Call it after your game loads its products from a store: the product ids the store returned, and the ones it did not. A product becomes available on a store once 3 different devices agree, and only then do shops offer it to that store's players. Your server can report with the app secret instead (`report_store_products_server`), which counts at once. With `postgrestRoutes` it calls `report_store_products`.

### `setLogin(userId)`

`setLogin(userId: string | null): void`. The signed-in player's login id (the auth user id, a UUID) when they sign in; `null` when they sign out (`reset()` clears it too). Each event carries the login it happened under, and Metaru credits an event to a login only when it arrives with that same login's token (`fetchTransport` `accessToken`). So play queued before sign-in, or before another player signed in on the same device, never counts for the wrong player.

### `achievements`

The Danboru network: achievements your game declares in its manifest (`achievements`, `avatars`, `cards`; published by `danboru publish`). The game client only reads them: **nothing in the SDK unlocks an achievement**. A `check: "rule"` achievement unlocks on Metaru when the events the SDK already sends reach its rule (an event counted, or a numeric property summed, with optional conditions). A `check: "server"` achievement is reported by your game server with a service-account API key holding `network.achievement.grant` (`network_server_unlock`), and shows as verified. Both need a signed-in player: pass `accessToken` to `fetchTransport` and call `setLogin`. These calls exist with `postgrestRoutes` only; with the default routes they answer `null`.

Types: `AchievementState` (one achievement as `list()` returns it), `PendingReward` (one reward as `rewards.pending()` returns it) and `NetworkImage` (`sha256`, `path`, `width`, `height` and `url`, the address to draw it from, built from `assetBaseUrl` or the endpoint as for resource images).

Without a signed-in player (no token from `accessToken`), `achievements.list()`, `rewards.pending()` and `moderation.status()` answer `null`.

#### `achievements.list()`
`list(): Promise<AchievementState[] | null>`. This game's achievements with the player's progress: `key`, `display_name` and `description` (both `null` for a `hidden` achievement until it unlocks), `points`, `check`, `image` (`NetworkImage`), `target`, `progress`, `unlocked_at`, `verified` (unlocked by your server) and `rarity_pct` (share of the game's players who unlocked it; `null` while the game has too few players). `null` when the call failed.

### `rewards`

Backer rewards from Shing: the studio attaches a card (required) and optionally avatars and resources your game declares to a Feature; a player earns them when their pledge is charged. Each backer gets a numbered copy of the Feature's card. Grants from the studio's Moderation page (compensation or goodwill, from resources and products your game declares) arrive in the same list. Avatar rewards and avatar grants go to the player's profile directly; resource and card rewards wait here until your game grants them.

#### `rewards.pending()`
`pending(): Promise<PendingReward[] | null>`. The resource and card rewards waiting for the signed-in player in this game: `grant_id`, `source` (`backer`, `grant` or `campaign`), `feature_id` and `feature` (backer rewards), `action_id` (grants), `campaign_id` (grants to everyone or an audience) and `note` (grants: show the note to the player), `earned_at` and `reward` (`kind`, `key`, `display_name`, `quantity`, `image`). `kind` is `resource` (grant `quantity` of that resource) or `card` (a backer's numbered copy of one of your `cards`: `quantity` is 1 and `serial` is the copy number, `null` when no numbered copy is on record; give the card in your game). `null` when the call failed.

#### `rewards.claim(grantId)`
`claim(grantId: string): Promise<{ ok, error? }>`. Call it after your game has granted the reward its own way. A second claim of the same reward is refused (`error: "already claimed"`). If the answer to a claim is lost, the next `pending()` lists the reward again, so keep the `grant_id` with what you granted and skip a reward you already granted. Each environment claims separately: a development build never uses up the live game's reward.

### `moderation`

Player moderation: the studio's decisions on the signed-in player, made on the console's Moderation page, for this game or for all of the studio's games. A suspension or ban of access (`type: "$access"`) is enforced by Metaru: signing in to the game is refused. Restriction types your game declares in its manifest (`moderation.restrictions`, published by `danboru publish`) are enforced by your game: read them here and apply them. Show each entry's `notice` (the statement of reasons Metaru composes) to the player. These calls need the signed-in player's token (`fetchTransport` `accessToken`) and exist with `postgrestRoutes` only.

Types: `ModerationStatus` (`restrictions`, `warnings`) and `ModerationEntry` (`action_id`, `kind`, `type`, `scope`, `starts_at`, `ends_at`, `type_label`, `reason_label`, `facts`, `notice` with `subject` and `body`, `appeal`).

#### `moderation.status()`
`status(): Promise<ModerationStatus | null>`. Restrictions in force and warnings not yet acknowledged in this game (and those for the whole studio). `null` when the call failed.

#### `moderation.acknowledgeWarning(actionId)`
`acknowledgeWarning(actionId: string): Promise<{ ok, error? }>`. Call it once the player has read a warning.

#### `moderation.report(playerId, reason, note?, context?)`
`report(playerId: string, reason: string, note?: string | null, context?: object | null): Promise<{ ok, report_id?, duplicate?, error? }>`. Report another player of this game. `playerId` is the reported player's id (the Account id your game uses as the player id); `reason` is a reason key (`spam`, `harassment`, `hate`, `cheating`, `impersonation`, `inappropriate_name`, `personal_info`, `illegal`, `other`, or one the studio added); `other` needs a `note`. `context` is your game's own data, such as a match id. A second open report on the same player answers `duplicate: true`. Up to 20 reports an hour per player.

#### `moderation.appeal(actionId, statement)`
`appeal(actionId: string, statement: string): Promise<{ ok, appeal_id?, error? }>`. The player's appeal of a decision, quoting its `action_id`; one per decision.

### `getPlacement(placementKey, options?)`

`getPlacement(placementKey: string, options?: { locale?: string }): Promise<any | null>`. Resolved layout for the player. `null` for 404 or before `init`; falls back to the last good copy when the network fails; ETag cached.

### `consent.purposes()`

`purposes(): Purpose[]`. `$operations` plus every registered purpose.

### `consent.get(purposeId)`

`get(purposeId: string): ConsentState`. `"granted"` for `$operations`; `"unset"` for unknown ids.

### `consent.all()`

`all(): Record<string, ConsentState>`.

### `consent.set(changes, meta?)`

`set(changes: Record<string, ConsentState>, meta?: { source?, uiHash? }): ConsentResult`. Applies states, appends consent records, purges the queue of dropped purposes, applies the storage rule, notifies `onChange`, flushes. `ConsentResult` is `{ ok, problems, refused, applied }`; `refused` holds grants blocked by GPC. Unknown purposes and states go to `problems`.

### `consent.grant(purposeIds?, meta?)`, `consent.deny(...)`, `consent.withdraw(...)`, `consent.object(...)`

Same as `set` with one state for a purpose id, a list, or `"all"` (the default). `consent.grant`, `consent.deny`, `consent.withdraw`, `consent.object` each return a `ConsentResult`.

### `consent.gpc()`

`gpc(): boolean`. Whether Global Privacy Control is on and honoured.

### `consent.needsPrompt()`

`needsPrompt(): boolean`. True while a consent-based, non-exempt purpose is still `unset`: show your banner.

### `consent.storagePersistent()`

`storagePersistent(): boolean`. True once the storage purpose allows device storage.

### `consent.onChange(handler)`

`onChange(handler: (states) => void): () => void`. Called after a change; returns an unsubscribe function.

### `stats()`

`stats(): Stats`. `{ queued, sendable, held, sent, dropped: { overflow, consent, rejected }, session, persistent, snapshot }`, for debug panels and tests.

### `version`

`readonly version: string`. Same as `SDK_VERSION`.

## Accounts module (`@danboru/web-sdk/accounts`)

Player sign-in, a separate entry point (new in 0.7.0) so games that do not sign players in do not load it. `createAccounts({ apiUrl, apiKey, appKey, storage?, client? })` returns an object with `methods()`, `signUpWithPassword(email, password, { redirectTo? })`, `signInWithPassword(email, password)`, `sendMagicLink(email, { redirectTo })`, `signInWithProvider(provider, { redirectTo })`, `signInAsGuest()`, `handleRedirect()`, `upgradeGuest(...)`, `signOut()`, `current()` (`{ loginId, accountId, handle, guest, email? }` or `null`), `accessToken()` and `onChange(callback)`. After each sign-in it links the player to your game and, when `client` is given, calls `identify(accountId)` and `setLogin(loginId)` on it. Typings ship with the module. Every method, the server switches that decide which methods appear, and the setup: [accounts](accounts.md).

## Types

All exported from `@danboru/web-sdk` (types only, erased at runtime).

| Type | What it is |
|---|---|
| `Environment` | `"development" \| "staging" \| "production"` |
| `ConsentState` | `granted denied withdrawn objected unset` |
| `LawfulBasis`, `ExemptionClass` | Purpose fields |
| `ConfigDataType` | `string number boolean json` |
| `PropertyDataType` | `string integer decimal boolean timestamp array object` |
| `ScopeKind` | `none single range list` |
| `ProgressStatus` | `start complete fail` |
| `ErrorKind` | `crash anr oom non_fatal` |
| `Json` | any JSON value |
| `Purpose`, `ConsentOptions` | Consent purposes and options |
| `Transport` | `{ kind?, request(op, params) }` |
| `InitOptions` | Options of `init` |
| `AllowedValue` | `{ value, label, effect }` |
| `RefKind`, `RuleKind`, `ReviewLevel` | Closed sets of the definition vocabulary |
| `ConfigRule`, `ConfigSchema` | Rules and the schema subset |
| `ReviewPolicy`, `MaxDuration`, `Guardrail` | Safety policy shapes |
| `ConfigDefinition` | One knob |
| `PropertyDefinition`, `EventDefinition`, `RoleMapping`, `ProgressDefinition`, `ActionKey`, `ScopeAxis` | Other manifest records |
| `Manifest` | The whole manifest |
| `RegisterResult`, `ValidationResult` | Results of `register` and `validateManifest` |
| `Bundle`, `MotdPayload`, `ConfigChange` | Delivery records |
| `OverlayItem`, `OverlayAction`, `OverlayImage`, `LocationContext` | Location items, their action and image field values, and the context passed to `getLocation` |
| `LocationDefinition`, `LayoutDefinition`, `ParamDefinition`, `ParamValue` | The `location` of a `$location` knob, the `layout` of a `$layout` knob, declared parameters and their delivered values |
| `ProductRef`, `ProductContent`, `ResourceImage` | A `product` field's delivered value: `{ sku, product_type, purchase, period, price, display_name, description, image, contents }`; each content is `{ resource, display_name, quantity, stackable, image }`, and a resource image `{ sha256, path, width, height, url }` |
| `ResourceDefinition` | One entry of the manifest's `resources`: `{ key, display_name, description?, stackable, max_quantity?, image }` ([declaring-your-game](declaring-your-game.md#4-resources)) |
| `CardDefinition` | One entry of the manifest's `cards`: `{ key, display_name, image }`; the image is a portrait PNG or WebP ([declaring-your-game](declaring-your-game.md#cards)) |
| `ShopDefinition`, `PlacementDefinition`, `ScreenDefinition`, `ScreenRects` | The `shop` of a `$shop` knob, the `placement` of a `$placement`, the `screen` of a `$screen`, and a rectangle per variant |
| `Shop`, `ShopOffer` | What `getShop` returns, and one offer in it |
| `ConfigKeys`, `KnobGroups`, `ScopeAxes` | Empty, augmented by `danboru types` |
| `UndeclaredKey`, `UndeclaredFeature` | Helper types that keep declared keys on the typed overload |
| `ScopeContext` | The scope argument of `get` |
| `KnobGroup`, `ExplainEntry`, `ExplainResult` | Results of `getKnobGroup` and `explain` |
| `TrackOptions`, `PurchaseInput`, `AccountLinkInfo` | Arguments and hooks |
| `ConsentResult`, `ConsentMeta` | Consent call results and metadata |
| `Stats` | Result of `stats()` |
| `DanboruClient` | The client |
| `HostOverrides` | Argument of `createDanboru` |
| `TrafficEntry`, `MockTransport` | Mock transport |
| `ManifestChange`, `ManifestDiff` | From `@danboru/web-sdk/tools` |
