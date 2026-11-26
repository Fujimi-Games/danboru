import Danboru, { mockTransport, validateManifest } from "../../web/src/danboru.js";
import manifest from "./manifest.js";

const $ = (id) => document.getElementById(id);
const check = validateManifest(manifest);
if (!check.ok) { $("log").textContent = "Manifest problems:\n" + check.problems.join("\n"); throw new Error("invalid manifest"); }

// A mock stands in for the Metaru server (it does not exist yet). In production you would pass `endpoint` instead.
const mock = mockTransport({ target: null });
Danboru.init({
  apiKey: "app_demo", environment: "staging", transport: mock, appVersion: "1.0.0",
  consent: { purposes: [{ purpose_id: "analytics", display_name: "Product analytics", lawful_basis: "consent", exemption_class: "none" }], defaultPurpose: "analytics", storagePurpose: "analytics" },
});
await Danboru.register(manifest);

let score = 0;
function render() {
  $("score").textContent = String(score);
  $("click").textContent = "Click: +" + Danboru.get("points", 10);
  const group = Danboru.getKnobGroup("bonus");
  $("bonus").hidden = !group.enabled;
  $("bonus").textContent = "Bonus: +" + group.knobs.bonus_points;
  document.body.dataset.theme = Danboru.get("theme", "light");
}
$("click").onclick = () => { score += Danboru.get("points", 10); Danboru.track("clicked", { score }); render(); };
$("bonus").onclick = () => { score += Danboru.getKnobGroup("bonus").knobs.bonus_points; Danboru.track("bonus_clicked", { score }); render(); };
Danboru.onConfigChange(null, () => render());

// Consent banner: equal prominence for accept and reject.
function renderBanner() { $("banner").hidden = !Danboru.consent.needsPrompt(); }
$("accept").onclick = () => Danboru.consent.grant("all", { source: "banner" });
$("reject").onclick = () => Danboru.consent.deny("all", { source: "banner" });
Danboru.consent.onChange(renderBanner);
renderBanner();

// The simulated operator: the controls are generated from the manifest's own limits, not typed here.
const panel = $("operator");
async function schedule(key, value) {
  mock.setValue(key, value); await Danboru.config.refresh();
  const why = Danboru.explain(key);
  $("log").textContent = "operator set " + key + " = " + JSON.stringify(value) + "\nexplain: " + JSON.stringify(why.applied && why.applied.source) + "\nevents the mock server holds: " + mock.received().length;
}
manifest.configs.forEach((def) => {
  const row = document.createElement("div"); row.className = "row";
  const label = document.createElement("label"); label.textContent = def.display_name + " (" + def.behaviour + ")"; row.append(label);
  let input;
  if (def.allowed_values) {
    input = document.createElement("select");
    def.allowed_values.forEach((a) => { const o = document.createElement("option"); o.value = a.value; o.textContent = a.label + ": " + a.effect; input.append(o); });
    input.onchange = () => schedule(def.key, input.value);
  } else if (def.data_type === "boolean") {
    input = document.createElement("input"); input.type = "checkbox";
    input.onchange = () => schedule(def.key, input.checked);
  } else {
    const c = def.constraints;
    input = document.createElement("input"); input.type = "range"; input.min = c.min; input.max = c.max; input.step = c.step; input.value = def.default;
    input.onchange = () => schedule(def.key, Number(input.value));
  }
  input.id = "op_" + def.key; label.htmlFor = input.id; row.append(input); panel.append(row);
});
$("reset").onclick = async () => { manifest.configs.forEach((d) => mock.removeValue(d.key)); await Danboru.config.refresh(); $("log").textContent = "all events ended: back to the coded defaults"; };

render();
