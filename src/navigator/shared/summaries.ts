import { Child, h, icon } from "../../live/pages/shared/dom";
import { InputSpec, QuestionsSpec, TextSpec } from "../../live/protocol/inputs";
import { LiveResponse, ResponseLog, sortQuestions } from "../../live/protocol/log";
import { ReactionEvent, ReviewChange } from "../../live/protocol/messages";

/** What summaries need from the page, to moderate responses. */
export interface SummaryContext {
  review(entry: number, change: ReviewChange): void;
  /** Reactions since the remote or navigator connected. */
  reactions(input: string): {
    readonly totals: ReadonlyMap<string, number>;
    readonly recent: readonly ReactionEvent[];
  };
}

/** How many responses an input has, for its card's heading. */
export function countResponses(log: ResponseLog, spec: InputSpec): number {
  return log
    .responses(spec.id, spec.allowMultiple)
    .filter((response) => response.approved !== false).length;
}

/** How many of an input's responses wait for the presenter to approve them. */
export function countAwaiting(log: ResponseLog, spec: InputSpec): number {
  if ((spec.kind !== "text" && spec.kind !== "questions") || !spec.moderated) {
    return 0;
  }
  return log.responses(spec.id, spec.allowMultiple).filter((response) => response.approved === null)
    .length;
}

/** A live summary of an input's responses. */
export function summarize(log: ResponseLog, spec: InputSpec, context: SummaryContext): Child {
  const responses = log.responses(spec.id, spec.allowMultiple);
  switch (spec.kind) {
    case "choice": {
      const counts = new Map(spec.options.map((option) => [option, 0]));
      for (const { value } of responses) {
        for (const option of Array.isArray(value) ? value : [value]) {
          if (counts.has(option)) {
            counts.set(option, counts.get(option)! + 1);
          }
        }
      }
      return bars(
        spec.options.map((option) => ({ label: option, count: counts.get(option) ?? 0 })),
        responses.length,
      );
    }
    case "number":
    case "scale": {
      const values = numbers(responses);
      if (values.length === 0) {
        return empty();
      }
      return [
        stats([
          ["Responses", String(values.length)],
          ["Mean", format(mean(values))],
          ["Median", format(median(values))],
        ]),
        spec.kind === "scale"
          ? distribution(spec.min, spec.max, spec.step, values, spec.labels)
          : null,
      ];
    }
    case "text":
      // Newest first
      return responses.length === 0
        ? empty()
        : moderatedGroups(responses.slice().reverse(), spec, context);
    case "questions":
      return responses.length === 0
        ? empty("No questions yet.")
        : moderatedGroups(responses, spec, context);
    case "reactions": {
      const { totals, recent } = context.reactions(spec.id);
      return [
        h(
          "div",
          { class: "reaction-totals" },
          spec.emoji.map((emoji) =>
            h(
              "div",
              { class: "reaction-total" },
              h("span", { class: "reaction-emoji" }, emoji),
              h("span", { class: "reaction-count" }, String(totals.get(emoji) ?? 0)),
            ),
          ),
        ),
        recent.length === 0
          ? empty("No reactions yet.")
          : h(
              "ul",
              { class: "feed" },
              recent.map((reaction) =>
                h(
                  "li",
                  null,
                  h("span", { class: "reaction-emoji" }, reaction.emoji),
                  h("span", { class: "feed-name" }, reaction.name ?? "Someone"),
                  h("span", { class: "feed-time" }, ago(reaction.time)),
                ),
              ),
            ),
      ];
    }
  }
}

function empty(text: string = "No responses yet."): HTMLElement {
  return h("p", { class: "empty" }, text);
}

function bars(rows: readonly { label: string; count: number }[], total: number): HTMLElement {
  const most = Math.max(1, ...rows.map((row) => row.count));
  return h(
    "div",
    { class: "bars" },
    rows.map(({ label, count }) =>
      h(
        "div",
        { class: "bar-row" },
        h(
          "div",
          { class: "bar-text" },
          h("span", { class: "bar-label" }, label),
          h(
            "span",
            { class: "bar-count" },
            total === 0 ? "0" : `${count} · ${Math.round((count / total) * 100)}%`,
          ),
        ),
        h(
          "div",
          { class: "bar-track" },
          h("div", { class: "bar-fill", style: `width: ${((count / most) * 100).toFixed(1)}%` }),
        ),
      ),
    ),
  );
}

function stats(items: readonly [string, string][]): HTMLElement {
  return h(
    "dl",
    { class: "stats" },
    items.map(([label, value]) =>
      h("div", { class: "stat" }, h("dt", null, label), h("dd", null, value)),
    ),
  );
}

function distribution(
  min: number,
  max: number,
  step: number,
  values: readonly number[],
  labels: readonly [string, string] | null,
): HTMLElement {
  const steps = Math.round((max - min) / step) + 1;
  const columns = Math.min(steps, 11);
  const counts = new Array<number>(columns).fill(0);
  for (const value of values) {
    const fraction = (value - min) / (max - min);
    const index = Math.min(columns - 1, Math.max(0, Math.round(fraction * (columns - 1))));
    counts[index]!++;
  }
  const most = Math.max(1, ...counts);
  return h(
    "div",
    { class: "distribution" },
    h(
      "div",
      { class: "columns", "aria-hidden": "true" },
      counts.map((count) =>
        h(
          "div",
          { class: "column" },
          h("div", {
            class: "column-fill",
            style: `height: ${Math.max(count > 0 ? 6 : 2, (count / most) * 100).toFixed(1)}%`,
          }),
        ),
      ),
    ),
    h(
      "div",
      { class: "column-ends" },
      h("span", null, labels?.[0] ?? format(min)),
      h("span", null, labels?.[1] ?? format(max)),
    ),
  );
}

const MAX_LISTED = 50;

/**
 * Text responses or questions in groups, featured, awaiting approval, shown and hidden, with
 * buttons to moderate them. Questions are sorted by votes and can be marked answered.
 */
function moderatedGroups(
  responses: readonly LiveResponse[],
  spec: TextSpec | QuestionsSpec,
  context: SummaryContext,
): Child {
  const { moderated, maxFeatured } = spec;
  const isQuestions = spec.kind === "questions";
  const review = (response: LiveResponse, change: ReviewChange) => () =>
    context.review(response.id, change);
  const isShown = (response: LiveResponse) =>
    moderated ? response.approved === true : response.approved !== false;
  // As slides see them: the latest ones featured, up to the most the input allows
  const featured = responses
    .filter((response) => response.featuredAt !== null && isShown(response))
    .sort((a, b) => a.featuredAt! - b.featuredAt!)
    .slice(-maxFeatured);
  const isFeatured = new Set(featured.map((response) => response.id));
  const feature = (response: LiveResponse) => () => {
    context.review(response.id, { approved: true, featured: true });
    // Featuring one more than the input allows stops featuring the oldest
    for (const oldest of featured.slice(0, featured.length - maxFeatured + 1)) {
      context.review(oldest.id, { featured: false });
    }
  };
  const rest = responses.filter((response) => !isFeatured.has(response.id));
  const awaiting = moderated ? rest.filter((response) => response.approved === null) : [];
  const shown = rest.filter(isShown);
  const hidden = rest.filter((response) => response.approved === false);
  const votes = (response: LiveResponse) => (isQuestions ? response.votes : undefined);
  return [
    group("Featured", featured, (response) =>
      item(
        response,
        [
          star(true, review(response, { featured: false })),
          action("Hide", "hide", review(response, { approved: false, featured: false })),
        ],
        votes(response),
      ),
    ),
    group("Awaiting approval", awaiting, (response) =>
      item(response, [
        star(false, feature(response)),
        action("Approve", "approve", review(response, { approved: true })),
        action("Hide", "hide", review(response, { approved: false })),
      ]),
    ),
    group(moderated ? "Approved" : null, isQuestions ? sortQuestions(shown) : shown, (response) =>
      item(
        response,
        [
          star(false, feature(response)),
          !isQuestions
            ? null
            : response.answered
              ? action("Not answered", "secondary", review(response, { answered: false }))
              : action("Mark answered", "approve", review(response, { answered: true })),
          action("Hide", "hide", review(response, { approved: false })),
        ],
        votes(response),
      ),
    ),
    group("Hidden", hidden, (response) =>
      item(response, [action("Show", "approve", review(response, { approved: true }))]),
    ),
  ];
}

function group(
  heading: string | null,
  responses: readonly LiveResponse[],
  draw: (response: LiveResponse) => HTMLElement,
): Child {
  if (responses.length === 0) {
    return null;
  }
  const extra = responses.length - MAX_LISTED;
  return h(
    "div",
    { class: "group", "data-group": heading?.toLowerCase().split(" ")[0] ?? null },
    heading === null ? null : h("p", { class: "group-head" }, `${heading} · ${responses.length}`),
    h("ul", { class: "responses" }, responses.slice(0, MAX_LISTED).map(draw)),
    extra > 0 ? h("p", { class: "more" }, `And ${extra} more`) : null,
  );
}

function item(response: LiveResponse, actions: readonly Child[], votes?: number): HTMLElement {
  return h(
    "li",
    { class: "response", "data-answered": response.answered ? "" : null },
    votes === undefined
      ? null
      : h("span", { class: "votes", "aria-label": `${votes} votes` }, String(votes)),
    h(
      "div",
      { class: "response-main" },
      h("p", { class: "response-text" }, String(response.value)),
      h(
        "p",
        { class: "response-meta" },
        response.name ?? "Anonymous",
        " · ",
        ago(response.time),
        response.answered ? " · Answered" : null,
      ),
      h("div", { class: "actions" }, actions),
    ),
  );
}

/** A star that features a response, or that's filled and stops featuring it. */
function star(isFeatured: boolean, onclick: () => void): HTMLElement {
  const label = isFeatured ? "Unfeature" : "Feature";
  return h(
    "button",
    {
      class: "action star",
      type: "button",
      title: label,
      "aria-label": label,
      "aria-pressed": String(isFeatured),
      onclick,
    },
    icon("star", isFeatured ? "icon filled" : "icon"),
  );
}

function action(
  label: string,
  tone: "approve" | "hide" | "secondary",
  onclick: () => void,
): HTMLElement {
  return h("button", { class: `action ${tone}`, type: "button", onclick }, label);
}

function numbers(responses: readonly LiveResponse[]): number[] {
  return responses
    .map((response) => response.value)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: readonly number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function format(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function ago(time: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 10) {
    return "just now";
  }
  if (seconds < 60) {
    return `${seconds}s ago`;
  }
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m ago` : `${Math.round(minutes / 60)}h ago`;
}
