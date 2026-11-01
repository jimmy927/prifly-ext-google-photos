import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { UPLOAD_SITE } from "../helper";
import { CANCELLED, MAX_UPLOADS } from "../tools-upload";
import { CHUNK, parseCreated, parseMatches, sniff, startBody } from "../upload";
import { framed, tokenFor, UPLOAD_SESSION } from "./fake-helper";
import { type Rig, rig } from "./rig";

let world: Rig | null = null;
afterEach(async () => {
  await world?.stop();
  world = null;
});

const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 4, 5,
]);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3, 4,
]);

/** The media key `mdpdU` answers for the file named `name`. */
const keyFor = (name: string): string => `AF1QipNew${Buffer.from(name).toString("hex")}`;

/** A world whose `mdpdU` makes an item for each token, and some files on disk. */
async function uploadWorld(files: Record<string, Buffer> = {}): Promise<Rig> {
  const w = await rig();
  world = w;
  w.helper.rpcs["mdpdU"] = (payload) => {
    const [[[token, name]]] = payload as [[[string, string]]];
    return [
      [[token, [keyFor(name), ["https://photos.fife.usercontent.google.com/pw/x", 1, 1]], 0]],
    ];
  };
  w.helper.rpcs["swbisb"] = () => [];
  await mkdir(join(w.folder, "in"), { recursive: true });
  for (const [name, bytes] of Object.entries(files)) {
    await writeFile(join(w.folder, "in", name), bytes);
  }
  return w;
}

const pathOf = (w: Rig, name: string): string => join(w.folder, "in", name);

describe("photos_upload: the card", () => {
  test("lists every file, its size and the reader's library, then uploads on Confirm", async () => {
    const w = await uploadWorld({ "cat.jpg": JPEG, "dog.png": PNG });
    const answer = await w.fake.callTool("photos_upload", {
      paths: [pathOf(w, "cat.jpg"), pathOf(w, "dog.png")],
    });
    expect(w.fake.confirms).toHaveLength(1);
    const card = w.fake.confirms[0];
    expect(card?.title).toBe("Google Photos: upload 2 files to your library");
    expect(card?.content).toContain("your Google Photos library (ada@example.com)");
    expect(card?.content).toContain("- cat.jpg, 1 KB");
    expect(card?.content).toContain("- dog.png, 1 KB");
    expect(card?.content).not.toContain("mdpdU");
    expect(card?.details).toContain(pathOf(w, "cat.jpg"));
    expect(card?.details).toContain("mdpdU");
    expect(answer).toContain(`- ${pathOf(w, "cat.jpg")} | uploaded: ${keyFor("cat.jpg")}`);
    expect(answer).toContain(`- ${pathOf(w, "dog.png")} | uploaded: ${keyFor("dog.png")}`);
  });

  test("sends the resumable upload as recorded, on its own lane, and commits with the token", async () => {
    const w = await uploadWorld({ "cat.jpg": JPEG });
    await w.fake.callTool("photos_upload", { paths: [pathOf(w, "cat.jpg")] });
    const [start, bytes] = w.helper.uploadCalls();
    expect(start?.request.headers?.["x-goog-upload-command"]).toBe("start");
    expect(start?.request.headers?.["x-goog-upload-header-content-length"]).toBe(
      String(JPEG.length),
    );
    expect(start?.request.bodyBase64).toBe(Buffer.from(startBody(JPEG.length)).toString("base64"));
    expect(start?.options).toMatchObject({ site: UPLOAD_SITE, retry: "safe" });
    expect(bytes?.request.url).toBe(UPLOAD_SESSION);
    expect(bytes?.request.headers?.["x-goog-upload-command"]).toBe("upload, finalize");
    expect(bytes?.request.bodyBase64).toBe(JPEG.toString("base64"));
    expect(bytes?.options).toMatchObject({ site: UPLOAD_SITE, retry: "never" });
    const commit = w.helper.rpcCalls("mdpdU");
    expect(commit).toHaveLength(1);
    const sent = commit[0]?.payload as [[[string, string]]] | undefined;
    expect(sent?.[0][0].slice(0, 2)).toEqual([tokenFor("cat.jpg"), "cat.jpg"]);
    expect(commit[0]?.options["retry"]).toBe("never");
  });

  test("names the album on the card and adds the new items to it once", async () => {
    const w = await uploadWorld({ "cat.jpg": JPEG });
    const extras = { "72930366": [null, "Holiday", [], 3, false, ""] };
    w.helper.rpcs["Z5xsfc"] = () => [[["albH", ["https://x"], extras]], null];
    await w.fake.callTool("photos_albums", {});
    const answer = await w.fake.callTool("photos_upload", {
      paths: [pathOf(w, "cat.jpg")],
      album: "Holiday",
    });
    expect(w.fake.confirms[0]?.content).toContain('into the album "Holiday"');
    expect(w.helper.rpcCalls("E1Cajb").map((call) => call.payload)).toEqual([
      [[keyFor("cat.jpg")], "albH"],
    ]);
    expect(answer).toContain('Album "Holiday" (albH): 1 added.');
  });

  test("a file the library already holds is not uploaded again", async () => {
    const w = await uploadWorld({ "cat.jpg": JPEG });
    w.helper.rpcs["swbisb"] = (payload) => {
      const [[hash]] = payload as [[string]];
      return [[[hash, ["AF1QipOldCat000000001", ["https://x", 1, 1]]]]];
    };
    const answer = await w.fake.callTool("photos_upload", { paths: [pathOf(w, "cat.jpg")] });
    expect(answer).toContain("already in your library: AF1QipOldCat000000001");
    expect(w.helper.uploadCalls()).toHaveLength(0);
    expect(w.helper.rpcCalls("mdpdU")).toHaveLength(0);
  });
});

describe("photos_upload: cancel", () => {
  test("answers exactly that and uploads nothing", async () => {
    const w = await uploadWorld({ "cat.jpg": JPEG });
    w.fake.confirmAnswer.value = false;
    const answer = await w.fake.callTool("photos_upload", { paths: [pathOf(w, "cat.jpg")] });
    expect(answer).toBe(CANCELLED);
    expect(answer).toBe("Not done: you cancelled");
    expect(w.fake.confirms).toHaveLength(1);
    expect(w.helper.uploadCalls()).toHaveLength(0);
    expect(w.helper.rpcCalls()).toHaveLength(0);
  });

  test("without api.confirm nothing is sent", async () => {
    const w = await rig({ confirm: false });
    world = w;
    await writeFile(join(w.folder, "cat.jpg"), JPEG);
    const answer = await w.fake.callTool("photos_upload", { paths: [join(w.folder, "cat.jpg")] });
    expect(answer).toContain("cannot ask the reader to confirm");
    expect(w.helper.calls).toHaveLength(0);
  });
});

describe("photos_upload: refused before any card", () => {
  const refused = async (w: Rig, args: Record<string, unknown>): Promise<string> => {
    const caught = await w.fake.callTool("photos_upload", args).then(
      () => "",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(w.fake.confirms).toHaveLength(0);
    expect(w.helper.calls).toHaveLength(0);
    return caught;
  };

  test("a missing file, a relative path, an unsupported type and a lying extension", async () => {
    const w = await uploadWorld({
      "cat.jpg": JPEG,
      "notes.txt": Buffer.from("hello"),
      "fake.png": JPEG,
    });
    const message = await refused(w, {
      paths: [
        pathOf(w, "cat.jpg"),
        pathOf(w, "gone.jpg"),
        "in/cat.jpg",
        pathOf(w, "notes.txt"),
        pathOf(w, "fake.png"),
      ],
    });
    expect(message).toContain("nothing was sent");
    expect(message).toContain(`- ${pathOf(w, "gone.jpg")}: no such file`);
    expect(message).toContain("- in/cat.jpg: not an absolute path");
    expect(message).toContain(`- ${pathOf(w, "notes.txt")}: not a type photos_upload takes`);
    expect(message).toContain(`- ${pathOf(w, "fake.png")}: its contents are not a .png file`);
    expect(message).not.toContain(`${pathOf(w, "cat.jpg")}:`);
  });

  test("too many files, none, and an empty file", async () => {
    const w = await uploadWorld({ "empty.jpg": Buffer.alloc(0) });
    const many = Array.from({ length: MAX_UPLOADS + 1 }, (_, i) => pathOf(w, `p${i}.jpg`));
    expect(await refused(w, { paths: many })).toContain(`1 to ${MAX_UPLOADS} absolute file paths`);
    expect(await refused(w, { paths: [] })).toContain(`1 to ${MAX_UPLOADS}`);
    expect(await refused(w, { paths: [pathOf(w, "empty.jpg")] })).toContain("the file is empty");
  });

  test("an album photos_albums has not listed", async () => {
    const w = await uploadWorld({ "cat.jpg": JPEG });
    const message = await refused(w, { paths: [pathOf(w, "cat.jpg")], album: "Nowhere" });
    expect(message).toContain('"Nowhere" is not an album photos_albums has listed');
  });
});

describe("photos_upload: per-file failure", () => {
  test("a failed upload is reported for its file and the others still go", async () => {
    const w = await uploadWorld({ "a.jpg": JPEG, "b.jpg": JPEG, "c.jpg": JPEG });
    const normal = w.helper.upload;
    w.helper.upload = (request) =>
      request.headers?.["x-goog-upload-file-name"] === "b.jpg" &&
      request.headers["x-goog-upload-command"] === "start"
        ? { status: 500, body: "backend error" }
        : normal(request);
    const answer = await w.fake.callTool("photos_upload", {
      paths: ["a.jpg", "b.jpg", "c.jpg"].map((name) => pathOf(w, name)),
    });
    expect(answer).toContain(`- ${pathOf(w, "a.jpg")} | uploaded: ${keyFor("a.jpg")}`);
    expect(answer).toContain(
      `- ${pathOf(w, "b.jpg")} | failed: Starting the upload: Google Photos answered 500`,
    );
    expect(answer).toContain(`- ${pathOf(w, "c.jpg")} | uploaded: ${keyFor("c.jpg")}`);
    expect(w.helper.rpcCalls("mdpdU")).toHaveLength(2);
  });

  test("a commit that fails is never sent again, and says it may have gone through", async () => {
    const w = await uploadWorld({ "a.jpg": JPEG, "b.jpg": JPEG });
    // swbisb answers as usual; the first commit's answer is a 400: sent once, never again.
    w.helper.rpcReplies.push({ status: 200, body: framed("swbisb", []) });
    w.helper.rpcReplies.push({ status: 400, body: "" });
    const answer = await w.fake.callTool("photos_upload", {
      paths: [pathOf(w, "a.jpg"), pathOf(w, "b.jpg")],
    });
    expect(w.helper.rpcCalls("mdpdU")).toHaveLength(2);
    expect(answer).toContain(
      `- ${pathOf(w, "a.jpg")} | failed: the commit failed (Google Photos answered 400 to mdpdU.)`,
    );
    expect(answer).toContain("it was not sent again");
    expect(answer).toContain(`- ${pathOf(w, "b.jpg")} | uploaded:`);
  });

  test("a signed-out browser stops the rest, which are not sent", async () => {
    const w = await uploadWorld({ "a.jpg": JPEG, "b.jpg": JPEG });
    w.helper.upload = () => ({ status: 401, body: "" });
    const answer = await w.fake.callTool("photos_upload", {
      paths: [pathOf(w, "a.jpg"), pathOf(w, "b.jpg")],
    });
    expect(answer).toContain(`- ${pathOf(w, "a.jpg")} | failed: Google Photos is not signed in`);
    expect(answer).toContain(`- ${pathOf(w, "b.jpg")} | not sent: Google Photos is not signed in`);
    expect(w.helper.uploadCalls()).toHaveLength(1);
    expect(w.helper.rpcCalls("mdpdU")).toHaveLength(0);
  });
});

describe("the upload shapes", () => {
  test("sniffs the taken formats", () => {
    expect(sniff(JPEG)).toBe("jpeg");
    expect(sniff(PNG)).toBe("png");
    expect(sniff(Buffer.from("GIF89a\0\0\0\0"))).toBe("gif");
    expect(sniff(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(sniff(Buffer.from("\0\0\0\x18ftypheic\0\0\0\0"))).toBe("heic");
    expect(sniff(Buffer.from("\0\0\0\x18ftypisom\0\0\0\0"))).toBe("isobmff-video");
    expect(sniff(Buffer.from("hello world, text"))).toBeNull();
  });

  test("the start body is the recorded protobuf, with the size as a varint", () => {
    expect([...startBody(468)]).toEqual([8, 2, 16, 1, 24, 1, 32, 1, 0x38, 0xd4, 0x03, 0x40, 1]);
  });

  test("a file over one chunk goes in several, the last one finalizing", async () => {
    const big = Buffer.concat([JPEG, Buffer.alloc(CHUNK + 10)]);
    const w = await uploadWorld({ "big.jpg": big });
    await w.fake.callTool("photos_upload", { paths: [pathOf(w, "big.jpg")] });
    const chunks = w.helper.uploadCalls().slice(1);
    expect(chunks.map((call) => call.request.headers?.["x-goog-upload-command"])).toEqual([
      "upload",
      "upload, finalize",
    ]);
    expect(chunks.map((call) => call.request.headers?.["x-goog-upload-offset"])).toEqual([
      "0",
      String(CHUNK),
    ]);
  });

  test("reads swbisb's and mdpdU's answers", () => {
    const record = ["AF1QipKey00000001", ["https://x", 1, 1]];
    expect(parseMatches([[["hash=", record]]])).toEqual(new Map([["hash=", "AF1QipKey00000001"]]));
    expect(parseMatches([])).toEqual(new Map());
    expect(parseCreated([[["token", record, 0]]])).toBe("AF1QipKey00000001");
    expect(parseCreated(null)).toBeNull();
  });
});
