import { createListeners } from "../../utils/core/createListeners";
import { LiveResponse, LogEntry, ResponseLog } from "../protocol/log";
import { ReactionEvent, ReactionTotals } from "../protocol/messages";
import { LiveData, LiveDataSource } from "./LiveValue";

/** How long reactions count as recent, in milliseconds. */
export const RECENT_REACTIONS_WINDOW = 10_000;
/** How long reactions are kept, in milliseconds. */
const REACTION_HISTORY = 60_000;

/**
 * Where live values read from: the response log, recent reactions, and whether to show sample
 * data instead. A deck's live connection fills it in; without one, as in exports and the editor,
 * live values read inputs' sample data.
 */
export class LiveStore {
  private log = new ResponseLog();
  private reactionEvents: ReactionEvent[] = [];
  private totals = new Map<string, Record<string, number>>();
  private sampleData = true;
  private audienceUrl: string | null = null;
  private viewers = 0;
  private cached: LiveData | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = createListeners();

  /** Goes up whenever the data changes. */
  version = 0;
  /** When the data last changed, in `performance.now()` time. */
  changedAt = -Infinity;

  /** Calls a function whenever the data changes. */
  subscribe(listener: () => void): () => void {
    return this.listeners.subscribe(listener);
  }

  /** The data that live values read now. */
  data(): LiveData {
    if (this.cached !== null) {
      return this.cached;
    }
    const { log, reactionEvents, totals, sampleData, audienceUrl, viewers } = this;
    const time = Date.now();
    this.cached = {
      isSample: sampleData,
      time,
      responses: (source: LiveDataSource): readonly LiveResponse[] =>
        sampleData ? source.sampleResponses() : log.responses(source.id, source.allowMultiple),
      reactions: (input: string, since: number) =>
        sampleData
          ? []
          : reactionEvents.filter((event) => event.input === input && event.time >= since),
      reactionTotals: (input: string) => (sampleData ? {} : { ...totals.get(input) }),
      audienceUrl,
      viewers,
    };
    return this.cached;
  }

  get isSampleData(): boolean {
    return this.sampleData;
  }

  get entries(): readonly LogEntry[] {
    return this.log.entries;
  }

  /** Shows sample data rather than real responses, or stops. */
  setSampleData(sampleData: boolean): void {
    if (this.sampleData !== sampleData) {
      this.sampleData = sampleData;
      this.changed();
    }
  }

  /** Adds entries to the log, or replaces it with `reset`. */
  addEntries(entries: readonly LogEntry[], reset: boolean): void {
    // Clearing an input's responses clears its reactions too
    for (const entry of entries) {
      if (entry.kind === "clear" && entry.seq > this.log.lastSeq) {
        if (entry.input === null) {
          this.totals.clear();
          this.reactionEvents = [];
        } else {
          this.totals.delete(entry.input);
          this.reactionEvents = this.reactionEvents.filter((event) => event.input !== entry.input);
        }
      }
    }
    if (reset) {
      this.log = new ResponseLog(entries);
    } else {
      let isAdded = false;
      for (const entry of entries) {
        isAdded = this.log.add(entry) || isAdded;
      }
      if (!isAdded) {
        return;
      }
    }
    this.changed();
  }

  /** Adds a reaction, timed by when it arrived here, since the relay's clock may differ. */
  addReaction(reaction: ReactionEvent): void {
    const time = Date.now();
    this.reactionEvents = this.reactionEvents.filter(
      (event) => event.time >= time - REACTION_HISTORY,
    );
    this.reactionEvents.push({ ...reaction, time });
    const totals = this.totals.get(reaction.input) ?? {};
    totals[reaction.emoji] = (totals[reaction.emoji] ?? 0) + 1;
    this.totals.set(reaction.input, totals);
    this.changed();
    this.scheduleExpiry();
  }

  /** How many of each reaction have arrived, by input. */
  getReactionTotals(): ReactionTotals {
    return Object.fromEntries(Array.from(this.totals, ([input, counts]) => [input, { ...counts }]));
  }

  /** Replaces how many of each reaction have arrived with the relay's count. */
  setReactionTotals(totals: ReactionTotals): void {
    this.totals = new Map(
      Object.entries(totals).map(([input, counts]) => [input, { ...counts }] as const),
    );
    this.changed();
  }

  setAudienceUrl(url: string | null): void {
    if (this.audienceUrl !== url) {
      this.audienceUrl = url;
      this.changed();
    }
  }

  setViewers(viewers: number): void {
    if (this.viewers !== viewers) {
      this.viewers = viewers;
      this.changed();
    }
  }

  /** Forgets everything, like when a deck stops being live. */
  reset(): void {
    this.log = new ResponseLog();
    this.reactionEvents = [];
    this.totals.clear();
    this.sampleData = true;
    this.audienceUrl = null;
    this.viewers = 0;
    this.changed();
  }

  private changed(): void {
    this.version++;
    this.changedAt = typeof performance === "undefined" ? 0 : performance.now();
    this.cached = null;
    this.listeners.notify();
  }

  /** Changes the data again when a reaction stops being recent, so values that count them drop. */
  private scheduleExpiry(): void {
    if (this.expiryTimer !== null) {
      return;
    }
    const now = Date.now();
    const next = this.reactionEvents
      .map((event) => event.time + RECENT_REACTIONS_WINDOW)
      .filter((time) => time > now)
      .sort((a, b) => a - b)[0];
    if (next === undefined) {
      return;
    }
    this.expiryTimer = setTimeout(
      () => {
        this.expiryTimer = null;
        this.changed();
        this.scheduleExpiry();
      },
      next - now + 20,
    );
  }
}

const STORE_KEY = Symbol.for("presenter.liveStore");

/** The live data for this page, shared by every copy of Presenter.js on it. */
export const liveStore: LiveStore = ((globalThis as Record<symbol, unknown>)[STORE_KEY] ??=
  new LiveStore()) as LiveStore;
