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
  /** The viewer's name, if the presentation asks for names and they gave one. */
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

/** A question on a public list of questions, as every viewer sees it. */
export interface BoardItem {
  readonly id: number;
  readonly text: string;
  readonly votes: number;
  readonly answered: boolean;
}

/** A question as whoever asked it sees it, which they do even while it isn't on the list. */
export interface OwnQuestion extends BoardItem {
  /** Whether it's waiting for the presenter to approve it. */
  readonly pending: boolean;
}

/** The most questions on a public list. Viewers see the first ones, in `sortQuestions`'s order. */
export const MAX_BOARD_ITEMS = 100;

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
   * Removes entries that no longer matter: cleared responses, their reviews and votes, the clears
   * themselves, and votes that were taken back or repeated. Where `isSingle` says that only each
   * viewer's latest response to an input counts, earlier ones go too. Returns what was removed.
   */
  compact(isSingle: (input: string) => boolean = () => false): LogEntry[] {
    const replaced = new Set<MutableResponse>();
    for (const [input, responses] of this.byInput) {
      if (!isSingle(input)) {
        continue;
      }
      const latest = new Map<string, MutableResponse>();
      for (const response of responses) {
        const earlier = latest.get(response.entry.participant);
        if (earlier !== undefined) {
          replaced.add(earlier);
        }
        latest.set(response.entry.participant, response);
      }
      if (latest.size < responses.length) {
        this.byInput.set(
          input,
          responses.filter((response) => !replaced.has(response)),
        );
      }
    }
    for (const { entry } of replaced) {
      this.bySeq.delete(entry.seq);
    }

    const removed: LogEntry[] = [];
    const kept: LogEntry[] = [];
    const counted = new Set<string>();
    for (const entry of this.allEntries) {
      let matters: boolean;
      switch (entry.kind) {
        case "response":
          matters = this.bySeq.has(entry.seq);
          break;
        case "review":
          matters = this.bySeq.has(entry.entry);
          break;
        case "vote": {
          // Only the first vote for a response that still has it says anything
          const key = `${entry.entry}:${entry.participant}`;
          matters = entry.up && this.hasVoted(entry.entry, entry.participant) && !counted.has(key);
          if (matters) {
            counted.add(key);
          }
          break;
        }
        case "clear":
          matters = false;
          break;
      }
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

  /** Whether a viewer has upvoted a response. */
  hasVoted(seq: number, participant: string): boolean {
    return this.bySeq.get(seq)?.voters.has(participant) ?? false;
  }

  /** Returns the viewer who gave a response. */
  participantOf(seq: number): string | null {
    return this.bySeq.get(seq)?.entry.participant ?? null;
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

  /**
   * Returns the public list of questions, in `sortQuestions`'s order, up to `MAX_BOARD_ITEMS`, and
   * how many there are in all. Hidden questions, and ones awaiting approval, aren't on it.
   */
  board(input: string, moderated: boolean): { items: BoardItem[]; total: number } {
    const items: BoardItem[] = [];
    for (const response of this.byInput.get(input) ?? []) {
      const isShown = moderated ? response.approved === true : response.approved !== false;
      const item = isShown ? toBoardItem(response) : null;
      if (item !== null) {
        items.push(item);
      }
    }
    return { items: sortQuestions(items).slice(0, MAX_BOARD_ITEMS), total: items.length };
  }

  /** Returns the questions that a viewer asked, and the ids of the ones they upvoted. */
  ownQuestions(
    input: string,
    participant: string,
    moderated: boolean,
  ): { items: OwnQuestion[]; voted: number[] } {
    const items: OwnQuestion[] = [];
    const voted: number[] = [];
    for (const response of this.byInput.get(input) ?? []) {
      if (response.voters.has(participant)) {
        voted.push(response.entry.seq);
      }
      const item = response.entry.participant === participant ? toBoardItem(response) : null;
      if (item !== null) {
        items.push({ ...item, pending: moderated && response.approved !== true });
      }
    }
    return { items, voted };
  }
}

function toBoardItem({ entry, voters, answered }: MutableResponse): BoardItem | null {
  return typeof entry.value === "string"
    ? { id: entry.seq, text: entry.value, votes: voters.size, answered }
    : null;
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
