/**
 * A fake of `api.helper` standing in for a browser signed in to photos.google.com: pages answer
 * with HTML, `batchexecute` with a framed answer built from the test's handler for the rpcid, and
 * picture hosts with a few bytes, the upload endpoint as `upload` says (by default an upload that
 * goes through). Every call and `pace` is recorded. Like the real Helper it
 * refuses a URL outside the manifest's `helper.sites`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ExtensionHelperApi,
  ExtensionHelperStatus,
  HelperFetchRequest,
  HelperFetchResponse,
} from "@prifly/extension-api";
import { UPLOAD_PATH } from "../upload";

export class HelperError extends Error {
  readonly kind: string;
  constructor(kind: string, message = kind) {
    super(message);
    this.kind = kind;
  }
}

export type Reply = {
  status: number;
  url?: string;
  headers?: Record<string, string>;
  body?: string;
  bodyBase64?: string;
};

export type FetchCall = {
  request: HelperFetchRequest;
  options: Record<string, unknown>;
  /** The rpcid of a batchexecute call, else "". */
  rpcid: string;
  /** The decoded payload of a batchexecute call. */
  payload: unknown;
};

export const TOKENS = { at: "AT-token:123", fsid: "-4242", bl: "boq_photosuiserver_20261010" };

export const SIGNED_IN_HTML = `<!doctype html><script>window.WIZ_global_data = {"SNlM0e":"${TOKENS.at}","FdrFJe":"${TOKENS.fsid}","cfb2h":"${TOKENS.bl}","eptZe":"/_/PhotosUi/","oPEP7c":"ada@example.com"};</script>`;

/** A `batchexecute` answer as Google frames it: prefix, length lines, `wrb.fr`, `di`, `e`. */
export function framed(rpcid: string, value: unknown): string {
  const first = JSON.stringify([
    ["wrb.fr", rpcid, JSON.stringify(value), null, null, null, "generic"],
    ["di", 42],
    ["af.httprm", 41, "-123", 7],
  ]);
  const second = JSON.stringify([["e", 4, null, null, first.length]]);
  return `)]}'\n\n${first.length}\n${first}\n${second.length}\n${second}\n`;
}

/**
 * One face group as `yQelMe` answered it live (2026-10-14), field for field: a named group's `[1]`
 * has the name at `[5]`; an unnamed one's `[1]` stops at `[4]` and its `[4][0]` is null.
 */
export function rawFaceGroup(key: string, name?: string, count = 17): unknown[] {
  const thumb = `https://photos.fife.usercontent.google.com/pw/AP1Gcz${key.slice(-8)}`;
  const info: unknown[] =
    name === undefined
      ? [thumb, null, 1791284513114, count, 89054.09375]
      : [thumb, null, 1791284511906, count, 20428750, name];
  const cover = name === undefined ? null : [`AF1QipCover${key.slice(-12)}`];
  return [
    [key, ["116164549947718563960", "16778066"]],
    info,
    1,
    1,
    [cover, null, 1262304000, null, 1, 0],
    null,
    null,
    name === undefined ? [2] : [2, 1],
    null,
    null,
    null,
    null,
    null,
    null,
    1,
  ];
}

/** A `yQelMe` answer: `[nextPageToken, [[1, groups]]]`; "" as the token on the last page. */
export function faceGroupsAnswer(groups: unknown[][], next = ""): unknown[] {
  return [next, [[1, groups]]];
}

/** A media item as the API sends it. */
export function rawItem(
  key: string,
  options: {
    taken?: number;
    uploaded?: number;
    video?: boolean;
    w?: number;
    h?: number;
    /** The picture host; live answers (2026-10-14) give `photos.fife.usercontent.google.com`. */
    host?: string;
  } = {},
): unknown[] {
  const extras: Record<string, unknown> = options.video === true ? { "76647426": [12_000] } : {};
  const host = options.host ?? "lh3.googleusercontent.com";
  return [
    key,
    [`https://${host}/pw/${key}`, options.w ?? 4032, options.h ?? 3024],
    options.taken ?? Date.UTC(2025, 6, 14, 13, 2),
    `dedup-${key}`,
    7_200_000,
    options.uploaded ?? Date.UTC(2025, 6, 14, 14, 0),
    null,
    [],
    extras,
  ];
}

export const PICTURE = Buffer.from("fake-jpeg-bytes").toString("base64");

function declaredSites(): RegExp[] {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dir, "..", "prifly-extension.json"), "utf8"),
  ) as { helper: { sites: string[] } };
  return manifest.helper.sites.map((pattern) => {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp(`^${escaped}$`);
  });
}

/** The hosts Google Photos serves pictures from. */
export const isPictureHost = (hostname: string): boolean =>
  hostname.endsWith(".googleusercontent.com") || hostname === "photos.fife.usercontent.google.com";

type Rpc = (payload: unknown) => unknown;

export const UPLOAD_SESSION = `https://photos.google.com${UPLOAD_PATH}?authuser=0&upload_id=fake-1&upload_protocol=resumable`;

/** The upload token a finalized upload of the file named `name` answers with. */
export const tokenFor = (name: string): string =>
  `TOKEN${Buffer.from(name).toString("base64url")}xxxxxxxxxxxxxxxx`;

/**
 * Google's resumable upload as photos-mcp recorded it: a start answers `active` and the session
 * address; a chunk `active`, the last one `final` and the token as the body.
 */
export function fakeUpload(request: HelperFetchRequest): Reply {
  const headers = request.headers ?? {};
  const command = headers["x-goog-upload-command"] ?? "";
  if (command === "start") {
    return {
      status: 200,
      headers: {
        "x-goog-upload-status": "active",
        "x-goog-upload-url": UPLOAD_SESSION,
        "x-goog-upload-chunk-granularity": "262144",
      },
      body: "",
    };
  }
  const last = command === "upload, finalize";
  return {
    status: 200,
    headers: { "x-goog-upload-status": last ? "final" : "active", "content-type": "text/plain" },
    body: last ? tokenFor(headers["x-goog-upload-file-name"] ?? "") : "",
  };
}

export type FakeHelper = {
  helper: ExtensionHelperApi;
  status: ExtensionHelperStatus;
  pages: Record<string, Reply>;
  /** The upload endpoint: by default `fakeUpload`, an upload that goes through. */
  upload: (request: HelperFetchRequest) => Reply;
  rpcs: Record<string, Rpc>;
  /** The next batchexecute fetches answer these, in order, before the handlers. */
  rpcReplies: Reply[];
  /** The next picture fetches answer these, in order. */
  pictureReplies: Reply[];
  failNext(kind: string): void;
  calls: FetchCall[];
  paces: { site: string; pace: { gapMs: number; jitter?: number; maxPerHour?: number } }[];
  rpcCalls(rpcid?: string): FetchCall[];
  pictureCalls(): FetchCall[];
  pageCalls(): FetchCall[];
  /** Calls to the upload endpoint: starts and chunks. */
  uploadCalls(): FetchCall[];
};

function decode(request: HelperFetchRequest): { rpcid: string; payload: unknown } {
  const url = new URL(request.url);
  if (!url.pathname.endsWith("/data/batchexecute")) return { rpcid: "", payload: undefined };
  const freq = new URLSearchParams(request.body ?? "").get("f.req") ?? "[]";
  const inner = (JSON.parse(freq) as unknown[][][])[0]?.[0] ?? [];
  return {
    rpcid: url.searchParams.get("rpcids") ?? "",
    payload: JSON.parse(String(inner[1] ?? "null")),
  };
}

export function fakeHelper(status: Partial<ExtensionHelperStatus> = {}): FakeHelper {
  const sites = declaredSites();
  let failure: string | null = null;
  const answer = (request: HelperFetchRequest, reply: Reply): HelperFetchResponse => ({
    status: reply.status,
    statusText: "",
    url: reply.url ?? request.url,
    headers: reply.headers ?? {},
    ...(reply.bodyBase64 === undefined ? { body: reply.body ?? "" } : {}),
    ...(reply.bodyBase64 === undefined ? {} : { bodyBase64: reply.bodyBase64 }),
  });
  const route = (request: HelperFetchRequest, rpcid: string, payload: unknown): Reply => {
    const url = new URL(request.url);
    if (isPictureHost(url.hostname)) {
      return (
        fake.pictureReplies.shift() ?? {
          status: 200,
          headers: { "content-type": "image/jpeg" },
          bodyBase64: PICTURE,
        }
      );
    }
    if (url.pathname === UPLOAD_PATH) return fake.upload(request);
    if (rpcid !== "") {
      const queued = fake.rpcReplies.shift();
      if (queued !== undefined) return queued;
      const handler = fake.rpcs[rpcid];
      if (handler === undefined) return { status: 200, body: framed(rpcid, null) };
      return { status: 200, body: framed(rpcid, handler(payload)) };
    }
    return fake.pages[url.pathname] ?? { status: 404, body: "Not found" };
  };
  const fake: FakeHelper = {
    status: { state: "connected", userScripts: false, browser: "Chrome 154", ...status },
    pages: { "/": { status: 200, body: SIGNED_IN_HTML } },
    upload: fakeUpload,
    rpcs: {},
    rpcReplies: [],
    pictureReplies: [],
    failNext: (kind) => {
      failure = kind;
    },
    calls: [],
    paces: [],
    rpcCalls: (rpcid) =>
      fake.calls.filter((c) => c.rpcid !== "" && (rpcid === undefined || c.rpcid === rpcid)),
    pictureCalls: () => fake.calls.filter((c) => isPictureHost(new URL(c.request.url).hostname)),
    pageCalls: () =>
      fake.calls.filter((c) => {
        const url = new URL(c.request.url);
        return (
          c.rpcid === "" && url.hostname === "photos.google.com" && url.pathname !== UPLOAD_PATH
        );
      }),
    uploadCalls: () => fake.calls.filter((c) => new URL(c.request.url).pathname === UPLOAD_PATH),
    helper: {
      status: () => fake.status,
      onStatus: () => undefined,
      fetch: async (request, options = {}) => {
        if (!sites.some((site) => site.test(request.url))) {
          throw new HelperError("undeclared", `${request.url} is not in helper.sites`);
        }
        const { rpcid, payload } = decode(request);
        fake.calls.push({ request, options: { ...options }, rpcid, payload });
        if (failure !== null) {
          const kind = failure;
          failure = null;
          throw new HelperError(kind);
        }
        return answer(request, route(request, rpcid, payload));
      },
      tab: async () => {
        throw new Error("This plugin opens no tab.");
      },
      run: async () => {
        throw new Error("This plugin runs no page code.");
      },
      screenshot: async () => {
        throw new Error("This plugin takes no screenshot.");
      },
      pace: (site, pace) => void fake.paces.push({ site, pace }),
      lookup: () => null,
    },
  };
  return fake;
}
