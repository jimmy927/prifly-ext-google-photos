import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { framed, PICTURE, rawItem } from "./fake-helper";
import { type Rig, rig } from "./rig";

let world: Rig | null = null;
afterEach(async () => {
  await world?.stop();
  world = null;
});

const KITTEN = "AF1QipKitten000000001";
const KITTEN2 = "AF1QipKitten000000002";
const OLD = "AF1QipKittenOld000003";
const CLIP = "AF1QipKittenClip00004";

async function searchWorld(): Promise<Rig> {
  const w = await rig();
  w.helper.rpcs["EzkLib"] = (payload) => {
    const [query, , pageId] = payload as [string, null, string | null];
    if (query === "") return [[], null];
    if (pageId === null) {
      return [
        [
          rawItem(KITTEN, { taken: Date.UTC(2025, 6, 1) }),
          rawItem(OLD, { taken: Date.UTC(2019, 0, 1) }),
        ],
        "page-2",
      ];
    }
    return [[rawItem(KITTEN2, { taken: Date.UTC(2025, 7, 20) })], null];
  };
  world = w;
  return w;
}

describe("photos_search", () => {
  test("sends the query, lists keys and dates, and saves small thumbnails", async () => {
    const w = await searchWorld();
    const answer = await w.fake.callTool("photos_search", { query: "kittens", limit: 3 });
    const sent = w.helper.rpcCalls("EzkLib");
    expect(sent.map((call) => call.payload)).toEqual([
      ["kittens", null, null],
      ["kittens", null, "page-2"],
    ]);
    expect(new URL(sent[0]?.request.url ?? "").searchParams.get("source-path")).toBe(
      "/search/kittens",
    );
    expect(answer).toContain('3 items for "kittens"');
    expect(answer).toContain(
      `- ${KITTEN} | taken 2025-07-01 00:00 | 4032x3024 | photo | thumbnail `,
    );
    const thumbs = w.helper.pictureCalls().map((call) => call.request.url);
    expect(thumbs).toContain(`https://lh3.googleusercontent.com/pw/${KITTEN}=w256-h256-c`);
    const path = join(w.scratch, "google-photos", "thumbs", `2025-07-01-${KITTEN.slice(-10)}.jpg`);
    expect(readFileSync(path).toString("base64")).toBe(PICTURE);
    expect(answer).toContain(path);
  });

  test("person goes in front of the text, and the date range filters by day taken", async () => {
    const w = await searchWorld();
    const answer = await w.fake.callTool("photos_search", {
      query: "kittens",
      person: "Anna",
      from: "2025-06-01",
      to: "2025-08-31",
      thumbnails: false,
    });
    expect(w.helper.rpcCalls("EzkLib")[0]?.payload).toEqual(["Anna kittens", null, null]);
    expect(answer).toContain(KITTEN);
    expect(answer).toContain(KITTEN2);
    expect(answer).not.toContain(OLD);
    expect(w.helper.pictureCalls()).toHaveLength(0);
  });

  test("reads at most three pages", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["EzkLib"] = () => [[rawItem(OLD, { taken: Date.UTC(2019, 0, 1) })], "again"];
    const answer = await w.fake.callTool("photos_search", { query: "x", from: "2025-01-01" });
    expect(w.helper.rpcCalls("EzkLib")).toHaveLength(3);
    expect(answer).toContain("Nothing found");
  });

  test("a bad day is refused before anything is sent", async () => {
    const w = await searchWorld();
    await expect(
      w.fake.callTool("photos_search", { query: "kittens", from: "summer" }),
    ).rejects.toThrow("YYYY-MM-DD");
    expect(w.helper.calls).toHaveLength(0);
  });
});

describe("photos_recent", () => {
  test("first call lists the newest, later calls only what was uploaded since; the cursor is kept", async () => {
    const w = await rig();
    world = w;
    let uploads = [rawItem("r2", { uploaded: 2000 }), rawItem("r1", { uploaded: 1000 })];
    w.helper.rpcs["EzkLib"] = () => [uploads, "more"];
    const first = await w.fake.callTool("photos_recent", {});
    expect(w.helper.rpcCalls("EzkLib")[0]?.payload).toEqual(["", [[4, "ra", 0, 0]], null]);
    expect(first).toContain("First look");
    expect(first).toContain("- r2 |");
    const saved = JSON.parse(readFileSync(join(w.folder, "state.json"), "utf8"));
    expect(saved).toEqual({ recentCursorMs: 2000 });

    uploads = [rawItem("r3", { uploaded: 3000 }), ...uploads];
    const second = await w.fake.callTool("photos_recent", {});
    expect(second).toContain("1 item added since the last look");
    expect(second).toContain("- r3 |");
    expect(second).not.toContain("- r2 |");
    expect(w.helper.rpcCalls("EzkLib")).toHaveLength(2);

    expect(await w.fake.callTool("photos_recent", {})).toBe(
      "Nothing new in Google Photos since the last look.",
    );
  });
});

test("photos_recent: an item without an upload time is not listed again after the first look", async () => {
  const w = await rig();
  world = w;
  const undated = rawItem("u1", { uploaded: 5000 });
  undated[5] = null;
  w.helper.rpcs["EzkLib"] = () => [[rawItem("r1", { uploaded: 1000 }), undated], null];
  expect(await w.fake.callTool("photos_recent", {})).toContain("- u1 |");
  expect(await w.fake.callTool("photos_recent", {})).toBe(
    "Nothing new in Google Photos since the last look.",
  );
});

describe("photos_albums", () => {
  test("lists albums, then an album's items with its auth key", async () => {
    const w = await rig();
    world = w;
    const extras = { "72930366": [null, "Cats", [], 2, true, "auth-9"] };
    w.helper.rpcs["Z5xsfc"] = () => [[["alb1", ["https://x"], extras]], null];
    w.helper.rpcs["snAcKc"] = () => [null, [rawItem(KITTEN)], null, ["alb1", "Cats"]];
    const list = await w.fake.callTool("photos_albums", {});
    expect(list).toContain("- alb1 | Cats | 2 items | shared");
    const items = await w.fake.callTool("photos_albums", { album: "alb1" });
    expect(w.helper.rpcCalls("snAcKc")[0]?.payload).toEqual(["alb1", null, null, "auth-9"]);
    expect(items).toContain(`1 items in "Cats"`);
    expect(items).toContain(KITTEN);
  });
});

/** The two entries the live `/people` page held (2026-10-14): the reader and their partner. */
const ACCOUNTS_BLOCK = `AF_initDataCallback({key: 'ds:0', hash: '1', data:[[["AF1QipMakSfH-CIWYPqmU6_jjf7UBNfL",["https://lh3.googleusercontent.com/a/me"]],["AF1QipM5PI8hw22sO9kDQyVDtsntiOgn",["https://lh3.googleusercontent.com/a/partner"],"partner@example.com"]]], sideChannel: {}});`;

describe("photos_people", () => {
  test("reads the face groups with yQelMe from the people page's path", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["yQelMe"] = () => [
      [
        [
          "AF1QipFaceGroupAnna00001",
          ["https://photos.fife.usercontent.google.com/pw/anna"],
          "Anna",
        ],
        ["AF1QipFaceGroupPet000002", ["https://photos.fife.usercontent.google.com/pw/pet"]],
      ],
      null,
    ];
    const answer = await w.fake.callTool("photos_people", {});
    const sent = w.helper.rpcCalls("yQelMe");
    expect(sent.map((call) => call.payload)).toEqual([[null, null, null, [[1, null, 1]]]]);
    expect(new URL(sent[0]?.request.url ?? "").searchParams.get("source-path")).toBe("/people");
    expect(answer).toContain("2 people and pets");
    expect(answer).toContain("- AF1QipFaceGroupAnna00001 | Anna");
    expect(answer).toContain("- AF1QipFaceGroupPet000002 | (no name)");
    expect(w.helper.pageCalls().map((call) => new URL(call.request.url).pathname)).toEqual(["/"]);
  });

  test("takes face groups from a page block a face-groups rpcid produced", async () => {
    const w = await rig();
    world = w;
    w.helper.pages["/people"] = {
      status: 200,
      body: `<script>var AF_dataServiceRequests = {'ds:1' : {id:'yQelMe',request:[]}};</script><script>AF_initDataCallback({key: 'ds:1', hash: '1', data:[[["AF1QipPersonAnna000001",["https://lh3.googleusercontent.com/f"],"Anna"]]], sideChannel: {}});</script>`,
    };
    const answer = await w.fake.callTool("photos_people", {});
    expect(answer).toContain("- AF1QipPersonAnna000001 | Anna");
  });

  test("never lists the sharing accounts as people, and says what it saw", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcReplies.push({ status: 200, body: framed("yQelMe", [[], null]) });
    w.helper.pages["/people"] = {
      status: 200,
      body: `<script>${ACCOUNTS_BLOCK}</script><script>var x = {"rpc":"sCpehe"};</script>`,
    };
    const answer = await w.fake.callTool("photos_people", {});
    expect(answer).toContain("No face groups could be read");
    expect(answer).not.toContain("AF1QipMakSfH-CIWYPqmU6_jjf7UBNfL");
    expect(answer).not.toContain("partner@example.com");
    expect(answer).toContain("yQelMe answered a list of 2, with 0 face-group entries.");
    expect(answer).toContain(
      "ds:0 (no rpcid): 0 face-group entries and 2 account entries (skipped)",
    );
    expect(answer).toContain("Face-groups rpcids named in the page: sCpehe.");
    expect(answer).toContain("call photos_api with rpcid yQelMe");
  });

  test("a refused face-groups call still reads the page and says why", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcReplies.push({
      status: 200,
      body: `)]}'\n\n[["wrb.fr","yQelMe",null,null,null,[3],"generic"]]\n`,
    });
    w.helper.pages["/people"] = { status: 200, body: "<html></html>" };
    const answer = await w.fake.callTool("photos_people", {});
    expect(answer).toContain("yQelMe gave nothing:");
    expect(answer).toContain("The /people page has no data blocks.");
    expect(answer).toContain("Face-groups rpcids named in the page: none.");
  });

  test("a redirect of the people page, the home page signed in, is not a sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.pages["/people"] = { status: 302, body: "" };
    const answer = await w.fake.callTool("photos_people", {});
    expect(answer).toContain("redirected /people elsewhere");
    expect(answer).not.toContain("sign in");
    expect(w.helper.pageCalls().map((call) => new URL(call.request.url).pathname)).toEqual([
      "/",
      "/people",
    ]);
  });
});

describe("photos_download", () => {
  test("originals take =d, resized =w…-h…, into the scratchpad's google-photos/", async () => {
    const w = await searchWorld();
    await w.fake.callTool("photos_search", { query: "kittens", thumbnails: false });
    w.helper.pictureReplies.push({
      status: 200,
      headers: {
        "content-type": "image/jpeg",
        "content-disposition": 'inline;filename="IMG_1.JPG"',
      },
      bodyBase64: PICTURE,
    });
    const original = await w.fake.callTool("photos_download", { ids: [KITTEN] });
    const resized = await w.fake.callTool("photos_download", { ids: [KITTEN2], size: 1600 });
    const urls = w.helper.pictureCalls().map((call) => call.request.url);
    expect(urls).toEqual([
      `https://lh3.googleusercontent.com/pw/${KITTEN}=d`,
      `https://lh3.googleusercontent.com/pw/${KITTEN2}=w1600-h1600`,
    ]);
    const dir = join(w.scratch, "google-photos");
    expect(original).toContain(join(dir, "2025-07-01-IMG_1.jpg"));
    expect(resized).toContain(join(dir, `2025-08-20-${KITTEN2.slice(-10)}.jpg`));
    expect(existsSync(join(dir, "2025-07-01-IMG_1.jpg"))).toBe(true);
    expect(w.helper.rpcCalls("VrseUb")).toHaveLength(0);
  });

  test("items on photos.fife.usercontent.google.com (as live) get thumbnails and downloads", async () => {
    const w = await rig();
    world = w;
    const fife = { host: "photos.fife.usercontent.google.com" };
    w.helper.rpcs["EzkLib"] = () => [
      [rawItem(KITTEN, { ...fife, taken: Date.UTC(2025, 6, 1) }), rawItem(KITTEN2, fife)],
      "",
    ];
    const found = await w.fake.callTool("photos_search", { query: "cat" });
    expect(found).not.toContain("no thumbnail");
    await w.fake.callTool("photos_download", { ids: [KITTEN] });
    await w.fake.callTool("photos_download", { ids: [KITTEN2], size: 1600 });
    expect(w.helper.pictureCalls().map((call) => call.request.url)).toEqual([
      `https://${fife.host}/pw/${KITTEN}=w256-h256-c`,
      `https://${fife.host}/pw/${KITTEN2}=w256-h256-c`,
      `https://${fife.host}/pw/${KITTEN}=d`,
      `https://${fife.host}/pw/${KITTEN2}=w1600-h1600`,
    ]);
    expect(
      existsSync(join(w.scratch, "google-photos", `2025-07-01-${KITTEN.slice(-10)}.jpg`)),
    ).toBe(true);
  });

  test("an unknown key is looked up once; a video is skipped unless asked", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["VrseUb"] = (payload) => {
      const key = (payload as string[])[0] ?? "";
      return [rawItem(key, { video: key === CLIP }), "https://dl"];
    };
    const answer = await w.fake.callTool("photos_download", { ids: [KITTEN, CLIP], dir: w.folder });
    expect(w.helper.rpcCalls("VrseUb").map((call) => call.payload)).toEqual([
      [KITTEN, null, null, null, null],
      [CLIP, null, null, null, null],
    ]);
    expect(answer).toContain(`- ${CLIP} | video, not downloaded`);
    await w.fake.callTool("photos_download", { ids: [CLIP], dir: w.folder, videos: true });
    expect(
      w.helper
        .pictureCalls()
        .map((call) => call.request.url)
        .at(-1),
    ).toBe(`https://lh3.googleusercontent.com/pw/${CLIP}=dv`);
  });

  test("a picture the Helper refuses (off the declared sites) fails that item, not the sign-in", async () => {
    const w = await searchWorld();
    await w.fake.callTool("photos_search", { query: "kittens", thumbnails: false });
    w.helper.failNext("refused");
    const answer = await w.fake.callTool("photos_download", { ids: [KITTEN, KITTEN2] });
    expect(answer).toContain(`- ${KITTEN} | failed: The browser refused to fetch the picture`);
    expect(answer).toContain("lh3.googleusercontent.com");
    expect(answer).toContain(`2025-08-20-${KITTEN2.slice(-10)}.jpg`);
    expect(answer).not.toContain("sign in");
    expect(w.fake.statuses.some((text) => text.startsWith("Signed out"))).toBe(false);
  });

  test("without a scratchpad or dir it says so", async () => {
    const w = await rig({ scratchpad: false });
    world = w;
    await expect(w.fake.callTool("photos_download", { ids: [KITTEN] })).rejects.toThrow(
      "pass `dir`",
    );
  });
});

describe("photos_api", () => {
  test("a read-only rpcid runs at once and returns the raw answer", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["EzwWhf"] = () => [null, null, null, null, null, null, [10, 20]];
    const answer = await w.fake.callTool("photos_api", { rpcid: "EzwWhf", payload: [] });
    expect(answer).toContain("EzwWhf (read-only: storage quota) answered:");
    expect(answer).toContain("[10,20]");
    expect(w.fake.confirms).toHaveLength(0);
  });

  test("any other rpcid is confirmed first; cancel sends nothing", async () => {
    const w = await rig();
    world = w;
    w.fake.confirmAnswer.value = false;
    const answer = await w.fake.callTool("photos_api", {
      rpcid: "XwAOJf",
      payload: [null, 1, ["dedup-1"], 3],
    });
    expect(answer).toBe("Not done: you cancelled. Nothing was sent to Google Photos.");
    expect(w.fake.confirms[0]?.summary).toContain("move items to the trash");
    expect(w.fake.confirms[0]?.details).toContain('"dedup-1"');
    expect(w.helper.rpcCalls()).toHaveLength(0);
  });

  test("a confirmed write is sent once, never retried by the Helper", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["OXvT9d"] = () => ["new-album"];
    const answer = await w.fake.callTool("photos_api", {
      rpcid: "OXvT9d",
      payload: '["Test", null, 2]',
    });
    expect(w.fake.confirms).toHaveLength(1);
    expect(answer).toContain("confirmed by the reader");
    const sent = w.helper.rpcCalls("OXvT9d");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toEqual(["Test", null, 2]);
    expect(sent[0]?.options["retry"]).toBe("never");
  });

  test("a confirmed write that Google answers 400 is not sent again", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcReplies.push({ status: 400, body: "" });
    const answer = await w.fake.callTool("photos_api", { rpcid: "OXvT9d", payload: ["Test"] });
    expect(answer).toBe("Google Photos answered 400 to OXvT9d.");
    expect(w.helper.rpcCalls("OXvT9d")).toHaveLength(1);
    expect(w.helper.pageCalls()).toHaveLength(1);
  });

  test("without api.confirm a write is refused", async () => {
    const w = await rig({ confirm: false });
    world = w;
    const answer = await w.fake.callTool("photos_api", { rpcid: "XwAOJf", payload: [] });
    expect(answer).toContain("Not done");
    expect(w.helper.calls).toHaveLength(0);
  });
});
