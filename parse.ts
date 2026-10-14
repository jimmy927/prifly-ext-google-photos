/**
 * Reading photos.google.com's answers: media items, pages of them, albums, one item's info, and the
 * people on the `/people` page. Array positions follow Google Photos Toolkit's parser and are
 * unverified against a live answer: see docs/page-notes.md.
 */

export type Item = {
  /** The media key: what every other call and `photos_download` take. */
  key: string;
  /**
   * The URL a size suffix is added to: `photos.fife.usercontent.google.com/pw/…` live (2026-10-14),
   * `lh3.googleusercontent.com/…` in older answers.
   */
  baseUrl: string;
  width: number | null;
  height: number | null;
  /** When it was taken, ms since the epoch; null when unknown. */
  takenMs: number | null;
  /** When it was uploaded, ms since the epoch; null when unknown. */
  uploadedMs: number | null;
  video: boolean;
};

export type Page = { items: Item[]; next: string | null };

export type Album = {
  key: string;
  title: string;
  count: number | null;
  shared: boolean;
  /** Needed to read a shared album's items; "" for the reader's own. */
  authKey: string;
};

export type ItemInfo = { item: Item; downloadUrl: string; originalUrl: string };

export type Person = { key: string; name: string; face: string };

const VIDEO_FIELD = "76647426";
const ALBUM_FIELD = "72930366";

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
};
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** The trailing object of numbered extras an item or album carries, or null. */
function extrasOf(raw: unknown[]): Record<string, unknown> | null {
  return record(raw.at(-1));
}

/** One media item: `[key, [baseUrl, w, h, …], takenMs, dedupKey, tzOffset, uploadedMs, …, extras]`. */
export function parseItem(raw: unknown): Item | null {
  const item = list(raw);
  const key = str(item[0]);
  const thumb = list(item[1]);
  const baseUrl = str(thumb[0]);
  if (key === "" || baseUrl === "") return null;
  return {
    key,
    baseUrl,
    width: num(thumb[1]),
    height: num(thumb[2]),
    takenMs: num(item[2]),
    uploadedMs: num(item[5]),
    video: extrasOf(item)?.[VIDEO_FIELD] !== undefined,
  };
}

function itemsOf(raw: unknown): Item[] {
  return list(raw).flatMap((each) => {
    const item = parseItem(each);
    return item === null ? [] : [item];
  });
}

/** A page of items (search, recently added, library): `[items, nextPageId, …]`. */
export function parsePage(value: unknown): Page {
  const page = list(value);
  const next = str(page[1]);
  return { items: itemsOf(page[0]), next: next === "" ? null : next };
}

/** A page of an album's items (`snAcKc`): `[?, items, nextPageId, [key, title, …]]`. */
export function parseAlbumItems(value: unknown): Page & { title: string } {
  const page = list(value);
  const next = str(page[2]);
  return {
    items: itemsOf(page[1]),
    next: next === "" ? null : next,
    title: str(list(page[3])[1]),
  };
}

function parseAlbum(raw: unknown): Album | null {
  const album = list(raw);
  const key = str(album[0]);
  if (key === "") return null;
  const info = list(extrasOf(album)?.[ALBUM_FIELD]);
  return {
    key,
    title: str(info[1]),
    count: num(info[3]),
    shared: info[4] === true,
    authKey: str(info[5]),
  };
}

/** A page of albums (`Z5xsfc`): `[albums, nextPageId]`. */
export function parseAlbums(value: unknown): { albums: Album[]; next: string | null } {
  const page = list(value);
  const next = str(page[1]);
  const albums = list(page[0]).flatMap((each) => {
    const album = parseAlbum(each);
    return album === null ? [] : [album];
  });
  return { albums, next: next === "" ? null : next };
}

/** One item's info (`VrseUb`): `[item, downloadUrl, …, originalUrl at 7]`. */
export function parseItemInfo(value: unknown): ItemInfo | null {
  const info = list(value);
  const item = parseItem(info[0]);
  if (item === null) return null;
  return { item, downloadUrl: str(info[1]), originalUrl: str(info[7]) };
}

/** A picture on either host Google Photos serves them from (both in the manifest's helper.sites). */
const FACE_URL =
  /^https:\/\/(lh\d\.googleusercontent\.com|photos\.fife\.usercontent\.google\.com)\//;
const KEY = /^[A-Za-z0-9_-]{20,}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The first face URL in the first two levels of an array. */
function faceIn(entry: unknown[]): string {
  for (const each of entry) {
    if (typeof each === "string" && FACE_URL.test(each)) return each;
    for (const inner of list(each)) {
      if (typeof inner === "string" && FACE_URL.test(inner)) return inner;
    }
  }
  return "";
}

/** The first short text in an entry that is neither its key nor a URL: the person's name. */
function nameIn(entry: unknown[], key: string): string {
  for (const each of entry.slice(1)) {
    if (typeof each !== "string" || each === key) continue;
    if (each.length > 0 && each.length <= 80 && !each.startsWith("http") && !KEY.test(each)) {
      return each;
    }
  }
  return "";
}

function personOf(entry: unknown[]): Person | null {
  const key = str(entry[0]);
  if (!KEY.test(key)) return null;
  const face = faceIn(entry);
  if (face === "") return null;
  return { key, name: nameIn(entry, key), face };
}

/** A media item (`[key, [url, w, h, …], takenMs, …]`), which holds a picture but is no person. */
function isMediaItem(entry: unknown[]): boolean {
  const item = parseItem(entry);
  return item !== null && item.width !== null && item.height !== null && item.takenMs !== null;
}

export type People = {
  /** Entries taken as face groups: a key, a face, and a name that is not an address. */
  people: Person[];
  /**
   * Entries shaped like a person but named by an e-mail address: the accounts the library is
   * shared with (the reader's partner), which is what the `/people` page's HTML held live.
   */
  accounts: Person[];
};

/**
 * The face groups in an answer or a page's data: arrays whose `[0]` is a key and that hold a face
 * URL. Media items are skipped. An entry named by an e-mail address is an account, not a face
 * group, and so is every entry in the same list as one (live, the unnamed reader sat beside their
 * partner's address). A guess at the shape (docs/page-notes.md, "People"); each key once, in order.
 */
export function parsePeople(blocks: Iterable<unknown>): People {
  const people = new Map<string, Person>();
  const accounts = new Map<string, Person>();
  const add = (into: Map<string, Person>, person: Person): void => {
    if (!into.has(person.key)) into.set(person.key, person);
  };
  const visit = (value: unknown, depth: number): void => {
    if (!Array.isArray(value) || depth > 8 || isMediaItem(value)) return;
    const found: Person[] = [];
    for (const each of value) {
      const person = Array.isArray(each) && !isMediaItem(each) ? personOf(each) : null;
      if (person === null) visit(each, depth + 1);
      else found.push(person);
    }
    const into = found.some((person) => EMAIL.test(person.name)) ? accounts : people;
    for (const person of found) add(into, person);
  };
  for (const block of blocks) {
    // A block that is itself one entry.
    const person = Array.isArray(block) && !isMediaItem(block) ? personOf(block) : null;
    if (person === null) visit(block, 0);
    else add(EMAIL.test(person.name) ? accounts : people, person);
  }
  return { people: [...people.values()], accounts: [...accounts.values()] };
}
