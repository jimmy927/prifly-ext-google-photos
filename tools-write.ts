/**
 * `photos_download`, which writes files on this machine (never to the library), and `photos_api`,
 * the generic call: an rpcid on the read-only allowlist runs at once, any other is shown to the
 * reader on a confirm card first and sent only on Confirm.
 */

import type { ExtensionToolContext } from "@prifly/extension-api";
import { flag, requiredText, saveFolder, text } from "./args";
import { dayOf, type Size, shortKey, stemOf, suffixOf, writePicture } from "./files";
import { type Item, parseItemInfo } from "./parse";
import { type Photos, PhotosError } from "./photos";
import { isReadOnly, itemInfoPayload, KNOWN_WRITES, READ_ONLY, RPC } from "./rpc";

type Args = Record<string, unknown>;

export const MAX_DOWNLOADS = 50;
export const MAX_ANSWER = 20_000;

function idsOf(args: Args): string[] {
  const value = args["ids"];
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_DOWNLOADS ||
    !value.every((each) => typeof each === "string" && each.trim() !== "")
  ) {
    throw new Error(`ids must be a list of 1 to ${MAX_DOWNLOADS} media keys.`);
  }
  return [...new Set(value.map((each: string) => each.trim()))];
}

function sizeOf(args: Args): Size {
  const value = args["size"];
  if (value === undefined || value === "original") return "original";
  if (typeof value === "number" && Number.isInteger(value) && value >= 64 && value <= 16_383) {
    return value;
  }
  throw new Error('size must be "original" or a whole number of pixels from 64 to 16383.');
}

/** The item behind a key: one the tools listed, else one `VrseUb` call. */
async function itemOf(photos: Photos, key: string): Promise<Item> {
  const known = photos.knownItem(key);
  if (known !== undefined) return known;
  const info = parseItemInfo(await photos.rpc(RPC.itemInfo, itemInfoPayload(key), `/photo/${key}`));
  if (info === null) throw new PhotosError("failed", `No item ${key} could be read.`);
  photos.remember([info.item]);
  return info.item;
}

async function downloadOne(
  photos: Photos,
  key: string,
  options: { dir: string; size: Size; videos: boolean; taken: Set<string> },
): Promise<string> {
  const item = await itemOf(photos, key);
  const suffix = suffixOf(item, options.size, options.videos);
  if (suffix === null) return `- ${key} | video, not downloaded (ask again with videos: true)`;
  const got = await photos.image(item.baseUrl + suffix);
  const name = `${dayOf(item.takenMs)}-${stemOf(got.filename, shortKey(key))}`;
  const saved = await writePicture(options.dir, name, got.contentType, got.base64, options.taken);
  const kb = Math.max(1, Math.round(saved.bytes / 1024));
  return `- ${key} | ${saved.path} | ${kb} KB | ${got.contentType || "unknown type"}`;
}

export async function download(
  photos: Photos,
  args: Args,
  ctx: ExtensionToolContext,
): Promise<string> {
  const ids = idsOf(args);
  const size = sizeOf(args);
  const videos = flag(args, "videos", false);
  const dir = saveFolder(photos.deps.api, ctx, text(args, "dir"));
  const taken = new Set<string>();
  const lines: string[] = [];
  for (const key of ids) {
    try {
      lines.push(await downloadOne(photos, key, { dir, size, videos, taken }));
    } catch (caught) {
      // Signed out, no Helper or paced out: every next item would fail the same way.
      if (caught instanceof PhotosError && caught.kind !== "failed" && caught.kind !== "refused") {
        lines.push(caught.message);
        break;
      }
      lines.push(`- ${key} | failed: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }
  const what = size === "original" ? "originals" : `fitted to ${size} px`;
  return [`Downloads into ${dir} (${what}); key | file | size | type:`, ...lines].join("\n");
}

function payloadOf(args: Args): unknown {
  if (!("payload" in args)) throw new Error("payload is required (a JSON array, often).");
  const value = args["payload"];
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("payload is text that is not JSON: pass the JSON value itself.");
  }
}

/**
 * The card for an rpcid that is not known to only read. Summary and content are for a reader who
 * has never seen an rpcid: no id, URL or JSON. The rpcid, source path and payload are `details`.
 */
function confirmSpec(rpcid: string, payload: unknown, sourcePath: string) {
  const known = KNOWN_WRITES[rpcid];
  const effect =
    known === undefined
      ? "This kind of request is not one prifly knows to only read, so it may change your Google Photos library."
      : `This kind of request is known to ${known}.`;
  return {
    title: "Google Photos: a call that may change your library",
    summary: "Send a request to Google Photos that may change your library.",
    content: `${effect}\nNothing is sent to Google Photos unless you confirm.`,
    details: [
      `rpcid: ${rpcid}`,
      `source-path: ${sourcePath}`,
      "payload:",
      JSON.stringify(payload, null, 2),
    ].join("\n"),
  };
}

export async function api(photos: Photos, args: Args): Promise<string> {
  const rpcid = requiredText(args, "rpcid");
  if (!/^[A-Za-z0-9]{4,12}$/.test(rpcid)) throw new Error(`"${rpcid}" is not an rpcid.`);
  const payload = payloadOf(args);
  const sourcePath = text(args, "sourcePath") ?? "/";
  if (!isReadOnly(rpcid)) {
    const confirm = photos.deps.api.confirm;
    if (confirm === undefined) {
      return `Not done: ${rpcid} is not on the read-only list and this prifly cannot ask the reader to confirm a write. Nothing was sent.`;
    }
    const yes = await confirm.call(photos.deps.api, confirmSpec(rpcid, payload, sourcePath));
    if (!yes) return "Not done: you cancelled. Nothing was sent to Google Photos.";
  }
  const value = await photos.rpc(rpcid, payload, sourcePath);
  const json = JSON.stringify(value);
  const cut =
    json.length > MAX_ANSWER
      ? `${json.slice(0, MAX_ANSWER)}\n(cut at ${MAX_ANSWER} of ${json.length} characters)`
      : json;
  const kind = isReadOnly(rpcid) ? `read-only: ${READ_ONLY[rpcid]}` : "confirmed by the reader";
  return `${rpcid} (${kind}) answered:\n${cut}`;
}
