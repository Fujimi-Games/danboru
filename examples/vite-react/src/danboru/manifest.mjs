// What this game exposes to Metaru. Placeholder names. `npm run types` turns this file into typed keys,
// `npm run validate` checks it, and CI would publish it with `danboru publish` (see danboru/docs/publishing.md).

/** @type {import("@danboru/web-sdk").Manifest} */
const manifest = {
  configs: [
    {
      key: "points_per_click", display_name: "Points per click", behaviour: "How many points one click grants.",
      data_type: "number", default: 10, constraints: { min: 1, max: 100, step: 1, integer_only: true }, unit: "points",
    },
    {
      key: "bonus_on", display_name: "Bonus panel", feature: "bonus", feature_label: "Bonus panel", is_master: true, since_build: "1.0.0",
      behaviour: "Shows the bonus panel. Its code is already in this build; the knob only turns it on.", data_type: "boolean", default: false,
    },
    {
      key: "bonus_title", display_name: "Bonus title", feature: "bonus", since_build: "1.0.0", behaviour: "Heading of the bonus panel.",
      data_type: "string", default: "Bonus", constraints: { max_length: 30 },
    },
    {
      key: "bonus_multiplier", display_name: "Bonus multiplier", feature: "bonus", since_build: "1.0.0", behaviour: "Multiplies the points while the bonus panel is on.",
      data_type: "number", default: 2, constraints: { min: 1, max: 5, step: 0.5 },
      review: { level: "sensitive", approvers: 2, reason_required: true, why: "Changes how fast every player progresses." },
      max_duration: { value: 3, unit: "days" }, must_have_end: true,
    },
  ],
  purposes: [
    { purpose_id: "gameplay_analytics", display_name: "Gameplay analytics", lawful_basis: "consent", exemption_class: "none" },
    { purpose_id: "stability", display_name: "Crash reports", lawful_basis: "consent", exemption_class: "none" },
  ],
};

export default manifest;
