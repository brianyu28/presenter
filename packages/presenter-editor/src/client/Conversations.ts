import { AgentConversation, AgentInfo } from "../shared/protocol";
import { Child, createElement } from "./dom";

/** A message to an agent, and everything that it says and does because of it. */
export class Turn {
  private reply = "";
  private statusText = "";
  private readonly replyText = createElement("p", { className: "reply" });
  private readonly status = createElement("p", { className: "status", role: "status" });
  readonly element: HTMLElement;

  constructor(prompt: string, place: string) {
    this.element = createElement("li", {}, [
      createElement("div", { className: "request" }, [
        createElement("p", {}, [prompt]),
        place !== "" && createElement("small", {}, [place]),
      ]),
      this.replyText,
      this.status,
    ]);
  }

  addText(text: string): void {
    this.reply += text;
    this.replyText.textContent = this.reply.trim();
  }

  setStatus(text: string, ...actions: Child[]): void {
    this.statusText = text;
    this.status.replaceChildren(
      createElement("span", {}, [text]),
      ...createElement("span", {}, actions).childNodes,
    );
  }

  /** Takes away anything that could be done about this, once it's too late. */
  removeActions(): void {
    this.setStatus(this.statusText);
  }
}

export interface Conversation {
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
}

/** How close to the bottom counts as being there, in pixels. */
const SCROLL_TOLERANCE = 40;

/** Lists conversations with agents, and shows one of them at a time. */
export class Conversations {
  readonly all: Conversation[] = [];
  private openConversation: Conversation | null = null;

  private readonly list = createElement("ul", { className: "conversation-list" });
  private readonly empty = createElement("p", { className: "empty" }, [
    "Describe a change below the slide to start a conversation.",
  ]);
  private readonly title = createElement("h2");
  private readonly turns = createElement("ol", { className: "turns" });
  /** Where to write a reply */
  readonly composerSlot = createElement("div", { className: "composer-slot" });
  private readonly thread = createElement("div", { className: "thread" }, [
    createElement("div", { className: "thread-header" }, [
      createElement("button", { onclick: () => this.open(null) }, ["‹ All conversations"]),
    ]),
    this.title,
    this.turns,
    this.composerSlot,
  ]);
  private readonly overview = createElement("div", { className: "overview" }, [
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
    if (conversation !== null) {
      this.title.textContent = conversation.title;
      const elements = conversation.turns.map(({ element }) => element);
      if (elements.some((element, index) => this.turns.children[index] !== element)) {
        this.turns.replaceChildren(...elements);
      }
      return;
    }
    this.list.replaceChildren(
      ...this.all.map((other) =>
        createElement("li", {}, [
          createElement(
            "button",
            { className: other.isUnread ? "unread" : "", onclick: () => this.open(other) },
            [
              other.title,
              createElement("small", {}, [
                other.isRunning ? "Working…" : other.isUnread ? "New reply" : other.agent.name,
              ]),
            ],
          ),
        ]),
      ),
    );
  }
}
