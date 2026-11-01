/**
 * The plugin's own pace for calls to photos.google.com, kept besides the Helper's (`helper.pace`)
 * so it holds whichever extension last set that lane's pace: a call waits until 3 s have passed
 * since the last one started, and the 121st call within an hour is refused with when to try again,
 * never queued for most of an hour. Shared by every tool.
 */

export type Clock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const HOUR_MS = 60 * 60_000;

/** The hour's calls are used up; `retryAt` is when the oldest of them is an hour old. */
export class PacedOut extends Error {
  readonly retryAt: number;
  readonly perHour: number;
  constructor(retryAt: number, perHour = 120) {
    super(
      `Google Photos calls are paced to ${perHour} an hour; the next is allowed at ${retryAt}.`,
    );
    this.retryAt = retryAt;
    this.perHour = perHour;
  }
}

export class Pacer {
  private readonly clock: Clock;
  private readonly gapMs: number;
  private readonly maxPerHour: number;
  private starts: number[] = [];
  /** Calls wait in turn: each `take` chains on the one before. */
  private queue: Promise<void> = Promise.resolve();

  constructor(clock: Clock, gapMs: number, maxPerHour: number) {
    this.clock = clock;
    this.gapMs = gapMs;
    this.maxPerHour = maxPerHour;
  }

  /** Waits for this call's turn; throws `PacedOut` when the hour's calls are used up. */
  take(): Promise<void> {
    const turn = this.queue.then(() => this.claim());
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async claim(): Promise<void> {
    const now = this.clock.now();
    this.starts = this.starts.filter((at) => now - at < HOUR_MS);
    const oldest = this.starts[0];
    if (this.starts.length >= this.maxPerHour && oldest !== undefined) {
      throw new PacedOut(oldest + HOUR_MS, this.maxPerHour);
    }
    const last = this.starts.at(-1);
    const wait = last === undefined ? 0 : last + this.gapMs - now;
    if (wait > 0) await this.clock.sleep(wait);
    this.starts.push(this.clock.now());
  }
}
