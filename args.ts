/** Reading a tool's arguments, and where its files go. */

import { isAbsolute, join } from "node:path";
import type { ExtensionApi, ExtensionToolContext } from "@prifly/extension-api";

type Args = Record<string, unknown>;

export function text(args: Args, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${key} must be a non-empty text.`);
  }
  return value.trim();
}

export function requiredText(args: Args, key: string): string {
  const value = text(args, key);
  if (value === undefined) throw new Error(`${key} is required.`);
  return value;
}

export function whole(args: Args, key: string, min: number, max: number, fallback: number): number {
  const value = args[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function flag(args: Args, key: string, fallback: boolean): boolean {
  const value = args[key];
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error(`${key} must be true or false.`);
  return value;
}

/** A "YYYY-MM-DD" day as ms at its start (UTC), or at its end with `end`. */
export function day(args: Args, key: string, end: boolean): number | null {
  const value = text(args, key);
  if (value === undefined) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ms = match === null ? Number.NaN : Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`${key} must be a day as YYYY-MM-DD, not "${value}".`);
  return end ? ms + 24 * 60 * 60_000 - 1 : ms;
}

export const NO_FOLDER =
  "There is no folder to save into: this prifly does not tell the tool the session's scratchpad, so pass `dir`, an absolute folder.";

/** The session's scratchpad, where this prifly has it and can find the folder; else null. */
export function scratchpadOf(api: ExtensionApi, ctx: ExtensionToolContext): string | null {
  if (api.features?.includes("tool-scratchpad") !== true) return null;
  try {
    return ctx.scratchpad;
  } catch {
    return null;
  }
}

/** `dir` as given, else `google-photos/` in the scratchpad; throws when there is neither. */
export function saveFolder(
  api: ExtensionApi,
  ctx: ExtensionToolContext,
  dir: string | undefined,
): string {
  if (dir !== undefined) {
    if (!isAbsolute(dir)) throw new Error(`dir must be an absolute folder, not "${dir}".`);
    return dir;
  }
  const scratch = scratchpadOf(api, ctx);
  if (scratch === null) throw new Error(NO_FOLDER);
  return join(scratch, "google-photos");
}

/** Where thumbnails go: the scratchpad's `google-photos/thumbs/`, else the plugin's folder. */
export function thumbFolder(api: ExtensionApi, ctx: ExtensionToolContext): string {
  const scratch = scratchpadOf(api, ctx);
  return join(scratch ?? api.folder, scratch === null ? "thumbs" : "google-photos/thumbs");
}
