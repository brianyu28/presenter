import {
  AgentConversation,
  AgentInfo,
  ChangedFile,
  SavedConversation,
  SavedTurn,
  TurnChange,
} from "../../shared/protocol";
import { getDiff, getHunks } from "./diff";
import { Child, createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";

interface TurnProps {
  readonly onUndo: (turn: Turn) => void;
}

/** A message to an agent, and everything that it says and does because of it. */
export class Turn {
  private reply = "";
  private statusText = "";
  private statusActions: Child[] = [];
  /** What the turn changed, until it's forgotten */
  changes: TurnChange[] = [];
  /** Which files it changed, which is kept after that */
  files: ChangedFile[] = [];
  isUndone = false;
  /** Small pictures of the slide before and after the agent changed it */
  beforeImage: string | null = null;
  afterImage: string | null = null;
  private readonly replyText = createElement("p", { className: "reply" });
  private readonly changesElement = createElement("div", {
    className: "turn-changes",
    hidden: true,
  });
  private readonly status = createElement("p", { className: "status", role: "status" });
  readonly element: HTMLElement;
  readonly time: number;

  constructor(
    readonly prompt: string,
    readonly place: string,
    private readonly props: TurnProps,
    time = Date.now(),
  ) {
    this.time = time;
    this.element = createElement("li", {}, [
      createElement("div", { className: "request" }, [
        createElement("p", {}, [prompt]),
        createElement("small", {}, [place !== "" && `${place} · `, createTime(time)]),
      ]),
      this.replyText,
      this.changesElement,
      this.status,
    ]);
  }

  static fromSaved(saved: SavedTurn, props: TurnProps): Turn {
    const turn = new Turn(saved.prompt, saved.place, props, saved.time);
    turn.addText(saved.reply);
    turn.changes = saved.changes;
    turn.files = saved.files ?? saved.changes.map(getChangedFile);
    turn.isUndone = saved.isUndone;
    turn.beforeImage = saved.before;
    turn.afterImage = saved.after;
    turn.showChanges();
    turn.setStatus(saved.status);
    return turn;
  }

  toSaved(): SavedTurn {
    return {
      prompt: this.prompt,
      place: this.place,
      reply: this.reply,
      status: this.statusText,
      changes: this.changes,
      files: this.files,
      isUndone: this.isUndone,
      before: this.beforeImage,
      after: this.afterImage,
      time: this.time,
    };
  }

  addText(text: string): void {
    this.reply += text;
    this.replyText.textContent = this.reply.trim();
  }

  /** Shows what's said about the turn, with an undo button if it changed anything. */
  setStatus(text: string, ...actions: Child[]): void {
    this.statusText = text;
    this.statusActions = actions;
    const canUndo = this.changes.length > 0 && !this.isUndone;
    this.status.replaceChildren(
      createElement("span", {}, [text]),
      ...createElement("span", {}, [
        ...actions,
        canUndo &&
          createElement(
            "button",
            {
              title: "Put the files back the way that they were before this",
              onclick: () => this.props.onUndo(this),
            },
            ["Undo"],
          ),
      ]).childNodes,
    );
  }

  /** Takes away anything that could be done about this besides undoing it. */
  removeActions(): void {
    this.setStatus(this.statusText);
  }

  setChanges(changes: TurnChange[]): void {
    this.changes = changes;
    this.files = changes.map(getChangedFile);
  }

  /** Keeps only which files changed, so this can't be undone any more. */
  forgetChanges(): void {
    if (this.changes.length === 0 && this.beforeImage === null && this.afterImage === null) {
      return;
    }
    this.changes = [];
    this.beforeImage = null;
    this.afterImage = null;
    this.showChanges();
    this.setStatus(this.statusText, ...this.statusActions);
  }

  /** Shows pictures of the slide before and after, and what changed in each file. */
  showChanges(): void {
    const { afterImage, beforeImage, changes, files } = this;
    this.changesElement.hidden = files.length === 0;
    this.changesElement.classList.toggle("undone", this.isUndone);
    const pictures =
      afterImage === null || beforeImage === afterImage
        ? null
        : createElement("div", { className: "turn-pictures" }, [
            beforeImage !== null && createElement("img", { src: beforeImage, alt: "Before" }),
            beforeImage !== null && createElement("span", { ariaHidden: "true" }, ["→"]),
            createElement("img", { src: afterImage, alt: "After" }),
          ]);
    this.changesElement.replaceChildren(
      ...[pictures].filter((child) => child !== null),
      createElement(
        "ul",
        { className: "turn-files" },
        files.map((file) =>
          createFileChange(file, changes.find((change) => change.file === file.file) ?? null),
        ),
      ),
    );
  }
}

/** Counts how much of a file changed. */
function getChangedFile({ after, before, encoding, file }: TurnChange): ChangedFile {
  const label =
    before === null
      ? "Added"
      : after === null
        ? "Removed"
        : encoding === "base64"
          ? "Changed"
          : null;
  if (label !== null) {
    return { file, label, added: 0, removed: 0 };
  }
  const lines = getDiff(before ?? "", after ?? "");
  return {
    file,
    label,
    added: lines.filter(({ type }) => type === "added").length,
    removed: lines.filter(({ type }) => type === "removed").length,
  };
}

/**
 * Shows how many lines of a file changed, which opens to show the lines themselves while what
 * changed is still known.
 */
function createFileChange(
  { added, file, label, removed }: ChangedFile,
  change: TurnChange | null,
): HTMLElement {
  const name = file.split("/").at(-1) ?? file;
  const counts = createElement(
    "span",
    { className: "file-counts" },
    label !== null
      ? [label]
      : [
          createElement("span", { className: "added" }, [`+${added}`]),
          " ",
          createElement("span", { className: "removed" }, [`−${removed}`]),
        ],
  );
  if (label !== null || change === null || change.encoding === "base64") {
    return createElement("li", {}, [
      createElement("div", { className: "file-row", title: file }, [
        createElement("span", { className: "file-name" }, [name]),
        counts,
      ]),
    ]);
  }
  const lines = getDiff(change.before ?? "", change.after ?? "");
  const diff = createElement(
    "pre",
    { className: "diff" },
    getHunks(lines).map((line) =>
      line === null
        ? createElement("span", { className: "gap" }, ["⋯\n"])
        : createElement("span", { className: line.type }, [
            `${line.type === "added" ? "+" : line.type === "removed" ? "−" : " "} ${line.text}\n`,
          ]),
    ),
  );
  return createElement("li", {}, [
    createElement("details", {}, [
      createElement("summary", { title: file }, [
        createElement("span", { className: "file-name" }, [name]),
        counts,
      ]),
      diff,
    ]),
  ]);
}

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
        ...turns.map((turn) =>
          Turn.fromSaved(turn, { onUndo: (other) => this.props.onUndo(conversation, other) }),
        ),
      );
      this.all.push(conversation);
    }
    this.all.sort((a, b) => b.created - a.created);
    this.update();
  }

  createTurn(conversation: Conversation, prompt: string, place: string): Turn {
    return new Turn(prompt, place, { onUndo: (turn) => this.props.onUndo(conversation, turn) });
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

/** How often times like "8 minutes ago" are brought up to date, in milliseconds */
const TIME_UPDATE_DELAY = 30_000;
const relativeFormat = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** Shows when something happened, like "8 minutes ago", which keeps itself up to date. */
function createTime(time: number): HTMLElement {
  const element = createElement("time", {
    className: "relative-time",
    dateTime: new Date(time).toISOString(),
    title: new Date(time).toLocaleString(),
  });
  element.dataset["time"] = String(time);
  element.textContent = getRelativeTime(time);
  return element;
}

window.setInterval(() => {
  for (const element of document.querySelectorAll<HTMLElement>(".relative-time")) {
    element.textContent = getRelativeTime(Number(element.dataset["time"]));
  }
}, TIME_UPDATE_DELAY);

/** Writes when something happened, like "Just now", "8 minutes ago", or "Dec 12". */
function getRelativeTime(time: number): string {
  const seconds = (Date.now() - time) / 1000;
  if (seconds < 45) {
    return "Just now";
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return relativeFormat.format(-minutes, "minute");
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return relativeFormat.format(-hours, "hour");
  }
  const days = Math.round(hours / 24);
  if (days < 7) {
    return relativeFormat.format(-days, "day");
  }
  return new Date(time).toLocaleDateString([], { month: "short", day: "numeric" });
}

/**
 * Forgets what a conversation's turns changed, apart from the latest ones that changed anything, so
 * that it stays small.
 */
export function forgetOldChanges(conversation: Conversation, keep: number | "all"): void {
  let kept = 0;
  for (const turn of [...conversation.turns].reverse()) {
    if (turn.changes.length > 0 && (keep === "all" || kept < keep)) {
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
