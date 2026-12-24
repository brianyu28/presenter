import "../../../ui/base.css";
import "./style.css";

import { announce } from "../../../ui/announce";
import { h, icon, load, prefersReducedMotion, replace, save } from "../../../ui/dom";
import { openSheet } from "../../../ui/sheet";
import { update } from "../../../ui/update";
import { randomId } from "../../../utils/core/randomId";
import { LiveSocket, LiveSocketError, LiveSocketStatus } from "../../client/LiveSocket";
import { InputSpec } from "../../protocol/inputs";
import {
  AudienceState,
  FATAL_ERRORS,
  LIVE_PROTOCOL_VERSION,
  LiveErrorCode,
  ServerMessage,
} from "../../protocol/messages";
import { createStatus, ENDED, getRelayLocation, notice } from "../relay";
import { Card, CardContext, createCard } from "./cards";
import { QuestionBoard } from "./QuestionBoard";

type ReactionsInput = Extract<InputSpec, { kind: "reactions" }>;

const MAX_NAME_LENGTH = 40;
/** How long after a vote is confirmed the list of questions should count it, in milliseconds. */
const VOTE_SETTLE_DELAY = 1500;
const NAME_KEY = "presenter-live:name";

const relay = getRelayLocation();
const status = createStatus();
const title = h("h1", { class: "title" }, "Live");
const nameButton = h("button", { class: "name-button", type: "button", hidden: true });
const main = h("main", { class: "main", id: "main" });
const reactionsBar = h("div", { class: "reactions-bar", hidden: true });
const floaters = h("div", { class: "floaters", "aria-hidden": "true" });
const toast = h("div", { class: "toast", hidden: true });

document.body.append(
  h("header", { class: "top" }, h("div", { class: "top-main" }, title, status.element), nameButton),
  main,
  reactionsBar,
  floaters,
  toast,
);

// What this viewer has done

const participantKey = `presenter-live:participant:${relay?.room ?? ""}`;
const dismissedKey = `presenter-live:name-dismissed:${relay?.room ?? ""}`;
let participant = load(participantKey);
if (participant === null || !/^[A-Za-z0-9_-]{8,64}$/.test(participant)) {
  participant = randomId();
  save(participantKey, participant);
}
let name = load(NAME_KEY)?.slice(0, MAX_NAME_LENGTH) || null;
let nameDismissed = load(dismissedKey) === "1";

let audience: AudienceState | null = null;
/** This viewer's answers to each input, kept while inputs close and reopen. */
const answers = new Map<string, unknown[]>();
/** Answers sent and not yet confirmed. */
const pending = new Map<string, unknown[]>();
/** Whether answers that weren't confirmed before disconnecting may need to be sent again. */
let isResending = false;
/** Cards for inputs, kept while they're closed, with anything typed into them. */
const cards = new Map<string, Card>();
/** Public lists of questions, by input. */
const boards = new Map<string, QuestionBoard>();
/** The name this connection last told the relay, or `undefined` before it knows. */
let sentName: string | null | undefined;
let connection: LiveSocketStatus = "connecting";
let refusal: LiveSocketError | null = null;

const context: CardContext = {
  respond(input, value) {
    if (!socket?.send({ type: "respond", input: input.id, value })) {
      return false;
    }
    pending.set(input.id, [...(pending.get(input.id) ?? []), value]);
    return true;
  },
  vote: (entry, up) => socket?.send({ type: "vote", entry, up }) ?? false,
  answers: (id) => answers.get(id) ?? [],
  isPending: (id) => (pending.get(id)?.length ?? 0) > 0,
  board: boardFor,
};

const socket = relay
  ? new LiveSocket({
      url: relay.socketUrl,
      join: () => ({
        type: "join",
        protocol: LIVE_PROTOCOL_VERSION,
        role: "viewer",
        participant: participant!,
      }),
      onMessage: receive,
      onStatus: (next, error) => {
        connection = next;
        status.set(next);
        if (next !== "connected") {
          // Unconfirmed answers and votes may not have arrived. Answers are sent again.
          isResending = true;
          boards.forEach((board) => board.forgetVotes());
          ownReactions.clear();
          cards.forEach((card) => card.update());
        }
        refusal = next === "waiting" || next === "refused" ? (error ?? ENDED) : null;
        render();
      },
    })
  : null;

function receive(message: ServerMessage): void {
  switch (message.type) {
    case "hello":
      sentName = null;
      return;
    case "audience":
      audience = message.audience;
      syncName();
      render();
      return;
    case "mine":
      if (isResending) {
        isResending = false;
        resend(message.responses);
      }
      answers.clear();
      for (const [id, values] of Object.entries(message.responses)) {
        answers.set(id, values.slice());
      }
      cards.forEach((card) => card.update());
      return;
    case "received": {
      // The relay handles messages in order, so this confirms the oldest answer sent
      const sent = pending.get(message.input) ?? [];
      if (sent.length > 0) {
        const value = sent.shift();
        answers.set(message.input, [...(answers.get(message.input) ?? []), value]);
      }
      cards.get(message.input)?.received();
      return;
    }
    case "board":
      boardFor(message.input).receive(message);
      cards.get(message.input)?.update();
      return;
    case "own-questions": {
      const board = boardFor(message.input);
      if (board.receiveOwn(message.items, message.voted)) {
        setTimeout(() => {
          board.settle();
          cards.get(message.input)?.update();
        }, VOTE_SETTLE_DELAY);
      }
      cards.get(message.input)?.update();
      return;
    }
    case "reactions":
      for (const [emoji, count] of Object.values(message.counts).flatMap(Object.entries<number>)) {
        showReactions(emoji, count);
      }
      return;
    case "error":
      onError(message);
      return;
    default:
      return;
  }
}

/** Sends answers again that didn't arrive before disconnecting, given all of the ones that did. */
function resend(responses: Readonly<Record<string, readonly unknown[]>>): void {
  for (const [id, values] of pending) {
    const arrived = (responses[id]?.length ?? 0) - (answers.get(id)?.length ?? 0);
    const missing = values.slice(Math.max(0, arrived));
    pending.set(id, missing);
    for (const value of missing) {
      socket?.send({ type: "respond", input: id, value });
    }
  }
}

function boardFor(id: string): QuestionBoard {
  let board = boards.get(id);
  if (board === undefined) {
    board = new QuestionBoard();
    boards.set(id, board);
  }
  return board;
}

/** Errors not worth a toast: malformed messages, and refusals, which the page shows in full. */
const QUIET_ERRORS: ReadonlySet<LiveErrorCode> = new Set(["bad-message", ...FATAL_ERRORS]);

function onError({ code, message, about }: Extract<ServerMessage, { type: "error" }>): void {
  if (code === "name-required") {
    name = null;
    render();
  }
  let input: string | undefined;
  if (about?.type === "respond") {
    input = about.input;
    pending.get(input)?.shift();
  } else if (about?.type === "vote") {
    const { entry } = about;
    input = Array.from(boards.keys()).find((id) => boardFor(id).has(entry));
    boards.forEach((board) => board.forgetVotes(entry));
  }
  const card = input === undefined ? undefined : cards.get(input);
  card?.error(message);
  if (!card?.element.isConnected && !QUIET_ERRORS.has(code)) {
    showToast(message);
  }
}

// Names

function syncName(): void {
  if (audience === null || sentName === undefined) {
    return;
  }
  const wanted = audience.names === "off" ? null : name;
  if (wanted !== sentName && socket?.send({ type: "rename", name: wanted ?? "" })) {
    sentName = wanted;
  }
}

function setName(next: string | null): void {
  const cleaned = next?.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH) || null;
  name = cleaned;
  save(NAME_KEY, cleaned);
  syncName();
  render();
}

function nameForm(options: {
  submitLabel: string;
  required: boolean;
  onDone?: () => void;
}): HTMLFormElement {
  const field = h("input", {
    class: "field",
    type: "text",
    autocomplete: "name",
    autocapitalize: "words",
    enterkeyhint: "done",
    maxlength: String(MAX_NAME_LENGTH),
    placeholder: "Your name",
    "aria-label": "Your name",
    value: name ?? "",
  });
  const submit = h("button", { class: "button", type: "submit" }, options.submitLabel);
  // A required name can't be blank; an optional one can, which removes it
  const check = () => {
    submit.disabled = options.required && field.value.trim() === "";
  };
  field.addEventListener("input", check);
  check();
  return h(
    "form",
    {
      class: "name-form",
      novalidate: true,
      onsubmit: (event: Event) => {
        event.preventDefault();
        const value = field.value.trim();
        if (value.length === 0 && options.required) {
          return;
        }
        setName(value);
        options.onDone?.();
      },
    },
    h("div", { class: "name-row" }, field, submit),
  );
}

function editName(): void {
  if (audience === null) {
    return;
  }
  const required = audience.names === "required";
  openSheet("Your name", (close) => [
    nameForm({ submitLabel: "Save", required, onDone: close }),
    !required && name !== null
      ? h(
          "button",
          {
            class: "button ghost wide",
            type: "button",
            onclick: () => {
              dismissNamePrompt();
              setName(null);
              close();
            },
          },
          "Remove my name",
        )
      : null,
  ]);
}

nameButton.addEventListener("click", editName);

function dismissNamePrompt(): void {
  nameDismissed = true;
  save(dismissedKey, "1");
}

// Drawing the page

function render(): void {
  document.title = audience?.title ? `${audience.title} · Live` : "Live";
  title.textContent = audience?.title ?? "Live";

  if (relay === null) {
    showOnly(
      notice(
        "people",
        "This isn't a presentation's link",
        "Scan the QR code on the presenter's slides to join.",
        null,
      ),
    );
    return;
  }
  if (refusal !== null) {
    const [heading, text] = REFUSALS[refusal.code] ?? [
      "Can't join this presentation",
      refusal.message,
    ];
    const label = connection === "waiting" ? "Try now" : "Try again";
    showOnly(notice("people", heading, text, { label, onclick: () => socket?.retry() }));
    return;
  }
  if (audience === null) {
    showOnly(
      h(
        "div",
        { class: "waiting", "aria-busy": "true" },
        dots(),
        h("p", { class: "muted" }, "Joining the presentation…"),
      ),
    );
    return;
  }

  const names = audience.names;
  nameButton.hidden = names === "off";
  replace(
    nameButton,
    icon("person"),
    h(
      "span",
      { class: "name-text" },
      name ?? (names === "required" ? "Add your name" : "Add name"),
    ),
  );
  nameButton.setAttribute(
    "aria-label",
    name === null ? "Add your name" : `Your name: ${name}. Change it`,
  );

  if (names === "required" && name === null) {
    if (!nameGate.isConnected) {
      showOnly(nameGate);
      nameGate.querySelector("input")?.focus();
    }
    return;
  }

  const inputs = audience.inputs.filter((input) => input.kind !== "reactions");
  const reactions = audience.inputs.filter(
    (input): input is ReactionsInput => input.kind === "reactions",
  );
  drawReactions(reactions);

  const children: HTMLElement[] = [];
  const opened: string[] = [];
  if (names === "optional" && name === null && !nameDismissed) {
    children.push(namePrompt);
  }
  for (const input of inputs) {
    const card = cardFor(input);
    if (card !== null) {
      children.push(card.element);
      if (!card.element.isConnected) {
        opened.push(card.title);
        // It could be about when the question closed
        card.clearNote();
      }
    }
  }
  if (inputs.length === 0) {
    waitingHeading.textContent = connection === "connected" ? "You're in" : "Reconnecting…";
    children.push(waiting);
  }

  update(main, children);
  if (hasDrawn && opened.length > 0) {
    announce(`New question: ${opened.join(", ")}`);
  }
  hasDrawn = true;
}

/** Whether the talk's inputs have been shown, after which new ones are announced. */
let hasDrawn = false;

function cardFor(input: InputSpec): Card | null {
  const existing = cards.get(input.id);
  if (existing !== undefined && JSON.stringify(existing.spec) === JSON.stringify(input)) {
    return existing;
  }
  const card = createCard(context, input);
  if (card !== null) {
    cards.set(input.id, card);
  }
  return card;
}

// Kept between draws, so that updates don't disturb a name that's half typed

const nameGate = h(
  "section",
  { class: "card name-gate", keep: true },
  h("h2", { class: "prompt" }, "What's your name?"),
  nameForm({ submitLabel: "Continue", required: true }),
);

const namePrompt = h(
  "section",
  { class: "card name-prompt", keep: true },
  h(
    "div",
    { class: "name-prompt-head" },
    h("h2", { class: "prompt small" }, "What's your name?"),
    h(
      "button",
      {
        class: "icon-button",
        type: "button",
        "aria-label": "Skip",
        onclick: () => {
          dismissNamePrompt();
          render();
        },
      },
      icon("close"),
    ),
  ),
  nameForm({ submitLabel: "Save", required: true }),
);

function dots(): HTMLElement {
  return h("div", { class: "dots", "aria-hidden": "true" }, h("span"), h("span"), h("span"));
}

/** What shows while nothing is open. */
const waitingHeading = h("h2");
const waiting = h(
  "div",
  { class: "waiting", keep: true },
  dots(),
  waitingHeading,
  h("p", { class: "muted" }, "Questions will appear here."),
);

const REFUSALS: Partial<Record<LiveSocketError["code"], [string, string]>> = {
  "room-not-found": [
    "This presentation hasn't started yet",
    "This page joins by itself when it does.",
  ],
  "room-full": ["This presentation is full", "This page joins by itself when there's room."],
  "relay-full": [
    "The server is busy",
    "Too many presentations are running right now. This page joins by itself when there's room.",
  ],
  "unsupported-protocol": [
    "This page is out of date",
    "The presenter's version of Presenter.js doesn't match this server's.",
  ],
};

/** Shows one thing in place of the cards, hiding the reactions and the name. */
function showOnly(element: HTMLElement): void {
  drawReactions([]);
  nameButton.hidden = true;
  update(main, element);
}

// Reactions

const REACTION_BURST = 3;
const REACTIONS_PER_SECOND = 2;
let reactionTokens = REACTION_BURST;
let reactionTime = Date.now();
let drawnReactions = "";

function drawReactions(inputs: readonly ReactionsInput[]): void {
  const key = JSON.stringify(inputs);
  if (key === drawnReactions) {
    return;
  }
  drawnReactions = key;
  reactionsBar.hidden = inputs.length === 0;
  document.body.classList.toggle("has-reactions", inputs.length > 0);
  replace(
    reactionsBar,
    inputs.map((input) =>
      h(
        "div",
        { class: "reactions", role: "group", "aria-label": input.prompt ?? "Reactions" },
        input.prompt ? h("p", { class: "reactions-prompt" }, input.prompt) : null,
        h(
          "div",
          { class: "reactions-row" },
          input.emoji.map((emoji) =>
            h(
              "button",
              {
                class: "reaction",
                type: "button",
                "aria-label": `React with ${emoji}`,
                onclick: (event: MouseEvent) =>
                  react(input, emoji, event.currentTarget as HTMLElement),
              },
              emoji,
            ),
          ),
        ),
      ),
    ),
  );
}

function react(input: InputSpec, emoji: string, button: HTMLElement): void {
  const now = Date.now();
  reactionTokens = Math.min(
    REACTION_BURST,
    reactionTokens + ((now - reactionTime) / 1000) * REACTIONS_PER_SECOND,
  );
  reactionTime = now;
  if (reactionTokens < 1) {
    button.classList.remove("cooling");
    void button.offsetWidth;
    button.classList.add("cooling");
    return;
  }
  if (!socket?.send({ type: "react", input: input.id, emoji })) {
    showToast("You're not connected right now.");
    return;
  }
  reactionTokens -= 1;
  if (input.kind === "reactions" && input.public) {
    ownReactions.set(emoji, (ownReactions.get(emoji) ?? 0) + 1);
  }
  const rect = button.getBoundingClientRect();
  float(emoji, (rect.left + rect.width / 2) / window.innerWidth, true);
}

const MAX_FLOATERS = 40;
/** How long to spread out reactions that arrive together, which is how often the relay sends them. */
const REACTIONS_SPREAD = 250;
let floaterTimes: number[] = [];
/** This viewer's reactions that the relay hasn't counted yet, which have already floated up. */
const ownReactions = new Map<string, number>();

/** Shows others' reactions, which the relay sends a few times a second, counting this viewer's. */
function showReactions(emoji: string, count: number): void {
  const own = ownReactions.get(emoji) ?? 0;
  ownReactions.set(emoji, Math.max(0, own - count));
  for (let i = 0; i < Math.min(count - own, MAX_FLOATERS); i++) {
    setTimeout(() => {
      if (Math.random() < reactionShare()) {
        float(emoji, Math.random(), false);
      }
    }, Math.random() * REACTIONS_SPREAD);
  }
}

/** How many of others' reactions to show, so that a big audience doesn't flood the screen. */
function reactionShare(): number {
  const now = Date.now();
  floaterTimes = floaterTimes.filter((time) => now - time < 1000);
  return floaterTimes.length < 6 ? 1 : 6 / (floaterTimes.length + 6);
}

function float(emoji: string, x: number, own: boolean): void {
  if (floaters.childElementCount >= MAX_FLOATERS) {
    return;
  }
  floaterTimes.push(Date.now());
  const element = h("span", { class: own ? "floater own" : "floater" }, emoji);
  const left = own ? x : 0.1 + x * 0.8;
  element.style.left = `${(left * 100).toFixed(1)}%`;
  element.style.setProperty("--drift", `${Math.round((Math.random() - 0.5) * 80)}px`);
  element.style.setProperty("--spin", `${Math.round((Math.random() - 0.5) * 40)}deg`);
  floaters.appendChild(element);
  if (prefersReducedMotion()) {
    setTimeout(() => element.remove(), 900);
  } else {
    element.addEventListener("animationend", () => element.remove());
    setTimeout(() => element.remove(), 4000);
  }
}

// Toasts, for errors that aren't about one card

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(text: string): void {
  toast.textContent = text;
  toast.hidden = false;
  announce(text);
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3500);
}

render();
