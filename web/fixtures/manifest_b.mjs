// Fixture B: a second placeholder vocabulary (different keys, features and types) so no check passes for one game only.
export default {
  configs: [
    { key: "k_speed", behaviour: "Speed of the placeholder mechanic.", data_type: "number", default: 5, constraints: { min: 1, max: 9 } },
    { key: "k_banner_on", feature: "banner", is_master: true, behaviour: "Shows the placeholder banner.", data_type: "boolean", default: true },
    { key: "k_title", feature: "banner", behaviour: "Banner title.", data_type: "string", default: "t", constraints: { max_length: 20 } },
    { key: "k_days", behaviour: "Rows of a placeholder calendar.", data_type: "json", default: [{ day: 1, amount: 5 }],
      json_schema: { type: "array", maxItems: 31, "x-rules": [{ rule: "unique", field: "day" }], items: { type: "object", required: ["day", "amount"], properties: { day: { type: "integer", minimum: 1, maximum: 31 }, amount: { type: "integer", minimum: 1, maximum: 1000 } } } } },
  ],
  events: [{ key: "k_event", display_name: "K event" }],
  resources: [
    { key: "k_res_one", display_name: "K resource one", stackable: true, image: "images/resource_c.png" },
    { key: "k_res_two", display_name: "K resource two", stackable: false, image: "images/resource_d.png" },
  ],
};
