/**
 * What prifly is adding to the extension api and is not in
 * `@prifly/extension-api` v0.1.0 yet: `api.openUrl` and `ctx.scratchpad`.
 * Both are optional here, and a type guard says whether this prifly has them.
 * Delete this file when the package has them.
 */

import type { ExtensionApi, ExtensionToolContext } from "@prifly/extension-api";

/** Opens an http(s) URL in the reader's browser. */
export type OpenUrl = (url: string) => void | Promise<void>;

export type NextApi = ExtensionApi & { openUrl?: OpenUrl };
export type NextToolContext = ExtensionToolContext & { scratchpad?: string | null };

export type ApiWithOpenUrl = ExtensionApi & { openUrl: OpenUrl };
export type ContextWithScratchpad = ExtensionToolContext & { scratchpad: string };

export function hasOpenUrl(api: ExtensionApi): api is ApiWithOpenUrl {
  const next: NextApi = api;
  return typeof next.openUrl === "function";
}

export function hasScratchpad(ctx: ExtensionToolContext): ctx is ContextWithScratchpad {
  const next: NextToolContext = ctx;
  return typeof next.scratchpad === "string" && next.scratchpad !== "";
}
