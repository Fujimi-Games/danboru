import { useEffect, useState } from "react";
import Danboru, { type ConfigKeys } from "@danboru/web-sdk";

/** Read a knob and re-render when a refresh changes it. The key and the coded default are checked against the generated types. */
export function useKnob<K extends keyof ConfigKeys>(key: K, codedDefault: ConfigKeys[K]): ConfigKeys[K] {
  const [value, setValue] = useState<ConfigKeys[K]>(() => Danboru.get(key, codedDefault));
  useEffect(() => {
    setValue(Danboru.get(key, codedDefault));
    return Danboru.onConfigChange([key as string], () => setValue(Danboru.get(key, codedDefault)));
  }, [key]);   // codedDefault is a constant of the call site
  return value;
}
