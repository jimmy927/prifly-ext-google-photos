/**
 * What the plugin reads from a photos.google.com page's HTML, by text, never by running it: the
 * tokens in `WIZ_global_data`, the server-rendered data in `AF_initDataCallback` blocks, and
 * `AF_dataServiceRequests`, which names the rpcid and payload behind each block. Unverified: see
 * docs/page-notes.md.
 */

import { DEFAULT_PATH, matchEnd, type Tokens } from "./batchexecute";

/** One `"KEY":"value"` of `WIZ_global_data`, with JSON escapes undone; "" when absent. */
function wizValue(html: string, key: string): string {
  const match = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`).exec(html);
  if (match?.[1] === undefined) return "";
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1];
  }
}

/** The tokens a call needs, or null when the page has none (a signed-out or foreign page). */
export function readTokens(html: string): Tokens | null {
  const at = wizValue(html, "SNlM0e");
  const fsid = wizValue(html, "FdrFJe");
  const bl = wizValue(html, "cfb2h");
  if (at === "" || fsid === "" || bl === "") return null;
  const path = wizValue(html, "eptZe");
  return {
    at,
    fsid,
    bl,
    path: path.startsWith("/") && path.endsWith("/") ? path : DEFAULT_PATH,
    rapt: wizValue(html, "Dbw5Ud"),
    account: wizValue(html, "oPEP7c"),
  };
}

/** The JSON array that starts at the first `[` at or after `from`, or undefined. */
function arrayAt(html: string, from: number): unknown {
  const open = html.indexOf("[", from);
  if (open === -1) return undefined;
  const end = matchEnd(html, open);
  if (end === -1) return undefined;
  try {
    return JSON.parse(html.slice(open, end));
  } catch {
    return undefined;
  }
}

/** Each `AF_initDataCallback({key: 'ds:N', …, data: […]})` block's data, by key. */
export function initData(html: string): Map<string, unknown> {
  const blocks = new Map<string, unknown>();
  const pattern = /AF_initDataCallback\(\{key:\s*'([^']+)'[\s\S]*?data:/g;
  for (let match = pattern.exec(html); match !== null; match = pattern.exec(html)) {
    const key = match[1];
    const data = arrayAt(html, pattern.lastIndex);
    if (key !== undefined && data !== undefined) blocks.set(key, data);
  }
  return blocks;
}

/** `AF_dataServiceRequests`: which rpcid and payload produced each `ds:N` block. */
export function dataRequests(html: string): Map<string, { rpcid: string; request: unknown }> {
  const found = new Map<string, { rpcid: string; request: unknown }>();
  const pattern = /'(ds:\d+)'\s*:\s*\{\s*id:\s*'([^']+)'\s*,\s*request:/g;
  for (let match = pattern.exec(html); match !== null; match = pattern.exec(html)) {
    const key = match[1];
    const rpcid = match[2];
    if (key === undefined || rpcid === undefined) continue;
    found.set(key, { rpcid, request: arrayAt(html, pattern.lastIndex) ?? null });
  }
  return found;
}

/** Which of `rpcids` the page names anywhere in quotes (its inline JS, say), in `rpcids`' order. */
export function rpcidsNamed(html: string, rpcids: readonly string[]): string[] {
  return rpcids.filter((rpcid) => new RegExp(`["']${rpcid}["']`).test(html));
}

/** True when an HTML page is Google's sign-in page rather than Photos. */
export function isSignInPage(url: string, html: string): boolean {
  if (/^https:\/\/accounts\.google\.com\//.test(url)) return true;
  return /ServiceLogin|accounts\.google\.com\/v3\/signin/.test(html) && readTokens(html) === null;
}
