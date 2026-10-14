import { describe, expect, test } from "bun:test";
import { dataRequests, initData, isSignInPage, readTokens } from "../page";
import {
  parseAlbums,
  parseFaceGroups,
  parseItem,
  parseItemInfo,
  parsePage,
  parsePeople,
} from "../parse";
import { rawFaceGroup, rawItem, SIGNED_IN_HTML, TOKENS } from "./fake-helper";

describe("the page", () => {
  test("tokens come from WIZ_global_data", () => {
    expect(readTokens(SIGNED_IN_HTML)).toEqual({
      at: TOKENS.at,
      fsid: TOKENS.fsid,
      bl: TOKENS.bl,
      path: "/_/PhotosUi/",
      rapt: "",
      account: "ada@example.com",
    });
  });

  test("JSON escapes in a token are undone; a missing path falls back", () => {
    const html = '{"SNlM0e":"a\\u003db","FdrFJe":"1","cfb2h":"bl"}';
    expect(readTokens(html)).toMatchObject({ at: "a=b", path: "/_/PhotosUi/" });
  });

  test("a page without the at token has no tokens", () => {
    expect(readTokens('<html>{"FdrFJe":"1","cfb2h":"bl"}</html>')).toBeNull();
  });

  test("the sign-in page is recognised", () => {
    expect(isSignInPage("https://accounts.google.com/v3/signin/identifier", "")).toBe(true);
    expect(isSignInPage("https://photos.google.com/", '<a href="/ServiceLogin">')).toBe(true);
    expect(isSignInPage("https://photos.google.com/", SIGNED_IN_HTML)).toBe(false);
  });

  test("AF_initDataCallback data and AF_dataServiceRequests are read by key", () => {
    const html = `<script>var AF_dataServiceRequests = {'ds:0' : {id:'abc12',request:[null,"x]"]},'ds:1' : {id:'Pe0pl',request:[1]}};</script>
<script class="ds:1">AF_initDataCallback({key: 'ds:1', hash: '2', data:[["k1",["https://lh3.googleusercontent.com/f"]]], sideChannel: {}});</script>
<script>AF_initDataCallback({key: 'ds:0', hash: '1', data:[1,"]"], sideChannel: {}});</script>`;
    expect(initData(html)).toEqual(
      new Map<string, unknown>([
        ["ds:1", [["k1", ["https://lh3.googleusercontent.com/f"]]]],
        ["ds:0", [1, "]"]],
      ]),
    );
    expect(dataRequests(html)).toEqual(
      new Map([
        ["ds:0", { rpcid: "abc12", request: [null, "x]"] }],
        ["ds:1", { rpcid: "Pe0pl", request: [1] }],
      ]),
    );
  });
});

describe("parsing", () => {
  test("an item: key, base URL, size, taken, uploaded, video", () => {
    const photo = parseItem(rawItem("AF1QipKey00000000001", { taken: 1000, uploaded: 2000 }));
    expect(photo).toEqual({
      key: "AF1QipKey00000000001",
      baseUrl: "https://lh3.googleusercontent.com/pw/AF1QipKey00000000001",
      width: 4032,
      height: 3024,
      takenMs: 1000,
      uploadedMs: 2000,
      video: false,
    });
    expect(parseItem(rawItem("AF1QipKey00000000002", { video: true }))?.video).toBe(true);
    expect(parseItem(["no-url", []])).toBeNull();
  });

  test("a page keeps the readable items and the next page id", () => {
    const page = parsePage([[rawItem("a1"), ["broken"], rawItem("a2")], "next-1", "123"]);
    expect(page.items.map((item) => item.key)).toEqual(["a1", "a2"]);
    expect(page.next).toBe("next-1");
    expect(parsePage([[], null]).next).toBeNull();
  });

  test("albums: key, title, count, shared, auth key", () => {
    const album = [
      "alb1",
      ["https://lh3/cover"],
      null,
      null,
      null,
      null,
      ["actor"],
      {
        "72930366": [null, "Summer", [], 42, true, "auth-1"],
      },
    ];
    expect(parseAlbums([[album], "more"])).toEqual({
      albums: [{ key: "alb1", title: "Summer", count: 42, shared: true, authKey: "auth-1" }],
      next: "more",
    });
  });

  test("item info: the item and its download URLs", () => {
    const info = [rawItem("k9"), "https://dl", null, null, null, null, null, "https://orig"];
    expect(parseItemInfo(info)).toMatchObject({
      item: { key: "k9" },
      downloadUrl: "https://dl",
      originalUrl: "https://orig",
    });
  });
});

describe("parsing face groups and people", () => {
  test("face groups: the live yQelMe answer (2026-10-14), a named and an unnamed group", () => {
    // Copied from the live answers: page 1's first group (named) and page 2's first (unnamed).
    const named = JSON.parse(
      '[["AF1QipPa6f7mH5267R-GHOGvrbE7KYPt6u5_srE",["116164549947718563960","16778066"]],["https://photos.fife.usercontent.google.com/pw/AP1GczMavRz73MhLop7Ab",null,1791284511906,14782,20428750,"Caspian"],1,1,[["AF1QipN5YXZQSowHVkUdLfCNsJN1BUYbiTXVeGcecyAm"],null,1262304000,null,1,0],null,null,[2,1],null,null,null,null,null,null,1]',
    );
    const unnamed = JSON.parse(
      '[["AF1QipOhke0khx1Qrsa6wzzxTMSUyrVNDFdtMNQ",["116164549947718563960","16783547"]],["https://photos.fife.usercontent.google.com/pw/AP1GczMtwJt9n8BbdiA",null,1791284513114,17,89054.09375],1,1,[null,null,220924800,null,1,0.7597817],null,null,[2],null,null,null,null,null,null,1]',
    );
    const answer = ["AKFEYqEepVY7wGAv-token", [[1, [named, unnamed]]]];
    expect(parseFaceGroups(answer)).toEqual({
      groups: [
        {
          key: "AF1QipPa6f7mH5267R-GHOGvrbE7KYPt6u5_srE",
          name: "Caspian",
          face: "https://photos.fife.usercontent.google.com/pw/AP1GczMavRz73MhLop7Ab",
          approxCount: 14782,
        },
        {
          key: "AF1QipOhke0khx1Qrsa6wzzxTMSUyrVNDFdtMNQ",
          name: "",
          face: "https://photos.fife.usercontent.google.com/pw/AP1GczMtwJt9n8BbdiA",
          approxCount: 17,
        },
      ],
      next: "AKFEYqEepVY7wGAv-token",
    });
  });

  test("face groups: missing fields are tolerated, junk is skipped, a moved list is still found", () => {
    const bare = [
      ["AF1QipFaceGroupBare00001"],
      ["https://photos.fife.usercontent.google.com/pw/b"],
    ];
    const junk = [["short"], ["https://photos.fife.usercontent.google.com/pw/j"]];
    const noFace = [["AF1QipFaceGroupNoFace001"], ["https://example.com/x"]];
    // A long key that is not `AF1Qip…`: photos_search's person would take it as a name.
    const notGroupKey = [
      ["XXXXXXXXXXXXXXXXXXXXXXXX"],
      ["https://photos.fife.usercontent.google.com/pw/n"],
    ];
    const account = [
      ["AF1QipFaceGroupAccount01"],
      ["https://photos.fife.usercontent.google.com/pw/a", null, 1, 2, 3, "partner@example.com"],
    ];
    const entries = [bare, junk, noFace, notGroupKey, account, null, "x"];
    expect(parseFaceGroups(["", [[1, entries]]])).toEqual({
      groups: [
        {
          key: "AF1QipFaceGroupBare00001",
          name: "",
          face: "https://photos.fife.usercontent.google.com/pw/b",
          approxCount: null,
        },
      ],
      next: null,
    });
    // The groups in a later section when the first holds none.
    const moved = parseFaceGroups([
      null,
      [
        [1, []],
        [2, [rawFaceGroup("AF1QipFaceGroupMoved0001")]],
      ],
    ]);
    expect(moved.groups.map((each) => each.key)).toEqual(["AF1QipFaceGroupMoved0001"]);
    expect(moved.next).toBeNull();
    for (const odd of [null, "x", [], [null, null], [1, [[1, null]]]]) {
      expect(parseFaceGroups(odd)).toEqual({ groups: [], next: null });
    }
  });

  test("people: arrays with a key and a face URL, named by their first short text", () => {
    const anna = ["AF1QipPersonAnna000001", ["https://lh3.googleusercontent.com/face1", 1], "Anna"];
    const unnamed = ["AF1QipPersonNoName0002", "https://lh3.googleusercontent.com/face2"];
    const block = [
      [anna, unnamed, anna],
      ["short", "https://lh3.googleusercontent.com/x"],
    ];
    expect(parsePeople([block])).toEqual({
      people: [
        { key: anna[0] as string, name: "Anna", face: "https://lh3.googleusercontent.com/face1" },
        { key: unnamed[0] as string, name: "", face: "https://lh3.googleusercontent.com/face2" },
      ],
      accounts: [],
    });
  });

  test("people: a face on photos.fife.usercontent.google.com counts; media items do not", () => {
    const face = "https://photos.fife.usercontent.google.com/pw/face";
    const group = ["AF1QipFaceGroup0000001", [face], "Rex"];
    const item = rawItem("AF1QipMediaItem0000001", { host: "photos.fife.usercontent.google.com" });
    expect(parsePeople([[[group, item]]])).toEqual({
      people: [{ key: group[0] as string, name: "Rex", face }],
      accounts: [],
    });
  });

  test("people: a list holding an address is accounts (the live /people page's), never people", () => {
    // The shape the live /people page held on 2026-10-14: the reader, unnamed, beside the partner.
    const me = ["AF1QipMakSfH-CIWYPqmU6_jjf7UBNfL", ["https://lh3.googleusercontent.com/a/me"]];
    const partner = [
      "AF1QipM5PI8hw22sO9kDQyVDtsntiOgn",
      ["https://lh3.googleusercontent.com/a/p"],
      "partner@example.com",
    ];
    const read = parsePeople([[[me, partner]]]);
    expect(read.people).toEqual([]);
    expect(read.accounts.map((each) => each.key)).toEqual([
      "AF1QipMakSfH-CIWYPqmU6_jjf7UBNfL",
      "AF1QipM5PI8hw22sO9kDQyVDtsntiOgn",
    ]);
  });
});
