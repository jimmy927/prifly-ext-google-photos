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
  type FaceGroup,
  type Item,
  isGroupKey,
  type People,
  parseAlbumItems,
  parseAlbums,
  parseFaceGroups,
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

/**
 * What `person` puts in front of the search text. Google Photos' search takes a named face group's
 * name (confirmed live 2026-10-14: "Adolf Engelbrecht" found that group's photos), so:
 * - a face-group key becomes its group's name, from the groups `photos_people` read, or read here
 *   with `yQelMe` (page by page, until the key is found) when it has not been;
 * - a name is used as given, spelled as its group has it when a group read so far has that name.
 * An unnamed group has nothing to search by: no call that lists one face group's items is known
 * (docs/page-notes.md, "Search by person"), so that is refused with the reason.
 */
async function personText(
  photos: Photos,
  person: string,
): Promise<{ name: string } | { refusal: string }> {
  if (!isGroupKey(person)) {
    const wanted = person.toLocaleLowerCase();
    const known = [...photos.people.values()].find(
      (group) => group.name !== "" && group.name.toLocaleLowerCase() === wanted,
    );
    return { name: known?.name ?? person };
  }
  let group = photos.people.get(person);
  const notes: string[] = [];
  if (group === undefined) {
    await readFaceGroups(photos, notes, (groups) => groups.some((each) => each.key === person));
    group = photos.people.get(person);
  }
  if (group === undefined) {
    return {
      refusal: [
        `No face group with the key ${person} was found (photos_people's first ${MAX_PAGES} pages). Pass the person's name instead, or a key photos_people listed.`,
        ...notes,
      ].join("\n"),
    };
  }
  if (group.name === "") {
    return {
      refusal: `The face group ${person} has no name, and Google Photos' search finds people only by name; no call that lists one face group's items is known yet (docs/page-notes.md, "Search by person"). Ask the reader to name the group in Google Photos, or search by text without person.`,
    };
  }
  return { name: group.name };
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
  const who = person === undefined ? undefined : await personText(photos, person);
  if (who !== undefined && "refusal" in who) return who.refusal;
  const asked = who === undefined ? query : `${who.name} ${query}`;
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

type GroupsRead = {
  groups: FaceGroup[];
  /** Google Photos said there are more pages than were read. */
  more: boolean;
};

/**
 * Reads face groups with `yQelMe`, one page at a time (the page token goes back in the payload),
 * until `enough` says so, the last page, or `MAX_PAGES`. Each group is kept in `photos.people`.
 * A refusal or an error status is a finding for `notes` and ends the reading with what was read;
 * a 429 or a sign-in is thrown, so no more calls are made.
 */
async function readFaceGroups(
  photos: Photos,
  notes: string[],
  enough: (groups: FaceGroup[]) => boolean,
): Promise<GroupsRead> {
  const groups: FaceGroup[] = [];
  let token: string | null = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    let value: unknown;
    try {
      value = await photos.rpc(RPC.people, peoplePayload(token), "/people");
    } catch (caught) {
      const finding =
        caught instanceof PhotosError &&
        (caught.kind === "refused" || caught.kind === "failed") &&
        !caught.message.includes("(429)");
      if (!finding) throw caught;
      notes.push(`${RPC.people} page ${page} gave nothing: ${caught.message}`);
      return { groups, more: false };
    }
    const read = parseFaceGroups(value);
    for (const group of read.groups) photos.people.set(group.key, group);
    groups.push(...read.groups);
    notes.push(
      `${RPC.people} page ${page} answered ${outline(value)}, with ${read.groups.length} face groups.`,
    );
    token = read.groups.length === 0 ? null : read.next;
    if (token === null || enough(groups)) break;
  }
  return { groups, more: token !== null };
}

/**
 * What one `/people` page block holds and which of it is taken: a block a face-groups rpcid made
 * (`trusted`) is read with yQelMe's own shape first and with the looser guess after; an untrusted
 * block's entries are only counted.
 */
function pageBlock(data: unknown, trusted: boolean): { taken: FaceGroup[]; what: string } {
  const groups = trusted ? parseFaceGroups(data).groups : [];
  if (groups.length > 0) return { taken: groups, what: `${groups.length} face groups` };
  const read = parsePeople([data]);
  const taken = trusted ? read.people.map((each) => ({ ...each, approxCount: null })) : [];
  const what =
    read.people.length + read.accounts.length === 0
      ? "nothing shaped like a person"
      : `${counted(read)}${trusted || read.people.length === 0 ? "" : ", not taken: no face-groups rpcid made it"}`;
  return { taken, what };
}

/**
 * The face groups in the `/people` page's server-rendered data, taken only from blocks a
 * face-groups rpcid produced: live, the page held the accounts the library is shared with in a
 * block no rpcid names, and those are never people. Every block is named in `notes`.
 */
async function peopleFromPage(photos: Photos, notes: string[]): Promise<FaceGroup[]> {
  const html = await photos.page("/people");
  const requests = dataRequests(html);
  const blocks = [...initData(html)];
  const rpcids = [...new Set([...requests.values()].map((each) => each.rpcid))];
  photos.deps.api.log("people_rpc", { rpcids: rpcids.join(","), blocks: blocks.length });
  const found: FaceGroup[] = [];
  const seen: string[] = [];
  for (const [key, data] of blocks) {
    const rpcid = requests.get(key)?.rpcid ?? "";
    const block = pageBlock(data, CLUSTER_RPCIDS.includes(rpcid));
    found.push(...block.taken);
    seen.push(`${key} (${rpcid === "" ? "no rpcid" : `rpcid ${rpcid}`}): ${block.what}`);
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
  const read = await readFaceGroups(photos, notes, (groups) => groups.length >= limit);
  let found = read.groups;
  if (found.length === 0) {
    found = await peopleFromPage(photos, notes);
    for (const group of found) photos.people.set(group.key, group);
  }
  const unique = [...new Map(found.map((each) => [each.key, each])).values()];
  const shown = unique.slice(0, limit);
  if (shown.length === 0) {
    return [
      "No face groups could be read from Google Photos. The face-groups answer's shape was confirmed live on 2026-10-14 (docs/page-notes.md, People), so it may have changed since; do not present any account or sharing partner as a person.",
      ...notes,
      `To look at the raw answer, call photos_api with rpcid ${RPC.people}, payload ${JSON.stringify(peoplePayload())} and sourcePath /people.`,
    ].join("\n");
  }
  const lines = shown.map((each) => {
    const count = each.approxCount === null ? "" : ` | about ${each.approxCount} items`;
    return `- ${each.key} | ${each.name === "" ? "(no name)" : each.name}${count}`;
  });
  const capped = unique.length > limit || (unique.length === limit && read.more);
  const more = capped
    ? "\nGoogle Photos has more face groups than listed here; raise limit (up to 200) to see more."
    : read.more
      ? `\nGoogle Photos has more face groups than listed here (one call reads at most ${MAX_PAGES} pages of them).`
      : "";
  return (
    [
      `${shown.length} people and pets (key | name | approx. item count, not exact). To find someone's photos, call photos_search with person set to their name or key (a key works only for a named group).`,
      ...lines,
    ].join("\n") + more
  );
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
