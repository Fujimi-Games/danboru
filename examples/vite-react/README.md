# Vite + React example

A React 18 + Vite app, shaped like a typical web game (module-level init, StrictMode, `VITE_*` variables), showing:

- a **typed knobs manifest** (`src/danboru/manifest.mjs`) turned into typed keys by `danboru types`, so `useKnob("points_per_click", 10)` is type-checked and a wrong key or default type does not compile;
- a **consent banner** with equal-prominence Accept/Reject and a preferences form (`src/ConsentBanner.tsx`), and `identify` / `reset` on sign-in and sign-out;
- a **knob-driven feature**: the bonus panel is in the build and appears only when the `bonus_on` knob is true (a feature group with a master switch, a sensitive multiplier with a duration limit).

Without `VITE_GJ_ENDPOINT` it runs against an in-memory mock with a clearly labelled "Simulated operator". The Metaru backend does not exist yet; nothing here talks to a server.

```bash
npm install
npm run dev        # generates the types, then starts Vite
npm run build      # validate the manifest, generate types, type-check, build
```

Environment (all public; the app **secret** never goes here): `VITE_GJ_API_KEY`, `VITE_GJ_ENDPOINT`.
