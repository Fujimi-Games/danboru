/* Type definitions for src/capture.js, importable from "@danboru/web-sdk/capture". Development builds only. */
export interface CaptureArea { x: number; y: number; width: number; height: number }
/** an element, or a function giving a rectangle in CSS pixels of the browser window (null while it is not on screen) */
export type CaptureSource = Element | (() => CaptureArea | null);
export function tagSection(key: string, area: CaptureSource, options?: { screen?: string }): () => void;
/** `target` is the key of a placement or a Location */
export function tagMark(target: string, area: CaptureSource, options?: { screen?: string; section?: string; layer?: string }): () => void;
export function capturing(): boolean;
export function captureScreen(screenKey: string, variantKey?: string, options?: { layer?: string }): Promise<{ ok: boolean; error?: string; files?: string[]; warnings?: string[] }>;
