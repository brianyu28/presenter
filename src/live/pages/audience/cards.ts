import { InputKind, InputSpec, MAX_TEXT_LENGTH, normalizeResponse } from "../../protocol/inputs";
import { BoardItem } from "../../protocol/log";
import { Child, h, icon, plural, replace } from "../shared/dom";

/** What a card needs from the page. */
export interface CardContext {
  /** Sends an answer, returning whether it was sent. */
  respond(input: InputSpec, value: unknown): boolean;
  vote(input: InputSpec, entry: number, up: boolean): boolean;
  /** This viewer's answers to an input so far, oldest first. */
  answers(id: string): readonly unknown[];
  /** Whether an answer to an input was sent and not yet confirmed. */
  isPending(id: string): boolean;
}

/** One open input, as a card on the audience page. */
export interface Card {
  readonly element: HTMLElement;
  readonly spec: InputSpec;
  /** Redraws after this viewer's answers change, like when they're restored. */
  update(): void;
  /** Shows that an answer was accepted. */
  received(): void;
  /** Shows that an answer was refused, or couldn't be sent. */
  error(message: string): void;
  /** Shows a new public list of questions. */
  board?(items: readonly BoardItem[]): void;
}

/** An input of one kind. */
type Of<K extends InputKind> = Extract<InputSpec, { kind: K }>;

const NOT_SENT = "You're not connected right now. Try again in a moment.";

/** Like "Answer sent" or "3 answers sent". */
function sent(count: number): string {
  return `${count === 1 ? "Answer" : `${count} answers`} sent.`;
}

export function createCard(context: CardContext, spec: InputSpec): Card | null {
  switch (spec.kind) {
    case "choice":
      return spec.multiple
        ? formCard(context, spec, multipleChoiceForm(spec))
        : choiceCard(context, spec);
    case "number":
      return formCard(context, spec, numberForm(spec));
    case "scale":
      return formCard(context, spec, scaleForm(spec));
    case "text":
      return formCard(context, spec, textForm(spec));
    case "questions":
      return questionsCard(context, spec);
    case "reactions":
      return null;
  }
}

/** The parts every card has: a heading, a body and a line for notes and errors. */
function shell(spec: InputSpec, eyebrow: string, fallbackPrompt: string) {
  const body = h("div", { class: "card-body" });
  const note = h("p", { class: "card-note", "aria-live": "polite" });
  const titleId = `prompt-${spec.id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
  const element = h(
    "section",
    { class: "card input-card", "aria-labelledby": titleId },
    h(
      "header",
      { class: "card-head" },
      h("p", { class: "eyebrow" }, eyebrow),
      h("h2", { class: "prompt", id: titleId }, spec.prompt ?? fallbackPrompt),
    ),
    body,
    note,
  );
  const setNote = (text: string | null, tone: "error" | "success" | "info" = "info") => {
    note.dataset.tone = tone;
    replace(note, text === null ? null : [tone === "success" ? icon("check") : null, text]);
    note.hidden = text === null;
  };
  setNote(null);
  return { element, body, setNote };
}

// Single choice: tapping an option answers straight away

function choiceCard(context: CardContext, spec: Of<"choice">): Card {
  const { element, body, setNote } = shell(spec, "Choose one", "Choose an answer");
  let chosen: string | null = null;
  const buttons = spec.options.map((option) =>
    h(
      "button",
      {
        class: "option",
        type: "button",
        onclick: () => {
          if (!spec.allowMultiple && option === latest() && !context.isPending(spec.id)) {
            return;
          }
          if (context.respond(spec, option)) {
            chosen = option;
            setNote("Sending…");
            draw();
          } else {
            setNote(NOT_SENT, "error");
          }
        },
      },
      h("span", { class: "option-mark" }, icon("check")),
      h("span", { class: "option-label" }, option),
    ),
  );
  body.appendChild(h("div", { class: "options", role: "group" }, buttons));

  const latest = () => {
    const answers = context.answers(spec.id);
    const value = answers[answers.length - 1];
    return typeof value === "string" ? value : null;
  };
  const draw = () => {
    const selected = context.isPending(spec.id) ? chosen : latest();
    spec.options.forEach((option, index) => {
      buttons[index]!.setAttribute("aria-pressed", String(option === selected));
    });
  };
  const refresh = () => {
    draw();
    if (latest() === null) {
      setNote(null);
    } else if (spec.allowMultiple) {
      setNote(`${sent(context.answers(spec.id).length)} Tap to send another.`, "success");
    } else {
      setNote("Submitted. Tap another to change it.", "success");
    }
  };
  refresh();

  return {
    element,
    spec,
    update: refresh,
    received: refresh,
    error(message) {
      draw();
      setNote(message, "error");
    },
  };
}

// Inputs with a form and a Submit button, which show the answer once it's in

interface Form {
  readonly eyebrow: string;
  readonly fallbackPrompt: string;
  readonly submitLabel: string;
  /** Builds the form's fields, starting from an earlier answer if there is one. */
  build(previous: unknown): HTMLElement;
  /**
   * Returns the answer, or what's wrong with it: a message, or `null` when nothing is filled in
   * yet, which needs none.
   */
  read(): { value: unknown } | { error: string | null };
  /** Shows an answer once it's sent. */
  show(value: unknown): Child;
  /** Whether to list earlier answers under the form, when more than one is allowed. */
  readonly listAnswers?: boolean;
}

function formCard(context: CardContext, spec: InputSpec, form: Form): Card {
  const { element, body, setNote } = shell(spec, form.eyebrow, form.fallbackPrompt);
  let editing = false;
  let fields: HTMLElement | null = null;
  const submit = h("button", { class: "button wide", type: "submit" }, form.submitLabel);
  const history = h("div", { class: "history" });

  const latest = () => {
    const answers = context.answers(spec.id);
    return answers.length > 0 ? { value: answers[answers.length - 1] } : null;
  };

  /** The answer to send, or what's wrong with it. */
  const check = (): { value: unknown } | { error: string | null } => {
    const result = form.read();
    if ("error" in result) {
      return result;
    }
    const value = normalizeResponse(spec, result.value);
    return value === null ? { error: "That answer can't be sent." } : { value };
  };

  /** Whether the note says what's wrong with the answer, so it goes once that's fixed. */
  let isCheckNote = false;

  /**
   * Turns on Submit only for an answer that can be sent. Says what's wrong with others once the
   * viewer leaves the field, rather than while they're still typing.
   */
  const validate = (event?: Event) => {
    const result = check();
    submit.disabled = context.isPending(spec.id) || "error" in result;
    if ("error" in result && result.error !== null && event?.type === "change") {
      setNote(result.error, "error");
      isCheckNote = true;
    } else if (isCheckNote && !("error" in result && result.error !== null)) {
      setNote(null);
      isCheckNote = false;
    }
  };

  const onSubmit = (event: Event) => {
    event.preventDefault();
    if (context.isPending(spec.id)) {
      return;
    }
    const result = check();
    if ("error" in result) {
      return;
    }
    if (!context.respond(spec, result.value)) {
      setNote(NOT_SENT, "error");
      return;
    }
    setNote("Sending…");
    draw();
  };

  const showForm = (previous: unknown) => {
    fields = form.build(previous);
    replace(
      body,
      h(
        "form",
        {
          class: "form",
          onsubmit: onSubmit,
          oninput: validate,
          onchange: validate,
          novalidate: true,
        },
        fields,
        submit,
      ),
      spec.allowMultiple && form.listAnswers ? history : null,
    );
    isCheckNote = false;
    validate();
  };

  const showAnswer = (value: unknown) => {
    fields = null;
    replace(
      body,
      h(
        "div",
        { class: "answer" },
        h("p", { class: "answer-label" }, "Your answer"),
        h("div", { class: "answer-value" }, form.show(value)),
        h(
          "button",
          {
            class: "button ghost small answer-change",
            type: "button",
            onclick: () => {
              editing = true;
              setNote(null);
              showForm(value);
              body.querySelector<HTMLElement>("input, textarea, button")?.focus();
            },
          },
          icon("edit"),
          "Change",
        ),
      ),
    );
  };

  const drawHistory = () => {
    const answers = context.answers(spec.id);
    replace(
      history,
      answers.length === 0
        ? null
        : [
            h("p", { class: "answer-label" }, "Your answers"),
            h(
              "ul",
              { class: "history-list" },
              answers
                .slice(-20)
                .reverse()
                .map((value) => h("li", null, form.show(value))),
            ),
          ],
    );
  };

  /** Shows the form or the answer, keeping a form that's already showing, with what's typed. */
  const draw = () => {
    const answer = latest();
    const pending = context.isPending(spec.id);
    submit.textContent = pending ? "Sending…" : form.submitLabel;
    if (spec.allowMultiple) {
      if (fields === null) {
        showForm(undefined);
      }
      drawHistory();
    } else if (answer !== null && !editing && !pending) {
      showAnswer(answer.value);
    } else if (fields === null) {
      showForm(answer?.value);
    }
    submit.disabled = pending || (fields !== null && "error" in check());
  };

  const answeredNote = () => {
    const count = context.answers(spec.id).length;
    if (spec.allowMultiple && count > 0) {
      setNote(`${sent(count)} You can send another.`, "success");
    } else {
      setNote(null);
    }
  };

  draw();
  answeredNote();

  return {
    element,
    spec,
    update() {
      if (latest() === null) {
        // Cleared by the presenter, so start over
        editing = false;
        setNote(null);
      }
      draw();
    },
    received() {
      editing = false;
      if (spec.allowMultiple) {
        // Start again, for the next answer
        showForm(undefined);
      }
      draw();
      if (spec.allowMultiple) {
        answeredNote();
      } else {
        setNote("Submitted", "success");
      }
    },
    error(message) {
      draw();
      setNote(message, "error");
    },
  };
}

function multipleChoiceForm(spec: Of<"choice">): Form {
  let boxes: HTMLInputElement[] = [];
  return {
    eyebrow: "Choose any",
    fallbackPrompt: "Choose your answers",
    submitLabel: "Submit",
    build(previous) {
      const chosen = new Set(Array.isArray(previous) ? previous : []);
      boxes = spec.options.map((option) => {
        const box = h("input", {
          type: "checkbox",
          class: "visually-hidden",
          value: option,
          checked: chosen.has(option),
        });
        // Labels show whether they're checked, for browsers without :has()
        const mark = () => box.parentElement?.toggleAttribute("data-checked", box.checked);
        box.addEventListener("change", mark);
        queueMicrotask(mark);
        return box;
      });
      return h(
        "div",
        { class: "options", role: "group" },
        spec.options.map((option, index) =>
          h(
            "label",
            { class: "option check" },
            boxes[index],
            h("span", { class: "option-mark" }, icon("check")),
            h("span", { class: "option-label" }, option),
          ),
        ),
      );
    },
    read() {
      const value = boxes.filter((box) => box.checked).map((box) => box.value);
      return value.length === 0 ? { error: null } : { value };
    },
    show: (value) => (Array.isArray(value) ? value.join(", ") : ""),
  };
}

function numberForm(spec: Of<"number">): Form {
  let field: HTMLInputElement | null = null;
  const range =
    spec.min !== null && spec.max !== null
      ? `Between ${format(spec.min)} and ${format(spec.max)}`
      : spec.min !== null
        ? `At least ${format(spec.min)}`
        : spec.max !== null
          ? `At most ${format(spec.max)}`
          : null;
  return {
    eyebrow: range === null ? "Number" : `Number · ${range}`,
    fallbackPrompt: "Enter a number",
    submitLabel: "Submit",
    listAnswers: true,
    build(previous) {
      field = h("input", {
        class: "field number-field",
        type: "text",
        inputmode: "decimal",
        autocomplete: "off",
        enterkeyhint: "send",
        placeholder: spec.placeholder ?? (range === null ? "Your answer" : range),
        value: typeof previous === "number" ? String(previous) : "",
        "aria-label": spec.prompt ?? "Your answer",
      });
      return field;
    },
    read() {
      const text = field?.value.trim() ?? "";
      if (text === "") {
        return { error: null };
      }
      const value = parseNumber(text);
      if (value === null) {
        return { error: "Enter a number." };
      }
      if ((spec.min !== null && value < spec.min) || (spec.max !== null && value > spec.max)) {
        return { error: `Enter a number ${range!.toLowerCase()}.` };
      }
      return { value };
    },
    show: (value) => (typeof value === "number" ? format(value) : ""),
  };
}

function scaleForm(spec: Of<"scale">): Form {
  let slider: HTMLInputElement | null = null;
  return {
    eyebrow: `Scale · ${format(spec.min)} to ${format(spec.max)}`,
    fallbackPrompt: "Pick a value",
    submitLabel: "Submit",
    build(previous) {
      const middle = spec.min + Math.round((spec.max - spec.min) / 2 / spec.step) * spec.step;
      const start = typeof previous === "number" ? previous : middle;
      const output = h("output", { class: "scale-value" }, format(start));
      const input = h("input", {
        class: "slider",
        type: "range",
        min: String(spec.min),
        max: String(spec.max),
        step: String(spec.step),
        "aria-label": spec.prompt ?? "Value",
      });
      input.value = String(start);
      const paint = () => {
        output.textContent = format(Number(input.value));
        const fraction = (Number(input.value) - spec.min) / (spec.max - spec.min);
        input.style.setProperty("--fill", `${(fraction * 100).toFixed(1)}%`);
      };
      input.addEventListener("input", paint);
      paint();
      slider = input;
      const [low, high] = spec.labels ?? [format(spec.min), format(spec.max)];
      return h(
        "div",
        { class: "scale" },
        output,
        input,
        h(
          "div",
          { class: "scale-ends", "aria-hidden": "true" },
          h("span", null, low),
          h("span", null, high),
        ),
      );
    },
    read: () => ({ value: Number(slider?.value ?? NaN) }),
    show: (value) => (typeof value === "number" ? format(value) : ""),
  };
}

function textForm(spec: Of<"text">): Form {
  const maxLength = Math.min(spec.maxLength, MAX_TEXT_LENGTH);
  let field: HTMLInputElement | HTMLTextAreaElement | null = null;
  return {
    eyebrow: "Short answer",
    fallbackPrompt: "Share your answer",
    submitLabel: "Send",
    listAnswers: true,
    build(previous) {
      const { element, input } = textField({
        maxLength,
        placeholder: spec.placeholder ?? "Type your answer",
        value: typeof previous === "string" ? previous : "",
        label: spec.prompt ?? "Your answer",
      });
      field = input;
      return h(
        "div",
        { class: "text-input" },
        element,
        spec.moderated
          ? h("p", { class: "hint" }, "The presenter reviews answers before showing them.")
          : null,
      );
    },
    read() {
      const text = (field?.value ?? "").trim();
      return text.length === 0 ? { error: null } : { value: text };
    },
    show: (value) => (typeof value === "string" ? value : ""),
  };
}

/** A text field with a character counter, a single line for short answers. */
function textField(options: {
  maxLength: number;
  placeholder: string;
  value: string;
  label: string;
}): { element: HTMLElement; input: HTMLInputElement | HTMLTextAreaElement } {
  const props = {
    class: "field",
    maxlength: String(options.maxLength),
    placeholder: options.placeholder,
    "aria-label": options.label,
    autocomplete: "off",
    enterkeyhint: "send",
  };
  const input =
    options.maxLength <= 80
      ? h("input", { ...props, type: "text" })
      : h("textarea", { ...props, rows: 3 });
  input.value = options.value;
  const counter = h("span", { class: "counter", "aria-hidden": "true" });
  const count = () => {
    const length = input.value.length;
    counter.textContent = `${length} / ${options.maxLength}`;
    counter.classList.toggle("near", length > options.maxLength * 0.9);
  };
  input.addEventListener("input", count);
  if (input instanceof HTMLTextAreaElement) {
    // Enter sends, as on the single-line field; Shift+Enter adds a line
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        input.form?.requestSubmit();
      }
    });
  }
  count();
  return { element: h("div", { class: "text-field" }, input, counter), input };
}

// Questions: an Ask box, with a public list to upvote or the viewer's own questions

function questionsCard(context: CardContext, spec: Of<"questions">): Card {
  const { element, body, setNote } = shell(
    spec,
    spec.public ? "Q&A" : "Q&A · Only the presenter sees questions",
    "Ask a question",
  );
  const maxLength = Math.min(spec.maxLength, MAX_TEXT_LENGTH);
  const { element: fieldElement, input } = textField({
    maxLength,
    placeholder: "Ask a question",
    value: "",
    label: spec.prompt ?? "Your question",
  });
  const submit = h("button", { class: "button wide", type: "submit" }, "Ask");
  input.addEventListener("input", () => {
    submit.disabled = context.isPending(spec.id) || input.value.trim() === "";
  });
  const list = h("ul", { class: "questions" });
  const listHead = h("p", { class: "answer-label" });
  let items: readonly BoardItem[] | null = null;
  /** Votes this viewer just cast, shown until the next list arrives. */
  const votes = new Map<number, boolean>();

  const form = h(
    "form",
    {
      class: "form",
      novalidate: true,
      onsubmit: (event: Event) => {
        event.preventDefault();
        if (context.isPending(spec.id)) {
          return;
        }
        const value = normalizeResponse(spec, input.value);
        if (value === null) {
          setNote("Type a question first.", "error");
          return;
        }
        if (!context.respond(spec, value)) {
          setNote(NOT_SENT, "error");
          return;
        }
        setNote("Sending…");
        draw();
      },
    },
    fieldElement,
    spec.moderated
      ? h("p", { class: "hint" }, "Questions appear once the presenter approves them.")
      : null,
    submit,
  );
  body.append(form, listHead, list);

  const question = (item: BoardItem) => {
    const count = [icon("up"), h("span", null, String(item.votes))];
    return h(
      "li",
      {
        class: "question",
        "data-answered": item.answered ? "" : null,
        "data-pending": item.pending ? "" : null,
      },
      item.mine
        ? h("span", { class: "vote", "data-own": "", "aria-label": `${item.votes} votes` }, count)
        : h(
            "button",
            {
              class: "vote",
              type: "button",
              "aria-pressed": String(item.voted),
              "aria-label": `${item.voted ? "Remove your vote" : "Upvote"}, ${item.votes} votes`,
              disabled: item.answered,
              onclick: () => {
                const up = !item.voted;
                if (context.vote(spec, item.id, up)) {
                  votes.set(item.id, up);
                  drawBoard();
                } else {
                  setNote(NOT_SENT, "error");
                }
              },
            },
            count,
          ),
      h(
        "div",
        { class: "question-main" },
        h("p", { class: "question-text" }, item.text),
        item.answered || item.mine || item.pending
          ? h(
              "p",
              { class: "tags" },
              item.answered && h("span", { class: "tag success" }, "Answered"),
              item.pending && h("span", { class: "tag warning" }, "Waiting for approval"),
              item.mine && h("span", { class: "tag" }, "Your question"),
            )
          : null,
      ),
    );
  };

  const drawBoard = () => {
    const shown = (items ?? []).map((item) => {
      const voted = votes.get(item.id);
      return voted === undefined || voted === item.voted
        ? item
        : { ...item, voted, votes: item.votes + (voted ? 1 : -1) };
    });
    listHead.textContent = plural(shown.length, "question", "questions");
    listHead.hidden = shown.length === 0;
    replace(
      list,
      shown.length === 0
        ? h("li", { class: "empty" }, "No questions yet. Ask the first one.")
        : shown.map(question),
    );
  };

  const drawMine = () => {
    const mine = context
      .answers(spec.id)
      .filter((value): value is string => typeof value === "string");
    listHead.textContent = "Your questions";
    listHead.hidden = mine.length === 0;
    replace(
      list,
      mine
        .slice()
        .reverse()
        .map((text) =>
          h(
            "li",
            { class: "question" },
            h("div", { class: "question-main" }, h("p", { class: "question-text" }, text)),
          ),
        ),
    );
  };

  const draw = () => {
    const pending = context.isPending(spec.id);
    submit.disabled = pending || input.value.trim() === "";
    submit.textContent = pending ? "Sending…" : "Ask";
    if (spec.public) {
      drawBoard();
    } else {
      drawMine();
    }
  };
  draw();

  return {
    element,
    spec,
    update: draw,
    received() {
      input.value = "";
      input.dispatchEvent(new Event("input"));
      draw();
      setNote(
        spec.moderated
          ? "Question sent. It appears once the presenter approves it."
          : "Question sent.",
        "success",
      );
    },
    error(message) {
      votes.clear();
      draw();
      setNote(message, "error");
    },
    board(next) {
      items = next;
      votes.clear();
      draw();
    },
  };
}

/** The decimal separator where the viewer is, like "." or ",". */
const DECIMAL = (1.5).toLocaleString().replace(/\d/g, "").charAt(0) || ".";

/** Reads a typed number, with the viewer's decimal separator and any grouping separators. */
function parseNumber(typed: string): number | null {
  let text = typed
    .trim()
    .replace(/[\s\u00a0\u202f']/g, "")
    .replace(/\u2212/g, "-");
  if (DECIMAL === ",") {
    text = text.replace(/\./g, "").replace(",", ".");
  } else {
    text = text.replace(/,/g, "");
  }
  const value = text === "" ? NaN : Number(text);
  return Number.isFinite(value) ? value : null;
}

function format(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}
