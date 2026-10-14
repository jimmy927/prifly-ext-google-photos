/** A test's world: the fake api and Helper, a clock whose waits pass at once, a temp folder. */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionModule } from "@prifly/extension-api";
import * as extension from "../index";
import type { Clock } from "../pacer";
import { type FakeApi, fakeApi } from "./fake-api";
import { type FakeHelper, fakeHelper } from "./fake-helper";

// The module is what prifly imports: it must fit the contract as a whole.
export const module: ExtensionModule = extension;

/** A clock that moves only when the plugin sleeps, and keeps each sleep. */
export function fakeClock(start = Date.UTC(2026, 9, 14, 12, 0)) {
  const slept: number[] = [];
  let now = start;
  const clock: Clock = {
    now: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
  };
  const advance = (ms: number): void => {
    now += ms;
  };
  return { clock, slept, advance, now: () => now };
}

export type Rig = {
  fake: FakeApi;
  helper: FakeHelper;
  clock: ReturnType<typeof fakeClock>;
  folder: string;
  scratch: string;
  stop: () => Promise<void>;
};

export async function rig(
  options: { confirm?: boolean; status?: boolean; helper?: FakeHelper; scratchpad?: boolean } = {},
): Promise<Rig> {
  const folder = await mkdtemp(join(tmpdir(), "gphotos-"));
  const scratch = join(folder, "scratch");
  const helper = options.helper ?? fakeHelper();
  const fake = fakeApi({
    folder,
    scratchpad: options.scratchpad === false ? null : scratch,
    helper: helper.helper,
    ...(options.confirm === undefined ? {} : { confirm: options.confirm }),
    ...(options.status === undefined ? {} : { status: options.status }),
  });
  const clock = fakeClock();
  const deactivate = await extension.activateWith(fake.api, clock.clock);
  return {
    fake,
    helper,
    clock,
    folder,
    scratch,
    stop: async () => {
      deactivate();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
