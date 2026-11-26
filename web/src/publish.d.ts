import type { Manifest } from "./danboru.js";
export interface PublishStep { step: "plan" | "app" | "configs" | "images" | "resources"; status: number | "dry_run"; detail: unknown }
export interface PublishResult { ok: boolean; environment: "development" | "staging" | "production" | null; steps: PublishStep[]; skipped: string[]; error?: string; problems?: string[] }
/** Publish app details, configs and resources (uploading missing images) with the app key and secret. Used by `danboru publish`. */
export function publishManifest(o: {
  manifest: Manifest; apiUrl?: string; apiKey?: string; appKey?: string; secret?: string;
  readImage(path: string): Promise<Uint8Array>; sha256(bytes: Uint8Array): Promise<string>;
  /** stop unless the key belongs to this environment */
  expectEnv?: "development" | "staging" | "production"; allowProduction?: boolean; dryRun?: boolean; fetch?: typeof fetch;
}): Promise<PublishResult>;
