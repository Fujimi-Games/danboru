/* Type definitions for the Danboru developer tools (src/tools.js): used by the CLI, importable from "@danboru/web-sdk/tools". */
import type { ConfigDefinition, Manifest } from "./danboru";

export interface ManifestChange {
  kind: "added" | "removed" | "changed";
  /** manifest section: configs, events, properties, roleMappings, progressDefinitions, actionKeys, scopeAxes, purposes, items, entitlements, placements, products, app, profile */
  section: string;
  key: string;
  /** the definition field that changed, for configs */
  field?: string;
  message: string;
  /** true for a change to the game's own review, max_duration or must_have_end policy */
  safety?: boolean;
}
export interface ManifestDiff { breaking: ManifestChange[]; nonBreaking: ManifestChange[]; summary: { breaking: number; nonBreaking: number } }

/** Compare two manifests. Breaking: a knob removed, a type changed, a range narrowed, allowed values removed, a rule added, a build window shrunk. */
export function diffManifests(oldManifest: Manifest, newManifest: Manifest): ManifestDiff;
/** A .d.ts that augments the SDK module with ConfigKeys, KnobGroups and ScopeAxes for the manifest. */
export function generateTypes(manifest: Manifest, options?: { module?: string; source?: string }): string;
/** The TypeScript type of the value get() returns for one definition. */
export function tsTypeOf(definition: ConfigDefinition): string;
export function normalizeManifest(manifest: Manifest): Manifest;
export function canonicalJson(value: unknown): string;
export const SCAFFOLD_MJS: string;
export const SCAFFOLD_JSON: Record<string, unknown>;
