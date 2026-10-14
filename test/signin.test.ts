import { afterEach, describe, expect, test } from "bun:test";
import { fakeHelper, framed } from "./fake-helper";
import { type Rig, rig } from "./rig";

let world: Rig | null = null;
afterEach(async () => {
  await world?.stop();
  world = null;
});

const SIGN_IN = "Ask the reader to sign in to Google Photos at https://photos.google.com";

async function search(w: Rig): Promise<string> {
  return await w.fake.callTool("photos_search", { query: "kittens" });
}

describe("a signed-out browser", () => {
  test("a redirect from the page (manual, not followed) asks for sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.pages["/"] = { status: 302, body: "" };
    const answer = await search(w);
    expect(answer).toContain(SIGN_IN);
    expect(answer).toContain("Chrome 154");
    expect(w.helper.pageCalls()[0]?.request.redirect).toBe("manual");
    expect(w.helper.rpcCalls()).toHaveLength(0);
    expect(w.fake.statuses.at(-1)).toBe("Signed out: sign in to Google Photos in Chrome 154");
  });

  test("an opaque redirect (status 0) asks for sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.pages["/"] = { status: 0, body: "" };
    expect(await search(w)).toContain(SIGN_IN);
  });

  test("Google's sign-in page asks for sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.pages["/"] = {
      status: 200,
      url: "https://accounts.google.com/v3/signin/identifier",
      body: "<html>Sign in</html>",
    };
    expect(await search(w)).toContain(SIGN_IN);
  });

  test("a page without tokens asks for sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.pages["/"] = { status: 200, body: "<html>Google Photos</html>" };
    expect(await search(w)).toContain(SIGN_IN);
  });

  test("a redirect off the declared sites (the Helper refuses it) asks for sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.failNext("refused");
    expect(await search(w)).toContain(SIGN_IN);
  });

  test("a 401 reads the page again once, then asks for sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcReplies.push({ status: 401, body: "" }, { status: 401, body: "" });
    expect(await search(w)).toContain(SIGN_IN);
    expect(w.helper.pageCalls()).toHaveLength(2);
    expect(w.helper.rpcCalls()).toHaveLength(2);
  });

  test("a 401 after which the fresh tokens work is not a sign-in", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcReplies.push(
      { status: 401, body: "" },
      { status: 200, body: framed("EzkLib", [[], null]) },
    );
    expect(await search(w)).toBe('Nothing found for "kittens".');
  });
});

describe("no Helper", () => {
  test("an unpaired Helper is said, and nothing is fetched", async () => {
    const helper = fakeHelper({ state: "needs-pairing", browser: "" });
    const w = await rig({ helper });
    world = w;
    const answer = await search(w);
    expect(answer).toContain("prifly Helper, which is not connected (needs-pairing)");
    expect(helper.calls).toHaveLength(0);
    expect(w.fake.statuses).toEqual([
      "Not connected: pair the prifly Helper in Settings → Browser Helper",
    ]);
  });
});

describe("the status line", () => {
  test("says the browser and the account once the page was read", async () => {
    const w = await rig();
    world = w;
    expect(w.fake.statuses).toEqual(["Connected through Chrome 154"]);
    w.helper.rpcs["EzkLib"] = () => [[], null];
    w.clock.advance(15 * 60_000);
    await search(w);
    expect(w.fake.statuses.at(-1)).toBe("Connected through Chrome 154 · ada@example.com");
  });

  test("a change that is not between connected and not waits 15 minutes", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["EzkLib"] = () => [[], null];
    await search(w);
    expect(w.fake.statuses).toEqual(["Connected through Chrome 154"]);
  });
});
