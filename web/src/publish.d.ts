import type { Manifest } from "./danboru.js";
export interface PublishStep { step: "plan" | "listing_media" | "app" | "pictures" | "configs" | "images" | "resources" | "achievements" | "moderation" | "discord"; status: number | "dry_run" | "skipped"; detail: unknown }
export interface PublishResult { ok: boolean; environment: "development" | "staging" | "production" | null; steps: PublishStep[]; skipped: string[]; warnings: string[]; error?: string; problems?: string[] }
/** Publish app details (with the store page), configs, resources, achievements, avatars, cards and moderation restrictions (uploading missing files)
 * with the app key and secret. Everything is checked and every file read before anything is written. Used by `danboru publish` and the MCP server. */
export function publishManifest(o: {
  manifest: Manifest; apiUrl?: string; apiKey?: string; appKey?: string; secret?: string;
  /** reads a file the manifest names, by its path relative to the manifest: images, and the capture files of a $screen */
  readImage(path: string): Promise<Uint8Array>; sha256(bytes: Uint8Array): Promise<string>;
  /** stop unless the key belongs to this environment */
  expectEnv?: "development" | "staging" | "production"; allowProduction?: boolean; dryRun?: boolean;
  /** check the store page's tags and platform keys against the server's lists (default true; needs apiUrl and apiKey) */
  checkOnline?: boolean; fetch?: typeof fetch;
}): Promise<PublishResult>;
