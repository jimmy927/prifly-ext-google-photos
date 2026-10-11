/**
 * The Picker API (photospicker.googleapis.com) over an injected `fetch`:
 * create a session, poll it until the reader has picked, list what they
 * picked, delete the session. Nothing here knows about prifly.
 */

import type { ExtensionNeedsSignIn } from "@prifly/extension-api";

export const PICKER_SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";
const API = "https://photospicker.googleapis.com/v1";
const DEFAULT_INTERVAL_MS = 5000;
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

/** A request that goes to Google with a connection's token. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** The clock and the waiting, injected so a test needs no real seconds. */
export type Timing = {
  now(): number;
  /** Resolves after `ms`, or at once when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
};

export const realTiming: Timing = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done);
    }),
};

/** Google ended the grant: passed on as one fixed text, never retried. */
export class NeedsSignInError extends Error {
  readonly needs: ExtensionNeedsSignIn["needsSignIn"];
  constructor(needs: ExtensionNeedsSignIn["needsSignIn"]) {
    super(`Sign-in needed for ${needs.account}`);
    this.needs = needs;
  }
}

/** The API answered with an error status. */
export class PickerHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type PickerSession = {
  id: string;
  pickerUri: string;
  pollIntervalMs: number | null;
  timeoutMs: number | null;
  expireAt: number | null;
};

export type PickedItem = {
  id: string;
  type: "PHOTO" | "VIDEO";
  createTime: string;
  baseUrl: string;
  mimeType: string;
  filename: string;
  width: number | null;
  height: number | null;
};

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number | null =>
  typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))
    ? Number(value)
    : null;

/** "5s" or "3.500s" as milliseconds; null for anything else. */
export function parseDuration(value: unknown): number | null {
  const match = /^(\d+(?:\.\d+)?)s$/.exec(text(value));
  return match?.[1] === undefined ? null : Math.round(Number(match[1]) * 1000);
}

/** The error a non-2xx answer becomes: its status and Google's own message. */
export async function failure(response: Response): Promise<PickerHttpError> {
  const body = await response.text().catch(() => "");
  let message = "";
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed) && isRecord(parsed["error"])) message = text(parsed["error"]["message"]);
  } catch {
    message = body.slice(0, 200);
  }
  return new PickerHttpError(response.status, message || response.statusText || "no message");
}

async function getJson(fetcher: Fetcher, url: string, init?: RequestInit): Promise<Json> {
  const response = await fetcher(url, init);
  if (!response.ok) throw await failure(response);
  const body: unknown = await response.json();
  if (!isRecord(body)) {
    throw new PickerHttpError(response.status, "Google sent an unexpected answer");
  }
  return body;
}

function sessionOf(body: Json): PickerSession {
  const polling = isRecord(body["pollingConfig"]) ? body["pollingConfig"] : {};
  const expires = Date.parse(text(body["expireTime"]));
  return {
    id: text(body["id"]),
    pickerUri: text(body["pickerUri"]),
    pollIntervalMs: parseDuration(polling["pollInterval"]),
    timeoutMs: parseDuration(polling["timeoutIn"]),
    expireAt: Number.isNaN(expires) ? null : expires,
  };
}

export async function createSession(
  fetcher: Fetcher,
  max: number,
  signal?: AbortSignal,
): Promise<PickerSession> {
  const body = await getJson(fetcher, `${API}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pickingConfig: { maxItemCount: String(max) } }),
    ...(signal === undefined ? {} : { signal }),
  });
  const session = sessionOf(body);
  if (session.id === "" || session.pickerUri === "") {
    throw new PickerHttpError(200, "Google sent a session without an id or a picker address");
  }
  return session;
}

export type PollEnd = "picked" | "timeout" | "cancelled";

/** When polling gives up: `timeoutIn` after the session was made, or its `expireTime`. */
export function deadlineOf(session: PickerSession, createdAt: number): number | null {
  const times = [
    session.timeoutMs === null ? null : createdAt + session.timeoutMs,
    session.expireAt,
  ].filter((time): time is number => time !== null);
  return times.length === 0 ? null : Math.min(...times);
}

/**
 * Asks the session every `pollInterval` until the reader has picked, the
 * deadline passes or `signal` aborts. A change of the interval Google sends
 * is followed.
 */
export async function poll(
  fetcher: Fetcher,
  session: PickerSession,
  deadline: number | null,
  timing: Timing,
  signal: AbortSignal,
): Promise<PollEnd> {
  let interval = session.pollIntervalMs ?? DEFAULT_INTERVAL_MS;
  while (!signal.aborted) {
    let body: Json;
    try {
      body = await getJson(fetcher, `${API}/sessions/${session.id}`, { signal });
    } catch (error) {
      if (signal.aborted) break;
      throw error;
    }
    if (body["mediaItemsSet"] === true) return "picked";
    interval = sessionOf(body).pollIntervalMs ?? interval;
    const left = deadline === null ? interval : deadline - timing.now();
    if (left <= 0) return "timeout";
    await timing.sleep(Math.min(interval, left), signal);
  }
  return "cancelled";
}

function itemOf(raw: unknown): PickedItem | null {
  if (!isRecord(raw) || !isRecord(raw["mediaFile"])) return null;
  const file = raw["mediaFile"];
  const meta = isRecord(file["mediaFileMetadata"]) ? file["mediaFileMetadata"] : {};
  if (text(file["baseUrl"]) === "") return null;
  return {
    id: text(raw["id"]),
    type: raw["type"] === "VIDEO" ? "VIDEO" : "PHOTO",
    createTime: text(raw["createTime"]),
    baseUrl: text(file["baseUrl"]),
    mimeType: text(file["mimeType"]),
    filename: text(file["filename"]),
    width: count(meta["width"]),
    height: count(meta["height"]),
  };
}

/** Everything the reader picked, page by page. */
export async function listItems(
  fetcher: Fetcher,
  sessionId: string,
  signal?: AbortSignal,
): Promise<PickedItem[]> {
  const items: PickedItem[] = [];
  let token = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ sessionId, pageSize: String(PAGE_SIZE) });
    if (token !== "") query.set("pageToken", token);
    const body = await getJson(fetcher, `${API}/mediaItems?${query}`, {
      ...(signal === undefined ? {} : { signal }),
    });
    const raw = Array.isArray(body["mediaItems"]) ? body["mediaItems"] : [];
    for (const each of raw) {
      const item = itemOf(each);
      if (item !== null) items.push(item);
    }
    token = text(body["nextPageToken"]);
    if (token === "") break;
  }
  return items;
}

/** Deletes the session. Never throws: it runs in a `finally`, after the answer is known. */
export async function removeSession(fetcher: Fetcher, id: string): Promise<string | null> {
  try {
    const response = await fetcher(`${API}/sessions/${id}`, { method: "DELETE" });
    return response.ok || response.status === 404 ? null : `status ${response.status}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
