/**
 * The chip a running pick puts on its session's banner. `api.show` replaces
 * everything the extension shows, so every running pick's chip is kept here
 * and the whole set is sent each time.
 */

import type { Decoration, ExtensionApi } from "@prifly/extension-api";

export const REOPEN = "reopen";
export const CANCEL = "cancel";

export const CHIP_LABEL = "Pick photos in your browser…";

export function chipOf(key: string, url: string, details: string[]): Decoration {
  return {
    key,
    icon: "clock",
    label: CHIP_LABEL,
    tone: "info",
    details,
    url,
    actions: [
      { id: REOPEN, label: "Open the picker again" },
      { id: CANCEL, label: "Cancel the pick" },
    ],
  };
}

export class Waiting {
  private readonly api: ExtensionApi;
  private readonly chips = new Map<string, Map<string, Decoration>>();

  constructor(api: ExtensionApi) {
    this.api = api;
  }

  add(session: string, chip: Decoration): void {
    const own = this.chips.get(session) ?? new Map<string, Decoration>();
    own.set(chip.key, chip);
    this.chips.set(session, own);
    this.publish();
  }

  remove(session: string, key: string): void {
    const own = this.chips.get(session);
    if (own === undefined) return;
    own.delete(key);
    if (own.size === 0) this.chips.delete(session);
    this.publish();
  }

  private publish(): void {
    const bySession: Record<string, Decoration[]> = {};
    for (const [session, own] of this.chips) bySession[session] = [...own.values()];
    this.api.show(bySession, []);
  }
}
