/**
 * `mcp__prifly__photos_pick`: the reader chooses photos in Google's own
 * picker, in their browser, and the tool returns the files it saved.
 */

import { isAbsolute, join } from "node:path";
import type { ExtensionApi, ExtensionTool, ExtensionToolContext } from "@prifly/extension-api";
import { describe, runPick } from "./pick";
import { current, deps } from "./runtime";

export const DEFAULT_MAX = 20;
const MAX_ITEMS = 2000;

type Args = {
  dir: string | null;
  max: number;
  account?: string;
  videos: boolean;
  original: boolean;
};

function flag(args: Record<string, unknown>, name: string): boolean {
  const value = args[name];
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new Error(`${name} must be true or false.`);
  return value;
}

function maxOf(value: unknown): number {
  if (value === undefined) return DEFAULT_MAX;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_ITEMS) {
    throw new Error(`max must be a whole number from 1 to ${MAX_ITEMS}.`);
  }
  return value;
}

function stringOf(args: Record<string, unknown>, name: string): string | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value === "")
    throw new Error(`${name} must be a non-empty text.`);
  return value;
}

function parseArgs(args: Record<string, unknown>): Args {
  const account = stringOf(args, "account");
  return {
    dir: stringOf(args, "dir") ?? null,
    max: maxOf(args["max"]),
    ...(account === undefined ? {} : { account }),
    videos: flag(args, "videos"),
    original: flag(args, "original"),
  };
}

export const NO_FOLDER =
  "There is no folder to save the photos in: this prifly does not tell the tool the session's scratchpad, so pass `dir`, an absolute folder.";

/** The session's scratchpad, where this prifly has it and can find the folder; else null. */
function scratchpadOf(api: ExtensionApi, ctx: ExtensionToolContext): string | null {
  if (api.features?.includes("tool-scratchpad") !== true) return null;
  try {
    return ctx.scratchpad;
  } catch {
    return null;
  }
}

export function photosPickTool(): ExtensionTool {
  return {
    name: "photos_pick",
    description:
      "Lets the reader pick photos in Google Photos' own picker, in their browser, and saves them as files. " +
      "Waits until they have picked (up to about half an hour) and returns one line per saved file: " +
      "path, size, day taken, type. Photos come as JPEG scaled to fit 2048 px unless `original`; " +
      "videos are only listed unless `videos`. Returns 'No photos were picked.' if they close the picker.",
    inputSchema: {
      type: "object",
      properties: {
        dir: {
          type: "string",
          description:
            "Absolute folder to save into; left out, the session's scratchpad folder. A subfolder is made in it.",
        },
        max: {
          type: "integer",
          minimum: 1,
          maximum: MAX_ITEMS,
          description: `Most photos the reader may pick (default ${DEFAULT_MAX}).`,
        },
        account: {
          type: "string",
          description: "Which Google account (its address); default the first.",
        },
        videos: {
          type: "boolean",
          description: "Download videos too (they are only listed otherwise).",
        },
        original: {
          type: "boolean",
          description: "Download full-size originals, not 2048 px JPEGs.",
        },
      },
      additionalProperties: false,
    },
    async call(args, ctx) {
      const parsed = parseArgs(args);
      const base = parsed.dir ?? scratchpadOf(current().api, ctx);
      if (base === null) throw new Error(NO_FOLDER);
      if (!isAbsolute(base)) throw new Error(`dir must be an absolute folder, not "${base}".`);
      const id = deps.newId();
      const outcome = await runPick(current(), {
        session: ctx.session,
        id,
        dir: join(base, `google-photos-${id}`),
        max: parsed.max,
        options: { videos: parsed.videos, original: parsed.original },
        ...(parsed.account === undefined ? {} : { account: parsed.account }),
        signal: ctx.signal,
      });
      return describe(outcome);
    },
  };
}
