/**
 * The launcher "From Google Photos…". `launch` answers at once, with a
 * prompt saying photos are being picked; the pick itself runs in `launched`,
 * which sends the saved paths to the session with `api.prompt`.
 */

import { join } from "node:path";
import type { Launch, LaunchChoice } from "@prifly/extension-api";
import { chooseConnection, hasPickerConnection } from "./account";
import { describe, type PickOutcome, runPick } from "./pick";
import { deps, type Runtime } from "./runtime";
import { picksDir } from "./store";
import { DEFAULT_MAX } from "./tool";

export const PICK = "pick";
export const CONNECT = "connect";

export function choicesOf(rt: Runtime): LaunchChoice[] {
  if (!hasPickerConnection(rt.api)) {
    return [
      {
        key: CONNECT,
        title: "Connect Google Photos…",
        detail: "Google asks you to allow reading only the photos you pick",
      },
    ];
  }
  return [
    {
      key: PICK,
      title: "Pick photos in your browser…",
      detail: "Google Photos opens in your browser; the session gets the files",
      input: { title: "What should the session do with them?", placeholder: "Optional" },
    },
  ];
}

export async function launchOf(rt: Runtime, key: string, input: string): Promise<Launch> {
  if (key === CONNECT) {
    const chosen = await chooseConnection(rt.api);
    return {
      prompt: "",
      message:
        chosen.kind === "text"
          ? chosen.text
          : `Google Photos is connected as ${chosen.account}: choose "Pick photos in your browser…".`,
    };
  }
  if (key !== PICK) throw new Error(`No choice ${key}`);
  const asked = input.trim() === "" ? "" : `\n\nThe reader adds: ${input.trim()}`;
  return {
    name: "Google Photos pick",
    prompt:
      "The reader is picking photos in Google Photos, in their browser, right now. " +
      "prifly will send you a message with the saved files' paths when they are done " +
      `(up to ${DEFAULT_MAX} photos). Wait for it before you start.${asked}`,
  };
}

function textOf(outcome: PickOutcome): string {
  if (outcome.kind !== "files" || outcome.files.length === 0) return describe(outcome);
  const n = outcome.files.length;
  const head = `The reader picked ${n} ${n === 1 ? "photo" : "photos"} in Google Photos. Saved as:`;
  return `${head}\n${describe(outcome)}`;
}

async function pickFor(rt: Runtime, sessionId: string): Promise<void> {
  const id = deps.newId();
  let text: string;
  try {
    const outcome = await runPick(rt, {
      session: sessionId,
      id,
      dir: join(picksDir(rt.api.folder), id),
      max: DEFAULT_MAX,
      options: { videos: false, original: false },
      signal: new AbortController().signal,
    });
    text = textOf(outcome);
  } catch (error) {
    text = `Google Photos failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  try {
    await rt.api.prompt(sessionId, text);
  } catch (error) {
    rt.api.log("prompt-failed", { message: error instanceof Error ? error.message : "unknown" });
  }
}

/** Starts the pick for the session the launch became; it goes on after this returns. */
export function startPick(rt: Runtime, sessionId: string): void {
  const task: Promise<void> = pickFor(rt, sessionId).finally(() => {
    rt.pending.delete(task);
  });
  rt.pending.add(task);
}
