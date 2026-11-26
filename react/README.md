# @danboru/react

React hooks over [`@danboru/web-sdk`](../web). The hooks hold no game vocabulary: knob keys and their types come from your own manifest (`danboru types`).

```bash
npm install @danboru/react @danboru/web-sdk react
```

Initialise the SDK once, at module level, before React mounts:

```ts
// src/danboru/index.ts
import Danboru from "@danboru/web-sdk";
Danboru.init({ apiKey: import.meta.env.VITE_DANBORU_APP_KEY, endpoint: import.meta.env.VITE_DANBORU_ENDPOINT });
```

Then, in a component:

```tsx
import { useKnob, useEnvironment } from "@danboru/react";
const value = useKnob("your_knob_key", 3);   // coded default until the platform answers
const env = useEnvironment();                // "development" | "staging" | "production" | undefined
```

- `useKnob(key, codedDefault)`: current value, re-renders when a refresh changes it.
- `useEnvironment()`: the environment the app key belongs to. One app key per environment: pass the development key in development builds, the production key in release builds.
- `DanboruProvider` / `useDanboru`: use a specific client instead of the default (tests, several apps on a page).

Licence: Apache-2.0.
