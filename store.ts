/** The launch picks kept in the extension's folder, `picks/<pick>/`, for a week. */

import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export const picksDir = (folder: string): string => join(folder, "picks");

/** Removes the picks last written before `now - KEEP_MS`; returns how many. */
export async function prunePicks(folder: string, now: number): Promise<number> {
  const root = picksDir(folder);
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const path = join(root, name);
    const info = await stat(path).catch(() => null);
    if (info === null || now - info.mtimeMs <= KEEP_MS) continue;
    await rm(path, { recursive: true, force: true });
    removed++;
  }
  return removed;
}
