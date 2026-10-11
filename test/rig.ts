/** A test's world: the fake api, a fake Google, a fake clock and a temp folder, activated. */

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionModule } from "@prifly/extension-api";
import * as extension from "../index";
import { PICKER_SCOPE, realTiming } from "../picker";
import { deps, holder } from "../runtime";
import {
  type FakeAccount,
  type FakeApi,
  type FakeConnections,
  fakeApi,
  fakeConnections,
} from "./fake-api";
import { type FakePicker, type FakePickerOptions, fakePicker, fakeTiming } from "./fake-picker";

// The module is what prifly imports: it must fit the contract as a whole.
export const module: ExtensionModule = extension;

export const GOOGLE: FakeAccount = {
  id: "g-1",
  provider: "google",
  account: "ada@example.com",
  scopes: [PICKER_SCOPE],
};

export type Rig = {
  fake: FakeApi;
  connections: FakeConnections;
  picker: FakePicker;
  /** The pauses polling asked for, in ms. */
  slept: number[];
  /** The session's scratchpad (what `ctx.scratchpad` holds), or null. */
  scratch: string | null;
  /** The extension's own folder. */
  folder: string;
  /** Waits for the picks `launched` started. */
  settle: () => Promise<void>;
};

const cleanups: (() => Promise<void> | void)[] = [];

/** Call from `afterEach`. */
export async function cleanup(): Promise<void> {
  while (cleanups.length > 0) await cleanups.pop()?.();
  deps.timing = realTiming;
}

export async function rig(
  options: {
    picker?: FakePickerOptions;
    accounts?: FakeAccount[];
    openUrl?: "absent" | "opens" | "refuses";
    scratchpad?: false | "throws";
    onSleep?: (n: number, rig: Rig) => void;
    beforeActivate?: (folder: string) => Promise<void>;
  } = {},
): Promise<Rig> {
  const tmp = await mkdtemp(join(tmpdir(), "google-photos-"));
  cleanups.push(() => rm(tmp, { recursive: true, force: true }));
  const folder = join(tmp, "ext");
  await mkdir(folder, { recursive: true });
  await options.beforeActivate?.(folder);
  const scratch = options.scratchpad === false ? null : join(tmp, "scratch");
  const given = options.scratchpad === "throws" ? "throws" : scratch;
  const picker = fakePicker(options.picker);
  const connections = fakeConnections({
    accounts: options.accounts ?? [{ ...GOOGLE }],
    provider: picker.provider,
    scopes: { google: [PICKER_SCOPE] },
  });
  const fake = fakeApi({
    connections: connections.connections,
    folder,
    ...(options.openUrl === "absent" ? {} : { openUrl: options.openUrl ?? "opens" }),
    ...(given === null ? {} : { scratchpad: given }),
  });
  const clock = fakeTiming((n) => options.onSleep?.(n, made));
  deps.timing = clock.timing;
  let ids = 0;
  deps.newId = () => `p${++ids}`;
  const stop = await module.activate(fake.api);
  cleanups.push(() => stop?.());
  const made: Rig = {
    fake,
    connections,
    picker,
    slept: clock.slept,
    scratch,
    folder,
    settle: async () => {
      await Promise.all([...(holder.runtime?.pending ?? [])]);
    },
  };
  return made;
}
