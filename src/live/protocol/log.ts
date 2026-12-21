/**
 * The response log: everything the audience has answered, as a list of numbered entries. New
 * entries only go on the end; clearing an input removes its entries, but numbers are never reused.
 * The relay keeps it, and the presenter's laptop keeps a copy, so either can rebuild the other.
 */

interface BaseEntry {
  /** The entry's place in the log, counting from 1. */
  readonly seq: number;
  /** When the relay received it, in milliseconds since 1970. */
  readonly time: number;
}

/** A viewer's answer to an input. */
export interface ResponseEntry extends BaseEntry {
  readonly kind: "response";
  readonly input: string;
  /** A random id for the viewer, kept by their browser. */
  readonly participant: string;
  /** The viewer's name, if the talk asks for names and they gave one. */
  readonly name: string | null;
  readonly value: unknown;
}

/** The presenter approving, hiding, featuring or marking as answered a response, like a question. */
export interface ReviewEntry extends BaseEntry {
  readonly kind: "review";
  /** The `seq` of the response. */
  readonly entry: number;
  readonly approved?: boolean;
  readonly answered?: boolean;
  readonly featured?: boolean;
}

/** A viewer upvoting a response, like a question, or taking back their vote. */
export interface VoteEntry extends BaseEntry {
  readonly kind: "vote";
  readonly participant: string;
  /** The `seq` of the response. */
  readonly entry: number;
  readonly up: boolean;
}

/** The presenter clearing one input's responses, or every input's with `input: null`. */
export interface ClearEntry extends BaseEntry {
  readonly kind: "clear";
  readonly input: string | null;
}

export type LogEntry = ResponseEntry | ReviewEntry | VoteEntry | ClearEntry;

/** A response, with what has happened to it since. */
export interface LiveResponse<T = unknown> {
  /** The response's `seq` in the log, which identifies it. */
  readonly id: number;
  readonly participant: string;
  readonly name: string | null;
  readonly value: T;
  readonly time: number;
  /** Whether the presenter approved (`true`) or hid (`false`) it, or `null` if neither yet. */
  readonly approved: boolean | null;
  readonly answered: boolean;
  /** When the presenter featured it, for slides to show, or `null` if it isn't featured. */
  readonly featuredAt: number | null;
  readonly votes: number;
}

/** A question as a viewer sees it, on a public list of questions. */
export interface BoardItem {
  readonly id: number;
  readonly text: string;
  readonly votes: number;
  readonly answered: boolean;
  /** Whether this viewer asked it. */
  readonly mine: boolean;
  /** Whether this viewer has upvoted it. */
  readonly voted: boolean;
  /** Whether it's waiting for the presenter to approve it, which only its author sees. */
  readonly pending: boolean;
}

interface MutableResponse {
  readonly entry: ResponseEntry;
  approved: boolean | null;
  answered: boolean;
  featuredAt: number | null;
  readonly voters: Set<string>;
}

/** A response log, with what each input's responses are after reviews, votes and clears. */
export class ResponseLog {
  private allEntries: LogEntry[] = [];
  /** The highest `seq` seen, even if its entry has since been removed. */
  private highestSeq: number;
  /** Each input's responses since it was last cleared, in order. */
  private readonly byInput = new Map<string, MutableResponse[]>();
  private readonly bySeq = new Map<number, MutableResponse>();
  private readonly cache = new Map<string, readonly LiveResponse[]>();
  private cacheVersion = -1;

  /** Goes up by one with every entry, so that views of the log know when to update. */
  version = 0;

  /** Starts a log with entries, and with `lastSeq` if entries after them were removed. */
  constructor(entries: readonly LogEntry[] = [], lastSeq: number = 0) {
    this.highestSeq = 0;
    for (const entry of entries) {
      this.add(entry);
    }
    this.highestSeq = Math.max(this.highestSeq, lastSeq);
  }

  get entries(): readonly LogEntry[] {
    return this.allEntries;
  }

  get lastSeq(): number {
    return this.highestSeq;
  }

  /** Adds an entry, skipping one that's already in the log. */
  add(entry: LogEntry): boolean {
    if (entry.seq <= this.lastSeq) {
      return false;
    }
    this.allEntries.push(entry);
    this.highestSeq = entry.seq;
    this.version++;

    switch (entry.kind) {
      case "response": {
        const response: MutableResponse = {
          entry,
          approved: null,
          answered: false,
          featuredAt: null,
          voters: new Set(),
        };
        let responses = this.byInput.get(entry.input);
        if (responses === undefined) {
          responses = [];
          this.byInput.set(entry.input, responses);
        }
        responses.push(response);
        this.bySeq.set(entry.seq, response);
        break;
      }
      case "review": {
        const response = this.bySeq.get(entry.entry);
        if (response !== undefined) {
          if (entry.approved !== undefined) {
            response.approved = entry.approved;
          }
          if (entry.answered !== undefined) {
            response.answered = entry.answered;
          }
          if (entry.featured !== undefined) {
            response.featuredAt = entry.featured ? entry.time : null;
          }
        }
        break;
      }
      case "vote": {
        const response = this.bySeq.get(entry.entry);
        if (response !== undefined) {
          if (entry.up) {
            response.voters.add(entry.participant);
          } else {
            response.voters.delete(entry.participant);
          }
        }
        break;
      }
      case "clear": {
        const inputs = entry.input === null ? Array.from(this.byInput.keys()) : [entry.input];
        for (const input of inputs) {
          for (const response of this.byInput.get(input) ?? []) {
            this.bySeq.delete(response.entry.seq);
          }
          this.byInput.delete(input);
        }
        break;
      }
    }
    return true;
  }

  /**
   * Removes entries that no longer matter: cleared responses, their reviews and votes, and the
   * clears themselves. Returns what was removed.
   */
  compact(): LogEntry[] {
    const removed: LogEntry[] = [];
    const kept: LogEntry[] = [];
    for (const entry of this.allEntries) {
      const matters =
        entry.kind === "response"
          ? this.bySeq.has(entry.seq)
          : entry.kind === "clear"
            ? false
            : this.bySeq.has(entry.entry);
      (matters ? kept : removed).push(entry);
    }
    if (removed.length > 0) {
      this.allEntries = kept;
      this.version++;
    }
    return removed;
  }

  /** Whether a response is in the log and hasn't been cleared. */
  hasResponse(seq: number): boolean {
    return this.bySeq.has(seq);
  }

  /** Returns the input that a response belongs to. */
  inputOf(seq: number): string | null {
    return this.bySeq.get(seq)?.entry.input ?? null;
  }

  /**
   * Returns an input's responses, oldest first. Unless `allowMultiple` is set, only each viewer's
   * latest response counts.
   */
  responses(input: string, allowMultiple: boolean = false): readonly LiveResponse[] {
    if (this.cacheVersion !== this.version) {
      this.cache.clear();
      this.cacheVersion = this.version;
    }
    const key = `${allowMultiple ? "all" : "latest"}:${input}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    let responses = this.byInput.get(input) ?? [];
    if (!allowMultiple) {
      const latest = new Map<string, MutableResponse>();
      for (const response of responses) {
        latest.delete(response.entry.participant);
        latest.set(response.entry.participant, response);
      }
      responses = Array.from(latest.values());
    }
    const result = responses.map(toLiveResponse);
    this.cache.set(key, result);
    return result;
  }

  /** Returns a viewer's own responses to each input, so the audience page can show them again. */
  responsesBy(participant: string): Record<string, unknown[]> {
    const result: Record<string, unknown[]> = {};
    for (const [input, responses] of this.byInput) {
      const values = responses
        .filter((response) => response.entry.participant === participant)
        .map((response) => response.entry.value);
      if (values.length > 0) {
        result[input] = values;
      }
    }
    return result;
  }

  /** Returns a list of questions as one viewer sees it, most upvoted first. */
  board(input: string, participant: string, moderated: boolean): BoardItem[] {
    const items: BoardItem[] = [];
    for (const response of this.byInput.get(input) ?? []) {
      const mine = response.entry.participant === participant;
      const pending = moderated && response.approved !== true;
      // Hidden questions, and ones awaiting approval, are only shown to whoever asked them
      if ((pending || response.approved === false) && !mine) {
        continue;
      }
      if (typeof response.entry.value !== "string") {
        continue;
      }
      items.push({
        id: response.entry.seq,
        text: response.entry.value,
        votes: response.voters.size,
        answered: response.answered,
        mine,
        voted: response.voters.has(participant),
        pending,
      });
    }
    return sortQuestions(items);
  }
}

function toLiveResponse(response: MutableResponse): LiveResponse {
  const { entry } = response;
  return {
    id: entry.seq,
    participant: entry.participant,
    name: entry.name,
    value: entry.value,
    time: entry.time,
    approved: response.approved,
    answered: response.answered,
    featuredAt: response.featuredAt,
    votes: response.voters.size,
  };
}

/** Sorts questions with unanswered ones first, then by votes, then oldest first. */
export function sortQuestions<T extends { id: number; votes: number; answered: boolean }>(
  questions: readonly T[],
): T[] {
  return [...questions].sort(
    (a, b) => Number(a.answered) - Number(b.answered) || b.votes - a.votes || a.id - b.id,
  );
}
