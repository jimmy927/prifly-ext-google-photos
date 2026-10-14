/**
 * photos.google.com's `batchexecute` framing, both ways, with nothing sent: the request a call
 * becomes (`f.req`, `at`, the query) and the answer read back (the `)]}'` prefix, the
 * length-prefixed chunks, the `wrb.fr` entry whose payload is JSON inside a JSON string).
 * See docs/page-notes.md.
 */

import type { HelperFetchRequest } from "@prifly/extension-api";

export const ORIGIN = "https://photos.google.com";
export const DEFAULT_PATH = "/_/PhotosUi/";

/** What the page's `WIZ_global_data` gives a call. */
export type Tokens = {
  /** `SNlM0e`: the XSRF token sent as the `at` form field. */
  at: string;
  /** `FdrFJe`: the `f.sid` query value. */
  fsid: string;
  /** `cfb2h`: the build label, the `bl` query value. */
  bl: string;
  /** `eptZe`: the path prefix of `data/batchexecute`. */
  path: string;
  /** `Dbw5Ud`: sent as `rapt` when present; "" otherwise. */
  rapt: string;
  /** `oPEP7c`: the signed-in address; "" when the page did not say. */
  account: string;
};

/** `f.req`'s value: the payload is JSON inside a JSON string, as the web client sends it. */
export function freqOf(rpcid: string, payload: unknown): string {
  return JSON.stringify([[[rpcid, JSON.stringify(payload), null, "generic"]]]);
}

/** The request one rpc becomes. `sourcePath` is the page the call claims to come from. */
export function buildRequest(
  tokens: Tokens,
  rpcid: string,
  payload: unknown,
  sourcePath = "/",
): HelperFetchRequest {
  const query = new URLSearchParams({
    rpcids: rpcid,
    "source-path": sourcePath,
    "f.sid": tokens.fsid,
    bl: tokens.bl,
    pageId: "none",
    rt: "c",
  });
  if (tokens.rapt !== "") query.set("rapt", tokens.rapt);
  const body = `f.req=${encodeURIComponent(freqOf(rpcid, payload))}&at=${encodeURIComponent(tokens.at)}&`;
  return {
    url: `${ORIGIN}${tokens.path}data/batchexecute?${query.toString()}`,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body,
    origin: ORIGIN,
    referer: `${ORIGIN}/`,
  };
}

/**
 * Where the JSON array or object that opens at `start` ends (the index after its closing
 * bracket), or -1. Brackets inside double-quoted strings are skipped.
 */
export function matchEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') i = stringEnd(text, i);
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** The index of the quote that closes the string opening at `open` (the end of text if none). */
function stringEnd(text: string, open: number): number {
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') return i;
  }
  return text.length;
}

/** Drops the `)]}'` line Google puts before JSON so a page cannot run it as a script. */
export function stripPrefix(body: string): string {
  return body.startsWith(")]}'") ? body.slice(4) : body;
}

/**
 * Every JSON array in an answer, in order. The length lines are skipped rather than trusted
 * (their unit differs between Google's servers); each array's end is found by its brackets.
 * An answer without length lines (one array per line) reads the same way.
 */
export function chunksOf(body: string): unknown[] {
  const text = stripPrefix(body);
  const chunks: unknown[] = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("[", i);
    if (open === -1) break;
    const end = matchEnd(text, open);
    if (end === -1) break;
    try {
      chunks.push(JSON.parse(text.slice(open, end)));
    } catch {
      // Not JSON after all: go on after it.
    }
    i = end;
  }
  return chunks;
}

export type RpcAnswer =
  | { ok: true; value: unknown }
  | { ok: false; code: number | null; message: string };

/** The `wrb.fr` entries of an answer: `["wrb.fr", rpcid, payloadString, …]`. */
function envelopes(body: string): unknown[][] {
  const found: unknown[][] = [];
  for (const chunk of chunksOf(body)) {
    if (!Array.isArray(chunk)) continue;
    for (const entry of chunk) {
      if (Array.isArray(entry) && entry[0] === "wrb.fr") found.push(entry);
    }
  }
  return found;
}

function errorCode(entry: unknown[]): number | null {
  const status = entry[5];
  if (Array.isArray(status) && typeof status[0] === "number") return status[0];
  return null;
}

/** The answer to `rpcid`: its payload parsed, or why there is none. */
export function readAnswer(body: string, rpcid: string): RpcAnswer {
  const entry = envelopes(body).find((each) => each[1] === rpcid);
  if (entry === undefined) {
    return { ok: false, code: null, message: `Google Photos sent no answer for ${rpcid}.` };
  }
  const payload = entry[2];
  if (typeof payload !== "string") {
    const code = errorCode(entry);
    const said = code === null ? "" : ` (error ${code})`;
    return { ok: false, code, message: `Google Photos refused ${rpcid}${said}.` };
  }
  try {
    return { ok: true, value: JSON.parse(payload) };
  } catch {
    return { ok: false, code: null, message: `Google Photos' answer to ${rpcid} was not JSON.` };
  }
}
