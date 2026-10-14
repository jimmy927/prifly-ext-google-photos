/**
 * The plugin's one line in Settings → Extensions (`api.status`): "Connected through Chrome 154 ·
 * ada@example.com", or what stands in the way. A change between connected and not goes out at
 * once; any other change waits until 15 minutes after the last line was sent.
 */

import type { ExtensionApi } from "@prifly/extension-api";
import type { Clock } from "./pacer";

export const STATUS_EVERY_MS = 15 * 60_000;

export function connectedText(browser: string, account: string): string {
  const through = browser === "" ? "Connected" : `Connected through ${browser}`;
  return account === "" ? through : `${through} · ${account}`;
}

export function signedOutText(browser: string): string {
  return `Signed out: sign in to Google Photos in ${browser === "" ? "your browser" : browser}`;
}

export const NO_HELPER_TEXT = "Not connected: pair the prifly Helper in Settings → Browser Helper";

const isConnected = (text: string): boolean => text.startsWith("Connected");

export class StatusLine {
  private readonly api: ExtensionApi;
  private readonly clock: Clock;
  private sent: string | null = null;
  private sentAt = 0;

  constructor(api: ExtensionApi, clock: Clock) {
    this.api = api;
    this.clock = clock;
  }

  /** The line now; sent when it differs and the rules above allow it. */
  set(text: string): void {
    if (this.api.status === undefined || text === this.sent) return;
    const now = this.clock.now();
    const flipped = this.sent === null || isConnected(this.sent) !== isConnected(text);
    if (!flipped && now - this.sentAt < STATUS_EVERY_MS) return;
    this.sent = text;
    this.sentAt = now;
    this.api.status(text);
  }
}
