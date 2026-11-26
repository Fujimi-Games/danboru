# Migrating from 0.1 to 0.2

0.2.0 keeps the 0.1 runtime API and wire format. Existing calls still work; the 0.1 tests pass unchanged. What changed:

## Added

| Area | New |
|---|---|
| Validation | Every Config Definition field: `feature`, `feature_label`, `is_master`, `since_build`, `until_build`, `min_app_version`, `rules`, `unit_scale`, `ref_kind` (seven kinds), schema keywords `x-ref`, `x-show-if`, `x-rules`, `x-step`, `x-unit`, `minItems`/`maxItems`/`uniqueItems`, `review`, `max_duration`, `must_have_end`, `note`, and a shape check for `guardrails`. Precise messages with the location. |
| Value checks | `checkValue` now checks json against `json_schema`, `rules` and reference lists, and returns messages with a path. |
| Runtime | `config.getKnobGroup(feature)`, `config.explain(key)`, top-level `get`, `onConfigChange`, `getKnobGroup`, `explain`. |
| CLI | `danboru validate`, `hash`, `diff`, `types`, `publish`, `init`. |
| Types | `ConfigKeys`, `KnobGroups`, `ScopeAxes` for generated typed keys; types for the safety fields, rules and schemas. |
| Package | `exports` with `./tools`, `bin`, `repository`, licence. |

## Changed behaviour

- `register()` results now carry `status: "observed"`, and the request body has `origin: "client_sdk"`. In `environment: "production"` it warns once (through `onError` / `debug`) that a client register only produces observed definitions.
- `register()` drops `note` (console-owned), `_comment` keys, and rewrites `min_app_version` to `since_build` before hashing. A manifest that used those has a different hash than under 0.1, so the first register after upgrading is sent again once.
- `ref_kind: "content"` is rejected (the platform has no registry for it); use `item` or `entitlement`.
- Unknown fields on a definition, unknown manifest sections and unknown constraint names produce **warnings** (they were silently accepted). Run `danboru validate --strict` if you want them to fail.
- A `default` that breaks a `json_schema`, a `rules` entry, a `min_items`/`max_items` limit or an `x-ref` registry (when the manifest declares that registry) is now reported. Defaults valid under 0.1 may now warn or fail.
- `scope` axes: a scoped knob whose axis is not in a declared `scopeAxes` list is a problem (it was a warning).
- Node: `engines` is `>=20` (the CLI uses the global `fetch` and `AbortSignal.timeout`).

## Not changed

The `init` options, `track`, `flush`, consent, sessions, crash capture, `trackProgress`, `trackPurchase`, `getBundles`, `getMotd`, `getPlacement`, `mockTransport` and `fetchTransport` behave as in 0.1. The wire format is still a proposal.

## Suggested steps

1. Run `danboru validate manifest.json` on your existing manifest and fix problems; read the warnings.
2. Move the manifest into a file if it only lived inside `register()` calls; publish it with the CLI (`publishing.md`) and keep `register()` for staging.
3. Generate types: `danboru types manifest.json -o danboru.d.ts`.
4. Add `danboru diff` to CI against the last published manifest.
