import { afterEach, describe, expect, test } from "bun:test";
import { IMAGE_SITE, PACE, SITE, UPLOAD_PACE, UPLOAD_SITE } from "../helper";
import { HOUR_MS, PacedOut, Pacer } from "../pacer";
import { rawItem } from "./fake-helper";
import { fakeClock, type Rig, rig } from "./rig";

let world: Rig | null = null;
afterEach(async () => {
  await world?.stop();
  world = null;
});

describe("the pacer", () => {
  test("keeps calls at least 3 s apart", async () => {
    const time = fakeClock();
    const pacer = new Pacer(time.clock, 3000, 120);
    await pacer.take();
    await pacer.take();
    time.advance(1000);
    await pacer.take();
    expect(time.slept).toEqual([3000, 2000]);
  });

  test("refuses the 121st call within an hour, with when the next may go", async () => {
    const time = fakeClock();
    const start = time.now();
    const pacer = new Pacer(time.clock, 3000, 120);
    for (let i = 0; i < 120; i++) await pacer.take();
    const refused = await pacer.take().catch((caught: unknown) => caught);
    expect(refused).toBeInstanceOf(PacedOut);
    expect((refused as PacedOut).retryAt).toBe(start + HOUR_MS);
    time.advance(HOUR_MS);
    await pacer.take();
  });

  test("calls made together wait their turn", async () => {
    const time = fakeClock();
    const pacer = new Pacer(time.clock, 3000, 120);
    await Promise.all([pacer.take(), pacer.take(), pacer.take()]);
    expect(time.slept).toEqual([3000, 3000]);
  });
});

describe("the plugin's pace", () => {
  test("sets the Helper's pace for the three lanes", async () => {
    const w = await rig();
    world = w;
    expect(PACE.gapMs).toBeGreaterThanOrEqual(3000);
    expect(PACE.maxPerHour).toBeLessThanOrEqual(120);
    expect(w.helper.paces).toEqual([
      { site: SITE, pace: PACE },
      { site: IMAGE_SITE, pace: expect.objectContaining({ gapMs: 1000 }) },
      { site: UPLOAD_SITE, pace: UPLOAD_PACE },
    ]);
  });

  test("every tool shares one lane and one pacer for photos.google.com", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["EzkLib"] = () => [[rawItem("AF1QipKitten000000001")], null];
    w.helper.rpcs["Z5xsfc"] = () => [[], null];
    await w.fake.callTool("photos_search", { query: "kittens", thumbnails: false });
    await w.fake.callTool("photos_albums", {});
    await w.fake.callTool("photos_recent", {});
    const toGoogle = w.helper.calls.filter(
      (call) => new URL(call.request.url).hostname === "photos.google.com",
    );
    expect(toGoogle).toHaveLength(4);
    expect(toGoogle.every((call) => call.options["site"] === SITE)).toBe(true);
    expect(w.clock.slept).toEqual([3000, 3000, 3000]);
  });

  test("the hour's limit comes back as an answer telling the session to stop", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["Z5xsfc"] = () => [[], null];
    for (let i = 0; i < 119; i++) await w.fake.callTool("photos_albums", {});
    const answer = await w.fake.callTool("photos_albums", {});
    expect(answer).toContain("paced to 120 an hour");
    expect(w.helper.calls).toHaveLength(120);
  });

  test("pictures go on their own lane", async () => {
    const w = await rig();
    world = w;
    w.helper.rpcs["EzkLib"] = () => [[rawItem("AF1QipKitten000000001")], null];
    await w.fake.callTool("photos_search", { query: "kittens" });
    expect(w.helper.pictureCalls().map((call) => call.options["site"])).toEqual([IMAGE_SITE]);
  });

  test("pictures from photos.fife.usercontent.google.com go on the same picture lane", async () => {
    const w = await rig();
    world = w;
    const fife = { host: "photos.fife.usercontent.google.com" };
    w.helper.rpcs["EzkLib"] = () => [[rawItem("AF1QipKitten000000001", fife)], null];
    await w.fake.callTool("photos_search", { query: "kittens" });
    await w.fake.callTool("photos_download", { ids: ["AF1QipKitten000000001"], dir: w.folder });
    const pictures = w.helper.pictureCalls();
    expect(pictures.map((call) => new URL(call.request.url).hostname)).toEqual([
      fife.host,
      fife.host,
    ]);
    expect(pictures.map((call) => call.options["site"])).toEqual([IMAGE_SITE, IMAGE_SITE]);
  });
});
