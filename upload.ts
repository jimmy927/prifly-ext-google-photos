/**
 * The pure parts of an upload, as photos.google.com's own uploader sends it ("Import photos from
 * your computer", recorded by photos-mcp; see docs/page-notes.md, "Uploads"): which files are taken
 * (by extension and by their first bytes), the resumable upload's two requests, and the answers of
 * `swbisb` (already in the library?) and `mdpdU` (make the item from an upload token). Nothing is
 * sent from here.
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import type { HelperFetchRequest } from "@prifly/extension-api";
import { ORIGIN } from "./batchexecute";

export const UPLOAD_PATH = "/_/upload/uploadmedia/interactive";
/** The start goes here; the bytes go to the `x-goog-upload-url` its answer names. */
export const UPLOAD_URL = `${ORIGIN}${UPLOAD_PATH}?authuser=0`;
/** Google's chunk granularity when the start does not say (256 KiB). */
export const GRANULARITY = 256 * 1024;
/** Bytes per request: 16 MiB, a multiple of the granularity, as photos-mcp sends. */
export const CHUNK = 64 * GRANULARITY;

/** What a file is, by its contents. */
export type Format = "jpeg" | "png" | "gif" | "webp" | "heic" | "isobmff-video" | "webm";

/** The extensions `photos_upload` takes, and the format each one's bytes must be. */
export const EXTENSION_FORMATS: Readonly<Record<string, Format>> = {
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  gif: "gif",
  webp: "webp",
  heic: "heic",
  heif: "heic",
  mp4: "isobmff-video",
  m4v: "isobmff-video",
  mov: "isobmff-video",
  webm: "webm",
};

export const TAKEN = "JPEG, PNG, GIF, WebP, HEIC/HEIF, or video as MP4, MOV, M4V or WebM";

/** The ISO base media brands that are still images (HEIF); any other brand is a video. */
const IMAGE_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);
/** QuickTime files that open with a top-level atom rather than `ftyp`. */
const MOV_ATOMS = new Set(["moov", "mdat", "wide", "free", "skip"]);

/** The format of a file from its first bytes (16 are enough), or null for none taken. */
export function sniff(head: Uint8Array): Format | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (ascii(4, 8) === "ftyp") return IMAGE_BRANDS.has(ascii(8, 12)) ? "heic" : "isobmff-video";
  if (MOV_ATOMS.has(ascii(4, 8))) return "isobmff-video";
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "webm";
  return null;
}

/** A file's SHA-1 as Google writes it (`x-goog-hash`, `swbisb`): standard base64, padded. */
export async function sha1Of(path: string): Promise<string> {
  const hash = createHash("sha1");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("base64");
}

/** HTTP header values are Latin-1: the header carries `_` for the rest (`mdpdU` has the real name). */
export const headerName = (name: string): string =>
  [...name].map((ch) => (ch >= " " && ch <= "~" ? ch : "_")).join("");

function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  out.push(rest);
  return out;
}

/**
 * The protobuf the web app sends with `start`: fields 1-4 and 8 as recorded (meaning unknown),
 * field 7 the file's size.
 */
export function startBody(size: number): Uint8Array {
  const before = [0x08, 0x02, 0x10, 0x01, 0x18, 0x01, 0x20, 0x01, 0x38];
  return Uint8Array.from([...before, ...varint(size), 0x40, 0x01]);
}

const FORM = "application/x-www-form-urlencoded;charset=UTF-8";

/** The request that opens a resumable upload of `size` bytes. */
export function startRequest(size: number, sha1: string, name: string): HelperFetchRequest {
  return {
    url: UPLOAD_URL,
    method: "POST",
    headers: {
      "content-type": FORM,
      "x-goog-hash": `sha1=${sha1}`,
      "x-goog-upload-protocol": "resumable",
      "x-goog-upload-file-name": headerName(name),
      "x-goog-upload-header-content-length": String(size),
      "x-goog-upload-command": "start",
    },
    bodyBase64: Buffer.from(startBody(size)).toString("base64"),
    origin: ORIGIN,
    referer: `${ORIGIN}/`,
  };
}

/** One chunk of the bytes, to the address the start answered with; the last one finalizes. */
export function chunkRequest(
  url: string,
  file: { sha1: string; name: string },
  offset: number,
  bytes: Uint8Array,
  last: boolean,
): HelperFetchRequest {
  return {
    url,
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded;charset=utf-8",
      "x-goog-hash": `sha1=${file.sha1}`,
      "x-goog-upload-file-name": headerName(file.name),
      "x-goog-upload-offset": String(offset),
      "x-goog-upload-command": last ? "upload, finalize" : "upload",
    },
    bodyBase64: Buffer.from(bytes).toString("base64"),
    origin: ORIGIN,
    referer: `${ORIGIN}/`,
  };
}

/** True when the start's `x-goog-upload-url` is the upload endpoint itself, on photos.google.com. */
export function isUploadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === ORIGIN && parsed.pathname === UPLOAD_PATH;
  } catch {
    return false;
  }
}

/** Bytes per chunk: the start's granularity, as a multiple up to `CHUNK`. */
export function chunkSize(granularity: string): number {
  const step = /^\d+$/.test(granularity) ? Number(granularity) : 0;
  const unit = step > 0 && step <= CHUNK ? step : GRANULARITY;
  return Math.max(unit, Math.floor(CHUNK / unit) * unit);
}

/** The upload token a finalized upload answers with (base64 text), or null. */
export function tokenOf(text: string): string | null {
  const token = text.trim();
  return /^[A-Za-z0-9+/=_-]{16,8192}$/.test(token) ? token : null;
}

/** `mdpdU`: make a media item from an upload token; the two trailing 2s are the web app's. */
export function commitPayload(token: string, name: string, modifiedMs: number): unknown {
  return [[[token, name, Math.round(modifiedMs), 2, 2]]];
}

/** `swbisb`: which of these SHA-1s (base64) the library already holds. */
export function matchPayload(hashes: string[]): unknown {
  return [hashes, null, 3, 0];
}

const isKey = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(value);

/** The entries of a `swbisb` or `mdpdU` answer: `[[[hash or token, [mediaKey, …], …], …]]`. */
function entriesOf(value: unknown): unknown[][] {
  const list = Array.isArray(value) ? value[0] : undefined;
  return Array.isArray(list)
    ? list.filter((entry): entry is unknown[] => Array.isArray(entry))
    : [];
}

function keyOf(entry: unknown[]): string | null {
  const record = entry[1];
  const key = Array.isArray(record) ? record[0] : undefined;
  return isKey(key) ? key : null;
}

/** `swbisb`'s answer as hash → the media key of the item that has it. */
export function parseMatches(value: unknown): Map<string, string> {
  const found = new Map<string, string>();
  for (const entry of entriesOf(value)) {
    const key = keyOf(entry);
    if (typeof entry[0] === "string" && key !== null) found.set(entry[0], key);
  }
  return found;
}

/** `mdpdU`'s answer, `[[[token, record, 0]]]`: the new item's media key, or null. */
export function parseCreated(value: unknown): string | null {
  const first = entriesOf(value)[0];
  return first === undefined ? null : keyOf(first);
}
