/* Two games for the screens, placements and offers tests, with vocabularies that share no word, and the mistakes both the SDK and the server
 * must refuse. test/manifest.test.js runs the mistakes through validateManifest; test/backend.test.js sends the same ones to the server. */
const clone = (x) => JSON.parse(JSON.stringify(x));
const def = (key, schema, extra) => ({ key, display_name: "Name of " + key, behaviour: "b", data_type: "json", schema, ...extra });

export const GAMES = [
  { shop: "shop_main", screens: ["scr_front", "scr_more"], wide: "hero_spot", solo: "corner_one", loc: "pop_loc", big: "lay_banner", small: "lay_tile", f: { text: "headline", product: "item", pick: "frame" }, opts: ["fr_wood", "fr_gold"],
    variants: ["phone", "tablet"], section: "top_part", layer: "over", res: "res_t", skus: ["pack_one", "pack_two"], price: { amount_minor: 499, currency: "USD" } },
  { shop: "stall.central", screens: ["view_a", "view_b"], wide: "zeta.wall", solo: "xylo", loc: "wander_1", big: "poster", small: "crate", f: { text: "words", product: "goods", pick: "edge" }, opts: ["one", "two"],
    variants: ["upright", "flat"], section: "q1", layer: "top", res: "grain", skus: ["g.1", "g.2"], price: { amount_minor: 1200, currency: "JPY" } },
];

/** pics: { portrait: <36 x 80>, wide: <128 x 72>, option } as file paths */
export function configsOf(V, pics) {
  const both = (a, b) => ({ [V.variants[0]]: a, [V.variants[1]]: b });
  const variants = [{ key: V.variants[0], display_name: "V1", width: 36, height: 80, picture: pics.portrait }, { key: V.variants[1], width: 128, height: 72, picture: pics.wide }];
  return [
    def(V.big, "$layout", { layout: { params: [{ key: V.f.text, type: "text", required: true, max_length: 20 }, { key: V.f.product, type: "product" }] } }),
    def(V.small, "$layout", { layout: { params: [{ key: V.f.product, type: "product", required: true }, { key: V.f.pick, type: "choice", options: [{ value: V.opts[0], image: pics.option }, { value: V.opts[1] }] }] } }),
    def(V.wide, "$placement", { placement: { shop: V.shop, layouts: [V.big, V.small], max_offers: 2, display: "rotate" } }),
    def(V.solo, "$placement", { placement: { shop: V.shop, layouts: [V.big], max_offers: 1, display: "single" } }),
    def(V.loc, "$location", { default: [], location: { max_items: 1, layouts: [V.big] } }),
    def(V.screens[0], "$screen", { screen: { variants, sections: [{ key: V.section, display_name: "Sec", rects: both([0, 0, 36, 40], [0, 0, 128, 40]) }],
      marks: [{ target: V.wide, section: V.section, rects: both([1, 1, 34, 20], [1, 1, 100.5, 30]) }, { target: V.loc, layer: { key: V.layer, display_name: "Over" }, rects: { [V.variants[0]]: [5, 5, 10, 10] } }] } }),
    def(V.screens[1], "$screen", { screen: { variants: [variants[0]], marks: [{ target: V.solo, rects: { [V.variants[0]]: [0, 0, 36, 80] } }] } }),
    def(V.shop, "$shop", { shop: { screens: V.screens } }),
  ];
}

/** [name, key of the definition, the change that makes it wrong] */
export function mistakesOf(V) {
  const S = V.screens[0], v = V.variants;
  return [
    ["a rectangle outside the picture", S, (c) => { c.screen.marks[0].rects[v[0]] = [10, 0, 34, 20]; }],
    ["a rectangle with no height", S, (c) => { c.screen.marks[0].rects[v[0]] = [0, 0, 10, 0]; }],
    ["a rectangle that starts before the picture", S, (c) => { c.screen.marks[0].rects[v[0]] = [-1, 0, 10, 5]; }],
    ["a rectangle of three numbers", S, (c) => { c.screen.marks[0].rects[v[0]] = [0, 0, 10]; }],
    ["a rectangle of text", S, (c) => { c.screen.marks[0].rects[v[0]] = ["0", 0, 10, 10]; }],
    ["a rectangle for a variant it does not have", S, (c) => { c.screen.marks[0].rects.elsewhere = [0, 0, 5, 5]; }],
    ["a mark with no rectangle", S, (c) => { c.screen.marks[0].rects = {}; }],
    ["a mark for something not declared", S, (c) => { c.screen.marks[0].target = "nowhere"; }],
    ["a mark for a layout", S, (c) => { c.screen.marks[0].target = V.big; }],
    ["one target marked twice", S, (c) => { c.screen.marks[1].target = V.wide; }],
    ["a mark in a section it does not have", S, (c) => { c.screen.marks[0].section = "absent"; }],
    ["two names for one layer", S, (c) => { c.screen.marks[0].layer = { key: V.layer, display_name: "Else" }; }],
    ["a layer without a key", S, (c) => { c.screen.marks[0].layer = { display_name: "Else" }; }],
    ["a fractional size", S, (c) => { c.screen.variants[0].width = 36.5; }],
    ["no variants", S, (c) => { c.screen = { variants: [] }; }],
    ["a variant twice", S, (c) => { c.screen.variants[1].key = v[0]; }],
    ["seven variants", S, (c) => { c.screen.variants = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...c.screen.variants[0], key: "v" + n })); }],
    ["a section twice", S, (c) => { c.screen.sections.push(clone(c.screen.sections[0])); }],
    ["a blank section name", S, (c) => { c.screen.sections[0].display_name = " "; }],
    ["an unknown screen field", S, (c) => { c.screen.grid = 12; }],
    ["a screen with a default value", S, (c) => { c.default = {}; }],
    ["a screen of data_type string", S, (c) => { c.data_type = "string"; }],
    ["a placement of a shop not declared", V.wide, (c) => { c.placement.shop = "nope"; }],
    ["a placement with no layouts", V.wide, (c) => { c.placement.layouts = []; }],
    ["a placement that lists a layout twice", V.wide, (c) => { c.placement.layouts = [V.big, V.big]; }],
    ["a placement allowing something that is not a layout", V.wide, (c) => { c.placement.layouts = [V.loc]; }],
    ["a placement for 21 offers", V.wide, (c) => { c.placement.max_offers = 21; }],
    ["a placement for one and a half offers", V.wide, (c) => { c.placement.max_offers = 1.5; }],
    ["a single placement for two offers", V.solo, (c) => { c.placement.max_offers = 2; }],
    ["an unknown display", V.wide, (c) => { c.placement.display = "spin"; }],
    ["a placement without display", V.wide, (c) => { delete c.placement.display; }],
    ["an unknown placement field", V.wide, (c) => { c.placement.size = 1; }],
    ["a placement with a default value", V.wide, (c) => { c.default = 1; }],
    ["a shop of the old format", V.shop, (c) => { c.shop = { blocks: [V.big], max_pages: 2 }; }],
    ["a shop with no screens", V.shop, (c) => { c.shop = { screens: [] }; }],
    ["a shop with no declaration", V.shop, (c) => { delete c.shop; }],
    ["a shop with null", V.shop, (c) => { c.shop = null; }],
    ["a shop naming a screen not declared", V.shop, (c) => { c.shop.screens = [...V.screens, "gone"]; }],
    ["a shop that lists a screen twice", V.shop, (c) => { c.shop.screens = [...V.screens, V.screens[0]]; }],
    ["a shop that leaves out a screen marking its placement", V.shop, (c) => { c.shop.screens = [V.screens[0]]; }],
    ["an unknown option field", V.small, (c) => { c.layout.params[1].options[0].icon = "a.png"; }],
  ];
}
export function broken(configs, key, change) { const all = clone(configs), c = all.find((x) => x.key === key); change(c); return all; }
