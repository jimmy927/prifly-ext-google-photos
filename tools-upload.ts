/**
 * `photos_upload`: local files into the reader's own Google Photos library, the way the web app's
 * "Import photos from your computer" sends them (upload.ts; docs/page-notes.md, "Uploads"). Every
 * file is checked before anything is asked or sent; the reader confirms a card listing each one;
 * then each file goes up (a resumable upload on its own lane, then the `mdpdU` commit, sent once and
 * never again), and the answer says per file what became of it.
 */

import { open, stat } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";
import { text } from "./args";
import type { Fetched } from "./helper";
import type { Album } from "./parse";
import { type Photos, PhotosError } from "./photos";
import { addToAlbumPayload, addToSharedAlbumPayload, RPC } from "./rpc";
import {
  chunkRequest,
  chunkSize,
  commitPayload,
  EXTENSION_FORMATS,
  isUploadUrl,
  matchPayload,
  parseCreated,
  parseMatches,
  sha1Of,
  sniff,
  startRequest,
  TAKEN,
  tokenOf,
} from "./upload";

type Args = Record<string, unknown>;

export const MAX_UPLOADS = 50;
/** The largest file taken: 200 MiB, sent in 16 MiB chunks through the browser. */
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
export const CANCELLED = "Not done: you cancelled";

/** A file that passed every check, ready to send. */
type Local = { path: string; name: string; bytes: number; modifiedMs: number };

export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function headOf(path: string): Promise<Uint8Array> {
  const handle = await open(path, "r");
  try {
    const head = new Uint8Array(16);
    const { bytesRead } = await handle.read(head, 0, 16, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** One path as a file to send, or why not. */
async function localOf(path: string): Promise<Local> {
  if (!isAbsolute(path)) throw new Error("not an absolute path");
  const ext = extname(path).slice(1).toLowerCase();
  const format = EXTENSION_FORMATS[ext];
  if (format === undefined) throw new Error(`not a type photos_upload takes (${TAKEN})`);
  const found = await stat(path).catch(() => null);
  if (found === null) throw new Error("no such file");
  if (!found.isFile()) throw new Error("not a file");
  if (found.size === 0) throw new Error("the file is empty");
  if (found.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `${sizeText(found.size)}, over the ${sizeText(MAX_UPLOAD_BYTES)} a file may be`,
    );
  }
  if (sniff(await headOf(path)) !== format) throw new Error(`its contents are not a .${ext} file`);
  return {
    path,
    name: basename(path).normalize("NFC"),
    bytes: found.size,
    modifiedMs: found.mtimeMs,
  };
}

/** Every path checked; any that fails refuses the whole call, naming each one and why. */
async function filesOf(args: Args): Promise<Local[]> {
  const value = args["paths"];
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_UPLOADS ||
    !value.every((each) => typeof each === "string" && each.trim() !== "")
  ) {
    throw new Error(`paths must be a list of 1 to ${MAX_UPLOADS} absolute file paths.`);
  }
  const paths = [...new Set(value.map((each: string) => each.trim()))];
  const files: Local[] = [];
  const refused: string[] = [];
  for (const path of paths) {
    try {
      files.push(await localOf(path));
    } catch (caught) {
      refused.push(`- ${path}: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }
  if (refused.length > 0) {
    throw new Error(
      `Not done, nothing was sent: these files cannot be uploaded:\n${refused.join("\n")}`,
    );
  }
  return files;
}

/** The album `album` names: a key or exact title `photos_albums` listed; else refused. */
function albumOf(photos: Photos, args: Args): Album | null {
  const wanted = text(args, "album");
  if (wanted === undefined) return null;
  const byKey = photos.albums.get(wanted);
  if (byKey !== undefined) return byKey;
  const byTitle = [...photos.albums.values()].filter(
    (each) => each.title.toLowerCase() === wanted.toLowerCase(),
  );
  if (byTitle.length === 1 && byTitle[0] !== undefined) return byTitle[0];
  if (byTitle.length > 1) {
    throw new Error(
      `Not done, nothing was sent: ${byTitle.length} albums are called "${wanted}"; pass the key of one.`,
    );
  }
  throw new Error(
    `Not done, nothing was sent: "${wanted}" is not an album photos_albums has listed. Call photos_albums and pass the album's key.`,
  );
}

/** The card: content for a reader (names, sizes, where to); paths and endpoints in details. */
function confirmSpec(files: Local[], account: string, album: Album | null) {
  const count = files.length === 1 ? "1 file" : `${files.length} files`;
  const library =
    account === "" ? "your Google Photos library" : `your Google Photos library (${account})`;
  const into = album === null ? "" : `, and into the album "${album.title}"`;
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  return {
    title: `Google Photos: upload ${count} to your library`,
    summary: `Upload ${count} (${sizeText(total)}) from this computer to ${library}.`,
    content: [
      `These go to ${library}${into}, sent as they are (the original bytes):`,
      ...files.map((file) => `- ${file.name}, ${sizeText(file.bytes)}`),
      "A file already in your library is not uploaded again.",
      "Nothing is sent to Google Photos unless you confirm.",
    ].join("\n"),
    details: [
      ...files.map((file) => `${file.path} (${file.bytes} bytes)`),
      "",
      "upload: POST https://photos.google.com/_/upload/uploadmedia/interactive (resumable)",
      `then: ${RPC.hashMatch} (already there?) and ${RPC.commit} (make the item), once per file`,
      ...(album === null
        ? []
        : [`album: ${album.shared ? RPC.addToSharedAlbum : RPC.addToAlbum} ${album.key}`]),
    ].join("\n"),
  };
}

/** Kinds that would fail every next file the same way: stop there. */
const isFatal = (caught: unknown): caught is PhotosError =>
  caught instanceof PhotosError && caught.kind !== "failed" && caught.kind !== "refused";

const messageOf = (caught: unknown): string =>
  caught instanceof Error ? caught.message : String(caught);

function uploadFailed(step: string, reply: Fetched): never {
  throw new PhotosError(
    "failed",
    `${step}: Google Photos answered ${reply.status}${reply.body === "" ? "" : `: ${reply.body.slice(0, 200)}`}`,
  );
}

const statusOf = (reply: Fetched): string => reply.headers["x-goog-upload-status"] ?? "";

/** The start of a resumable upload: where its bytes go, and in what chunks. */
async function begin(photos: Photos, file: Local, sha1: string) {
  const reply = await photos.upload(startRequest(file.bytes, sha1, file.name), "safe");
  if (reply.status !== 200 || statusOf(reply) !== "active")
    uploadFailed("Starting the upload", reply);
  const url = reply.headers["x-goog-upload-url"] ?? "";
  if (!isUploadUrl(url)) {
    throw new PhotosError(
      "failed",
      `The upload's address is not Google Photos' upload endpoint: "${url}".`,
    );
  }
  return { url, chunk: chunkSize(reply.headers["x-goog-upload-chunk-granularity"] ?? "") };
}

/** The upload token the last chunk's answer carries, as text (or bytes, by its type). */
function tokenFrom(reply: Fetched): string {
  const body = reply.body !== "" ? reply.body : Buffer.from(reply.bodyBase64, "base64").toString();
  const token = tokenOf(body);
  if (token === null) {
    throw new PhotosError("failed", "The upload finished without an upload token.");
  }
  return token;
}

/** A file's bytes up, chunk by chunk; the upload token the last chunk answers with. */
async function sendBytes(photos: Photos, file: Local, sha1: string): Promise<string> {
  const { url, chunk } = await begin(photos, file, sha1);
  const handle = await open(file.path, "r");
  try {
    for (let offset = 0; ; ) {
      const piece = new Uint8Array(Math.min(chunk, file.bytes - offset));
      const { bytesRead } = await handle.read(piece, 0, piece.length, offset);
      if (bytesRead === 0) {
        throw new PhotosError("failed", "The file got shorter while it was sent.");
      }
      const last = offset + bytesRead >= file.bytes;
      const bytes = piece.subarray(0, bytesRead);
      const request = chunkRequest(url, { sha1, name: file.name }, offset, bytes, last);
      const reply = await photos.upload(request, "never");
      if (reply.status !== 200 || statusOf(reply) !== (last ? "final" : "active")) {
        uploadFailed("Sending the bytes", reply);
      }
      if (last) return tokenFrom(reply);
      offset += bytesRead;
    }
  } finally {
    await handle.close();
  }
}

/** The commit: sent once whatever happens. Its line says whether it may have gone through. */
async function commit(photos: Photos, file: Local, token: string): Promise<string> {
  try {
    const answer = await photos.rpc(RPC.commit, commitPayload(token, file.name, file.modifiedMs));
    const key = parseCreated(answer);
    if (key === null) {
      throw new PhotosError("failed", "Google Photos took the file but named no item");
    }
    return key;
  } catch (caught) {
    if (caught instanceof PhotosError && (caught.kind === "paced" || caught.kind === "helper")) {
      throw caught;
    }
    throw new PhotosError(
      "failed",
      `the commit failed (${messageOf(caught)}). It may still have added the item; it was not sent again. Check with photos_recent before uploading it again.`,
    );
  }
}

/** Which files' SHA-1s the library already holds; a failure to tell is said, not hidden. */
async function alreadyThere(
  photos: Photos,
  hashes: string[],
): Promise<{ found: Map<string, string>; note: string }> {
  try {
    return { found: parseMatches(await photos.rpc(RPC.hashMatch, matchPayload(hashes))), note: "" };
  } catch (caught) {
    if (isFatal(caught)) throw caught;
    return {
      found: new Map(),
      note: `Could not check which files are already in your library (${messageOf(caught)}), so each was uploaded.`,
    };
  }
}

async function addToAlbum(photos: Photos, album: Album, keys: string[]): Promise<string> {
  if (keys.length === 0) return `Album "${album.title}": nothing to add.`;
  const payload = album.shared
    ? addToSharedAlbumPayload(keys, album.key)
    : addToAlbumPayload(keys, album.key);
  try {
    await photos.rpc(album.shared ? RPC.addToSharedAlbum : RPC.addToAlbum, payload);
    return `Album "${album.title}" (${album.key}): ${keys.length} added.`;
  } catch (caught) {
    return `Album "${album.title}" (${album.key}): not added (${messageOf(caught)}); the items are in your library all the same. The add was not sent again.`;
  }
}

/** Each file in turn; `keys` gets every item now in the library. */
async function uploadAll(
  photos: Photos,
  files: Local[],
  hashes: string[],
  found: Map<string, string>,
  keys: string[],
): Promise<string[]> {
  const lines: string[] = [];
  let stopped: string | null = null;
  for (const [index, file] of files.entries()) {
    const sha1 = hashes[index] ?? "";
    const there = found.get(sha1);
    if (stopped !== null) {
      lines.push(`- ${file.path} | not sent: ${stopped}`);
    } else if (there !== undefined) {
      keys.push(there);
      lines.push(`- ${file.path} | already in your library: ${there}`);
    } else {
      try {
        const token = await sendBytes(photos, file, sha1);
        const key = await commit(photos, file, token);
        keys.push(key);
        lines.push(`- ${file.path} | uploaded: ${key}`);
      } catch (caught) {
        if (isFatal(caught)) stopped = caught.message;
        lines.push(`- ${file.path} | failed: ${messageOf(caught)}`);
      }
    }
  }
  return lines;
}

export async function upload(photos: Photos, args: Args): Promise<string> {
  const files = await filesOf(args);
  const album = albumOf(photos, args);
  const confirm = photos.deps.api.confirm;
  if (confirm === undefined) {
    return "Not done: this prifly cannot ask the reader to confirm an upload. Nothing was sent.";
  }
  const tokens = await photos.ensureTokens();
  const yes = await confirm.call(photos.deps.api, confirmSpec(files, tokens.account, album));
  if (!yes) return CANCELLED;
  const hashes = await Promise.all(files.map((file) => sha1Of(file.path)));
  const { found, note } = await alreadyThere(photos, hashes);
  const keys: string[] = [];
  const lines = await uploadAll(photos, files, hashes, found, keys);
  const where = tokens.account === "" ? "" : ` (${tokens.account})`;
  return [
    `Uploads to your Google Photos library${where}; file | result:`,
    ...lines,
    ...(note === "" ? [] : [note]),
    ...(album === null ? [] : [await addToAlbum(photos, album, keys)]),
  ].join("\n");
}
