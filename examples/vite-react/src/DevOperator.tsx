import Danboru from "@danboru/web-sdk";
import { mock, usingMock } from "./danboru";

/** Plays the web tool when no endpoint is configured. Mock data; it does not exist in a real deployment. */
export function DevOperator() {
  if (!usingMock || !mock) return null;
  const m = mock;
  const set = async (key: string, value: unknown) => { m.setValue(key, value as never); await Danboru.config.refresh(); };
  const clear = async () => { ["points_per_click", "bonus_on", "bonus_title", "bonus_multiplier"].forEach((k) => m.removeValue(k)); await Danboru.config.refresh(); };
  return (
    <section aria-label="Simulated operator" className="operator">
      <h2>Simulated operator (mock)</h2>
      <p>The Metaru backend is not built; these buttons play the web tool.</p>
      <button onClick={() => set("points_per_click", 20)}>Points per click = 20</button>{" "}
      <button onClick={async () => { await set("bonus_on", true); await set("bonus_title", "Weekend bonus"); }}>Turn on bonus panel</button>{" "}
      <button onClick={clear}>End all events</button>
    </section>
  );
}
