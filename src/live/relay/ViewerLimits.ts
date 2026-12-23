/** How many messages a viewer can send at once, before the per-second limit applies. */
const VIEWER_BURST = 10;
/** How many refused messages end a viewer's connection. */
const MAX_REFUSED_MESSAGES = 200;

/** Keeps track of how much each viewer's connection has sent, to stop ones that send too much. */
export class ViewerLimits {
  private readonly rates = new WeakMap<object, { tokens: number; time: number }>();
  private readonly refusals = new WeakMap<object, number>();

  constructor(
    private readonly messagesPerSecond: number,
    private readonly now: () => number,
  ) {}

  /** Counts a message, returning whether the viewer may send it yet. */
  allowMessage(connection: object): boolean {
    const now = this.now();
    const bucket = this.rates.get(connection) ?? { tokens: VIEWER_BURST, time: now };
    const refill = ((now - bucket.time) / 1000) * this.messagesPerSecond;
    bucket.tokens = Math.min(VIEWER_BURST, bucket.tokens + refill);
    bucket.time = now;
    this.rates.set(connection, bucket);
    if (bucket.tokens < 1) {
      return false;
    }
    bucket.tokens -= 1;
    return true;
  }

  /** Counts a refused message, returning whether the viewer may stay. */
  allowRefusal(connection: object): boolean {
    const refusals = (this.refusals.get(connection) ?? 0) + 1;
    this.refusals.set(connection, refusals);
    return refusals <= MAX_REFUSED_MESSAGES;
  }
}
