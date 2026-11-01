/**
 * Google Photos for prifly, as tools for sessions: the reader's own library, read through
 * photos.google.com's internal API in their own signed-in browser with the prifly Helper
 * (`api.helper.fetch`). No launcher, chips or flags: only the tools, the session instructions
 * (`prompt.md`) and a status line. See README.md and docs/page-notes.md.
 */

import type { ExtensionApi } from "@prifly/extension-api";
import { createHelper, PACE, UPLOAD_PACE } from "./helper";
import { type Clock, Pacer, realClock } from "./pacer";
import { Photos } from "./photos";
import { loadState } from "./state";
import { StatusLine } from "./status";
import { photosTools } from "./tools";

let current: Photos | null = null;

/** The running plugin, for the tests to look inside. */
export function running(): Photos | null {
  return current;
}

export async function activate(api: ExtensionApi): Promise<() => void> {
  return await activateWith(api, realClock);
}

/** `activate` with the clock given, which is how the tests skip the real waits. */
export async function activateWith(api: ExtensionApi, clock: Clock): Promise<() => void> {
  const helper = createHelper(api);
  const photos = new Photos({
    api,
    helper,
    clock,
    pacer: new Pacer(clock, PACE.gapMs, PACE.maxPerHour),
    uploadPacer: new Pacer(clock, UPLOAD_PACE.gapMs, UPLOAD_PACE.maxPerHour),
    state: await loadState(api.folder),
    status: new StatusLine(api, clock),
  });
  current = photos;
  api.tools?.register(photosTools(() => current));
  helper.onStatus(() => photos.helperChanged());
  photos.helperChanged();
  api.log("activated", { cursor: photos.state.recentCursorMs });
  return () => {
    current = null;
  };
}
