/**
 * A fake Google for the Picker API: photospicker.googleapis.com and the
 * lh3.googleusercontent.com download host, as a `FakeProvider` for
 * `fakeConnections`. A session turns `mediaItemsSet` after N polls (or never,
 * or expires), and the fake records everything it was asked.
 */

import type { Timing } from "../picker";
import type { FakeProvider } from "./fake-api";

export type FakeItem = {
  id: string;
  type?: "PHOTO" | "VIDEO";
  filename: string;
  mimeType: string;
  width?: number;
  height?: number;
  createTime?: string;
};

export type FakePickerOptions = {
  items?: FakeItem[];
  /** Polls until the session says `mediaItemsSet`; `Infinity`: the reader never picks. */
  pollsUntilPicked?: number;
  pollInterval?: string;
  timeoutIn?: string;
  expireTime?: string;
  /** Items per page of `mediaItems`. */
  pageSize?: number;
  /** Makes the named call answer an error status, Google's way. */
  error?: {
    on: "create" | "poll" | "list" | "download" | "delete";
    status: number;
    message: string;
  };
  /** Called at the start of each poll, with the poll's number from 1. */
  onPoll?: (n: number) => void;
};

export type FakePicker = {
  provider: FakeProvider;
  /** `pickingConfig.maxItemCount` of each session made. */
  created: string[];
  polls: number;
  deleted: string[];
  /** The `pageToken` of each list call ("" for the first). */
  pages: string[];
  /** Each download's url. */
  downloads: string[];
};

export const PHOTO: FakeItem = {
  id: "p1",
  filename: "IMG_0001.HEIC",
  mimeType: "image/heic",
  width: 4032,
  height: 3024,
  createTime: "2026-09-14T10:11:12Z",
};

const errorOf = (status: number, message: string) =>
  Response.json({ error: { code: status, message } }, { status });

function maxItemCountOf(body: unknown): string {
  if (typeof body !== "object" || body === null || !("pickingConfig" in body)) return "";
  const config = body.pickingConfig;
  if (typeof config !== "object" || config === null || !("maxItemCount" in config)) return "";
  return String(config.maxItemCount);
}

export function fakePicker(options: FakePickerOptions = {}): FakePicker {
  const items = options.items ?? [PHOTO];
  const picker: FakePicker = {
    provider: () => new Response(""),
    created: [],
    polls: 0,
    deleted: [],
    pages: [],
    downloads: [],
  };
  const fails = (on: NonNullable<FakePickerOptions["error"]>["on"]) =>
    options.error?.on === on ? errorOf(options.error.status, options.error.message) : null;
  const sessionJson = (picked: boolean) => ({
    id: "sess-1",
    pickerUri: "https://photos.google.com/picker/sess-1",
    pollingConfig: {
      pollInterval: options.pollInterval ?? "5s",
      timeoutIn: options.timeoutIn ?? "1800s",
    },
    ...(options.expireTime === undefined ? {} : { expireTime: options.expireTime }),
    mediaItemsSet: picked,
  });

  const mediaItems = (url: URL) => {
    const size = options.pageSize ?? 100;
    const token = url.searchParams.get("pageToken") ?? "";
    picker.pages.push(token);
    const start = token === "" ? 0 : Number(token);
    const page = items.slice(start, start + size);
    const next = start + size < items.length ? String(start + size) : undefined;
    return Response.json({
      mediaItems: page.map((item) => ({
        id: item.id,
        createTime: item.createTime ?? "2026-09-14T10:11:12Z",
        type: item.type ?? "PHOTO",
        mediaFile: {
          baseUrl: `https://lh3.googleusercontent.com/pw/${item.id}`,
          mimeType: item.mimeType,
          filename: item.filename,
          mediaFileMetadata: { width: item.width, height: item.height },
        },
      })),
      ...(next === undefined ? {} : { nextPageToken: next }),
    });
  };

  const photospicker = (request: Request, url: URL) => {
    if (url.pathname === "/v1/sessions" && request.method === "POST") {
      return fails("create") ?? created(request);
    }
    if (url.pathname === "/v1/mediaItems") return fails("list") ?? mediaItems(url);
    if (url.pathname === "/v1/sessions/sess-1" && request.method === "DELETE") {
      picker.deleted.push("sess-1");
      return fails("delete") ?? new Response("{}");
    }
    if (url.pathname === "/v1/sessions/sess-1") {
      picker.polls++;
      options.onPoll?.(picker.polls);
      return (
        fails("poll") ?? Response.json(sessionJson(picker.polls >= (options.pollsUntilPicked ?? 2)))
      );
    }
    return new Response("not found", { status: 404 });
  };
  const created = (_request: Request) => Response.json(sessionJson(false));

  picker.provider = async (request) => {
    const url = new URL(request.url);
    if (url.hostname === "photospicker.googleapis.com") {
      if (request.method === "POST") {
        picker.created.push(maxItemCountOf(await request.clone().json()));
      }
      return photospicker(request, url);
    }
    if (url.hostname === "lh3.googleusercontent.com") {
      picker.downloads.push(request.url);
      const failed = fails("download");
      if (failed !== null) return failed;
      const jpeg = !request.url.endsWith("=d") && !request.url.endsWith("=dv");
      return new Response(`bytes of ${request.url}`, {
        headers: { "Content-Type": jpeg ? "image/jpeg" : "image/heic" },
      });
    }
    return new Response("not found", { status: 404 });
  };
  return picker;
}

/** A clock that only moves when something sleeps; `onSleep` runs at each sleep, from 1. */
export function fakeTiming(onSleep?: (n: number) => void): { timing: Timing; slept: number[] } {
  let now = 1_000_000;
  const slept: number[] = [];
  const timing: Timing = {
    now: () => now,
    sleep: async (ms, signal) => {
      slept.push(ms);
      onSleep?.(slept.length);
      if (!signal.aborted) now += ms;
    },
  };
  return { timing, slept };
}
