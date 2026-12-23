# CLI reference: `danboru`

The developer tool. It runs on your machine or in CI, never in a game build. Node 20 or later, no dependencies. Installed with the package as the `danboru` binary; from a checkout, run `node danboru/web/bin/danboru.mjs`.

```bash
danboru --help
danboru --version
```

A **manifest** is a `.json` file, or an `.mjs` / `.js` ES module whose default export (or a named export `manifest`) is the manifest object. A default export may be a function (sync or async) returning it. Keys that start with `_` (for example `_comment`) are ignored.

Exit codes: `0` ok, `1` problems found or the request was rejected, `2` usage error (bad arguments, missing file), `3` endpoint unreachable.

## validate

```bash
danboru validate manifest.mjs
danboru validate manifest.json --strict
danboru validate manifest.json --json
```

Checks every definition: types, constraints, allowed values, schema keywords, rules, references, features, builds, scope, safety policy. Prints `error:` lines (they block publishing, exit 1) and `warning:` lines. `--strict` makes warnings fail too, so under `--strict` every declared event needs a `display_name`, and a rule achievement's event must be in `events` when you declare events. `--check-online` also checks the store page's tags and platform keys against the server's lists (needs `--endpoint` and `--api-key`, or `DANBORU_API_URL` and `DANBORU_API_KEY`). `--json` prints `{ file, ok, problems, warnings }`.

```
error:   configs[0] (points): default is above the maximum 100
warning: configs[2] (layout): behaviour is missing (what this key changes in the game)
manifest.mjs: INVALID (1 error, 1 warning)
```

## hash

```bash
danboru hash manifest.mjs
danboru hash manifest.mjs --canonical
```

Prints the idempotency hash `register()` uses (`sha256:` plus 64 hex digits of the canonical JSON of the normalised manifest). `--canonical` prints the canonical JSON itself. Capture files are not read: only their names count. Key order, spacing and `_comment` fields do not change it.

## diff

```bash
danboru diff published/manifest.json manifest.mjs
danboru diff published/manifest.json manifest.mjs --fail-on-breaking
danboru diff old.json new.json --json
```

Lists **BREAKING** and **NON-BREAKING** changes: a knob removed, a type changed, a range narrowed, allowed values removed, a rule added, a build window shrunk, a knob hidden from the client are breaking. Safety-policy changes are listed as non-breaking with a `[safety policy]` tag so a reviewer notices them. Capture files are not read: when only the contents of a `$screen`'s captures changed, nothing is listed. The full table is in [declaring-knobs](declaring-knobs.md). Exit code is 0 unless `--fail-on-breaking` is given and a breaking change exists.

## types

```bash
danboru types manifest.mjs -o danboru.d.ts
danboru types manifest.mjs --module ./vendor/danboru.js
```

Writes a TypeScript declaration file that augments the SDK module, so `get("points", 10)` is checked and autocompletes. Refuses an invalid manifest. Without `-o` it prints to stdout. `--module` is the module specifier to augment (default `@danboru/web-sdk`; use a relative path if you copied the source into your project). Include the file in your `tsconfig`.

```ts
// danboru.d.ts (generated)
declare module "@danboru/web-sdk" {
  interface ConfigKeys {
    points: number;                         // from data_type and constraints
    layout: "layout_a" | "layout_b";        // from allowed_values
    featured: string[];                     // from ref_kind on a json list
  }
  interface KnobGroups { feature_x: { feature_x_on: boolean; feature_x_cap: number } }
  interface ScopeAxes { axis_a: number }
}
```

A declared key must then be read with its declared type; keys not in the manifest still use the untyped overloads. Each generated entry carries the knob's `behaviour`, default, range and `since_build` as a doc comment.

## capture

```bash
danboru capture http://localhost:3000 --screen screen_shop --variant portrait=390x844 --variant wide=1280x720
danboru capture http://localhost:3000/shop --screen screen_shop --variant portrait=390x844 --scale 2 --auto
```

Opens a development build of the game in the Chrome, Edge or Chromium installed on your computer (a fresh profile each time), takes a picture of one screen in each variant and measures its tagged sections and placements. Writes `<screen>.<variant>.png` and `.json` for each; name the `.json` files in the manifest's `screen.captures`. How to tag: [Capture the screens](placements-and-motd.md#capture-the-screens).

| Option | Meaning |
|---|---|
| `--screen <key>` | The `$screen` to capture. |
| `--variant <key>=<width>x<height>` | A shape of the screen, in CSS pixels. 1 to 6. |
| `--out <folder>` | Where the files go (default `metaru/screens`). |
| `--auto` | No window and no questions: captures as soon as a tagged part is on the page, for CI. `--timeout <seconds>` (default 30) is how long to wait for it. A dialog the page opens is closed. |
| `--scale <n>` | Pixels per CSS pixel (1 to 4, default 1). |
| `--browser <path>` | Another browser to use. |

Without `--auto` it waits for you: open the screen, press Enter to capture every variant, type a layer key to add the marks of the popup that is open, `q` to finish. The page can also ask for a capture itself: `captureScreen(screen, variant?, { layer? })` from `@danboru/web-sdk/capture`. Use a test account: the picture must show no player data.

## publish

```bash
export DANBORU_APP_KEY=app_xxxxxxxx DANBORU_API_URL=https://metaru.fujimi.games DANBORU_API_KEY=public-api-key
danboru publish manifest.mjs --dry-run
danboru publish manifest.mjs --env staging
danboru publish manifest.mjs --app-key app_xxxxxxxx --endpoint https://metaru.fujimi.games --api-key public-api-key
```

| Option | Meaning |
|---|---|
| `--app-key <key>` | The public app key; or `DANBORU_APP_KEY`. |
| `--endpoint <url>` | The API address of the Metaru server; or `DANBORU_API_URL`. |
| `--api-key <key>` | The server's public API key, the same one the game uses; or `DANBORU_API_KEY`. |
| `--env <name>` | `development`, `staging` or `production`: stop unless the app key belongs to it. The key decides the environment. |
| `--dry-run` | Check the manifest and read the resource images; send nothing. |
| `--json` | Machine-readable output. |

The secret comes **only** from the `DANBORU_APP_SECRET` environment variable. `--secret` is refused. The older `GJ_*` names still work as aliases ([publishing](publishing.md#settings-names)). It publishes app details and profile (with the store page, production key only), knobs (with Locations, Layouts and shops), resources, achievements, avatars and cards with their images, and moderation restrictions, one step after another, and stops at the first refusal; other sections are listed as skipped. An unreachable endpoint exits with code 3. Details and CI example: [publishing](publishing.md); what to declare: [declaring-your-game](declaring-your-game.md).

## init

```bash
danboru init
danboru init my-game --json
danboru init --force
```

Writes `manifest.mjs` (commented examples: a number, a feature master switch, a labelled picker, a risky knob with review and a duration limit) into the directory, or `manifest.json` with `--json` (comments are `_comment` fields, which the tools ignore). Refuses to overwrite without `--force`. The generated file passes `validate` with no warnings; replace the placeholders with your own.

## Using the tools from code

```js
// doctest
import { diffManifests, generateTypes, normalizeManifest, canonicalJson } from "@danboru/web-sdk/tools";
import { hashManifest } from "@danboru/web-sdk";

const oldM = { configs: [{ key: "points", behaviour: "b", data_type: "number", default: 10, constraints: { min: 1, max: 100 } }] };
const newM = { configs: [{ key: "points", behaviour: "b", data_type: "number", default: 10, constraints: { min: 1, max: 50 } }] };

const d = diffManifests(oldM, newM);
assert.equal(d.breaking.length, 1);
assert.match(d.breaking[0].message, /maximum lowered from 100 to 50/);

assert.match(generateTypes(newM), /points: number;/);
assert.equal(canonicalJson(normalizeManifest(newM)).startsWith('{"configs":[{'), true);
assert.match(await hashManifest(newM), /^sha256:[0-9a-f]{64}$/);
```
