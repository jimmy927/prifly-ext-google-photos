/**
 * Google Photos for prifly, through the Picker API: what prifly imports.
 * `activate` registers `photos_pick` and the chip's actions; `choices`,
 * `launch` and `launched` answer the launcher "From Google Photos…".
 */

import type { ExtensionApi, Launch, LaunchChoice } from "@prifly/extension-api";
import { hasOpenUrl } from "./host-next";
import { choicesOf, launchOf, PICK, startPick } from "./launch";
import { createRuntime, current, holder } from "./runtime";
import { prunePicks } from "./store";
import { photosPickTool } from "./tool";
import { CANCEL, REOPEN } from "./waiting";

export async function activate(api: ExtensionApi): Promise<() => void> {
  const rt = createRuntime(api);
  holder.runtime = rt;
  api.tools?.register([photosPickTool()]);
  api.onAction(async (key, action) => {
    const running = rt.running.get(key);
    if (running === undefined) return "That pick is over.";
    if (action === CANCEL) {
      running.cancel();
      return "Cancelled the pick.";
    }
    if (action !== REOPEN) throw new Error(`No action ${action}`);
    if (!hasOpenUrl(api)) return "Click the chip to open the picker.";
    await api.openUrl(running.url);
    return "Opened the picker again.";
  });
  const removed = await prunePicks(api.folder, Date.now()).catch(() => 0);
  api.log("activated", { pruned: removed });
  return () => {
    for (const running of rt.running.values()) running.cancel();
    holder.runtime = null;
  };
}

export function choices(_launchId: string): LaunchChoice[] {
  return choicesOf(current());
}

export function launch(_launchId: string, key: string, input: string): Promise<Launch> {
  return launchOf(current(), key, input);
}

export function launched(_launchId: string, key: string, sessionId: string): void {
  if (key === PICK) startPick(current(), sessionId);
}
