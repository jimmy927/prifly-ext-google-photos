/**
 * The rpcids the plugin calls and their payloads, and which rpcids `photos_api` may send without
 * asking. Mostly taken from Google Photos Toolkit; `EzkLib`, `Z5xsfc` and the face-groups call
 * (`yQelMe`, paging included) are confirmed live: see docs/page-notes.md.
 */

export const RPC = {
  /** Search by text, and the "recently added" view: `EzkLib`. */
  search: "EzkLib",
  /** The library by date taken: `lcxiM`. */
  library: "lcxiM",
  albums: "Z5xsfc",
  albumItems: "snAcKc",
  itemInfo: "VrseUb",
  /** Face groups (people and pets): `PhotosClusteringDataService.PhotosWebReadUserClusters`. */
  people: "yQelMe",
  /** Which files (by SHA-1) the library already holds: `swbisb`. Only reads. */
  hashMatch: "swbisb",
  /** Make a media item from an upload token (`CommitUpload`): `mdpdU`. A write. */
  commit: "mdpdU",
  addToAlbum: "E1Cajb",
  addToSharedAlbum: "laUYf",
} as const;

/** The rpcids that read face groups; data a page got from them is face groups. */
export const CLUSTER_RPCIDS: readonly string[] = [RPC.people, "sCpehe"];

export const PAGE_SIZE = 50;

export function searchPayload(query: string, pageId: string | null): unknown {
  return [query, null, pageId];
}

/** The items most recently uploaded, newest first. */
export function recentPayload(pageId: string | null): unknown {
  return ["", [[4, "ra", 0, 0]], pageId];
}

export function albumsPayload(pageId: string | null): unknown {
  return [pageId, null, null, null, 1, null, null, PAGE_SIZE, [2], 5];
}

export function albumItemsPayload(album: string, pageId: string | null, authKey: string): unknown {
  return [album, pageId, null, authKey === "" ? null : authKey];
}

/**
 * The face groups' payload, as one captured request sent it (github.com/clearminds/album-print-flow,
 * `_fetch_batchexecute_yqelme`), with the previous answer's `[0]` page token in the first slot for
 * the next page. Both confirmed live 2026-10-14: docs/page-notes.md, "People".
 */
export function peoplePayload(pageToken: string | null = null): unknown {
  return [pageToken, null, null, [[1, null, 1]]];
}

/** `E1Cajb` with an album key (GPTK `addItemsToAlbum`, `api.ts` L334-352). */
export function addToAlbumPayload(keys: string[], album: string): unknown {
  return [keys, album];
}

/** `laUYf` with an album key (GPTK `addItemsToSharedAlbum`, `api.ts` L354-372). */
export function addToSharedAlbumPayload(keys: string[], album: string): unknown {
  return [album, [2, null, keys.map((key) => [[key]]), null, null, null, [1]]];
}

export function itemInfoPayload(key: string): unknown {
  return [key, null, null, null, null];
}

/**
 * The rpcids known to only read, which `photos_api` sends at once. Anything else may change the
 * library and is confirmed by the reader first.
 */
export const READ_ONLY: Readonly<Record<string, string>> = {
  EzkLib: "search / recently added / favourites",
  lcxiM: "library by date taken",
  Z5xsfc: "albums",
  snAcKc: "an album's items",
  VrseUb: "one item's info and download URL",
  fDcn4b: "one item's extended info (file name, size)",
  EWgK9e: "several items' info",
  EzwWhf: "storage quota",
  F2A0H: "shared links",
  zy0IHe: "trash (list)",
  e9T5je: "partner-shared items (list)",
  // Named PhotosWebReadUserClusters and PhotosReadClustersById in the web client's rpc table
  // (github.com/tnc1997/dart-google-photos-internal-api-client, rpc_id.dart): reads by name.
  yQelMe: "face groups (people and pets)",
  sCpehe: "face groups by key",
};

/** The writes Google Photos Toolkit names, to say on the confirm card what a call would do. */
export const KNOWN_WRITES: Readonly<Record<string, string>> = {
  XwAOJf: "move items to the trash, or restore them",
  ycV3Nd: "remove items from an album",
  OXvT9d: "create an album",
  E1Cajb: "add items to an album",
  laUYf: "add items to a shared album",
  QD9nKf: "reorder an album",
  Ftfh0: "set or clear favourite",
  w7TP3c: "archive or unarchive",
  StLnCe: "move items to the locked folder",
  Pp2Xxe: "take items out of the locked folder",
  pLFTfd: "make a download link",
  yCLA7: "make a download token",
  dnv2s: "check a download token",
  LjmOue: "remove items from a shared album",
  V8RKJ: "save shared items to the library",
  Es7fke: "save partner-shared items to the library",
  EtUHOe: "set or delete an item's location",
  DaSgWe: "change items' dates",
  AQNOFd: "change an item's description",
  swbisb: "match items by file hash",
  // photos_upload's commit (photos-mcp `CommitUpload`, docs/page-notes.md "Uploads"). The bytes go
  // before it to `UPLOAD_PATH` (upload.ts), a write too but not an rpcid, so not a key here:
  // photos_api never sends there.
  mdpdU: "add an uploaded file to the library as a new item",
};

export const isReadOnly = (rpcid: string): boolean => Object.hasOwn(READ_ONLY, rpcid);
