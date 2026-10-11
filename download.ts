/**
 * Downloads the picked items through the connection's fetch (the token goes
 * to lh3.googleusercontent.com there, never into the plugin) and writes them
 * as `<nn>-<name>.<ext>`.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Fetcher, failure, type PickedItem } from "./picker";

export type DownloadOptions = { videos: boolean; original: boolean };

export type SavedFile = {
  path: string;
  width: number | null;
  height: number | null;
  taken: string;
  mimeType: string;
  type: "PHOTO" | "VIDEO";
};

export type Skipped = { name: string; taken: string };

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-msvideo": "avi",
  "video/mpeg": "mpg",
};

/** The size suffix for an item, or null when it is not downloaded (a video, by default). */
export function suffixOf(item: PickedItem, options: DownloadOptions): string | null {
  if (item.type === "VIDEO") return options.videos ? "=dv" : null;
  return options.original ? "=d" : "=w2048-h2048";
}

function extensionOf(mimeType: string): string {
  const known = EXTENSIONS[mimeType];
  if (known !== undefined) return known;
  const subtype = /^[a-z]+\/([a-z0-9]+)/.exec(mimeType)?.[1];
  return subtype ?? "bin";
}

function stemOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .replace(/[^\p{L}\p{N}._ -]/gu, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 80);
  return stem === "" ? "photo" : stem;
}

/** The type the answer says it is, when it is one we name; else the item's. */
function mimeOf(response: Response, item: PickedItem): string {
  const sent = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  return sent in EXTENSIONS ? sent : item.mimeType;
}

/** The first ten characters of the item's creation time: "2026-09-14". */
const dayOf = (createTime: string): string => createTime.slice(0, 10);

/**
 * Saves each item into `dir`; videos are listed in `skipped`, not downloaded,
 * unless `options.videos`. Numbered in the reader's order, so names never collide.
 */
export async function downloadAll(
  fetcher: Fetcher,
  items: PickedItem[],
  dir: string,
  options: DownloadOptions,
  signal: AbortSignal,
): Promise<{ files: SavedFile[]; skipped: Skipped[] }> {
  const files: SavedFile[] = [];
  const skipped: Skipped[] = [];
  const width = Math.max(2, String(items.length).length);
  await mkdir(dir, { recursive: true });
  for (const [index, item] of items.entries()) {
    const suffix = suffixOf(item, options);
    const taken = dayOf(item.createTime);
    if (suffix === null) {
      skipped.push({ name: item.filename, taken });
      continue;
    }
    const response = await fetcher(item.baseUrl + suffix, { signal });
    if (!response.ok) throw await failure(response);
    const mimeType = mimeOf(response, item);
    const name = `${String(index + 1).padStart(width, "0")}-${stemOf(item.filename)}`;
    const path = join(dir, `${name}.${extensionOf(mimeType)}`);
    await writeFile(path, new Uint8Array(await response.arrayBuffer()));
    files.push({
      path,
      width: item.width,
      height: item.height,
      taken,
      mimeType,
      type: item.type,
    });
  }
  return { files, skipped };
}

/** `path · 4032x3024 · taken 2026-09-14 · image/jpeg`, the parts it knows. */
export function lineOf(file: SavedFile): string {
  const size = file.width !== null && file.height !== null ? `${file.width}x${file.height}` : null;
  const parts = [file.path, size, file.taken === "" ? null : `taken ${file.taken}`, file.mimeType];
  return parts.filter((part) => part !== null && part !== "").join(" · ");
}

export function skippedLine(each: Skipped): string {
  return `${each.name} · video, not downloaded (ask again with videos: true)`;
}
