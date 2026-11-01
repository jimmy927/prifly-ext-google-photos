/**
 * The only module that touches `api.helper`. It turns the three ways a Helper fetch can end (a
 * value, `{state: "unknown"}`, a rejection with a `HelperError`) into one small result, and sets
 * the pace of the three lanes once.
 *
 * Every call to photos.google.com carries `site: "photos.google.com"`, so all tools share one lane
 * and one pace; pictures, from `photos.fife.usercontent.google.com` or `*.googleusercontent.com`,
 * share the lane `googleusercontent.com` (a lane is a name, not a host). An upload's bytes, to
 * photos.google.com's upload endpoint, go on a lane of their own, so a file's chunks never use up
 * the hour's calls the rpcs share; the commit that makes the item is an rpc like any other.
 *
 * `api.helper` is a field that may be absent (a prifly that predates the Helper).
 */

import type {
  ExtensionApi,
  ExtensionHelperApi,
  ExtensionHelperStatus,
  HelperFetchRequest,
  HelperFetchResponse,
} from "@prifly/extension-api";

/** The lane of every call to photos.google.com. */
export const SITE = "photos.google.com";
/** The lane of every picture fetch. */
export const IMAGE_SITE = "googleusercontent.com";
/** The lane of an upload's bytes (`photos_upload`). */
export const UPLOAD_SITE = "photos.google.com upload";
/** At least 3 s apart (plus up to 30 %), at most 120 an hour. */
export const PACE = { gapMs: 3000, jitter: 0.3, maxPerHour: 120 };
/** Pictures are what the page itself loads by the dozen: 1 s apart, 600 an hour. */
export const IMAGE_PACE = { gapMs: 1000, jitter: 0.3, maxPerHour: 600 };
/** An upload is a start and a chunk per 16 MiB: 1 s apart, 300 an hour. */
export const UPLOAD_PACE = { gapMs: 1000, jitter: 0.3, maxPerHour: 300 };

export type FailKind =
  | "not-paired"
  | "offline"
  | "timeout"
  | "unknown"
  | "network"
  | "refused"
  | "other";
export type Outcome<T> = { ok: true; value: T } | { ok: false; kind: FailKind; message: string };

/** Why the Helper cannot be used now, or "ready". A fetch needs no user scripts. */
export type Readiness = "ready" | "no-helper" | "not-installed" | "needs-pairing" | "offline";

/** A fetch's answer: the body as text and, for pictures, as base64. */
export type Fetched = {
  status: number;
  url: string;
  body: string;
  bodyBase64: string;
  contentType: string;
  headers: Record<string, string>;
};

export type Helper = {
  readiness(): Readiness;
  /** The paired browser's name, "Chrome 154"; "" when none is connected. */
  browser(): string;
  /** One handler; a second call replaces it. */
  onStatus(handler: () => void): void;
  fetch(
    request: HelperFetchRequest,
    options: { site: string; retry: "safe" | "never"; timeoutMs?: number },
  ): Promise<Outcome<Fetched>>;
};

const KINDS: readonly string[] = ["not-paired", "offline", "timeout", "network", "refused"];

function failure(caught: unknown): { ok: false; kind: FailKind; message: string } {
  const found =
    typeof caught === "object" && caught !== null ? (caught as Record<string, unknown>) : {};
  const kind = typeof found["kind"] === "string" ? found["kind"] : "other";
  const message = caught instanceof Error ? caught.message : String(found["message"] ?? caught);
  return { ok: false, kind: KINDS.includes(kind) ? (kind as FailKind) : "other", message };
}

const LOST = { ok: false, kind: "unknown", message: "The browser's answer was lost." } as const;
const NONE = { ok: false, kind: "not-paired", message: "No prifly Helper." } as const;

function isUnknown(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { state?: unknown }).state === "unknown"
  );
}

function headerOf(headers: Record<string, string>, name: string): string {
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return found?.[1] ?? "";
}

function fetched(answer: HelperFetchResponse): Fetched {
  return {
    status: answer.status,
    url: answer.url,
    body: answer.body ?? "",
    bodyBase64: answer.bodyBase64 ?? "",
    contentType: headerOf(answer.headers, "content-type"),
    headers: answer.headers,
  };
}

class Link implements Helper {
  private readonly helper: ExtensionHelperApi | undefined;

  constructor(helper: ExtensionHelperApi | undefined) {
    this.helper = helper;
  }

  private status(): ExtensionHelperStatus | null {
    try {
      return this.helper?.status() ?? null;
    } catch {
      return null;
    }
  }

  readiness(): Readiness {
    const now = this.status();
    if (this.helper === undefined || now === null) return "no-helper";
    return now.state === "connected" ? "ready" : now.state;
  }

  browser(): string {
    const now = this.status();
    return now?.state === "connected" ? now.browser : "";
  }

  onStatus(handler: () => void): void {
    this.helper?.onStatus(handler);
  }

  async fetch(
    request: HelperFetchRequest,
    options: { site: string; retry: "safe" | "never"; timeoutMs?: number },
  ): Promise<Outcome<Fetched>> {
    if (this.helper === undefined) return NONE;
    try {
      const answer = await this.helper.fetch(request, options);
      return isUnknown(answer) || !("status" in answer)
        ? LOST
        : { ok: true, value: fetched(answer) };
    } catch (caught) {
      return failure(caught);
    }
  }
}

export function createHelper(api: ExtensionApi): Helper {
  const helper = api.helper;
  if (helper !== undefined) {
    try {
      helper.pace(SITE, PACE);
      helper.pace(IMAGE_SITE, IMAGE_PACE);
      helper.pace(UPLOAD_SITE, UPLOAD_PACE);
    } catch (caught) {
      api.log("pace_failed", {
        message: caught instanceof Error ? caught.message : String(caught),
      });
    }
  }
  return new Link(helper);
}
