/**
 * The tools every session sees as `mcp__prifly__photos_*`. Reads run at once; the only calls that
 * can change the library are `photos_upload` and `photos_api` with an rpcid off the read-only
 * list, each of which the reader confirms on a card first. A sign-in, Helper or pacing problem comes back as the tool's answer, worded for
 * the session to pass on, not as a tool failure.
 */

import type { ExtensionTool, ExtensionToolContext } from "@prifly/extension-api";
import { type Photos, PhotosError } from "./photos";
import { albums, people, recent, search } from "./tools-read";
import { MAX_UPLOAD_BYTES, MAX_UPLOADS, upload } from "./tools-upload";
import { api, download, MAX_DOWNLOADS } from "./tools-write";
import { TAKEN } from "./upload";

type Run = (
  photos: Photos,
  args: Record<string, unknown>,
  ctx: ExtensionToolContext,
) => Promise<string>;

const LIMIT = (max: number, fallback: number) => ({
  type: "integer",
  minimum: 1,
  maximum: max,
  description: `At most this many; default ${fallback}.`,
});

export const TOOL_NAMES = [
  "photos_search",
  "photos_recent",
  "photos_people",
  "photos_albums",
  "photos_download",
  "photos_api",
  "photos_upload",
] as const;

export function photosTools(current: () => Photos | null): ExtensionTool[] {
  const tool = (
    name: (typeof TOOL_NAMES)[number],
    description: string,
    properties: Record<string, unknown>,
    run: Run,
    required: string[] = [],
  ): ExtensionTool => ({
    name,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    async call(args, ctx) {
      const photos = current();
      if (photos === null) throw new Error("The Google Photos plugin is not running.");
      try {
        return await run(photos, args, ctx);
      } catch (caught) {
        if (caught instanceof PhotosError) return caught.message;
        throw caught;
      }
    },
  });
  return [
    tool(
      "photos_search",
      'Searches the reader\'s Google Photos by text, as the search box does ("kittens", "beach", a place), optionally for one person (their face-group key from photos_people, or their name as Google Photos has it) and a range of days taken. Returns media keys, dates and sizes, and saves a small square thumbnail of each to disk (paths in the answer) so you can look at them. Reads at most 3 pages. Pass the keys to photos_download.',
      {
        query: { type: "string", minLength: 1, description: "What to search for." },
        person: {
          type: "string",
          minLength: 1,
          description:
            "A person or pet to search with: a face-group key from photos_people (a named group only) or their name.",
        },
        from: { type: "string", description: "First day taken, YYYY-MM-DD." },
        to: { type: "string", description: "Last day taken, YYYY-MM-DD." },
        limit: LIMIT(30, 12),
        thumbnails: { type: "boolean", description: "Save thumbnails (default true)." },
      },
      search,
      ["query"],
    ),
    tool(
      "photos_recent",
      "Lists what was added to the reader's Google Photos since this tool was last called (the first call lists the most recently added). Remembers where it got to.",
      { limit: LIMIT(100, 30) },
      (photos, args) => recent(photos, args),
    ),
    tool(
      "photos_people",
      "Lists the people and pets Google Photos has grouped faces into (key, name and an approximate item count). Use a name or a named group's key with photos_search's person.",
      { limit: LIMIT(200, 50) },
      (photos, args) => people(photos, args),
    ),
    tool(
      "photos_albums",
      "Lists the reader's Google Photos albums (key, title, item count), or with album, the items in one album.",
      {
        album: { type: "string", minLength: 1, description: "An album key from the list." },
        limit: LIMIT(100, 50),
      },
      (photos, args) => albums(photos, args),
    ),
    tool(
      "photos_download",
      "Downloads Google Photos items by media key (from photos_search, photos_recent or photos_albums) as files: originals by default, or resized to fit a size in pixels. Into the session's scratchpad (google-photos/) unless dir is given. Videos only with videos: true.",
      {
        ids: {
          type: "array",
          items: { type: "string", minLength: 1 },
          minItems: 1,
          maxItems: MAX_DOWNLOADS,
          description: "Media keys.",
        },
        size: {
          description: '"original" (default) or the longest side in pixels, 64 to 16383.',
          anyOf: [
            { type: "string", enum: ["original"] },
            { type: "integer", minimum: 64, maximum: 16_383 },
          ],
        },
        dir: { type: "string", description: "Absolute folder to save into." },
        videos: { type: "boolean", description: "Download videos too (default false)." },
      },
      download,
      ["ids"],
    ),
    tool(
      "photos_api",
      "Calls one of photos.google.com's internal rpcids with a payload and returns the raw answer, for what the other tools do not cover. Known read-only rpcids run at once; any other is shown to the reader on a confirm card and sent only if they confirm. See docs/page-notes.md in the plugin for the rpcids and their payloads.",
      {
        rpcid: { type: "string", minLength: 4, maxLength: 12, description: "e.g. EzkLib." },
        payload: { description: "The rpc's payload, as JSON (usually an array)." },
        sourcePath: {
          type: "string",
          description: "The page the call claims to come from; default /.",
        },
      },
      (photos, args) => api(photos, args),
      ["rpcid", "payload"],
    ),
    tool(
      "photos_upload",
      `Uploads files from this computer into the reader's own Google Photos library, as they are (original bytes), and into one of their albums when album is given. Only when the reader asked for it: the reader confirms a card listing every file first, and Cancel answers "Not done: you cancelled". Takes ${TAKEN}, at most ${MAX_UPLOADS} files of at most ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB each. Answers each file's new media key, or why it failed.`,
      {
        paths: {
          type: "array",
          items: { type: "string", minLength: 1 },
          minItems: 1,
          maxItems: MAX_UPLOADS,
          description: "Absolute paths of the files.",
        },
        album: {
          type: "string",
          minLength: 1,
          description: "An album's key, or its exact title, as photos_albums listed it.",
        },
      },
      (photos, args) => upload(photos, args),
      ["paths"],
    ),
  ];
}
