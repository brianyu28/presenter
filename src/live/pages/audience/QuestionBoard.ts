import { BoardItem, OwnQuestion, sortQuestions } from "../../protocol/log";
import { ServerMessage } from "../../protocol/messages";

/** A question as the page lists it: from the public list, the viewer's own, or both. */
export interface ShownQuestion extends OwnQuestion {
  /** Whether this viewer asked it. */
  readonly mine: boolean;
  /** Whether this viewer has upvoted it. */
  readonly voted: boolean;
}

/**
 * A public list of questions as one viewer sees it. The relay sends the list, which is the same
 * for everyone, apart from what's this viewer's own: the questions they asked, some of which may
 * not be on the list, and their votes. Either can arrive first after a vote, so this keeps track of
 * whether the list's count already includes it.
 */
export class QuestionBoard {
  private items = new Map<number, BoardItem>();
  private own = new Map<number, OwnQuestion>();
  private voted: ReadonlySet<number> = new Set();
  /** Votes cast or taken back that the relay hasn't confirmed yet. */
  private readonly votes = new Map<number, boolean>();
  /** Whether the list's count of a question includes this viewer's vote. */
  private readonly counted = new Map<number, boolean>();
  private total = 0;

  /** How many questions there are beyond the ones on the list. */
  get hiddenCount(): number {
    return Math.max(0, this.total - this.items.size);
  }

  receive(message: Extract<ServerMessage, { type: "board" }>): void {
    const before = this.items;
    this.items = message.reset ? new Map() : new Map(before);
    for (const id of message.removed) {
      this.items.delete(id);
    }
    for (const item of message.items) {
      this.items.set(item.id, item);
      const vote = this.votes.get(item.id);
      const change = item.votes - (before.get(item.id)?.votes ?? 0);
      if (vote === undefined) {
        this.counted.set(item.id, this.voted.has(item.id));
      } else if (vote ? change > 0 : change < 0) {
        // Someone else's vote could have done this, but then this viewer's changes it again soon
        this.counted.set(item.id, vote);
      }
    }
    this.total = message.total;
  }

  /** Takes the viewer's own questions and votes, returning whether they confirm a vote. */
  receiveOwn(items: readonly OwnQuestion[], voted: readonly number[]): boolean {
    const before = this.voted;
    this.own = new Map(items.map((item) => [item.id, item]));
    this.voted = new Set(voted);
    let isConfirmed = false;
    for (const id of new Set([...before, ...voted, ...this.votes.keys()])) {
      const isVoted = this.voted.has(id);
      if (this.votes.get(id) === isVoted) {
        this.votes.delete(id);
        isConfirmed = true;
      } else if (!this.votes.has(id) && before.has(id) !== isVoted) {
        // Votes from before this page joined, which the list it got then includes
        this.counted.set(id, isVoted);
      }
    }
    return isConfirmed;
  }

  /** Shows a vote until the relay confirms it. */
  vote(id: number, up: boolean): void {
    this.counted.set(id, this.isCounted(id));
    this.votes.set(id, up);
  }

  /** Forgets a vote that was refused, or all of them, when they may not have arrived. */
  forgetVotes(id: number | null = null): void {
    if (id === null) {
      this.votes.clear();
    } else {
      this.votes.delete(id);
    }
  }

  /**
   * Takes the list's counts as including every confirmed vote. The list isn't sent again if
   * someone else's vote cancelled this viewer's out, so this is for a moment after a confirmation.
   */
  settle(): void {
    for (const id of this.counted.keys()) {
      if (!this.votes.has(id)) {
        this.counted.set(id, this.voted.has(id));
      }
    }
  }

  has(id: number): boolean {
    return this.items.has(id) || this.own.has(id);
  }

  /** The questions to show, in order. */
  shown(): ShownQuestion[] {
    const own = Array.from(this.own.values()).filter((item) => !this.items.has(item.id));
    return sortQuestions<BoardItem & { pending?: boolean }>([...this.items.values(), ...own]).map(
      (item) => {
        const voted = this.votes.get(item.id) ?? this.voted.has(item.id);
        return {
          ...item,
          pending: item.pending ?? false,
          mine: this.own.has(item.id),
          voted,
          votes: item.votes + Number(voted) - Number(this.isCounted(item.id)),
        };
      },
    );
  }

  private isCounted(id: number): boolean {
    return this.counted.get(id) ?? this.voted.has(id);
  }
}
