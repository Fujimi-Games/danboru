import { useState } from "react";
import Danboru from "@danboru/web-sdk";
import { useKnob } from "./danboru/useKnob";
import { ConsentBanner, Preferences } from "./ConsentBanner";
import { DevOperator } from "./DevOperator";

export default function App() {
  const [score, setScore] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  const [prefs, setPrefs] = useState(false);
  const points = useKnob("points_per_click", 10);        // checked against the generated types: a wrong key or default type does not compile
  const bonusOn = useKnob("bonus_on", false);
  const title = useKnob("bonus_title", "Bonus");
  const multiplier = useKnob("bonus_multiplier", 2);

  const click = (gain: number) => { setScore((s) => s + gain); Danboru.track("clicked", { gain }); };
  return (
    <main>
      <h1>Vite + React example</h1>
      <ConsentBanner />
      <p>Score: <strong>{score}</strong></p>
      <button onClick={() => click(points)}>Click +{points}</button>
      {bonusOn && (
        <section aria-label={title}>
          <h2>{title}</h2>
          <button onClick={() => click(points * multiplier)}>Bonus +{points * multiplier}</button>
        </section>
      )}
      <p>
        {signedIn
          ? <button onClick={() => { Danboru.reset(); setSignedIn(false); }}>Sign out</button>
          : <button onClick={() => { Danboru.identify("player_123"); setSignedIn(true); }}>Sign in (demo id)</button>}{" "}
        <button onClick={() => setPrefs(!prefs)}>Privacy choices</button>
      </p>
      {prefs && <Preferences onDone={() => setPrefs(false)} />}
      <DevOperator />
    </main>
  );
}
