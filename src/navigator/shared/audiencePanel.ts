import { h, plural } from "../../live/pages/shared/dom";
import { update } from "../../live/pages/shared/update";
import { RemoteInput } from "../../live/protocol/channels";
import { InputSpec } from "../../live/protocol/inputs";
import { ControllerState } from "./ControllerState";
import { countAwaiting, countResponses, summarize, SummaryContext, updateTimes } from "./summaries";
import { confirmClear, copyField, switchButton } from "./widgets";

export interface AudiencePanel {
  readonly element: HTMLElement;
  /** Stops listening to the state. */
  destroy(): void;
}

interface Options {
  /** Called with how many responses wait for approval, when that might have changed. */
  readonly onAwaiting?: (count: number) => void;
}

/** How many responses each group lists at first, and how many more to show at a time. */
const PAGE_SIZE = 50;
/** How long Clear waits to be confirmed, in milliseconds. */
const CONFIRM_TIMEOUT = 6000;

const KIND_LABELS: Record<InputSpec["kind"], string> = {
  choice: "Choice",
  number: "Number",
  scale: "Scale",
  text: "Text",
  questions: "Questions",
  reactions: "Reactions",
};

/**
 * The audience's inputs on the current build and for the whole talk: what people answered, a
 * switch to open or close each one, and ways to moderate and clear responses. The phone remote and
 * the navigator both show it.
 */
export function createAudiencePanel(state: ControllerState, options: Options = {}): AudiencePanel {
  const element = h("div", { class: "audience" });

  /** Inputs whose summaries changed since they were drawn; `null` for all of them. */
  let dirty: Set<string> | null = null;
  let dirtyTimer: ReturnType<typeof setTimeout> | null = null;
  /** Open states sent to the presenter that it hasn't confirmed yet. */
  const toggles = new Map<string, boolean>();
  /** Inputs whose Clear was pressed once, until it's confirmed or forgotten. */
  const confirming = new Map<string, ReturnType<typeof setTimeout>>();
  /** How many responses to list, where that's more than at first, by input and group. */
  const limits = new Map<string, number>();
  const cardElements = new Map<string, HTMLElement>();

  const contextFor = (spec: InputSpec): SummaryContext => ({
    canModerate: state.canModerate,
    review: (entry, change) => state.review(entry, change),
    limit: (group) => limits.get(`${spec.id} ${group}`) ?? PAGE_SIZE,
    showMore: (group) => {
      const name = `${spec.id} ${group}`;
      limits.set(name, (limits.get(name) ?? PAGE_SIZE) + PAGE_SIZE);
      drawNow(spec.id);
    },
    reactions: (input) => state.reactions.get(input) ?? { totals: new Map(), recent: [] },
  });

  const markDirty = (input: string | null) => {
    if (input === null) {
      dirty = null;
    } else if (dirty !== null) {
      dirty.add(input);
    }
    dirtyTimer ??= setTimeout(() => {
      dirtyTimer = null;
      draw();
    }, 200);
  };

  /** Draws an input's card straight away, for something the presenter pressed. */
  const drawNow = (input: string) => {
    dirty?.add(input);
    draw();
  };

  const unsubscribe = state.subscribe((change) => {
    if (change === "remote") {
      toggles.clear();
      markDirty(null);
    } else if (change === "connection") {
      markDirty(null);
    } else if (typeof change === "object") {
      markDirty(change.input);
    }
  });
  const timesInterval = setInterval(() => updateTimes(element), 10_000);

  function draw(): void {
    const inputs = state.remote?.inputs ?? [];
    options.onAwaiting?.(
      inputs.reduce((sum, input) => sum + countAwaiting(state.log, input.spec), 0),
    );

    const cards = inputs.map((input) => {
      const { id } = input.spec;
      const card = cardElements.get(id);
      if (card !== undefined && dirty !== null && !dirty.has(id)) {
        return card;
      }
      const drawn = card ?? h("section", { class: "card input-card", key: id, keep: true });
      cardElements.set(id, drawn);
      drawCard(drawn, input);
      return drawn;
    });
    for (const id of cardElements.keys()) {
      if (!inputs.some((input) => input.spec.id === id)) {
        cardElements.delete(id);
      }
    }
    dirty = new Set();
    update(
      element,
      state.isConnected && !state.canModerate && inputs.length > 0
        ? h(
            "p",
            { class: "panel-note", key: "offline", role: "status" },
            "The presentation isn't connected to its relay, so responses can't be changed.",
          )
        : null,
      inputs.length === 0
        ? h(
            "div",
            { class: "empty-panel", key: "empty" },
            h("p", null, "Nothing for the audience on this slide."),
            h(
              "p",
              { class: "muted" },
              "Inputs on the current slide, and ones open for the whole presentation, appear here.",
            ),
          )
        : cards,
      linkCard(state),
    );
  }

  function drawCard(card: HTMLElement, input: RemoteInput): void {
    const { spec } = input;
    const open = toggles.get(spec.id) ?? input.open;
    const count = spec.kind === "reactions" ? null : countResponses(state.log, spec);
    const kind =
      spec.kind === "choice" && spec.multiple
        ? "Multiple choice"
        : spec.kind === "questions"
          ? spec.public
            ? "Public questions"
            : "Private questions"
          : KIND_LABELS[spec.kind];
    const noun = spec.kind === "questions" ? "question" : "response";
    const prompt = spec.prompt ?? (spec.kind === "reactions" ? "Emoji reactions" : spec.id);
    card.dataset.open = String(open);
    update(
      card,
      h(
        "header",
        { class: "input-head" },
        h(
          "div",
          { class: "input-heading" },
          h(
            "p",
            { class: "eyebrow" },
            `${kind} · ${input.scope === "talk" ? "All slides" : "This slide"}`,
          ),
          h("h2", { class: "input-prompt" }, prompt),
          count === null ? null : h("p", { class: "muted small" }, plural(count, noun, `${noun}s`)),
        ),
        switchButton(
          open,
          () => {
            if (state.command({ action: "input", id: spec.id, open: !open })) {
              toggles.set(spec.id, !open);
              drawNow(spec.id);
            }
          },
          {
            label: open ? "Open" : "Closed",
            ariaLabel: `Open to the audience: ${prompt}`,
            disabled: !state.isConnected,
          },
        ),
      ),
      h("div", { class: "summary" }, summarize(state.log, spec, contextFor(spec))),
      spec.kind === "reactions" ? null : clearFooter(spec, count ?? 0),
    );
  }

  function clearFooter(spec: InputSpec, count: number): HTMLElement {
    const isQuestions = spec.kind === "questions";
    const setConfirming = (isConfirming: boolean) => {
      clearTimeout(confirming.get(spec.id));
      confirming.delete(spec.id);
      if (isConfirming) {
        confirming.set(
          spec.id,
          setTimeout(() => setConfirming(false), CONFIRM_TIMEOUT),
        );
      }
      const footer = cardElements.get(spec.id)?.querySelector(".input-foot");
      // Only for keyboards: after a click, keys that move the deck shouldn't be taken by a button
      const hadFocus = footer?.querySelector(":focus-visible") != null;
      drawNow(spec.id);
      if (hadFocus) {
        cardElements.get(spec.id)?.querySelector<HTMLElement>(".input-foot button")?.focus();
      }
    };
    return h(
      "footer",
      { class: "input-foot" },
      confirming.has(spec.id)
        ? confirmClear(
            isQuestions ? "Clear these questions?" : "Clear this question's responses?",
            () => setConfirming(false),
            () => {
              state.clear(spec.id);
              setConfirming(false);
            },
            !state.canModerate,
          )
        : h(
            "button",
            {
              class: "action secondary",
              type: "button",
              disabled: count === 0 || !state.canModerate,
              onclick: () => setConfirming(true),
            },
            isQuestions ? "Clear questions" : "Clear responses",
          ),
    );
  }

  draw();
  return {
    element,
    destroy: () => {
      unsubscribe();
      clearInterval(timesInterval);
      if (dirtyTimer !== null) {
        clearTimeout(dirtyTimer);
      }
      confirming.forEach((timer) => clearTimeout(timer));
    },
  };
}

/** The audience page's address, ready to copy, and a switch to show its QR code on the slides. */
function linkCard(state: ControllerState): HTMLElement | null {
  const { audienceUrl = null, joinScreen = false } = state.remote ?? {};
  return audienceUrl === null
    ? null
    : h(
        "section",
        { class: "card link-card", key: "link" },
        h("p", { class: "eyebrow" }, "Audience link"),
        copyField(audienceUrl, "Audience link"),
        switchButton(joinScreen, () => state.command({ action: "join-screen", on: !joinScreen }), {
          className: "join-switch",
          label: "Show on slide",
          disabled: !state.isConnected,
        }),
      );
}
