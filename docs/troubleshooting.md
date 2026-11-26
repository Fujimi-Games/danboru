# Troubleshooting and FAQ

Pass `onError` (and `debug: true` while developing) to `init` to see the SDK's warnings. Each has a `code`.

```js
// no-doctest: wiring example for a real page
Danboru.init({ apiKey, environment: "staging", endpoint, debug: true, onError: ({ code, message }) => console.warn(code, message) });
```

## `get()` returns my coded default

| Cause | Check |
|---|---|
| Nothing is scheduled for this player | `Danboru.config.explain("key")` shows `usedCodedDefault: true` and every candidate the server sent. |
| The first fetch has not arrived | `await Danboru.init(...)` waits for it; or call `await Danboru.config.refresh()`. `get` is synchronous from the cache. |
| The value's type differs from your coded default | A warning `type_mismatch:<key>` is raised once. The coded default is used on purpose. |
| The scope context is missing or outside the range | Pass the axis value: `get("key", d, { axis_a: level })`. |
| The knob is `client_visible: false` | The client never receives it. Read it on your server. |
| The value expired | A value or bundle with `expires_at` in the past is ignored; the SDK refreshes at the earliest expiry. |
| The player is on a build without the knob | `since_build`; the server does not deliver it. |
| Targeting excludes the player | Audience rules live on the server and are not sent. Use "Resolve for player" in the tool (mock only today). |

## Events are not arriving

| Symptom | Cause |
|---|---|
| Nothing leaves, `stats().held` grows | The purpose is `unset`: call `consent.grant`/`set` after the player chooses. |
| Warning `no_purpose` | Set `consent.defaultPurpose`, a per-event purpose, or `{ purpose }` on `track`. |
| Warning `unknown_purpose:<id>` | The purpose is not registered in `consent.purposes` (or the manifest `purposes`). |
| Events dropped, `stats().dropped.consent` grows | The purpose is denied, withdrawn or objected. |
| `track()` returns `null` | Bad key (not snake_case, over 40 characters, or a `$` name that is not a system event), bad properties (not an object, cyclic), or the event is over 32,000 characters. See `onError`: `bad_event_key`, `unknown_system_event`, `bad_properties`, `event_too_large`. |
| Warning `auth_401` / `auth_403` | The API refused the key. Events are kept and retried. |
| Warning `batch_rejected` | The server rejected a batch with a 4xx other than 408/413/429; those events are dropped. |
| Nothing after a tab close | A `keepalive` flush on `pagehide` is limited to about 60 KB and carries events only; leftovers go out on the next visit when storage is allowed. |

## Registration

| Message | Meaning |
|---|---|
| `manifest_invalid` (and `register()` resolves `ok: false`) | A problem in the manifest. `result.problems` lists each with its location. Nothing was sent. Run `danboru validate`. |
| `register_rejected` | The server answered 4xx. The manifest is stored locally but not published. |
| `register_production` | You called `register()` from a production client. It produces `observed` definitions only. Publish with the CLI. |
| `result.noop` is `true` | The manifest hash equals the last one sent (or the one stored from an earlier visit). |

## CLI

| Message | Fix |
|---|---|
| `Cannot load manifest.mjs` | The module throws or has a syntax error; run it with `node` to see the stack. |
| `must export the manifest object as its default export` | Add `export default { ... }` (or `export const manifest`). |
| `--secret is not accepted` | Set `DANBORU_APP_SECRET` in the environment. |
| `Could not reach ...` (exit 3) | The backend is not built yet, or the URL is wrong. Use `--dry-run`. |
| `Not published: the manifest has N error(s)` | Run `danboru validate`. |

## FAQ

**Do I need a server to use the SDK?** To develop, no: `mockTransport`. To get real scheduled values, yes, and that server does not exist yet.

**Where do I put my secret?** Nowhere in the game. CI secret store and your shell: [publishing](publishing.md).

**Why does the SDK ask for a coded default every time?** So the game works with no network, no events and no server, and so the tool can detect drift between your code and your manifest.

**Can an operator break my game with a bad value?** They cannot save a value outside the limits you declared. They can schedule a valid value you did not anticipate: declare tight ranges, use `review`, `max_duration` and `must_have_end` for risky knobs.

**How do I test an event before it goes live?** The tool's QA audience mode delivers an approved event to test identities only (specified; the mock simulates it).

**Does `get()` cost a network call?** No. It reads the cache. A refresh happens at init, session start, after `identify`, at expiry, and every `configRefreshSeconds` if set.

**My app is not a React app.** Nothing here depends on a framework. `examples/vanilla-html` uses none.

**How big is it?** The browser runtime (`src/danboru.js` with `manifest.js` and `transports.js`, everything exported) bundles to about 24.4 KB minified and gzipped (29.8 KB gzipped unminified), measured on 2026-11-24 with `npm run size` (esbuild, one-file bundle). The budget is 30 KB minified and gzipped, the size a game downloads. `tools.js` and the CLI are not part of it. A bundler that tree-shakes unused exports ships less.
