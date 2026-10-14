/**
 * The reading tools: `photos_search`, `photos_recent`, `photos_people`, `photos_albums`. Each reads
 * a bounded number of pages (never the whole library) and runs at once; nothing here writes to the
 * library.
 */

import type { ExtensionToolContext } from "@prifly/extension-api";
import { day, flag, requiredText, text, thumbFolder, whole } from "./args";
import { dayOf, shortKey, THUMB_SUFFIX, writePicture } from "./files";
import { dataRequests, initData, rpcidsNamed } from "./page";
import {
  type Item,
  type People,
  type Person,
  parseAlbumItems,
  parseAlbums,
  parsePage,
  parsePeople,
} from "./parse";
import { type Photos, PhotosError } from "./photos";
import {
  albumItemsPayload,
  albumsPayload,
  CLUSTER_RPCIDS,
  peoplePayload,
  RPC,
  recentPayload,
  searchPayload,
} from "./rpc";
import { saveState } from "./state";

type Args = Record<string, unknown>;

/** Pages any one tool call reads at most. */
export const MAX_PAGES = 3;

function stamp(ms: number | null): string {
  return ms === null ? "date unknown" : new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

/** `- key | taken 2025-07-14 13:02 | 4032x3024 | photo[ | thumbnail path]`. */
export function itemLine(item: Item, thumb?: string): string {
  const size = item.width !== null && item.height !== null ? `${item.width}x${item.height}` : "";
  const parts = [
    item.key,
    `taken ${stamp(item.takenMs)}`,
    size,
    item.video ? "video" : "photo",
    thumb === undefined ? "" : `thumbnail ${thumb}`,
  ];
  return `- ${parts.filter((part) => part !== "").join(" | ")}`;
}

/** Saves a small square of each item; a failed one is said on its line, a sign-in stops all. */
async function withThumbs(photos: Photos, items: Item[], dir: string): Promise<string[]> {
  const taken = new Set<string>();
  const lines: string[] = [];
  for (const item of items) {
    try {
      const got = await photos.image(item.baseUrl + THUMB_SUFFIX);
      const name = `${dayOf(item.takenMs)}-${shortKey(item.key)}`;
      const saved = await writePicture(dir, name, got.contentType, got.base64, taken);
      lines.push(itemLine(item, saved.path));
    } catch (caught) {
      if (caught instanceof PhotosError && caught.kind !== "failed") throw caught;
      const why = caught instanceof Error ? caught.message : String(caught);
      lines.push(`${itemLine(item)} | no thumbnail: ${why}`);
    }
  }
  return lines;
}

function inRange(item: Item, from: number | null, to: number | null): boolean {
  if (from === null && to === null) return true;
  if (item.takenMs === null) return false;
  return (from === null || item.takenMs >= from) && (to === null || item.takenMs <= to);
}

export async function search(
  photos: Photos,
  args: Args,
  ctx: ExtensionToolContext,
): Promise<string> {
  const query = requiredText(args, "query");
  const person = text(args, "person");
  const from = day(args, "from", false);
  const to = day(args, "to", true);
  const limit = whole(args, "limit", 1, 30, 12);
  const thumbs = flag(args, "thumbnails", true);
  const asked = person === undefined ? query : `${person} ${query}`;
  const found: Item[] = [];
  let pageId: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const value = await photos.rpc(
      RPC.search,
      searchPayload(asked, pageId),
      `/search/${encodeURIComponent(asked)}`,
    );
    const read = parsePage(value);
    photos.remember(read.items);
    found.push(...read.items.filter((item) => inRange(item, from, to)));
    if (found.length >= limit || read.next === null) break;
    pageId = read.next;
  }
  const items = found.slice(0, limit);
  const range =
    from === null && to === null ? "" : `, taken ${args["from"] ?? "…"} to ${args["to"] ?? "…"}`;
  if (items.length === 0) return `Nothing found for "${asked}"${range}.`;
  const lines = thumbs
    ? await withThumbs(photos, items, thumbFolder(photos.deps.api, ctx))
    : items.map((item) => itemLine(item));
  return [
    `${items.length} item${items.length === 1 ? "" : "s"} for "${asked}"${range}, in Google Photos' order (key | taken | size | kind | thumbnail). Look at the thumbnails, then pass the keys you want to photos_download:`,
    ...lines,
  ].join("\n");
}

/** The newest upload time among items, or null when none says. */
function newestUpload(items: Item[]): number | null {
  const times = items.flatMap((item) => (item.uploadedMs === null ? [] : [item.uploadedMs]));
  return times.length === 0 ? null : Math.max(...times);
}

export async function recent(photos: Photos, args: Args): Promise<string> {
  const limit = whole(args, "limit", 1, 100, 30);
  const cursor = photos.state.recentCursorMs;
  const fresh: Item[] = [];
  let pageId: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = parsePage(await photos.rpc(RPC.search, recentPayload(pageId)));
    photos.remember(read.items);
    const newer = read.items.filter(
      // An item without an upload time is new only on the first look, so it is never listed again.
      (item) => cursor === null || (item.uploadedMs !== null && item.uploadedMs > cursor),
    );
    fresh.push(...newer);
    const reachedOld = newer.length < read.items.length;
    if (cursor === null || reachedOld || read.next === null || fresh.length > limit) break;
    pageId = read.next;
  }
  const items = fresh.slice(0, limit);
  const newest = newestUpload(items);
  photos.state.recentCursorMs = newest ?? cursor ?? photos.deps.clock.now();
  await saveState(photos.deps.api.folder, photos.state);
  if (items.length === 0) return "Nothing new in Google Photos since the last look.";
  const head =
    cursor === null
      ? `First look: the ${items.length} most recently added items. From now on photos_recent lists only what is added after these.`
      : `${items.length} item${items.length === 1 ? "" : "s"} added since the last look, newest first.`;
  const more =
    fresh.length > limit
      ? `\nMore than ${limit} were added; the older ones are not listed. Use photos_search with a date range for them.`
      : "";
  return `${head} (key | taken | size | kind)\n${items.map((item) => itemLine(item)).join("\n")}${more}`;
}

/** A value's outline for a diagnostic: "null", "a list of 3", "a string". */
function outline(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value))
    return value.length === 0 ? "an empty list" : `a list of ${value.length}`;
  return `a ${typeof value}`;
}

function counted(read: People): string {
  const accounts =
    read.accounts.length === 0 ? "" : ` and ${read.accounts.length} account entries (skipped)`;
  return `${read.people.length} face-group entries${accounts}`;
}

/** What the face-groups call gave, or why it gave nothing (a guessed payload may be refused). */
async function peopleFromRpc(photos: Photos, notes: string[]): Promise<Person[]> {
  try {
    const value = await photos.rpc(RPC.people, peoplePayload(), "/people");
    const read = parsePeople([value]);
    notes.push(`${RPC.people} answered ${outline(value)}, with ${counted(read)}.`);
    return read.people;
  } catch (caught) {
    // A refusal or an error status is a finding for the answer. A 429 stops here: no more calls.
    const finding =
      caught instanceof PhotosError &&
      (caught.kind === "refused" || caught.kind === "failed") &&
      !caught.message.includes("(429)");
    if (!finding) throw caught;
    notes.push(`${RPC.people} gave nothing: ${caught.message}`);
    return [];
  }
}

/**
 * The face groups in the `/people` page's server-rendered data, taken only from blocks a
 * face-groups rpcid produced: live, the page held the accounts the library is shared with in a
 * block no rpcid names, and those are never people. Every block is named in `notes`.
 */
async function peopleFromPage(photos: Photos, notes: string[]): Promise<Person[]> {
  const html = await photos.page("/people");
  const requests = dataRequests(html);
  const blocks = [...initData(html)];
  const rpcids = [...new Set([...requests.values()].map((each) => each.rpcid))];
  photos.deps.api.log("people_rpc", { rpcids: rpcids.join(","), blocks: blocks.length });
  const found: Person[] = [];
  const seen: string[] = [];
  for (const [key, data] of blocks) {
    const rpcid = requests.get(key)?.rpcid ?? "";
    const read = parsePeople([data]);
    const trusted = CLUSTER_RPCIDS.includes(rpcid);
    if (trusted) found.push(...read.people);
    const what =
      read.people.length + read.accounts.length === 0
        ? "nothing shaped like a person"
        : `${counted(read)}${trusted || read.people.length === 0 ? "" : ", not taken: no face-groups rpcid made it"}`;
    seen.push(`${key} (${rpcid === "" ? "no rpcid" : `rpcid ${rpcid}`}): ${what}`);
  }
  const named = rpcidsNamed(html, CLUSTER_RPCIDS);
  notes.push(
    `The /people page has ${blocks.length === 0 ? "no data blocks" : `data blocks ${seen.join("; ")}`}. Face-groups rpcids named in the page: ${named.length === 0 ? "none" : named.join(", ")}.`,
  );
  return found;
}

export async function people(photos: Photos, args: Args): Promise<string> {
  const limit = whole(args, "limit", 1, 200, 50);
  const notes: string[] = [];
  let found = await peopleFromRpc(photos, notes);
  if (found.length === 0) found = await peopleFromPage(photos, notes);
  const unique = [...new Map(found.map((each) => [each.key, each])).values()].slice(0, limit);
  if (unique.length === 0) {
    return [
      "No face groups could be read from Google Photos. How this plugin finds them is not yet checked against a live answer (docs/page-notes.md, People), so this is likely the plugin, not the library; do not present any account or sharing partner as a person.",
      ...notes,
      `To look at the raw answer, call photos_api with rpcid ${RPC.people}, payload ${JSON.stringify(peoplePayload())} and sourcePath /people.`,
    ].join("\n");
  }
  const lines = unique.map(
    (each) => `- ${each.key} | ${each.name === "" ? "(no name)" : each.name}`,
  );
  return [
    `${unique.length} people and pets (key | name). To find someone's photos, call photos_search with person set to their name.`,
    ...lines,
  ].join("\n");
}

async function albumList(photos: Photos, limit: number): Promise<string> {
  const read = parseAlbums(await photos.rpc(RPC.albums, albumsPayload(null), "/albums"));
  for (const album of read.albums) photos.albums.set(album.key, album);
  const albums = read.albums.slice(0, limit);
  if (albums.length === 0) return "No albums were found.";
  const lines = albums.map((album) => {
    const count = album.count === null ? "" : ` | ${album.count} items`;
    return `- ${album.key} | ${album.title === "" ? "(untitled)" : album.title}${count}${album.shared ? " | shared" : ""}`;
  });
  const more = read.next !== null || read.albums.length > limit ? "\nThere are more albums." : "";
  return `${albums.length} albums (key | title | items). Pass a key as album to list its items.\n${lines.join("\n")}${more}`;
}

export async function albums(photos: Photos, args: Args): Promise<string> {
  const limit = whole(args, "limit", 1, 100, 50);
  const key = text(args, "album");
  if (key === undefined) return await albumList(photos, limit);
  const authKey = photos.albums.get(key)?.authKey ?? "";
  const read = parseAlbumItems(
    await photos.rpc(RPC.albumItems, albumItemsPayload(key, null, authKey), `/album/${key}`),
  );
  photos.remember(read.items);
  const items = read.items.slice(0, limit);
  const title = read.title === "" ? key : read.title;
  if (items.length === 0) return `No items could be read in the album ${title}.`;
  const more = read.next !== null || read.items.length > limit ? "\nThe album has more items." : "";
  return `${items.length} items in "${title}" (key | taken | size | kind):\n${items.map((item) => itemLine(item)).join("\n")}${more}`;
}
