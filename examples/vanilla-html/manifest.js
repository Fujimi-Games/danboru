// The game's manifest: what is configurable. Placeholder names; replace with your own.
export default {
  configs: [
    { key: "points", display_name: "Points per click", behaviour: "How many points one click grants.",
      data_type: "number", default: 10, constraints: { min: 1, max: 100, step: 1, integer_only: true }, unit: "points" },
    { key: "bonus_on", display_name: "Bonus round", feature: "bonus", feature_label: "Bonus round", is_master: true,
      behaviour: "Shows the bonus button. The code is already in this page; the knob only turns it on.", data_type: "boolean", default: false },
    { key: "bonus_points", display_name: "Bonus points", feature: "bonus", behaviour: "Points the bonus button grants.",
      data_type: "number", default: 50, constraints: { min: 10, max: 500, step: 10, integer_only: true } },
    { key: "theme", display_name: "Theme", behaviour: "Which colour theme the page uses.", data_type: "string", default: "light",
      allowed_values: [{ value: "light", label: "Light", effect: "Light background." }, { value: "dark", label: "Dark", effect: "Dark background." }] },
  ],
};
