import { AgentConversation, AgentInfo, SavedConversation } from "../../shared/protocol";
import { createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";

import { createTime } from "./relativeTime";
import { Turn, TurnProps } from "./Turn";

export interface Conversation {
  readonly id: string;
  readonly created: number;
  readonly title: string;
  readonly agent: AgentInfo;
  /** How to continue it, once the agent has said so */
  reference: AgentConversation | null;
  readonly turns: Turn[];
  isRunning: boolean;
  /** Whether it's said something that hasn't been looked at */
  isUnread: boolean;
  /** What the agent should know about since its last turn */
  readonly news: Set<string>;
}

interface ConversationsProps {
  /** Called when a conversation is opened, or with null when the list of them is */
  readonly onOpen: (conversation: Conversation | null) => void;
  readonly onUndo: (conversation: Conversation, turn: Turn) => void;
  readonly onBringBack: (conversation: Conversation, turn: Turn) => void;
  readonly onDelete: (conversation: Conversation) => void;
  /** Called to start a conversation, which the box over the slide does */
  readonly onNew: () => void;
}

/** How close to the bottom counts as being there, in pixels. */
const SCROLL_TOLERANCE = 40;

/** Lists conversations with agents, and shows one of them at a time. */
export class Conversations {
  readonly all: Conversation[] = [];
  private openConversation: Conversation | null = null;

  private readonly list = createElement("ul", { className: "conversation-list" });
  private readonly empty = createElement("div", { className: "empty-state" }, [createIcon("chat")]);
  private readonly newButton = createElement(
    "button",
    { className: "new-conversation", onclick: () => this.props.onNew() },
    [createIcon("plus"), "New conversation"],
  );
  private readonly title = createElement("h2");
  private readonly deleteButton = createElement(
    "button",
    {
      className: "icon-button",
      title: "Delete this conversation",
      ariaLabel: "Delete this conversation",
      onclick: () => {
        const conversation = this.openConversation;
        if (conversation !== null && !conversation.isRunning) {
          this.all.splice(this.all.indexOf(conversation), 1);
          this.open(null);
          this.props.onDelete(conversation);
        }
      },
    },
    [createIcon("trash")],
  );
  private readonly turns = createElement("ol", { className: "turns" });
  /** Where to write a reply */
  readonly composerSlot = createElement("div", { className: "composer-slot" });
  private readonly thread = createElement("div", { className: "thread" }, [
    createElement("div", { className: "thread-header" }, [
      createElement("button", { onclick: () => this.open(null) }, ["‹ All prompts"]),
      createElement("span", { className: "spacer" }),
      this.deleteButton,
    ]),
    this.title,
    this.turns,
    this.composerSlot,
  ]);
  private readonly overview = createElement("div", { className: "overview" }, [
    this.newButton,
    this.empty,
    this.list,
  ]);
  readonly element = createElement("div", { className: "conversations" }, [
    this.overview,
    this.thread,
  ]);

  constructor(private readonly props: ConversationsProps) {
    this.update();
  }

  get current(): Conversation | null {
    return this.openConversation;
  }

  add(title: string, agent: AgentInfo): Conversation {
    const conversation: Conversation = {
      id: crypto.randomUUID(),
      created: Date.now(),
      title,
      agent,
      reference: null,
      turns: [],
      isRunning: false,
      isUnread: false,
      news: new Set(),
    };
    this.all.unshift(conversation);
    return conversation;
  }

  /** Shows conversations that were saved, besides any that are already here. */
  restore(saved: SavedConversation[], agents: AgentInfo[]): void {
    for (const { agent: agentId, created, id, reference, title, turns } of saved) {
      const agent = agents.find((other) => other.id === agentId);
      if (agent === undefined || this.all.some((other) => other.id === id)) {
        continue;
      }
      const conversation: Conversation = {
        id,
        created,
        title,
        agent,
        reference,
        turns: [],
        isRunning: false,
        isUnread: false,
        news: new Set([
          "The person has reopened this conversation in a new session of the editor, so read any files again before you edit them.",
        ]),
      };
      conversation.turns.push(
        ...turns.map((turn) => Turn.fromSaved(turn, this.getTurnProps(conversation))),
      );
      this.all.push(conversation);
    }
    this.all.sort((a, b) => b.created - a.created);
    this.update();
  }

  createTurn(conversation: Conversation, prompt: string, place: string): Turn {
    return new Turn(prompt, place, this.getTurnProps(conversation));
  }

  private getTurnProps(conversation: Conversation): TurnProps {
    return {
      onUndo: (turn) => this.props.onUndo(conversation, turn),
      onBringBack: (turn) => this.props.onBringBack(conversation, turn),
    };
  }

  open(conversation: Conversation | null): void {
    this.openConversation = conversation;
    this.update();
    this.turns.scrollTop = this.turns.scrollHeight;
    this.props.onOpen(conversation);
  }

  addTurn(conversation: Conversation, turn: Turn): void {
    conversation.turns.push(turn);
    this.update();
    this.turns.scrollTop = this.turns.scrollHeight;
  }

  /** Makes a change to a conversation, and keeps the end of it in view if it was already. */
  change(conversation: Conversation, makeChange: () => void): void {
    const { clientHeight, scrollHeight, scrollTop } = this.turns;
    const isAtEnd = scrollTop + clientHeight > scrollHeight - SCROLL_TOLERANCE;
    makeChange();
    if (conversation === this.openConversation && isAtEnd) {
      this.turns.scrollTop = this.turns.scrollHeight;
    }
  }

  update(): void {
    const conversation = this.openConversation;
    this.overview.hidden = conversation !== null;
    this.thread.hidden = conversation === null;
    this.empty.hidden = this.all.length > 0;
    // The button is the empty state's only content, and goes above the list once there is one
    if (this.all.length === 0) {
      this.empty.append(this.newButton);
    } else {
      this.overview.prepend(this.newButton);
    }
    const isAnyRunning = this.all.some(({ isRunning }) => isRunning);
    this.newButton.disabled = isAnyRunning;
    this.newButton.title = isAnyRunning
      ? "Only one conversation can make changes at a time, so wait for this one to finish"
      : "";
    if (conversation !== null) {
      this.title.textContent = conversation.title;
      this.deleteButton.disabled = conversation.isRunning;
      const elements = conversation.turns.map(({ element }) => element);
      if (elements.some((element, index) => this.turns.children[index] !== element)) {
        this.turns.replaceChildren(...elements);
      }
      return;
    }
    this.list.replaceChildren(
      ...this.all.map((other) => {
        const count = other.turns.length;
        const time = createTime(other.turns.at(-1)?.time ?? other.created);
        const details = other.isRunning
          ? ["Working…"]
          : other.isUnread
            ? ["New reply"]
            : [time, ` · ${count} ${count === 1 ? "message" : "messages"}`];
        return createElement("li", {}, [
          createElement(
            "button",
            {
              className: other.isUnread ? "unread" : "",
              title: other.turns[0]?.prompt ?? other.title,
              onclick: () => this.open(other),
            },
            [
              createElement("span", { className: "conversation-title" }, [other.title]),
              createElement("small", {}, details),
            ],
          ),
        ]);
      }),
    );
  }
}

/** The longest that a conversation's title is, in characters */
const MAX_TITLE_LENGTH = 44;
/** Words at the start of a request that its title can do without */
const POLITE_START =
  /^(?:(?:can|could|would|will) you(?: please)?|please|i(?:'d| would) like(?: you)? to|i want(?: you)? to|let's)\s+/i;

/** Makes a short title for a conversation from its first message. */
export function getTitle(prompt: string): string {
  const firstLine = prompt.trim().split("\n")[0] ?? "";
  const sentence = firstLine.split(/(?<=[.!?])\s/)[0] ?? firstLine;
  const text = sentence
    .replace(POLITE_START, "")
    .replace(/[.!,;:]+$/, "")
    .trim();
  const title = text.length > 0 ? text[0]!.toUpperCase() + text.slice(1) : "Untitled";
  if (title.length <= MAX_TITLE_LENGTH) {
    return title;
  }
  const cut = title.slice(0, MAX_TITLE_LENGTH);
  const end = cut.lastIndexOf(" ");
  return `${(end > MAX_TITLE_LENGTH / 2 ? cut.slice(0, end) : cut).replace(/[\s,;:]+$/, "")}…`;
}

/**
 * Forgets what a conversation's turns changed, apart from the latest ones that changed anything, so
 * that it stays small.
 */
export function forgetOldChanges(conversation: Conversation, keep: number | "all"): void {
  let kept = 0;
  for (const turn of [...conversation.turns].reverse()) {
    const isChanging = turn.changes.length > 0 || turn.putBack.length > 0;
    if (isChanging && (keep === "all" || kept < keep)) {
      kept++;
    } else {
      turn.forgetChanges();
    }
  }
}

/** Returns what's saved about a conversation. */
export function getSavedConversation(conversation: Conversation): SavedConversation {
  const { agent, created, id, reference, title, turns } = conversation;
  return {
    id,
    created,
    title,
    agent: agent.id,
    reference,
    turns: turns.map((turn) => turn.toSaved()),
  };
}
