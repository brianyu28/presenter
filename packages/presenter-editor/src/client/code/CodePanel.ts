import { CodeFile, CodeSaveResult, Range } from "../../shared/protocol";
import { createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import { ScrollPlace, Vim, VimModeName } from "./vim";

interface CodePanelProps {
  readonly onRead: (file: string) => Promise<CodeFile>;
  readonly onSave: (file: string, before: string, code: string) => Promise<CodeSaveResult | null>;
  readonly onOpenInEditor: (file: string, line: number) => void;
}

/** What to show, and the part of it to point out */
interface CodePlace extends Range {
  readonly file: string;
}

/** How long to wait after typing stops before saving, in milliseconds */
const SAVE_DELAY = 700;
const INDENT = "  ";
/** How many characters to keep in sight to the side of the cursor */
const SCROLL_MARGIN = 4;

const KEYWORDS = new Set(
  (
    "as async await break case catch class const continue default do else export extends " +
    "false finally for from function if import in instanceof let new null of return static " +
    "switch this throw true try type typeof undefined var void while yield interface enum"
  ).split(" "),
);
/** Matches the parts of code that are colored, in the order that they're tried */
const TOKEN =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\[\s\S]|[^\\`])*`|"(?:\\.|[^\\"\n])*"|'(?:\\.|[^\\'\n])*')|(\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?\b)|([A-Za-z_$][\w$]*)/g;

/** Shows a file's code next to the slide, and saves it as it's typed so the slide follows. */
export class CodePanel {
  private codeFile: CodeFile | null = null;
  /** What's saved in the file, as far as this knows */
  private savedCode = "";
  private saveTimer = 0;
  private characterWidth: { font: string; width: number } | null = null;
  private isSaving = false;
  private place: CodePlace | null = null;

  private readonly path = createElement("span", { className: "code-path" });
  private readonly status = createElement("span", { className: "code-status", role: "status" });
  private readonly highlight = createElement("pre", {
    className: "code-highlight",
    ariaHidden: "true",
  });
  private readonly gutter = createElement("div", { className: "code-gutter", ariaHidden: "true" });
  private readonly marker = createElement("div", { className: "code-marker", hidden: true });
  private readonly input = createElement("textarea", {
    className: "code-input",
    spellcheck: false,
    ariaLabel: "Code",
    wrap: "off",
    oninput: () => this.onInput(),
    // Clicking anything else, which could change the file too, saves typing first
    onblur: () => void this.flush(),
    onscroll: () => this.syncScroll(),
    onkeydown: (event) => this.onKeyDown(event),
    onfocus: () => this.vim?.start(),
    onpointerup: () => this.vim?.onPointerUp(),
  });
  private readonly vimMode = createElement("span", { className: "vim-mode", hidden: true });
  /** Vim's keys, if they're turned on in the settings */
  private vim: Vim | null = null;
  private readonly empty = createElement("div", { className: "empty-state" }, [
    createIcon("code"),
    createElement("p", {}, ["Select something to see its code."]),
    createElement("small", {}, ["Changes are saved as you type, and the slide follows them."]),
  ]);
  private readonly body = createElement("div", { className: "code-body", hidden: true }, [
    this.gutter,
    createElement("div", { className: "code-scroller" }, [this.marker, this.highlight, this.input]),
  ]);
  readonly element = createElement("section", { className: "code-panel", hidden: true }, [
    createElement("div", { className: "code-header" }, [
      createIcon("code"),
      this.path,
      this.vimMode,
      createElement(
        "button",
        {
          className: "icon-button",
          title: "Open in your code editor",
          ariaLabel: "Open in your code editor",
          onclick: () => {
            if (this.codeFile !== null) {
              this.props.onOpenInEditor(this.codeFile.file, this.getLine());
            }
          },
        },
        [createIcon("openExternal")],
      ),
    ]),
    this.empty,
    this.body,
    this.status,
  ]);

  constructor(private readonly props: CodePanelProps) {}

  /** Turns Vim's keys on or off. */
  setVimKeys(isOn: boolean): void {
    if (isOn === (this.vim !== null)) {
      return;
    }
    this.vim = isOn
      ? new Vim(this.input, {
          onModeChange: (mode, pending) => this.showVimMode(mode, pending),
          onMove: () => this.revealSelection(),
          onScrollTo: (position, place) => this.scrollLineTo(position, place),
          getVisibleLines: () => this.getVisibleLines(),
        })
      : null;
    this.vimMode.hidden = !isOn;
    if (isOn && document.activeElement === this.input) {
      this.vim!.start();
    } else if (isOn) {
      this.showVimMode("normal", "");
    }
  }

  private showVimMode(mode: VimModeName, pending: string): void {
    const names: Record<VimModeName, string> = {
      normal: "Normal",
      insert: "Insert",
      visual: "Visual",
      visualLine: "Visual line",
    };
    this.vimMode.textContent = pending === "" ? names[mode] : `${names[mode]}  ${pending}`;
    this.vimMode.dataset["mode"] = mode;
  }

  /** Scrolls so that the cursor can be seen, since setting the selection doesn't. */
  private revealSelection(): void {
    const { input } = this;
    const line = getLineAt(input.value, input.selectionEnd);
    const lineHeight = this.getLineHeight();
    const top = (line - 1) * lineHeight + this.getPadding();
    if (top < input.scrollTop) {
      input.scrollTop = top - this.getPadding();
    } else if (top + lineHeight > input.scrollTop + input.clientHeight) {
      input.scrollTop = top + lineHeight - input.clientHeight + this.getPadding();
    }

    // Lines don't wrap, so a long one can have the cursor out of sight to either side
    const head =
      input.selectionDirection === "backward" ? input.selectionStart : input.selectionEnd;
    const lineStart = input.value.lastIndexOf("\n", head - 1) + 1;
    const columns = input.value.slice(lineStart, head).replace(/\t/g, "  ").length;
    const style = getComputedStyle(input);
    const characterWidth = this.getCharacterWidth(style.font);
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const right = paddingLeft + columns * characterWidth;
    // Some of what's around the cursor is shown too
    const margin = SCROLL_MARGIN * characterWidth;
    if (right - characterWidth - margin < input.scrollLeft + paddingLeft) {
      input.scrollLeft = Math.max(0, right - characterWidth - margin - paddingLeft);
    } else if (right + margin > input.scrollLeft + input.clientWidth) {
      input.scrollLeft = right + margin - input.clientWidth;
    }
    this.syncScroll();
  }

  /** Scrolls so that a position's line is at the middle, top, or bottom, like Vim's zz, zt, and zb. */
  private scrollLineTo(position: number, place: ScrollPlace): void {
    const { input } = this;
    const lineHeight = this.getLineHeight();
    const padding = this.getPadding();
    const top = (getLineAt(input.value, position) - 1) * lineHeight + padding;
    const scrollTops: Record<ScrollPlace, number> = {
      center: top + lineHeight / 2 - input.clientHeight / 2,
      top: top - padding,
      bottom: top + lineHeight + padding - input.clientHeight,
    };
    input.scrollTop = Math.max(0, scrollTops[place]);
    this.syncScroll();
  }

  /** Returns the first and last lines that can be seen whole, counting from 1. */
  private getVisibleLines(): { first: number; last: number } {
    const { clientHeight, scrollTop, value } = this.input;
    const lineHeight = this.getLineHeight();
    const padding = this.getPadding();
    const lineCount = value.split("\n").length;
    const first = Math.min(
      Math.max(Math.ceil((scrollTop - padding) / lineHeight) + 1, 1),
      lineCount,
    );
    const last = Math.floor((scrollTop + clientHeight - padding) / lineHeight);
    return { first, last: Math.min(Math.max(last, first), lineCount) };
  }

  /** Measures the code's font, which has the same width for every character. */
  private getCharacterWidth(font: string): number {
    if (this.characterWidth?.font !== font) {
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = font;
      this.characterWidth = { font, width: context.measureText("0").width || 8 };
    }
    return this.characterWidth.width;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Whether there's typing that hasn't been saved yet */
  get isDirty(): boolean {
    return this.codeFile !== null && this.input.value !== withoutReturns(this.savedCode);
  }

  setOpen(isOpen: boolean): void {
    this.element.hidden = !isOpen;
    if (isOpen && this.place !== null) {
      void this.show(this.place, true);
    }
  }

  /**
   * Shows the code for something, unless it's being typed in. Showing the same file again reads
   * it again, in case something else changed it.
   */
  async show(place: CodePlace | null, shouldScroll: boolean): Promise<void> {
    this.place = place;
    if (!this.isOpen || this.isDirty || this.isSaving) {
      return;
    }
    if (place === null) {
      this.codeFile = null;
      this.empty.hidden = false;
      this.body.hidden = true;
      this.path.textContent = "";
      this.setStatus("");
      return;
    }
    let codeFile: CodeFile;
    try {
      codeFile = await this.props.onRead(place.file);
    } catch (error) {
      this.setStatus(error instanceof Error ? error.message : String(error), true);
      return;
    }
    // Something else may have been chosen, or typed, while this was being read
    if (this.place !== place || this.isDirty) {
      return;
    }
    const isSameCode =
      withoutReturns(codeFile.code) === this.input.value && codeFile.file === this.codeFile?.file;
    this.codeFile = codeFile;
    this.savedCode = codeFile.code;
    this.empty.hidden = true;
    this.body.hidden = false;
    this.path.textContent = codeFile.displayPath;
    this.path.title = codeFile.file;
    this.input.readOnly = !codeFile.isEditable;
    this.setStatus(codeFile.isEditable ? "" : "This is in a library, so it can only be read here.");
    if (!isSameCode) {
      this.input.value = codeFile.code;
      this.vim?.reset();
      this.render();
    }
    this.showMarker(place);
    if (shouldScroll && document.activeElement !== this.input) {
      this.scrollTo(place);
    }
  }

  private onInput(): void {
    this.render();
    this.marker.hidden = true;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), SAVE_DELAY);
    this.setStatus("Editing…");
  }

  private async save(): Promise<void> {
    const { codeFile } = this;
    if (codeFile === null) {
      return;
    }
    if (!this.isDirty) {
      // Typing may have gone back to what's saved
      this.setStatus("");
      return;
    }
    if (this.isSaving) {
      // Saves again once the last one finishes
      this.saveTimer = window.setTimeout(() => void this.save(), SAVE_DELAY);
      return;
    }
    // A file with Windows line endings keeps them
    const { value } = this.input;
    const code = this.savedCode.includes("\r\n") ? value.replaceAll("\n", "\r\n") : value;
    this.isSaving = true;
    this.setStatus("Saving…");
    let result: CodeSaveResult | null = null;
    try {
      result = await this.props.onSave(codeFile.file, this.savedCode, code);
    } finally {
      this.isSaving = false;
    }
    if (result === null) {
      // The file may have changed some other way, which typing can't be saved over
      this.setStatus(
        "This couldn’t be saved.",
        true,
        createElement("button", { onclick: () => void this.discard() }, ["Show the file instead"]),
      );
    } else if (result.error !== null) {
      const where = result.line === null ? "" : `Line ${result.line}: `;
      this.setStatus(`Not saved yet. ${where}${result.error}`, true);
    } else {
      this.savedCode = code;
      this.setStatus(this.isDirty ? "Editing…" : "");
    }
  }

  /** Throws away typing that can't be saved, and shows the file as it is. */
  private async discard(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    this.input.value = this.savedCode;
    this.vim?.reset();
    this.setStatus("");
    if (this.place !== null) {
      await this.show(this.place, false);
    }
  }

  /** Saves anything that's been typed straight away. */
  flush(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    return this.save();
  }

  private onKeyDown(event: KeyboardEvent): void {
    const { input } = this;
    if (this.vim?.onKeyDown(event)) {
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "s") {
      event.preventDefault();
      void this.flush();
    } else if (event.key === "Tab" && !input.readOnly) {
      event.preventDefault();
      // Inserting text this way keeps it in the text box's own undo history
      if (event.shiftKey) {
        const lineStart = input.value.lastIndexOf("\n", input.selectionStart - 1) + 1;
        if (input.value.startsWith(INDENT, lineStart)) {
          const { selectionEnd, selectionStart } = input;
          input.setSelectionRange(lineStart, lineStart + INDENT.length);
          document.execCommand("delete");
          // The cursor could have been in the indent that was removed
          input.setSelectionRange(
            Math.max(lineStart, selectionStart - INDENT.length),
            Math.max(lineStart, selectionEnd - INDENT.length),
          );
        }
      } else {
        document.execCommand("insertText", false, INDENT);
      }
    } else if (event.key === "Enter" && !input.readOnly && !event.isComposing) {
      // Starts the new line where the last one did
      event.preventDefault();
      const lineStart = input.value.lastIndexOf("\n", input.selectionStart - 1) + 1;
      // Only the indent before the cursor, since what's after it moves to the new line
      const indent = /^[ \t]*/.exec(input.value.slice(lineStart, input.selectionStart))![0];
      const before = input.value[input.selectionStart - 1] ?? "";
      document.execCommand(
        "insertText",
        false,
        `\n${indent}${"([{".includes(before) && before !== "" ? INDENT : ""}`,
      );
    } else if (event.key === "Escape") {
      input.blur();
    }
  }

  private render(): void {
    const code = this.input.value;
    this.highlight.replaceChildren(...highlight(code), "\n");
    const lineCount = code.split("\n").length;
    if (this.gutter.childElementCount !== lineCount) {
      this.gutter.replaceChildren(
        ...Array.from({ length: lineCount }, (_, index) =>
          createElement("span", {}, [String(index + 1)]),
        ),
      );
    }
    this.syncScroll();
  }

  private syncScroll(): void {
    const { scrollLeft, scrollTop } = this.input;
    this.highlight.style.translate = `${-scrollLeft}px ${-scrollTop}px`;
    this.marker.style.translate = `0 ${-scrollTop}px`;
    this.gutter.scrollTop = scrollTop;
  }

  /** Shades the lines of the code for what's selected. */
  private showMarker({ end, start }: Range): void {
    const code = this.savedCode;
    const firstLine = getLineAt(code, start);
    const lastLine = getLineAt(code, Math.max(start, end - 1));
    const lineHeight = this.getLineHeight();
    this.marker.hidden = false;
    this.marker.style.top = `${(firstLine - 1) * lineHeight + this.getPadding()}px`;
    this.marker.style.height = `${(lastLine - firstLine + 1) * lineHeight}px`;
    this.syncScroll();
  }

  private scrollTo({ start }: Range): void {
    const line = getLineAt(this.savedCode, start);
    const top = (line - 1) * this.getLineHeight();
    this.input.scrollTop = Math.max(0, top - this.input.clientHeight / 3);
    this.input.scrollLeft = 0;
    this.syncScroll();
  }

  private getLine(): number {
    return getLineAt(this.input.value, this.input.selectionStart);
  }

  private getLineHeight(): number {
    return parseFloat(getComputedStyle(this.input).lineHeight) || 18;
  }

  private getPadding(): number {
    return parseFloat(getComputedStyle(this.input).paddingTop) || 0;
  }

  private setStatus(text: string, isError = false, action?: HTMLElement): void {
    this.status.replaceChildren(text, ...(action ? [action] : []));
    this.status.classList.toggle("error", isError);
  }
}

/** Returns code how a text box has it, where every line break is `\n`. */
function withoutReturns(code: string): string {
  return code.replace(/\r\n?/g, "\n");
}

function getLineAt(code: string, offset: number): number {
  let line = 1;
  for (let index = code.indexOf("\n"); index !== -1 && index < offset;) {
    line++;
    index = code.indexOf("\n", index + 1);
  }
  return line;
}

/** Splits code into text and colored spans. */
function highlight(code: string): (string | HTMLElement)[] {
  const parts: (string | HTMLElement)[] = [];
  let last = 0;
  for (const match of code.matchAll(TOKEN)) {
    const [text, comment, string, number, word] = match;
    const className = comment
      ? "comment"
      : string
        ? "string"
        : number
          ? "number"
          : word && KEYWORDS.has(word)
            ? "keyword"
            : word && /^[A-Z]/.test(word)
              ? "type"
              : null;
    if (className === null) {
      continue;
    }
    parts.push(code.slice(last, match.index), createElement("span", { className }, [text]));
    last = match.index + text.length;
  }
  parts.push(code.slice(last));
  return parts;
}
