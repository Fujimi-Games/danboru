/* @danboru/react: hooks over the Danboru web SDK. No game vocabulary: keys come from the game's own manifest and
 * the types `danboru types` generates. Initialise the SDK once at module level, before React mounts (React StrictMode
 * runs effects twice, and init() must run once). */
import { createContext, createElement, useContext, useEffect, useState } from "react";
import Danboru from "@danboru/web-sdk";

const ClientContext = createContext(null);

/** Optional: give a subtree its own client (tests, several apps on one page). Without it, hooks use the default client. */
export function DanboruProvider({ client, children }) {
  return createElement(ClientContext.Provider, { value: client }, children);
}

/** The client in use: the provider's, else the SDK's default export. */
export function useDanboru() {
  return useContext(ClientContext) || Danboru;
}

/** Read a knob and re-render when a refresh changes it. `codedDefault` is the value used until the platform answers. */
export function useKnob(key, codedDefault) {
  const client = useDanboru();
  const [value, setValue] = useState(() => client.get(key, codedDefault));
  useEffect(() => {
    setValue(client.get(key, codedDefault));
    return client.onConfigChange([key], () => setValue(client.get(key, codedDefault)));
  }, [client, key]);   /* codedDefault is a constant of the call site */
  return value;
}

/** The environment the app key belongs to (development, staging or production), or undefined until the server has said. */
export function useEnvironment() {
  const client = useDanboru();
  const [env, setEnv] = useState(() => client.getEnvironment());
  useEffect(() => {
    let live = true, ticks = 0;
    setEnv(client.getEnvironment());
    const t = setInterval(() => { const e = client.getEnvironment(); if (live) setEnv(e); if (e || ++ticks >= 240) clearInterval(t); }, 250);   /* stops after a minute if the server never names it */
    return () => { live = false; clearInterval(t); };
  }, [client]);
  return env;
}
