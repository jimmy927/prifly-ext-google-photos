/**
 * One pick, start to finish: account, Picker session, the reader's browser,
 * the chip, polling, download. The session is deleted and the chip cleared
 * however it ends.
 */

import { chooseConnection, connectionFetcher, NO_CONNECTIONS, signInAgainText } from "./account";
import { type DownloadOptions, downloadAll, lineOf, type SavedFile, skippedLine } from "./download";
import { hasOpenUrl } from "./host-next";
import {
  createSession,
  deadlineOf,
  type Fetcher,
  listItems,
  NeedsSignInError,
  PickerHttpError,
  type PickerSession,
  poll,
  removeSession,
} from "./picker";
import { deps, type Runtime } from "./runtime";
import { chipOf } from "./waiting";

export type PickRequest = {
  /** The calling session's full id: its banner gets the chip. */
  session: string;
  /** Names this pick: its chip's key and its folder. */
  id: string;
  /** Where the files go. */
  dir: string;
  max: number;
  options: DownloadOptions;
  account?: string;
  signal: AbortSignal;
};

export type PickOutcome =
  | { kind: "files"; files: SavedFile[]; skipped: string[] }
  | { kind: "none"; byChip: boolean }
  | { kind: "text"; text: string };

export const NOTHING = "No photos were picked.";
export const CLICK_CHIP =
  "This prifly cannot open your browser itself: click the chip on the banner to open the picker.";

/** The words for an outcome, one line per file. */
export function describe(outcome: PickOutcome): string {
  if (outcome.kind === "text") return outcome.text;
  if (outcome.kind === "none") return outcome.byChip ? `${NOTHING} ${CLICK_CHIP}` : NOTHING;
  const lines = [...outcome.files.map(lineOf), ...outcome.skipped];
  return lines.length === 0 ? NOTHING : lines.join("\n");
}

/** What goes to the reader for an error; anything unexpected is thrown on. */
function explain(error: unknown): PickOutcome {
  if (error instanceof NeedsSignInError) {
    return { kind: "text", text: signInAgainText(error.needs.account) };
  }
  if (error instanceof PickerHttpError) {
    return { kind: "text", text: `Google Photos answered ${error.status}: ${error.message}` };
  }
  throw error;
}

function minutesText(ms: number): string {
  return `${Math.max(1, Math.round(ms / 60_000))} min`;
}

/** Opens the picker in the reader's browser; true when it did, false when the chip is the way in. */
async function openPicker(rt: Runtime, url: string): Promise<boolean> {
  if (!hasOpenUrl(rt.api)) return false;
  try {
    await rt.api.openUrl(url);
    return true;
  } catch (error) {
    rt.api.log("open-url-failed", { message: error instanceof Error ? error.message : "unknown" });
    return false;
  }
}

async function waitForReader(
  rt: Runtime,
  req: PickRequest,
  session: PickerSession,
  account: string,
  fetcher: Fetcher,
  cancel: () => void,
): Promise<{ picked: boolean; byChip: boolean }> {
  const url = `${session.pickerUri}/autoclose`;
  const createdAt = deps.timing.now();
  const deadline = deadlineOf(session, createdAt);
  const opened = await openPicker(rt, url);
  const details = [
    `Account: ${account}`,
    `Up to ${req.max} item${req.max === 1 ? "" : "s"}`,
    deadline === null ? "No time limit" : `Gives up in ${minutesText(deadline - createdAt)}`,
  ];
  if (!opened) details.unshift("Click this chip to open the picker in your browser.");
  rt.running.set(req.id, { url, cancel });
  rt.waiting.add(req.session, chipOf(req.id, url, details));
  const end = await poll(fetcher, session, deadline, deps.timing, req.signal);
  return { picked: end === "picked", byChip: !opened };
}

/** Runs one pick. Errors Google or prifly explains come back as `text`; others are thrown. */
export async function runPick(rt: Runtime, req: PickRequest): Promise<PickOutcome> {
  const connections = rt.api.connections;
  if (connections === undefined) return { kind: "text", text: NO_CONNECTIONS };
  const chosen = await chooseConnection(rt.api, req.account);
  if (chosen.kind === "text") return chosen;
  const own = new AbortController();
  const signal = AbortSignal.any([req.signal, own.signal]);
  const bound = { ...req, signal };
  const fetcher = connectionFetcher(connections, chosen.id);
  let session: PickerSession | null = null;
  try {
    session = await createSession(fetcher, req.max, signal);
    const waited = await waitForReader(rt, bound, session, chosen.account, fetcher, () =>
      own.abort(),
    );
    if (!waited.picked) return { kind: "none", byChip: waited.byChip };
    const items = await listItems(fetcher, session.id, signal);
    const saved = await downloadAll(fetcher, items, req.dir, req.options, signal);
    return { kind: "files", files: saved.files, skipped: saved.skipped.map(skippedLine) };
  } catch (error) {
    if (signal.aborted) return { kind: "none", byChip: false };
    return explain(error);
  } finally {
    rt.waiting.remove(req.session, req.id);
    rt.running.delete(req.id);
    if (session !== null) {
      const problem = await removeSession(fetcher, session.id);
      if (problem !== null) rt.api.log("session-not-deleted", { id: session.id, problem });
    }
  }
}
