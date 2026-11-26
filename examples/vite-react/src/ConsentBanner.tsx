import { useEffect, useState } from "react";
import Danboru from "@danboru/web-sdk";

/** Equal-prominence accept and reject, nothing pre-ticked, and a preferences panel that stays reachable. Have your counsel review the wording and layout. */
export function ConsentBanner() {
  const [needs, setNeeds] = useState(() => Danboru.consent.needsPrompt());
  const [choosing, setChoosing] = useState(false);
  useEffect(() => Danboru.consent.onChange(() => setNeeds(Danboru.consent.needsPrompt())), []);
  if (!needs) return null;
  return (
    <div role="region" aria-label="Privacy choices" className="banner">
      <p>We would like to measure how the game is used and to receive crash reports. Nothing is sent or stored until you choose.</p>
      {choosing ? <Preferences onDone={() => setChoosing(false)} /> : (
        <div className="actions">
          <button onClick={() => Danboru.consent.grant("all", { source: "banner" })}>Accept all</button>
          <button onClick={() => Danboru.consent.deny("all", { source: "banner" })}>Reject all</button>
          <button onClick={() => setChoosing(true)}>Choose</button>
        </div>
      )}
    </div>
  );
}

/** One switch per registered purpose, labelled with the game's own display_name. Also reachable later from a settings screen. */
export function Preferences({ onDone }: { onDone: () => void }) {
  const purposes = Danboru.consent.purposes().filter((p) => p.lawful_basis === "consent" && p.exemption_class === "none");
  const [state, setState] = useState<Record<string, boolean>>(() => Object.fromEntries(purposes.map((p) => [p.purpose_id, Danboru.consent.get(p.purpose_id) === "granted"])));
  return (
    <form onSubmit={(e) => { e.preventDefault(); Danboru.consent.set(Object.fromEntries(purposes.map((p) => [p.purpose_id, state[p.purpose_id] ? "granted" : "denied"])), { source: "preferences" }); onDone(); }}>
      {purposes.map((p) => (
        <label key={p.purpose_id} style={{ display: "block" }}>
          <input type="checkbox" checked={!!state[p.purpose_id]} onChange={(e) => setState({ ...state, [p.purpose_id]: e.target.checked })} /> {p.display_name}
        </label>
      ))}
      <button type="submit">Save choices</button>
    </form>
  );
}
