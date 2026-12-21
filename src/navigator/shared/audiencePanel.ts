import { h, plural, replace } from "../../live/pages/shared/dom";
import { RemoteInput } from "../../live/protocol/channels";
import { InputSpec } from "../../live/protocol/inputs";
import { ControllerState } from "./ControllerState";
import { countAwaiting, countResponses, summarize, SummaryContext } from "./summaries";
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
  const confirming = new Map<string, ReturnType<typeof setTimeout>>();
  const cardElements = new Map<string, HTMLElement>();
  let layout = "";

  const context: SummaryContext = {
    review: (entry, change) => state.review(entry, change),
    reactions: (input) => state.reactions.get(input) ?? { totals: new Map(), recent: [] },
  };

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

  const unsubscribe = state.subscribe((change) => {
    if (change === "remote") {
      toggles.clear();
      markDirty(null);
    } else if (typeof change === "object") {
      markDirty(change.input);
    }
  });

  function draw(): void {
    const inputs = state.remote?.inputs ?? [];
    options.onAwaiting?.(
      inputs.reduce((sum, input) => sum + countAwaiting(state.log, input.spec), 0),
    );

    const nextLayout = JSON.stringify([
      state.remote?.audienceUrl,
      inputs.map((input) => input.spec.id),
    ]);
    // Redraws only the cards that changed, unless the cards themselves did
    const changed = nextLayout === layout ? dirty : null;
    layout = nextLayout;
    dirty = new Set();
    if (changed !== null) {
      for (const input of inputs) {
        if (changed.has(input.spec.id)) {
          cardElements.get(input.spec.id)?.replaceWith(inputCard(input));
        }
      }
      return;
    }
    cardElements.clear();
    replace(
      element,
      inputs.length === 0
        ? h(
            "div",
            { class: "empty-panel" },
            h("p", null, "Nothing for the audience on this slide."),
            h(
              "p",
              { class: "muted" },
              "Inputs on the current slide, and ones open for the whole talk, appear here.",
            ),
          )
        : inputs.map((input) => inputCard(input)),
      linkCard(state.remote?.audienceUrl ?? null),
    );
  }

  function inputCard(input: RemoteInput): HTMLElement {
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
    const card = h(
      "section",
      { class: "card input-card", "data-open": String(open) },
      h(
        "header",
        { class: "input-head" },
        h(
          "div",
          { class: "input-heading" },
          h(
            "p",
            { class: "eyebrow" },
            `${kind} · ${input.scope === "talk" ? "Whole talk" : "This slide"}`,
          ),
          h("h2", { class: "input-prompt" }, prompt),
          count === null ? null : h("p", { class: "muted small" }, plural(count, noun, `${noun}s`)),
        ),
        switchButton(
          open,
          () => {
            if (state.command({ action: "input", id: spec.id, open: !open })) {
              toggles.set(spec.id, !open);
              markDirty(spec.id);
            }
          },
          { label: open ? "Open" : "Closed", ariaLabel: `${open ? "Open" : "Closed"}: ${prompt}` },
        ),
      ),
      h("div", { class: "summary" }, summarize(state.log, spec, context)),
      spec.kind === "reactions" ? null : clearFooter(spec, count ?? 0),
    );
    cardElements.set(spec.id, card);
    return card;
  }

  function clearFooter(spec: InputSpec, count: number): HTMLElement {
    const stopConfirming = () => {
      clearTimeout(confirming.get(spec.id));
      confirming.delete(spec.id);
      markDirty(spec.id);
    };
    return h(
      "footer",
      { class: "input-foot" },
      confirming.has(spec.id)
        ? confirmClear(stopConfirming, () => {
            stopConfirming();
            state.clear(spec.id);
          })
        : h(
            "button",
            {
              class: "action secondary",
              type: "button",
              disabled: count === 0,
              onclick: () => {
                confirming.set(
                  spec.id,
                  setTimeout(() => {
                    confirming.delete(spec.id);
                    markDirty(spec.id);
                  }, 6000),
                );
                markDirty(spec.id);
              },
            },
            "Clear responses",
          ),
    );
  }

  draw();
  return {
    element,
    destroy: () => {
      unsubscribe();
      if (dirtyTimer !== null) {
        clearTimeout(dirtyTimer);
      }
      confirming.forEach((timer) => clearTimeout(timer));
    },
  };
}

/** The audience page's address, ready to copy. */
function linkCard(url: string | null): HTMLElement | null {
  return url === null
    ? null
    : h(
        "section",
        { class: "card link-card" },
        h("p", { class: "eyebrow" }, "Audience link"),
        copyField(url, "Audience link"),
      );
}
