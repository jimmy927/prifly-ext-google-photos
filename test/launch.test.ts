import { afterEach, expect, test } from "bun:test";
import { mkdir, readdir, utimes } from "node:fs/promises";
import { join } from "node:path";
import { NOTHING } from "../pick";
import { PICKER_SCOPE } from "../picker";
import { KEEP_MS } from "../store";
import { PHOTO } from "./fake-picker";
import { cleanup, module, rig } from "./rig";

afterEach(cleanup);

const HOW = { again: false };

test("the module fits the contract and the manifest asks for exactly the picker scope", async () => {
  const manifest: unknown = await Bun.file(
    join(import.meta.dir, "../prifly-extension.json"),
  ).json();
  expect(manifest).toMatchObject({
    id: "google-photos",
    name: "Google Photos",
    connections: [{ provider: "google", scopes: [PICKER_SCOPE] }],
    launch: [{ id: "pick", label: "From Google Photos…" }],
  });
  expect(PICKER_SCOPE).toBe("https://www.googleapis.com/auth/photospicker.mediaitems.readonly");
  const r = await rig();
  expect(r.fake.tools().map((tool) => tool.name)).toEqual(["photos_pick"]);
});

test("the launcher offers the pick, or connecting when no connection has the scope", async () => {
  const connected = await rig();
  expect(await module.choices?.("pick", "")).toMatchObject([
    { key: "pick", title: "Pick photos in your browser…" },
  ]);
  expect(connected.fake.opened).toEqual([]);

  const none = await rig({ accounts: [] });
  expect(await module.choices?.("pick", "")).toMatchObject([
    { key: "connect", title: "Connect Google Photos…" },
  ]);
  const launch = await module.launch?.("pick", "connect", "", HOW);
  expect(launch).toMatchObject({ prompt: "", message: expect.stringContaining("connected as") });
  expect(none.connections.accounts[0]?.scopes).toEqual([PICKER_SCOPE]);
});

test("connecting that fails gives an empty prompt and the reason", async () => {
  const r = await rig({ accounts: [] });
  r.connections.connections.signIn = async () => ({ ok: false, message: "Nope." });
  expect(await module.launch?.("pick", "connect", "", HOW)).toEqual({
    prompt: "",
    message: "Nope.",
  });
});

test("launch returns at once; launched picks and prompts the session with the paths", async () => {
  const r = await rig({ picker: { items: [PHOTO, { ...PHOTO, id: "p2", filename: "b.png" }] } });
  const launch = await module.launch?.("pick", "pick", " crop them ", HOW);
  expect(launch?.name).toBe("Google Photos pick");
  expect(launch?.prompt).toContain("The reader adds: crop them");
  expect(r.picker.created).toEqual([]);

  await module.launched?.("pick", "pick", "session-77");
  await r.settle();
  expect(r.picker.created).toEqual(["20"]);
  const dir = join(r.folder, "picks", "p1");
  expect(r.fake.prompts).toEqual([
    {
      session: "session-77",
      text:
        "The reader picked 2 photos in Google Photos. Saved as:\n" +
        `${dir}/01-IMG_0001.jpg · 4032x3024 · taken 2026-09-14 · image/jpeg\n` +
        `${dir}/02-b.jpg · 4032x3024 · taken 2026-09-14 · image/jpeg`,
    },
  ]);
  expect(await readdir(dir)).toHaveLength(2);
  expect(r.picker.deleted).toEqual(["sess-1"]);
});

test("the chip shows on the launched session, and nothing picked is told to it", async () => {
  const r = await rig({
    picker: { items: [], timeoutIn: "10s", pollsUntilPicked: Infinity },
    onSleep: (n, self) => {
      if (n === 1) {
        expect(Object.keys(self.fake.shown.at(-1)?.bySession ?? {})).toEqual(["session-77"]);
      }
    },
  });
  await module.launched?.("pick", "pick", "session-77");
  await r.settle();
  expect(r.fake.prompts).toEqual([{ session: "session-77", text: NOTHING }]);
  expect(Object.values(r.fake.shown.at(-1)?.bySession ?? {}).flat()).toEqual([]);
});

test("a launched pick that fails tells the session why", async () => {
  const r = await rig({ picker: { error: { on: "create", status: 403, message: "API off" } } });
  await module.launched?.("pick", "pick", "session-77");
  await r.settle();
  expect(r.fake.prompts).toEqual([
    { session: "session-77", text: "Google Photos answered 403: API off" },
  ]);
});

test("other launch keys start nothing", async () => {
  const r = await rig();
  await module.launched?.("pick", "connect", "session-77");
  await r.settle();
  expect(r.picker.created).toEqual([]);
});

test("activate prunes launch picks older than seven days and keeps the rest", async () => {
  const r = await rig({
    beforeActivate: async (folder) => {
      const old = join(folder, "picks", "old");
      await mkdir(old, { recursive: true });
      await mkdir(join(folder, "picks", "fresh"), { recursive: true });
      const past = new Date(Date.now() - KEEP_MS - 60_000);
      await utimes(old, past, past);
    },
  });
  expect(await readdir(join(r.folder, "picks"))).toEqual(["fresh"]);
  expect(r.fake.logs).toContainEqual({ event: "activated", fields: { pruned: 1 } });
});
