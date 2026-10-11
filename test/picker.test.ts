import { expect, test } from "bun:test";
import {
  createSession,
  deadlineOf,
  type Fetcher,
  listItems,
  parseDuration,
  poll,
  removeSession,
} from "../picker";
import { type FakePickerOptions, fakePicker, fakeTiming, PHOTO } from "./fake-picker";

/** The Picker API straight over the fake provider, no connections in between. */
function over(options: FakePickerOptions = {}) {
  const picker = fakePicker(options);
  const fetcher: Fetcher = async (url, init) => await picker.provider(new Request(url, init));
  return { picker, fetcher };
}

test("durations are read as Google writes them", () => {
  expect(parseDuration("5s")).toBe(5000);
  expect(parseDuration("3.500s")).toBe(3500);
  expect(parseDuration("1800s")).toBe(1_800_000);
  expect(parseDuration("5m")).toBeNull();
  expect(parseDuration(undefined)).toBeNull();
});

test("create asks for maxItemCount and reads the polling config", async () => {
  const { picker, fetcher } = over({ pollInterval: "3s", timeoutIn: "60s" });
  const session = await createSession(fetcher, 7);
  expect(picker.created).toEqual(["7"]);
  expect(session).toMatchObject({ id: "sess-1", pollIntervalMs: 3000, timeoutMs: 60_000 });
  expect(session.pickerUri).toBe("https://photos.google.com/picker/sess-1");
});

test("poll waits pollInterval between asks and stops at mediaItemsSet", async () => {
  const { picker, fetcher } = over({ pollsUntilPicked: 3, pollInterval: "4s" });
  const session = await createSession(fetcher, 5);
  const clock = fakeTiming();
  const end = await poll(fetcher, session, null, clock.timing, new AbortController().signal);
  expect(end).toBe("picked");
  expect(picker.polls).toBe(3);
  expect(clock.slept).toEqual([4000, 4000]);
});

test("poll gives up at timeoutIn, the last wait cut short", async () => {
  const { picker, fetcher } = over({ pollsUntilPicked: Infinity, timeoutIn: "12s" });
  const session = await createSession(fetcher, 5);
  const clock = fakeTiming();
  const deadline = deadlineOf(session, clock.timing.now());
  const end = await poll(fetcher, session, deadline, clock.timing, new AbortController().signal);
  expect(end).toBe("timeout");
  expect(clock.slept).toEqual([5000, 5000, 2000]);
  expect(picker.polls).toBe(4);
});

test("the earlier of timeoutIn and expireTime is the deadline", async () => {
  const { fetcher } = over({ timeoutIn: "1800s", expireTime: "2026-09-14T10:00:30Z" });
  const session = await createSession(fetcher, 5);
  const start = Date.parse("2026-09-14T10:00:00Z");
  expect(deadlineOf(session, start)).toBe(start + 30_000);
});

test("poll stops when the signal aborts", async () => {
  const { picker, fetcher } = over({ pollsUntilPicked: Infinity });
  const session = await createSession(fetcher, 5);
  const stop = new AbortController();
  const clock = fakeTiming((n) => n === 2 && stop.abort());
  const end = await poll(fetcher, session, null, clock.timing, stop.signal);
  expect(end).toBe("cancelled");
  expect(picker.polls).toBe(2);
});

test("list follows nextPageToken", async () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ ...PHOTO, id: `p${i}` }));
  const { picker, fetcher } = over({ items, pageSize: 2 });
  const listed = await listItems(fetcher, "sess-1");
  expect(listed.map((item) => item.id)).toEqual(["p0", "p1", "p2", "p3", "p4"]);
  expect(picker.pages).toEqual(["", "2", "4"]);
  expect(listed[0]).toMatchObject({ width: 4032, height: 3024, type: "PHOTO" });
});

test("remove deletes the session and never throws", async () => {
  const ok = over();
  expect(await removeSession(ok.fetcher, "sess-1")).toBeNull();
  expect(ok.picker.deleted).toEqual(["sess-1"]);

  const failing = over({ error: { on: "delete", status: 500, message: "boom" } });
  expect(await removeSession(failing.fetcher, "sess-1")).toBe("status 500");
  const broken: Fetcher = async () => {
    throw new Error("offline");
  };
  expect(await removeSession(broken, "sess-1")).toBe("offline");
});
