import { createElement } from "../interface/dom";
import { areEqual } from "../values";
import {
  applyStyle,
  changeParagraphs,
  changeStyle,
  getLength,
  getLineRange,
  getParagraphs,
  getPart,
  getSharedStyles,
  getStyleAt,
  hasMarker,
  nestParagraph,
  Paragraph,
  replaceRange,
  toggleBullets,
  StyleChanges,
  StyledText,
  TextRange,
  TextStyle,
} from "./styledText";
import {
  createLineElements,
  createRange,
  getPositions,
  readText,
  setTextStyle,
} from "./textElements";

interface HistoryEntry {
  readonly text: StyledText;
  readonly range: TextRange;
}

/** The name of what shows which text is selected while something else has the focus. */
const HIGHLIGHT_NAME = "selected-text";
/** Letters typed within this long of each other are undone together, in milliseconds. */
const TYPING_PAUSE = 1000;

/**
 * A text field where parts of the text can have their own styles. The browser only says what
 * someone wants to change, and the change is made here, so that the result is always predictable.
 */
export class StyledTextField {
  readonly element: HTMLElement;
  text: StyledText;
  private range: TextRange;
  /** What's typed next has this style, if it was chosen without anything selected */
  private typingStyle: StyleChanges | null = null;
  private readonly past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private lastTyped = 0;

  constructor(
    text: StyledText,
    private readonly baseStyle: TextStyle,
    private readonly scale: number,
    /** Called whenever the text or what's selected changes. */
    private readonly onUpdate: () => void,
  ) {
    this.text = text;
    this.range = { start: 0, end: getLength(text) };
    this.element = createElement("div", {
      className: "text-field",
      contentEditable: "true",
      role: "textbox",
      ariaLabel: "Text",
      ariaMultiLine: "true",
      spellcheck: true,
      onfocus: () => this.showSelection(),
      onblur: () => this.showSelection(),
      onkeydown: (event) => this.onKeyDown(event),
      // Text is moved by cutting and pasting it
      ondragstart: (event) => event.preventDefault(),
    });
    this.element.addEventListener("beforeinput", (event) => this.onBeforeInput(event));
    this.element.addEventListener("compositionend", () => {
      const position = this.getSelectedRange() ?? this.range;
      this.change(readText(this.element), position);
    });
    document.addEventListener("selectionchange", this.onSelectionChange);
    setTextStyle(this.element, baseStyle, scale);
    this.element.style.verticalAlign = "";
    this.draw();
  }

  /** Stops following what's selected, once the field is gone. */
  dispose(): void {
    document.removeEventListener("selectionchange", this.onSelectionChange);
    CSS.highlights.delete(HIGHLIGHT_NAME);
  }

  focus(): void {
    this.element.focus();
    this.showSelection();
  }

  /** The styles that what's selected has, or that would be typed with, leaving out mixed ones. */
  get currentStyle(): Partial<TextStyle> {
    const { end, start } = this.range;
    if (start === end) {
      return { ...this.baseStyle, ...(this.typingStyle ?? getStyleAt(this.text, start)) };
    }
    return getSharedStyles(getPart(this.text, start, end), this.baseStyle);
  }

  /** Changes the style of what's selected, or of what's typed next if nothing is. */
  setStyle(style: Partial<TextStyle>): void {
    // Text only has styles of its own where they're different from the rest
    const changes: StyleChanges = Object.fromEntries(
      Object.entries(style).map(([key, value]) => [
        key,
        areEqual(value, this.baseStyle[key as keyof TextStyle]) ? undefined : value,
      ]),
    );
    const { end, start } = this.range;
    if (start === end) {
      this.typingStyle = changeStyle(this.typingStyle ?? getStyleAt(this.text, start), changes);
      this.onUpdate();
    } else {
      this.change(applyStyle(this.text, this.range, changes), this.range);
    }
  }

  toggleBold(): void {
    const isBold = (this.currentStyle.fontWeight ?? 0) >= 600;
    const isBaseBold = this.baseStyle.fontWeight >= 600;
    this.setStyle({
      fontWeight: isBold === isBaseBold ? (isBold ? 400 : 700) : this.baseStyle.fontWeight,
    });
  }

  toggleItalic(): void {
    this.setStyle({ fontStyle: this.currentStyle.fontStyle === "italic" ? "normal" : "italic" });
  }

  toggleLine(name: "underline" | "strikethrough"): void {
    this.setStyle({ [name]: this.currentStyle[name] !== true });
  }

  /** Turns subscript or superscript on or off, and the other one off, since they can't both be. */
  toggleScript(name: "subscript" | "superscript"): void {
    const isOn = this.currentStyle[name] === true;
    this.setStyle({ subscript: false, superscript: false, [name]: !isOn });
  }

  /** The paragraphs of the lines that are selected, or null for lines that aren't paragraphs. */
  get currentParagraphs(): (Paragraph | null)[] {
    return getParagraphs(this.text, this.range);
  }

  /** Gives the selected lines bullets, or takes them away if they all have them already. */
  toggleBullets(): void {
    this.change(toggleBullets(this.text, this.range, this.baseStyle.fontSize), this.range);
  }

  /** Moves the selected bullets in or out by a level, and takes away those that can't move out. */
  nest(levels: number): void {
    this.changeParagraphs((paragraph) =>
      paragraph === null || !hasMarker(paragraph) ? paragraph : nestParagraph(paragraph, levels),
    );
  }

  private changeParagraphs(change: (paragraph: Paragraph | null) => Paragraph | null): void {
    this.change(changeParagraphs(this.text, this.range, change), this.range);
  }

  /** Whether the selection is only a place at the start of a line that has a bullet. */
  private isAtBulletStart(range: TextRange): boolean {
    const [paragraph] = getParagraphs(this.text, range);
    const lineBefore = getPart(this.text, 0, range.start).at(-1);
    return (
      range.start === range.end && lineBefore?.runs.length === 0 && hasMarker(paragraph ?? null)
    );
  }

  private onKeyDown(event: KeyboardEvent): void {
    const isTab = event.key === "Tab";
    if (!isTab && !event.metaKey && !event.ctrlKey) {
      return;
    }
    // The selection could have changed just before, without a selectionchange event yet
    this.onSelectionChange();
    if (isTab) {
      if (this.currentParagraphs.some(hasMarker)) {
        event.preventDefault();
        this.nest(event.shiftKey ? -1 : 1);
      }
      return;
    }
    const actions: Partial<Record<string, () => void>> = {
      b: () => this.toggleBold(),
      i: () => this.toggleItalic(),
      u: () => this.toggleLine("underline"),
      z: () => this.undo(event.shiftKey),
    };
    const action = actions[event.key.toLowerCase()];
    if (action !== undefined) {
      event.preventDefault();
      action();
    }
  }

  private onBeforeInput(event: InputEvent): void {
    // Text that's still being composed, such as in Japanese, is read once it's finished
    if (event.isComposing || event.inputType === "insertCompositionText") {
      return;
    }
    event.preventDefault();
    const [target] = event.getTargetRanges();
    const range = (target && getPositions(this.element, target)) ?? this.range;
    const { inputType } = event;
    const [lineIndex] = getLineRange(this.text, range);
    const isLineEmpty = this.text[lineIndex]?.runs.length === 0;
    // What's deleted is the character before the cursor, so the cursor is where the selection is
    const selected = this.getSelectedRange() ?? this.range;
    if (inputType === "deleteContentBackward" && this.isAtBulletStart(selected)) {
      // Like in other editors, the bullet goes before the line joins the one above
      this.changeParagraphs(() => null);
    } else if (inputType.startsWith("delete")) {
      this.replace(range, "");
    } else if (inputType === "insertParagraph" && this.isAtBulletStart(range) && isLineEmpty) {
      // Pressing return on an empty bullet ends the list
      const [paragraph = null] = getParagraphs(this.text, range);
      this.changeParagraphs(() => (paragraph && nestParagraph(paragraph, -1)) ?? null);
    } else if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
      this.replace(range, "\n");
    } else if (inputType === "historyUndo" || inputType === "historyRedo") {
      this.undo(inputType === "historyRedo");
    } else if (inputType.startsWith("insert")) {
      const text = event.data ?? event.dataTransfer?.getData("text/plain") ?? "";
      this.replace(range, text, inputType === "insertText");
    }
  }

  private readonly onSelectionChange = (): void => {
    const range = document.activeElement === this.element ? this.getSelectedRange() : null;
    if (range !== null && !areEqual(range, this.range)) {
      this.range = range;
      this.typingStyle = null;
      this.onUpdate();
    }
  };

  private getSelectedRange(): TextRange | null {
    const selection = window.getSelection();
    return selection === null || selection.rangeCount === 0
      ? null
      : getPositions(this.element, selection.getRangeAt(0));
  }

  private replace(range: TextRange, inserted: string, isTyping = false): void {
    const { end, start } = range;
    if (start === end && inserted === "") {
      return;
    }
    // What replaces some text looks like how it started
    const style = this.typingStyle ?? getStyleAt(this.text, start === end ? start : start + 1);
    const text = replaceRange(this.text, range, inserted, style);
    const position = start + getLength(text) - (getLength(this.text) - (end - start));
    const isContinuing = isTyping && Date.now() - this.lastTyped < TYPING_PAUSE;
    this.change(text, { start: position, end: position }, isContinuing);
    this.lastTyped = isTyping ? Date.now() : 0;
  }

  private change(text: StyledText, range: TextRange, isContinuing = false): void {
    if (!isContinuing) {
      this.past.push({ text: this.text, range: this.range });
    }
    this.future = [];
    this.show({ text, range });
  }

  private undo(isRedo: boolean): void {
    const entry = isRedo ? this.future.pop() : this.past.pop();
    if (entry !== undefined) {
      (isRedo ? this.past : this.future).push({ text: this.text, range: this.range });
      this.lastTyped = 0;
      this.show(entry);
    }
  }

  private show({ range, text }: HistoryEntry): void {
    this.text = text;
    this.range = range;
    this.typingStyle = null;
    this.draw();
    this.showSelection();
    this.onUpdate();
  }

  private draw(): void {
    this.element.replaceChildren(...createLineElements(this.text, this.baseStyle, this.scale));
  }

  /** Selects the same text again, or only highlights it if something else has the focus. */
  private showSelection(): void {
    const range = createRange(this.element, this.range);
    if (document.activeElement === this.element) {
      CSS.highlights.delete(HIGHLIGHT_NAME);
      window
        .getSelection()
        ?.setBaseAndExtent(
          range.startContainer,
          range.startOffset,
          range.endContainer,
          range.endOffset,
        );
    } else {
      CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));
    }
  }
}
