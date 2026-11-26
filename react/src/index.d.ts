import type { ReactNode } from "react";
import type { ConfigKeys, DanboruClient, Environment } from "@danboru/web-sdk";

export function DanboruProvider(props: { client: DanboruClient; children?: ReactNode }): JSX.Element;
export function useDanboru(): DanboruClient;
/** Read a knob and re-render when a refresh changes it. Keys and defaults are checked against the types `danboru types` generates. */
export function useKnob<K extends keyof ConfigKeys>(key: K, codedDefault: ConfigKeys[K]): ConfigKeys[K];
export function useEnvironment(): Environment | undefined;
