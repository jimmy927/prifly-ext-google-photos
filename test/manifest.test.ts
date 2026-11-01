import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as extension from "../index";
import { TOOL_NAMES } from "../tools";
import { type Rig, rig } from "./rig";

const ROOT = join(import.meta.dir, "..");
const manifest = JSON.parse(readFileSync(join(ROOT, "prifly-extension.json"), "utf8")) as Record<
  string,
  unknown
>;

let world: Rig | null = null;
afterEach(async () => {
  await world?.stop();
  world = null;
});

describe("no Picker, launcher, chips or flags remain", () => {
  test("the manifest has no launcher, menu, panel or connection, and a prompt", () => {
    for (const key of ["launch", "menu", "panels", "connections", "snooze"]) {
      expect(manifest).not.toHaveProperty(key);
    }
    expect(manifest["prompt"]).toBe("prompt.md");
    expect(existsSync(join(ROOT, "prompt.md"))).toBe(true);
  });

  test("the manifest's helper sites are photos.google.com and the picture hosts", () => {
    expect((manifest["helper"] as { sites: string[] }).sites).toEqual([
      "https://photos.google.com/*",
      "https://photos.fife.usercontent.google.com/*",
      "https://lh3.googleusercontent.com/*",
      "https://video-downloads.googleusercontent.com/*",
    ]);
  });

  test("the module exports activate and nothing a launcher or chip would call", () => {
    expect(Object.keys(extension).sort()).toEqual(["activate", "activateWith", "running"]);
  });

  test("no source file calls show, flag, onAction, openUrl or the Picker API", () => {
    const sources = readdirSync(ROOT).filter((name) => name.endsWith(".ts"));
    for (const name of ["picker.ts", "pick.ts", "launch.ts", "waiting.ts", "account.ts"]) {
      expect(sources).not.toContain(name);
    }
    for (const name of sources) {
      const code = readFileSync(join(ROOT, name), "utf8");
      expect(code).not.toMatch(/\.(show|flag|onAction|openUrl)\(|photospicker|connections\./);
    }
  });

  test("the tools registered are the seven, and only they", async () => {
    const w = await rig();
    world = w;
    expect(w.fake.tools().map((tool) => tool.name)).toEqual([...TOOL_NAMES]);
    expect(TOOL_NAMES).toEqual([
      "photos_search",
      "photos_recent",
      "photos_people",
      "photos_albums",
      "photos_download",
      "photos_api",
      "photos_upload",
    ]);
  });
});
