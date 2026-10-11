import { afterEach, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { signInAgainText } from "../account";
import { CLICK_CHIP, NOTHING } from "../pick";
import { PICKER_SCOPE } from "../picker";
import { NO_FOLDER } from "../tool";
import { CHIP_LABEL } from "../waiting";
import { PHOTO } from "./fake-picker";
import { cleanup, GOOGLE, type Rig, rig } from "./rig";

afterEach(cleanup);

const pick = (r: Rig, args: Record<string, unknown> = {}) => r.fake.callTool("photos_pick", args);

/** The chips on the banners at the last `show`, flattened. */
const chipsNow = (r: Rig) => Object.values(r.fake.shown.at(-1)?.bySession ?? {}).flat();

test("a pick saves the files into the scratchpad and says one line each", async () => {
  const r = await rig();
  const text = await pick(r);
  const dir = join(r.scratch ?? "", "google-photos-p1");
  expect(text).toBe(`${dir}/01-IMG_0001.jpg · 4032x3024 · taken 2026-09-14 · image/jpeg`);
  expect(await readFile(`${dir}/01-IMG_0001.jpg`, "utf8")).toBe(
    "bytes of https://lh3.googleusercontent.com/pw/p1=w2048-h2048",
  );
});

test("the picker opens through api.openUrl with /autoclose and the max defaults to 20", async () => {
  const r = await rig();
  await pick(r);
  expect(r.fake.opened).toEqual(["https://photos.google.com/picker/sess-1/autoclose"]);
  expect(r.picker.created).toEqual(["20"]);
  await pick(r, { max: 3 });
  expect(r.picker.created).toEqual(["20", "3"]);
});

test("downloads go through the connection's fetch with its Bearer token", async () => {
  const r = await rig();
  await pick(r);
  const downloads = r.connections.requests.filter((req) => req.url.includes("googleusercontent"));
  expect(downloads.map((req) => req.headers.get("Authorization"))).toEqual(["Bearer token-g-1-5"]);
  expect(r.picker.downloads).toEqual(["https://lh3.googleusercontent.com/pw/p1=w2048-h2048"]);
});

test("a chip shows on the calling session while it polls and is cleared after", async () => {
  const r = await rig({
    onSleep: (n, self) => {
      if (n === 1) {
        const [chip] = chipsNow(self);
        expect(chip).toMatchObject({
          key: "p1",
          label: CHIP_LABEL,
          icon: "clock",
          url: "https://photos.google.com/picker/sess-1/autoclose",
        });
        expect(chip?.actions?.map((a) => a.label)).toEqual([
          "Open the picker again",
          "Cancel the pick",
        ]);
        expect(Object.keys(self.fake.shown.at(-1)?.bySession ?? {})).toEqual(["fake-session"]);
      }
    },
  });
  await pick(r);
  expect(r.slept).toHaveLength(1);
  expect(chipsNow(r)).toEqual([]);
  expect(r.fake.shown.length).toBeGreaterThanOrEqual(2);
});

test("the session is deleted, and the chip cleared, when the pick is cancelled by the chip", async () => {
  const r = await rig({
    picker: { pollsUntilPicked: Infinity },
    onSleep: (n, self) => {
      if (n === 2) void self.fake.act("p1", "cancel");
    },
  });
  expect(await pick(r)).toBe(NOTHING);
  expect(r.picker.deleted).toEqual(["sess-1"]);
  expect(chipsNow(r)).toEqual([]);
});

test("the chip's reopen opens the picker again", async () => {
  const r = await rig({
    onSleep: (n, self) => {
      if (n === 1) void self.fake.act("p1", "reopen");
    },
  });
  await pick(r);
  expect(r.fake.opened).toEqual([
    "https://photos.google.com/picker/sess-1/autoclose",
    "https://photos.google.com/picker/sess-1/autoclose",
  ]);
  expect(await r.fake.act("p1", "reopen")).toBe("That pick is over.");
});

test("the call's own signal ends the pick too", async () => {
  const stop = new AbortController();
  const r = await rig({ picker: { pollsUntilPicked: Infinity }, onSleep: () => stop.abort() });
  expect(await r.fake.callTool("photos_pick", {}, null, { signal: stop.signal })).toBe(NOTHING);
  expect(r.picker.deleted).toEqual(["sess-1"]);
});

test("a session that times out says no photos were picked, and is deleted", async () => {
  const r = await rig({ picker: { pollsUntilPicked: Infinity, timeoutIn: "10s" } });
  expect(await pick(r)).toBe(NOTHING);
  expect(r.picker.deleted).toEqual(["sess-1"]);
  expect(chipsNow(r)).toEqual([]);
});

test("a pick that finds nothing selected says so", async () => {
  const r = await rig({ picker: { items: [] } });
  expect(await pick(r)).toBe(NOTHING);
  expect(r.picker.deleted).toEqual(["sess-1"]);
});

test("videos are listed, not downloaded, unless videos is set (then =dv)", async () => {
  const video = { id: "v1", type: "VIDEO" as const, filename: "clip.mp4", mimeType: "video/mp4" };
  const r = await rig({ picker: { items: [PHOTO, video] } });
  const text = await pick(r);
  expect(text.split("\n")[1]).toBe(
    "clip.mp4 · video, not downloaded (ask again with videos: true)",
  );
  expect(r.picker.downloads).toHaveLength(1);

  await pick(r, { videos: true });
  expect(r.picker.downloads.at(-1)).toBe("https://lh3.googleusercontent.com/pw/v1=dv");
});

test("original downloads =d and keeps the item's own type", async () => {
  const r = await rig();
  const text = await pick(r, { original: true });
  expect(r.picker.downloads).toEqual(["https://lh3.googleusercontent.com/pw/p1=d"]);
  expect(text).toContain("01-IMG_0001.heic");
  expect(text).toEndWith("image/heic");
});

test("files with the same name get their own numbers", async () => {
  const same = [
    PHOTO,
    { ...PHOTO, id: "p2" },
    { ...PHOTO, id: "p3", filename: "../../etc/x y.png" },
  ];
  const r = await rig({ picker: { items: same } });
  await pick(r);
  const files = await readdir(join(r.scratch ?? "", "google-photos-p1"));
  expect(files.sort()).toEqual(["01-IMG_0001.jpg", "02-IMG_0001.jpg", "03-x y.jpg"]);
});

test("dir overrides the scratchpad", async () => {
  const r = await rig();
  const elsewhere = join(r.folder, "elsewhere");
  const text = await pick(r, { dir: elsewhere });
  expect(text).toStartWith(join(elsewhere, "google-photos-p1"));
});

test("with no scratchpad and no dir the tool refuses, and a relative dir too", async () => {
  const r = await rig({ scratchpad: false });
  await expect(pick(r)).rejects.toThrow(NO_FOLDER);
  await expect(pick(r, { dir: "photos" })).rejects.toThrow("absolute");
  expect(r.picker.created).toEqual([]);
  await expect(pick(r, { dir: join(r.folder, "ok"), max: 0 })).rejects.toThrow("max must be");
  await expect(pick(r, { dir: join(r.folder, "ok"), videos: "yes" })).rejects.toThrow("videos");
});

/** A pick nobody finishes, with the chip's first detail line seen while it waits. */
async function unfinished(openUrl: "absent" | "refuses") {
  let firstDetail: string | undefined;
  const r = await rig({
    openUrl,
    picker: { pollsUntilPicked: Infinity, timeoutIn: "10s" },
    onSleep: (n, self) => {
      if (n === 1) firstDetail = chipsNow(self)[0]?.details[0];
    },
  });
  return { r, text: await pick(r), firstDetail };
}

test("without the open-url feature the chip is the way in, and openUrl is not called", async () => {
  const { r, text, firstDetail } = await unfinished("absent");
  expect(text).toBe(`${NOTHING} ${CLICK_CHIP}`);
  expect(firstDetail).toStartWith("Click this chip");
  expect(r.fake.opened).toEqual([]);
  expect(await r.fake.act("p1", "reopen")).toBe("That pick is over.");
});

test("an openUrl that answers false is treated like no openUrl", async () => {
  const { r, text, firstDetail } = await unfinished("refuses");
  expect(text).toBe(`${NOTHING} ${CLICK_CHIP}`);
  expect(firstDetail).toStartWith("Click this chip");
  expect(r.fake.opened).toEqual(["https://photos.google.com/picker/sess-1/autoclose"]);
});

test("reopen says to click the chip when openUrl answers false", async () => {
  let said = "";
  const r = await rig({
    openUrl: "refuses",
    onSleep: (n, self) => {
      if (n === 1) {
        void self.fake.act("p1", "reopen").then((text) => {
          said = text;
        });
      }
    },
  });
  await pick(r);
  await Bun.sleep(0);
  expect(said).toBe("Click the chip to open the picker.");
});

test("a scratchpad that throws makes the tool refuse, and dir still works", async () => {
  const r = await rig({ scratchpad: "throws" });
  await expect(pick(r)).rejects.toThrow(NO_FOLDER);
  expect(r.picker.created).toEqual([]);
  expect(await pick(r, { dir: join(r.folder, "ok") })).toContain("google-photos-p1");
});

test("with no Google connection it signs in with no options, then picks", async () => {
  const r = await rig({ accounts: [] });
  const calls: unknown[][] = [];
  const signIn = r.connections.connections.signIn;
  r.connections.connections.signIn = (...args) => {
    calls.push(args);
    return signIn(...args);
  };
  expect(await pick(r)).toContain("01-IMG_0001.jpg");
  expect(calls).toEqual([["google", [PICKER_SCOPE]]]);
  expect(r.connections.accounts[0]?.scopes).toEqual([PICKER_SCOPE]);
});

test("a connection without the scope is asked for exactly that scope", async () => {
  const other = { ...GOOGLE, id: "g-9", account: "bob@example.com", scopes: ["openid"] };
  const r = await rig({ accounts: [other] });
  const calls: unknown[][] = [];
  const signIn = r.connections.connections.signIn;
  r.connections.connections.signIn = (...args) => {
    calls.push(args);
    return signIn(...args);
  };
  expect(await pick(r)).toContain("01-IMG_0001.jpg");
  expect(calls).toEqual([["google", [PICKER_SCOPE], { connection: "g-9" }]]);
});

test("a refused sign-in ends the pick with its message", async () => {
  const r = await rig({ accounts: [] });
  r.connections.connections.signIn = async () => ({ ok: false, message: "The reader gave up." });
  expect(await pick(r)).toBe("The reader gave up.");
  expect(r.picker.created).toEqual([]);
});

test("the account argument chooses among several connections", async () => {
  const second = { ...GOOGLE, id: "g-2", account: "bob@example.com" };
  const r = await rig({ accounts: [{ ...GOOGLE }, second] });
  await pick(r, { account: "bob@example.com" });
  expect(r.connections.requests[0]?.headers.get("Authorization")).toStartWith("Bearer token-g-2");
  expect(await pick(r, { account: "carol@example.com" })).toContain(
    'No Google account "carol@example.com"',
  );
});

test("needsSignIn mid-poll ends the pick with the fixed text and no retry", async () => {
  const r = await rig({
    picker: {
      pollsUntilPicked: Infinity,
      onPoll: (n) => n === 2 && r.connections.endpoint.revoke("g-1"),
    },
  });
  expect(await pick(r)).toBe(signInAgainText("ada@example.com"));
  expect(signInAgainText("ada@example.com")).toBe(
    "Google Photos needs you to sign in again: click Sign in again on ada@example.com in Vault → Connections.",
  );
  expect(r.picker.polls).toBe(2);
  // The grant ended during the second poll; the third ask is the one that answered needsSignIn.
  expect(r.slept).toHaveLength(2);
  expect(r.connections.requests.filter((req) => req.method === "GET")).toHaveLength(2);
  expect(chipsNow(r)).toEqual([]);
});

test("an HTTP error comes back as its status and Google's message, and the session goes", async () => {
  const create = await rig({
    picker: { error: { on: "create", status: 403, message: "API off" } },
  });
  expect(await pick(create)).toBe("Google Photos answered 403: API off");
  expect(chipsNow(create)).toEqual([]);

  for (const on of ["poll", "list", "download"] as const) {
    const r = await rig({ picker: { error: { on, status: 500, message: `${on} failed` } } });
    expect(await pick(r)).toBe(`Google Photos answered 500: ${on} failed`);
    expect(r.picker.deleted).toEqual(["sess-1"]);
    expect(chipsNow(r)).toEqual([]);
  }
});

test("a session that cannot be deleted is logged, not thrown", async () => {
  const r = await rig({ picker: { error: { on: "delete", status: 500, message: "no" } } });
  expect(await pick(r)).toContain("01-IMG_0001.jpg");
  expect(r.fake.logs.some((log) => log.event === "session-not-deleted")).toBe(true);
});
