/* Type-level tests. generated.d.ts is produced by `danboru types ../fixtures/manifest_a.json -o generated.d.ts` (npm run check:types). */
import Danboru, { createDanboru, mockTransport, validateManifest, checkValue, validateGuardrails, hashManifest, type Manifest, type ConfigDefinition } from "@danboru/web-sdk";
import { diffManifests, generateTypes } from "@danboru/web-sdk/tools";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const assertType = <T extends true>(): T | undefined => undefined;

const gj = createDanboru();

/* typed keys from the generated map */
const points = gj.config.get("points", 10);
assertType<Equal<typeof points, number>>();
const layout = gj.get("layout", "layout_a");
assertType<Equal<typeof layout, "layout_a" | "layout_b">>();
const on = gj.get("feature_x_on", false);
assertType<Equal<typeof on, boolean>>();
const featured = gj.get("featured", ["item_a"]);
assertType<Equal<typeof featured, string[]>>();
const table = gj.get("table", { mode: "plain", entries: [{ ref: "item_a", weight: 100 }], low: 1, high: 2 });
const w: number = table.entries[0].weight;
void w;
const lvl = gj.get("difficulty", 1, { axis_a: 12 });
assertType<Equal<typeof lvl, number>>();

/* @ts-expect-error a number knob rejects a string coded default */
gj.get("points", "ten");
/* @ts-expect-error an allowed-values knob rejects a value outside the list */
gj.get("layout", "layout_z");
/* @ts-expect-error scope axes are typed once generated */
gj.get("difficulty", 1, { nope: 1 });
/* @ts-expect-error a boolean knob rejects a number */
gj.get("feature_x_on", 1);

/* typed feature group */
const group = gj.getKnobGroup("feature_x");
if (group) { const cap: number = group.knobs.feature_x_cap; const master: boolean = group.knobs.feature_x_on; void cap; void master; group.enabled satisfies boolean; }
/* @ts-expect-error unknown feature name falls to the untyped overload, but a typed group has no such knob */
gj.getKnobGroup("feature_x")?.knobs.nope;

/* the untyped path still works for keys that are not in the manifest */
const other = gj.config.get("some_other_key", 3);
assertType<Equal<typeof other, number>>();

/* explain, init, manifest types */
const e = gj.config.explain("points");
const used: boolean = e.usedCodedDefault;
void used;
void Danboru.init({ apiKey: "k", environment: "staging", transport: mockTransport() });
const def: ConfigDefinition = {
  key: "k", behaviour: "b", data_type: "number", default: 1, since_build: "1.0.0", feature: "f", is_master: false,
  unit_scale: { factor: 1, unit: "m" }, ref_kind: "item", rules: [{ rule: "compare", left: "a", right: "b" }],
  review: { level: "sensitive", approvers: 2, reason_required: true, why: "w" }, max_duration: { value: 3, unit: "days" }, must_have_end: true,
  json_schema: { type: "object", properties: { a: { type: "string", "x-ref": "item", "x-show-if": { field: "b", equals: true } } } },
};
const m: Manifest = { configs: [def] };
const r = validateManifest(m); const ok: boolean = r.ok; void ok;
void checkValue(def, 1); void validateGuardrails([]); void hashManifest(m);
void diffManifests(m, m).breaking[0]?.message; void generateTypes(m);
/* @ts-expect-error review level is a closed set */
const bad: ConfigDefinition = { key: "k", behaviour: "b", data_type: "number", review: { level: "high" } };
void bad;
/* a plain string variable is allowed (the key is not known at compile time) */
declare const dynamicKey: string;
const dyn: number = gj.config.get(dynamicKey, 1);
void dyn;

/* shops, placements and screens: declared, and read back */
const spots: ConfigDefinition[] = [
  { key: "sh", behaviour: "b", data_type: "json", schema: "$shop", shop: { screens: ["sc"] } },
  { key: "sp", behaviour: "b", data_type: "json", schema: "$placement", placement: { shop: "sh", layouts: ["l"], max_offers: 2, display: "rotate" } },
  { key: "sc", behaviour: "b", data_type: "json", schema: "$screen", screen: { captures: ["a.json"], names: { variants: { v: "V" } } } },
  { key: "sd", behaviour: "b", data_type: "json", schema: "$screen", screen: { variants: [{ key: "v", width: 1, height: 1, picture: "a.png" }], marks: [{ target: "sp", rects: { v: [0, 0, 1, 1] } }] } },
];
void spots;
/* @ts-expect-error the old shop declaration is gone */
const oldShop: ConfigDefinition = { key: "k", behaviour: "b", data_type: "json", schema: "$shop", shop: { blocks: ["l"] } };
void oldShop;
void gj.getShop("sh").then((shop) => {
  const offer = shop?.placements["sp"]?.offers[0];
  if (!offer) return;
  const id: string | null = gj.trackOfferClick("sp", offer, "sku_a");
  gj.markOfferShown("sp", offer); gj.trackOfferDismiss("sp", offer); void id;
  /* @ts-expect-error an offer, not its id */
  gj.markOfferShown("sp", offer.offer_id);
});
