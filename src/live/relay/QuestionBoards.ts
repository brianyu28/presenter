import { InputSpec, QuestionsSpec } from "../protocol/inputs";
import { BoardItem, ResponseLog } from "../protocol/log";
import { ServerMessage } from "../protocol/messages";

/** An input whose questions viewers see. */
export type PublicQuestions = InputSpec & QuestionsSpec & { readonly public: true };

type BoardMessage = Extract<ServerMessage, { type: "board" }>;

interface SentBoard {
  readonly items: ReadonlyMap<number, BoardItem>;
  readonly total: number;
  /** Whether every viewer has it, rather than only ones who joined since the room woke up. */
  readonly isShared: boolean;
}

/**
 * What viewers were last sent of each public list of questions, so that everyone can be sent the
 * same message with only what changed since.
 */
export class QuestionBoards {
  private readonly sent = new Map<string, SentBoard>();

  /**
   * Returns the whole list, for a viewer who just joined. It's the list as everyone was last sent
   * it, rather than as it is now, since the next changes are relative to that.
   */
  forNewViewer(log: ResponseLog, input: PublicQuestions): BoardMessage {
    let board = this.sent.get(input.id);
    if (board === undefined) {
      board = readBoard(log, input, false);
      this.sent.set(input.id, board);
    }
    return resetMessage(input.id, board);
  }

  /** Returns what to send every viewer now, or `null` if nothing changed since the last time. */
  update(log: ResponseLog, input: PublicQuestions): BoardMessage | null {
    const last = this.sent.get(input.id);
    const board = readBoard(log, input, true);
    this.sent.set(input.id, board);
    if (last === undefined || !last.isShared) {
      return resetMessage(input.id, board);
    }

    const items = Array.from(board.items.values()).filter((item) => {
      const before = last.items.get(item.id);
      return before?.votes !== item.votes || before.answered !== item.answered;
    });
    const removed = Array.from(last.items.keys()).filter((id) => !board.items.has(id));
    if (items.length === 0 && removed.length === 0 && last.total === board.total) {
      return null;
    }
    return { type: "board", input: input.id, items, removed, total: board.total, reset: false };
  }

  /** Forgets what was sent of a list, or of all of them, so that the next update is the whole one. */
  forget(input?: string): void {
    if (input === undefined) {
      this.sent.clear();
    } else {
      this.sent.delete(input);
    }
  }
}

function readBoard(log: ResponseLog, input: PublicQuestions, isShared: boolean): SentBoard {
  const { items, total } = log.board(input.id, input.moderated);
  return { items: new Map(items.map((item) => [item.id, item])), total, isShared };
}

function resetMessage(input: string, { items, total }: SentBoard): BoardMessage {
  return {
    type: "board",
    input,
    items: Array.from(items.values()),
    removed: [],
    total,
    reset: true,
  };
}
