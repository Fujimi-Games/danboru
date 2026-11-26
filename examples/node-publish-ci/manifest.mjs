// The game's manifest. Placeholder names. CI validates it on every pull request and publishes it when it changes on main.
export default {
  scopeAxes: [{ key: "level", display_name: "Level", ordered: true, min: 1, max: 200 }],
  items: [{ key: "item_a", display_name: "Item A" }, { key: "item_b", display_name: "Item B" }],
  configs: [
    {
      key: "xp_multiplier", display_name: "XP multiplier", behaviour: "Multiplies the XP every action grants.", data_type: "number", default: 100,
      unit: "percent", constraints: { min: 50, max: 300, step: 10, integer_only: true },
      max_duration: { value: 3, unit: "days" }, must_have_end: true,
    },
    {
      key: "enemy_strength", display_name: "Enemy strength", behaviour: "Multiplier on enemy strength.", data_type: "number", default: 1,
      constraints: { min: 0.5, max: 2, step: 0.05 }, scope: { kind: "range", axis: "level" },
    },
    {
      key: "shelf_items", display_name: "Shelf items", behaviour: "Items the shelf highlights.", data_type: "json", ref_kind: "item", default: ["item_a"],
      constraints: { min_items: 1, max_items: 4 },
    },
  ],
};
