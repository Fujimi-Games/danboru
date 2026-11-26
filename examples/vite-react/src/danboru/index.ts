// Initialise the SDK once, at module level, before React mounts. React StrictMode runs effects twice in development,
// and init() must run once. Importing this file for its side effect is enough.
import Danboru, { mockTransport } from "@danboru/web-sdk";
import manifest from "./manifest.mjs";

const endpoint = import.meta.env.VITE_GJ_ENDPOINT as string | undefined;
const apiKey = (import.meta.env.VITE_GJ_API_KEY as string | undefined) ?? "app_demo";   // the public app key, never the app secret

// Without an endpoint the example runs against an in-memory mock. The Metaru backend does not exist yet.
export const mock = endpoint ? null : mockTransport({ target: null });
export const usingMock = mock !== null;

Danboru.init({
  apiKey,
  environment: import.meta.env.PROD ? "production" : "staging",
  ...(endpoint ? { endpoint } : { transport: mock! }),
  appVersion: "1.0.0",
  consent: {
    purposes: manifest.purposes,
    defaultPurpose: "gameplay_analytics",
    storagePurpose: "gameplay_analytics",
    eventPurposes: { $crash: "stability" },
  },
  onError: ({ code, message }) => { if (import.meta.env.DEV) console.warn("[Danboru]", code, message); },
});

// In production, publish the manifest with the CLI instead (it needs the app secret, which never ships in a build).
if (!import.meta.env.PROD || usingMock) void Danboru.register(manifest);

export default Danboru;
