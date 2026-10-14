/**
 * Pictures to files: the size suffix an item's base URL (`photos.fife.usercontent.google.com/pw/…`,
 * or `lh3.googleusercontent.com/…` in older answers) takes, file names,
 * and writing the bytes the Helper brought back as base64.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Item } from "./parse";

/** "original", or the longest side in pixels. */
export type Size = "original" | number;

export const THUMB_SUFFIX = "=w256-h256-c";

/** The suffix for an item at a size; null for a video when videos are not wanted. */
export function suffixOf(item: Item, size: Size, videos: boolean): string | null {
  if (item.video) return videos ? "=dv" : null;
  return size === "original" ? "=d" : `=w${size}-h${size}`;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export function extensionOf(contentType: string): string {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return EXTENSIONS[type] ?? /^[a-z]+\/([a-z0-9]+)$/.exec(type)?.[1] ?? "bin";
}

/** "2026-07-14", or "undated". */
export function dayOf(ms: number | null): string {
  return ms === null ? "undated" : new Date(ms).toISOString().slice(0, 10);
}

/** A name safe on every file system, without its extension. */
export function stemOf(filename: string, fallback: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .replace(/[^\p{L}\p{N}._ -]/gu, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 80);
  return stem === "" ? fallback : stem;
}

/** The last ten characters of a media key: short, and enough to tell items apart. */
export const shortKey = (key: string): string => key.slice(-10).replace(/[^A-Za-z0-9_-]/g, "_");

/** Writes base64 bytes as `<dir>/<name>.<ext>`, with `-2`, `-3`… when `taken` has the name. */
export async function writePicture(
  dir: string,
  name: string,
  contentType: string,
  base64: string,
  taken: Set<string>,
): Promise<{ path: string; bytes: number }> {
  await mkdir(dir, { recursive: true });
  const ext = extensionOf(contentType);
  let file = `${name}.${ext}`;
  for (let n = 2; taken.has(file); n++) file = `${name}-${n}.${ext}`;
  taken.add(file);
  const bytes = Buffer.from(base64, "base64");
  const path = join(dir, file);
  await writeFile(path, bytes);
  return { path, bytes: bytes.length };
}
