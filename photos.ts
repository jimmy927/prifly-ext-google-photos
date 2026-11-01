/**
 * Talking to photos.google.com for the tools: the page's tokens (read once and kept until a call
 * says they are stale), one paced request at a time through the Helper, and what each kind of
 * answer means. A signed-out browser, a redirect to accounts.google.com or a 401 becomes
 * `PhotosError("sign-in")`, whose message tells the session to ask the reader to sign in.
 */

import type { ExtensionApi, HelperFetchRequest } from "@prifly/extension-api";
import { buildRequest, ORIGIN, readAnswer, type Tokens } from "./batchexecute";
import {
  type Fetched,
  type Helper,
  IMAGE_SITE,
  type Outcome,
  type Readiness,
  SITE,
  UPLOAD_SITE,
} from "./helper";
import { type Clock, PacedOut, type Pacer } from "./pacer";
import { isSignInPage, readTokens } from "./page";
import type { Album, FaceGroup, Item } from "./parse";
import { isReadOnly } from "./rpc";
import type { State } from "./state";
import { connectedText, NO_HELPER_TEXT, type StatusLine, signedOutText } from "./status";

export type ErrorKind = "sign-in" | "helper" | "paced" | "refused" | "failed";

/** An error the tools hand the session as their answer, not as a failure of the tool. */
export class PhotosError extends Error {
  readonly kind: ErrorKind;
  constructor(kind: ErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export function signInMessage(browser: string): string {
  const where = browser === "" ? "their browser" : `their browser (${browser})`;
  return `Google Photos is not signed in in ${where}. Ask the reader to sign in to Google Photos at https://photos.google.com in that browser, then try again. Nothing was read.`;
}

export function helperMessage(readiness: Readiness): string {
  return `Google Photos is read through the reader's own browser with the prifly Helper, which is not connected (${readiness}). Ask the reader to install the prifly Helper in Chrome or Edge and pair it in Settings → Browser Helper, then try again.`;
}

function timeOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

/** A final URL on Google's sign-in host. */
const ON_ACCOUNTS = /^https:\/\/accounts\.google\.com\//;

/** How many items `known` keeps for `photos_download`, newest seen last. */
const KNOWN_MAX = 5000;

export type PhotosDeps = {
  api: ExtensionApi;
  helper: Helper;
  clock: Clock;
  pacer: Pacer;
  /** The pace of an upload's bytes, apart from the rpcs' (`helper.ts`, `UPLOAD_SITE`). */
  uploadPacer: Pacer;
  state: State;
  status: StatusLine;
};

export class Photos {
  readonly deps: PhotosDeps;
  private tokens: Tokens | null = null;
  /** Items the tools have listed, by media key: where `photos_download` finds a base URL. */
  private readonly known = new Map<string, Item>();
  /** Albums `photos_albums` listed, by key: a shared one's auth key is needed to read it. */
  readonly albums = new Map<string, Album>();
  /** Face groups `photos_people` (or a person-key search) read, by key: how a key finds its name. */
  readonly people = new Map<string, FaceGroup>();

  constructor(deps: PhotosDeps) {
    this.deps = deps;
  }

  get state(): State {
    return this.deps.state;
  }

  /** Remembers listed items so `photos_download` needs no lookup for them. */
  remember(items: Item[]): void {
    for (const item of items) {
      this.known.delete(item.key);
      this.known.set(item.key, item);
    }
    for (const key of this.known.keys()) {
      if (this.known.size <= KNOWN_MAX) break;
      this.known.delete(key);
    }
  }

  knownItem(key: string): Item | undefined {
    return this.known.get(key);
  }

  /**
   * Says on the status line how the Helper stands, without asking Google anything: whether the
   * browser is signed in is only known after a tool has read the page.
   */
  helperChanged(): void {
    const helper = this.deps.helper;
    this.deps.status.set(
      helper.readiness() === "ready"
        ? connectedText(helper.browser(), this.tokens?.account ?? "")
        : NO_HELPER_TEXT,
    );
  }

  private ready(): void {
    const readiness = this.deps.helper.readiness();
    if (readiness === "ready") return;
    this.deps.status.set(NO_HELPER_TEXT);
    throw new PhotosError("helper", helperMessage(readiness));
  }

  private signedOut(): never {
    this.tokens = null;
    const browser = this.deps.helper.browser();
    this.deps.status.set(signedOutText(browser));
    throw new PhotosError("sign-in", signInMessage(browser));
  }

  /** One paced request to photos.google.com. */
  private async send(
    request: HelperFetchRequest,
    retry: "safe" | "never",
  ): Promise<Outcome<Fetched>> {
    this.ready();
    await this.turn(this.deps.pacer, "Google Photos calls");
    return await this.deps.helper.fetch(request, { site: SITE, retry });
  }

  /** Waits for a lane's turn; a used-up hour is a `PhotosError("paced")` saying when to try. */
  private async turn(pacer: Pacer, what: string): Promise<void> {
    try {
      await pacer.take();
    } catch (caught) {
      if (caught instanceof PacedOut) {
        throw new PhotosError(
          "paced",
          `${what} are paced to ${caught.perHour} an hour and this hour's are used up; the next is allowed at ${timeOf(caught.retryAt)} UTC. Tell the reader rather than waiting.`,
        );
      }
      throw caught;
    }
  }

  /**
   * One request to the upload endpoint, on the upload lane, with a long timeout for the bytes. A
   * redirect to accounts.google.com or a 401 is a signed-out browser; any other answer is the
   * caller's to read.
   */
  async upload(request: HelperFetchRequest, retry: "safe" | "never"): Promise<Fetched> {
    this.ready();
    await this.turn(this.deps.uploadPacer, "Uploads to Google Photos");
    const sent = await this.deps.helper.fetch(request, {
      site: UPLOAD_SITE,
      retry,
      timeoutMs: 300_000,
    });
    if (!sent.ok) this.failed(sent);
    const reply = sent.value;
    if (ON_ACCOUNTS.test(reply.url) || reply.status === 401) this.signedOut();
    return reply;
  }

  private failed(outcome: { kind: string; message: string }): never {
    if (outcome.kind === "refused") this.signedOut();
    if (outcome.kind === "not-paired" || outcome.kind === "offline") {
      this.deps.status.set(NO_HELPER_TEXT);
      throw new PhotosError("helper", helperMessage(this.deps.helper.readiness()));
    }
    throw new PhotosError(
      "failed",
      `The browser could not reach Google Photos: ${outcome.message}`,
    );
  }

  /**
   * The home page's HTML, fetched without following redirects: a redirect (to accounts.google.com,
   * or the signed-out marketing page) is a signed-out browser.
   */
  private async home(): Promise<string> {
    return await this.fetchPage("/", () => this.signedOut());
  }

  /**
   * Another page's HTML, once the home page has shown the browser is signed in. A redirect there
   * says the page's path is wrong, not that the browser is signed out.
   */
  async page(path: string): Promise<string> {
    await this.ensureTokens();
    return await this.fetchPage(path, () => {
      throw new PhotosError(
        "failed",
        `Google Photos redirected ${path} elsewhere: the plugin's guess at that page's address is wrong (docs/page-notes.md).`,
      );
    });
  }

  private async fetchPage(path: string, redirected: () => never): Promise<string> {
    const sent = await this.send(
      { url: `${ORIGIN}${path}`, method: "GET", redirect: "manual" },
      "safe",
    );
    if (!sent.ok) this.failed(sent);
    const reply = sent.value;
    if (reply.status === 0 || (reply.status >= 300 && reply.status < 400)) redirected();
    if (reply.status === 401 || reply.status === 403) this.signedOut();
    if (isSignInPage(reply.url, reply.body)) this.signedOut();
    if (reply.status >= 400) {
      throw new PhotosError("failed", `Google Photos answered ${reply.status} to ${path}.`);
    }
    return reply.body;
  }

  /** The page's tokens, read once and kept until a call finds them stale. */
  async ensureTokens(): Promise<Tokens> {
    if (this.tokens !== null) return this.tokens;
    const tokens = readTokens(await this.home());
    if (tokens === null) this.signedOut();
    this.tokens = tokens;
    this.deps.status.set(connectedText(this.deps.helper.browser(), tokens.account));
    return tokens;
  }

  /**
   * One rpc's answer. For a read-only rpcid, a 400 or 401 reads the tokens again and tries once
   * more; a call that may write is sent once only. A 401 that stands, or a redirect to
   * accounts.google.com, is a signed-out browser.
   */
  async rpc(rpcid: string, payload: unknown, sourcePath = "/"): Promise<unknown> {
    const retry = isReadOnly(rpcid) ? "safe" : "never";
    for (let attempt = 0; ; attempt++) {
      const tokens = await this.ensureTokens();
      const sent = await this.send(buildRequest(tokens, rpcid, payload, sourcePath), retry);
      if (!sent.ok) this.failed(sent);
      const reply = sent.value;
      const stale = reply.status === 401 || reply.status === 400;
      // A call that may write is never sent a second time, even after a refusal.
      if (stale && attempt === 0 && retry === "safe" && !ON_ACCOUNTS.test(reply.url)) {
        // The tokens may have gone stale: read the page again (which says when it is signed out).
        this.tokens = null;
        continue;
      }
      return this.answerOf(reply, rpcid);
    }
  }

  private answerOf(reply: Fetched, rpcid: string): unknown {
    if (ON_ACCOUNTS.test(reply.url)) this.signedOut();
    if (reply.status === 401 || reply.status === 403) this.signedOut();
    if (reply.status === 429) {
      throw new PhotosError(
        "failed",
        "Google Photos asked to slow down (429). Stop and tell the reader; do not retry now.",
      );
    }
    if (reply.status >= 400) {
      throw new PhotosError("failed", `Google Photos answered ${reply.status} to ${rpcid}.`);
    }
    const answer = readAnswer(reply.body, rpcid);
    if (!answer.ok) throw new PhotosError("refused", answer.message);
    return answer.value;
  }

  /** A picture's bytes (base64) and type, on the picture lane. */
  async image(url: string): Promise<{ base64: string; contentType: string; filename: string }> {
    this.ready();
    const sent = await this.deps.helper.fetch(
      { url, method: "GET", redirect: "follow" },
      { site: IMAGE_SITE, retry: "safe", timeoutMs: 120_000 },
    );
    if (!sent.ok && sent.kind === "refused") {
      // On this lane a refusal means the picture or its redirect left `helper.sites` (another
      // googleusercontent host, say), not that the browser is signed out.
      throw new PhotosError(
        "failed",
        `The browser refused to fetch the picture from ${new URL(url).hostname} or where it redirected (not a site this plugin declares): ${sent.message}`,
      );
    }
    if (!sent.ok) this.failed(sent);
    const reply = sent.value;
    if (ON_ACCOUNTS.test(reply.url) || reply.status === 401) {
      this.signedOut();
    }
    if (reply.status >= 400 || reply.bodyBase64 === "") {
      throw new PhotosError(
        "failed",
        `The picture could not be read (${reply.status}${reply.bodyBase64 === "" ? ", no bytes" : ""}).`,
      );
    }
    return {
      base64: reply.bodyBase64,
      contentType: reply.contentType,
      filename: filenameOf(reply.headers),
    };
  }
}

/** The file name a `content-disposition` header gives, or "". */
export function filenameOf(headers: Record<string, string>): string {
  const value =
    Object.entries(headers).find(([key]) => key.toLowerCase() === "content-disposition")?.[1] ?? "";
  return /filename="?([^";]+)"?/.exec(value)?.[1] ?? "";
}
