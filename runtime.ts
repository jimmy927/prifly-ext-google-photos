/** What the module keeps between calls while it is active. */

import type { ExtensionApi } from "@prifly/extension-api";
import { realTiming, type Timing } from "./picker";
import { Waiting } from "./waiting";

/** The clock and ids: a test replaces them, nothing else does. */
export const deps: { timing: Timing; newId: () => string } = {
  timing: realTiming,
  newId: () => crypto.randomUUID().slice(0, 8),
};

/** A pick that is waiting for the reader: what the chip's actions reach. */
export type RunningPick = { url: string; cancel(): void };

export type Runtime = {
  api: ExtensionApi;
  waiting: Waiting;
  running: Map<string, RunningPick>;
  /** Picks started by `launched`, which runs on after it returns. */
  pending: Set<Promise<void>>;
};

export const holder: { runtime: Runtime | null } = { runtime: null };

export function createRuntime(api: ExtensionApi): Runtime {
  return { api, waiting: new Waiting(api), running: new Map(), pending: new Set() };
}

export function current(): Runtime {
  if (holder.runtime === null) throw new Error("Google Photos is not active");
  return holder.runtime;
}
