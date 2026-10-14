/** What the plugin keeps between runs, in `state.json` in its folder: `photos_recent`'s cursor. */

import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type State = {
  /** The newest upload time `photos_recent` has returned, ms; null before its first call. */
  recentCursorMs: number | null;
};

const FILE = "state.json";

export async function loadState(folder: string): Promise<State> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(folder, FILE), "utf8"));
    const cursor = (parsed as { recentCursorMs?: unknown }).recentCursorMs;
    return { recentCursorMs: typeof cursor === "number" ? cursor : null };
  } catch {
    // No file yet, or one that does not read: the only cost is that the next `photos_recent`
    // starts again from the newest uploads.
    return { recentCursorMs: null };
  }
}

/** Writes the state whole, through a temporary file so a crash never leaves half of it. */
export async function saveState(folder: string, state: State): Promise<void> {
  const path = join(folder, FILE);
  await writeFile(`${path}.tmp`, JSON.stringify(state));
  await rename(`${path}.tmp`, path);
}
