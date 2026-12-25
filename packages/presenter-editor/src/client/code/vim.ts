/**
 * Vim's keys for a text box: normal, insert, and visual modes, with the usual motions, operators,
 * counts, text objects, and `.` to repeat. Changes go through the text box's own editing, so its
 * undo history and input events work as usual, and yanking and pasting use the system clipboard.
 */

export type VimModeName = "normal" | "insert" | "visual" | "visualLine";

interface VimProps {
  /** Called when the mode or the keys typed so far change */
  readonly onModeChange: (mode: VimModeName, pending: string) => void;
  /** Called after the cursor moves, to scroll to it */
  readonly onMove: () => void;
  /** Called to scroll so that the line with a position is at the middle, top, or bottom */
  readonly onScrollTo: (position: number, place: ScrollPlace) => void;
  /** Returns the first and last lines that can be seen whole, counting from 1 */
  readonly getVisibleLines: () => { first: number; last: number };
}

export type ScrollPlace = "center" | "top" | "bottom";

interface TextState {
  readonly text: string;
  readonly head: number;
}

interface Register {
  readonly text: string;
  readonly isLinewise: boolean;
}

/** Where a motion goes, and how much of the text it covers for an operator. */
interface Target {
  readonly position: number;
  readonly kind: "exclusive" | "inclusive" | "linewise";
}

type Parse = "pending" | "done";

const INDENT = "  ";
/** The second key of zz, zt, and zb, and where each puts the cursor's line */
const SCROLL_PLACES: Record<string, ScrollPlace> = { z: "center", t: "top", b: "bottom" };
const OPERATORS = ["d", "c", "y", "<", ">"];
/** Operators that do nothing, though the motion after them is still part of them */
const UNSUPPORTED_OPERATORS = ["=", "gc", "gq", "gu", "gw", "gU", "g~", "g?"];

export class Vim {
  private mode: VimModeName = "normal";
  /** Where the cursor is, which is the end of the selection that moves in visual mode */
  private head = 0;
  /** Where a visual selection started */
  private anchor = 0;
  private keys: string[] = [];
  private register: Register = { text: "", isLinewise: false };
  /** The column that j and k try to stay in, across shorter lines */
  private column: number | null = null;
  private lastFind: { key: string; char: string } | null = null;
  private lastChange: { keys: string[]; inserted: string | null } | null = null;
  /**
   * The text before each change, for u and Ctrl-R. Vim undoes a whole change at once, including
   * what's typed in insert mode, which the text box's own undo doesn't.
   */
  private undoStates: TextState[] = [];
  private redoStates: TextState[] = [];
  /** The text when the command being typed started, which is saved if it changes anything */
  private before: TextState = { text: "", head: 0 };
  private commandCount = 0;
  private savedCommand = -1;
  /** The change being typed in insert mode, to repeat it */
  private change: { keys: string[]; start: number } | null = null;
  private isReplaying = false;
  /** The selection that this set, to tell when a click has moved it */
  private shown: [number, number] = [-1, -1];
  /** Where to scroll a line to, like the cursor's for zz, once the cursor has been shown */
  private scrollRequest: { position: number; place: ScrollPlace } | null = null;

  constructor(
    private readonly input: HTMLTextAreaElement,
    private readonly props: VimProps,
  ) {}

  /** Starts in normal mode, like Vim does when it opens a file. */
  start(): void {
    this.head = this.input.selectionStart;
    this.setMode("normal");
  }

  /** Goes along with a click or a drag, which selects text like visual mode does. */
  onPointerUp(): void {
    if (this.mode !== "insert") {
      this.follow();
      this.show();
    }
  }

  /** Handles a key, and returns whether it did, in which case nothing else should. */
  onKeyDown(event: KeyboardEvent): boolean {
    if (event.isComposing) {
      return false;
    }
    const isEscape = event.key === "Escape" || (event.ctrlKey && event.key === "[");
    if (this.mode === "insert") {
      if (!isEscape) {
        return false;
      }
      event.preventDefault();
      this.leaveInsert();
      return true;
    }
    // Shortcuts like ⌘S, ⌘C, and ⌘Z still work
    if (event.metaKey) {
      return false;
    }
    const key = getKeyName(event);
    if (key === null) {
      return false;
    }
    event.preventDefault();
    if (isEscape) {
      this.keys = [];
      this.setMode("normal");
      return true;
    }
    this.follow();
    if (this.keys.length === 0) {
      this.before = { text: this.input.value, head: this.head };
      this.commandCount++;
    }
    this.keys.push(key);
    const keys = [...this.keys];
    if (this.run(keys) === "done") {
      this.keys = [];
    }
    this.show();
    if (this.scrollRequest !== null) {
      this.props.onScrollTo(this.scrollRequest.position, this.scrollRequest.place);
      this.scrollRequest = null;
    }
    this.props.onModeChange(this.mode, this.keys.join(""));
    return true;
  }

  // Modes

  private setMode(mode: VimModeName): void {
    this.mode = mode;
    if (mode === "normal") {
      this.head = this.clamp(this.head);
    }
    this.show();
    this.props.onModeChange(mode, "");
  }

  private enterInsert(position: number, keys: string[] | null): void {
    // What's typed next is part of this change
    this.saveUndoState();
    this.head = position;
    this.change = keys === null ? null : { keys, start: position };
    this.setMode("insert");
  }

  private leaveInsert(): void {
    const position = this.input.selectionStart;
    if (this.change !== null && !this.isReplaying) {
      const { keys, start } = this.change;
      this.lastChange = {
        keys,
        inserted: position >= start ? this.input.value.slice(start, position) : null,
      };
    }
    this.change = null;
    // The column that j and k keep is from before what was typed
    this.column = null;
    // Like Vim, the cursor goes back onto the last character that was typed
    const lineStart = getLineStart(this.input.value, position);
    this.head = position > lineStart ? position - 1 : position;
    this.setMode("normal");
  }

  /** Picks up where a click put the cursor or what it selected. */
  private follow(): void {
    const { selectionEnd, selectionStart } = this.input;
    if (selectionStart === this.shown[0] && selectionEnd === this.shown[1]) {
      return;
    }
    if (selectionEnd - selectionStart > 1) {
      this.anchor = selectionStart;
      this.head = selectionEnd - 1;
      this.mode = "visual";
    } else {
      this.head = selectionStart;
      if (this.mode !== "insert") {
        this.mode = "normal";
      }
    }
    this.column = null;
  }

  /** Shows the cursor as a selected character, or what visual mode has selected. */
  private show(): void {
    const text = this.input.value;
    let [start, end] = [this.head, this.head];
    if (this.mode === "normal") {
      this.head = this.clamp(this.head);
      start = this.head;
      // On an empty line, the line break is selected, so that the cursor is still a block
      end = start < text.length ? start + 1 : start;
    } else if (this.mode === "visual") {
      start = Math.min(this.anchor, this.head);
      end = Math.min(Math.max(this.anchor, this.head) + 1, text.length);
    } else if (this.mode === "visualLine") {
      start = getLineStart(text, Math.min(this.anchor, this.head));
      end = getLineEnd(text, Math.max(this.anchor, this.head));
    }
    this.input.setSelectionRange(start, end);
    this.shown = [this.input.selectionStart, this.input.selectionEnd];
    this.props.onMove();
  }

  /** Keeps the cursor on a character, rather than after the end of its line. */
  private clamp(position: number): number {
    const text = this.input.value;
    // A line break at the end finishes the last line, rather than starting one
    if (position >= text.length && text.endsWith("\n")) {
      position = text.length - 1;
    }
    const lineStart = getLineStart(text, Math.min(position, text.length));
    const lineEnd = getLineEnd(text, lineStart);
    return Math.max(lineStart, Math.min(position, lineEnd - 1));
  }

  // Commands

  /** Runs the keys typed so far, or waits for more if they aren't a whole command yet. */
  private run(keys: string[]): Parse {
    let index = 0;
    const readCount = (): number | null => {
      let digits = "";
      while (index < keys.length && /^[0-9]$/.test(keys[index]!)) {
        if (digits === "" && keys[index] === "0") {
          break;
        }
        digits += keys[index++];
      }
      return digits === "" ? null : Number(digits);
    };
    const count = readCount();
    if (index >= keys.length) {
      return "pending";
    }
    const key = keys[index++]!;
    const rest = keys.slice(index);
    if (key === "z") {
      return this.scroll(rest, count);
    }
    if (key === "<C-f>" || key === "<C-b>") {
      this.scrollPages(key === "<C-f>" ? 1 : -1, count ?? 1);
      return "done";
    }
    const isVisual = this.mode === "visual" || this.mode === "visualLine";
    return isVisual ? this.runVisual(key, rest, count) : this.runNormal(key, rest, count, keys);
  }

  private runNormal(key: string, rest: string[], count: number | null, keys: string[]): Parse {
    const times = count ?? 1;
    const text = this.input.value;
    const position = this.head;
    const lineStart = getLineStart(text, position);
    const lineEnd = getLineEnd(text, position);
    const remember = () => {
      if (!this.isReplaying) {
        this.lastChange = { keys, inserted: null };
      }
    };

    const operator = key === "g" ? key + (rest[0] ?? "") : key;
    if ([...OPERATORS, ...UNSUPPORTED_OPERATORS].includes(operator)) {
      return this.runOperator(operator, rest.slice(operator.length - 1), count, keys);
    }
    switch (key) {
      case "i":
        this.enterInsert(position, keys);
        return "done";
      case "a":
        this.enterInsert(Math.min(position + 1, lineEnd), keys);
        return "done";
      case "I":
        this.enterInsert(getFirstNonBlank(text, lineStart), keys);
        return "done";
      case "A":
        this.enterInsert(lineEnd, keys);
        return "done";
      case "o":
      case "O": {
        const indent = getIndent(text, lineStart);
        if (key === "o") {
          this.replace(lineEnd, lineEnd, `\n${indent}`);
          this.enterInsert(lineEnd + 1 + indent.length, keys);
        } else {
          this.replace(lineStart, lineStart, `${indent}\n`);
          this.enterInsert(lineStart + indent.length, keys);
        }
        return "done";
      }
      case "v":
      case "V":
        this.anchor = position;
        this.setMode(key === "v" ? "visual" : "visualLine");
        return "done";
      case "x":
      case "X":
      case "D":
      case "C":
      case "s":
      case "S": {
        const expansions: Record<string, string[]> = {
          x: ["d", "l"],
          X: ["d", "h"],
          D: ["d", "$"],
          C: ["c", "$"],
          s: ["c", "l"],
          S: ["c", "c"],
        };
        const [operator, motion] = expansions[key]!;
        return this.runOperator(operator!, [motion!], count, keys);
      }
      case "p":
      case "P":
        remember();
        void this.paste(key === "p", times);
        return "done";
      case "J": {
        remember();
        for (let line = 0; line < Math.max(times - 1, 1); line++) {
          const end = getLineEnd(this.input.value, this.head);
          const value = this.input.value;
          if (end >= value.length) {
            break;
          }
          const nextStart = getFirstNonBlank(value, end + 1);
          const isClosing = value[nextStart] === ")" || value[nextStart] === "\n";
          this.replace(end, nextStart, isClosing ? "" : " ");
          this.head = end;
        }
        return "done";
      }
      case "r": {
        if (rest.length === 0) {
          return "pending";
        }
        const char = rest[0]!;
        if (char.length === 1 && position + times <= lineEnd) {
          remember();
          this.replace(position, position + times, char.repeat(times));
          this.head = position + times - 1;
        }
        return "done";
      }
      case "~": {
        remember();
        const end = Math.min(position + times, lineEnd);
        this.replace(position, end, toggleCase(text.slice(position, end)));
        this.head = end;
        return "done";
      }
      case "u":
      case "<C-r>": {
        const [from, to] =
          key === "u" ? [this.undoStates, this.redoStates] : [this.redoStates, this.undoStates];
        for (let step = 0; step < times && from.length > 0; step++) {
          const state = from.pop()!;
          to.push({ text: this.input.value, head: this.head });
          this.restore(state);
        }
        return "done";
      }
      case ".":
        this.repeat();
        return "done";
    }

    const target = this.findTarget(key, rest, count, false);
    if (target === "pending") {
      return "pending";
    }
    if (target !== null) {
      this.moveTo(key, target);
    }
    return "done";
  }

  /** Scrolls the cursor's line, or the line that a count goes to, to the middle, top, or bottom. */
  private scroll(rest: string[], count: number | null): Parse {
    if (rest.length === 0) {
      return "pending";
    }
    const place = SCROLL_PLACES[rest[0]!];
    if (place === undefined) {
      return "done";
    }
    if (count !== null) {
      // The cursor goes to that line, staying in the same column
      const text = this.input.value;
      const column = this.head - getLineStart(text, this.head);
      const lineStart = getLineOffset(text, Math.min(count, getLineCount(text)));
      const position = Math.min(lineStart + column, getLineEnd(text, lineStart));
      this.head = this.mode === "normal" ? this.clamp(position) : position;
    }
    this.scrollRequest = { position: this.head, place };
    return "done";
  }

  /**
   * Scrolls forward or back by pages, for Ctrl-F and Ctrl-B. Like Vim, a page keeps two lines of the
   * one before in sight, and the cursor moves only if it would be out of sight, keeping its column.
   */
  private scrollPages(direction: 1 | -1, pages: number): void {
    const text = this.input.value;
    const lineCount = getLineCount(text);
    const { first, last } = this.props.getVisibleLines();
    const page = Math.max(last - first - 1, 1);
    const top = Math.min(Math.max(first + direction * page * pages, 1), lineCount);
    const bottom = Math.min(top + last - first, lineCount);
    const line = getLineNumber(text, this.head);
    if (line < top || line > bottom) {
      const lineStart = getLineStart(text, this.head);
      this.column ??= this.head - lineStart;
      const targetStart = getLineOffset(text, line < top ? top : bottom);
      const targetEnd = getLineEnd(text, targetStart);
      this.head = Math.min(targetStart + this.column, Math.max(targetStart, targetEnd - 1));
    }
    this.scrollRequest = { position: getLineOffset(text, top), place: "top" };
  }

  private runOperator(
    operator: string,
    rest: string[],
    count: number | null,
    keys: string[],
  ): Parse {
    // An operator twice, like dd, is for whole lines
    const motionCount = readLeadingCount(rest);
    const motionKeys = rest.slice(motionCount.length);
    if (motionKeys.length === 0) {
      return "pending";
    }
    // Without a count, a motion like G means something else than with a count of 1
    const total =
      count === null && motionCount.count === null ? null : (count ?? 1) * (motionCount.count ?? 1);
    const steps = total ?? 1;
    const text = this.input.value;
    const position = this.head;
    let range: { start: number; end: number; isLinewise: boolean } | null;
    if (motionKeys[0] === operator.at(-1)) {
      const lastLine = moveLines(text, position, steps - 1);
      range = { start: getLineStart(text, position), end: lastLine, isLinewise: true };
    } else if (motionKeys[0] === "i" || motionKeys[0] === "a") {
      if (motionKeys.length < 2) {
        return "pending";
      }
      const object = findTextObject(text, position, motionKeys[0], motionKeys[1]!);
      range = object && { ...object, isLinewise: false };
    } else {
      // cw changes to the end of the word, like ce, rather than taking the space after it too. On
      // the word's last character that's only the character itself, where ce would go on to the
      // next word, so the end is looked for from the character before.
      const isWordChange =
        operator === "c" && /^[wW]$/.test(motionKeys[0]!) && !/\s/.test(text[position] ?? " ");
      const motion = isWordChange ? (motionKeys[0] === "w" ? "e" : "E") : motionKeys[0]!;
      const target = this.findTarget(
        motion,
        motionKeys.slice(1),
        total,
        true,
        isWordChange ? position - 1 : position,
      );
      if (target === "pending") {
        return "pending";
      }
      if (target === null) {
        return "done";
      }
      let end = target.position;
      // dw on a line's last word stops at the end of the line
      if (/^[wW]$/.test(motion) && end > getLineEnd(text, position) && steps === 1) {
        end = getLineEnd(text, position);
      }
      const start = Math.min(position, end);
      const last = Math.max(position, end);
      // An inclusive motion takes the character it ends on, but never a line break
      const isInclusive = target.kind === "inclusive" && last < text.length && text[last] !== "\n";
      range =
        target.kind === "linewise"
          ? { start: getLineStart(text, start), end: Math.max(position, end), isLinewise: true }
          : { start, end: last + (isInclusive ? 1 : 0), isLinewise: false };
    }
    if (range === null || !OPERATORS.includes(operator)) {
      return "done";
    }
    if (operator !== "y" && !this.isReplaying) {
      this.lastChange = { keys, inserted: null };
    }
    // Taking nothing, like x on an empty line, leaves the clipboard as it is
    if (!range.isLinewise && range.start === range.end && "dcy".includes(operator)) {
      if (operator === "c") {
        this.enterInsert(range.start, keys);
      }
      return "done";
    }
    this.apply(operator, range, keys);
    return "done";
  }

  private runVisual(key: string, rest: string[], count: number | null): Parse {
    const text = this.input.value;
    const isLinewise = this.mode === "visualLine";
    const from = Math.min(this.anchor, this.head);
    const to = Math.max(this.anchor, this.head);
    const range = isLinewise
      ? { start: getLineStart(text, from), end: to, isLinewise: true }
      : { start: from, end: Math.min(to + 1, text.length), isLinewise: false };
    const finish = (position: number) => {
      this.head = position;
      this.setMode("normal");
    };
    switch (key) {
      case "v":
      case "V": {
        const mode = key === "v" ? "visual" : "visualLine";
        if (this.mode === mode) {
          finish(this.head);
        } else {
          this.setMode(mode);
        }
        return "done";
      }
      case "o":
        [this.anchor, this.head] = [this.head, this.anchor];
        return "done";
      case "d":
      case "x":
      case "c":
      case "s":
      case "y":
      case ">":
      case "<": {
        const operator = key === "x" ? "d" : key === "s" ? "c" : key;
        this.mode = "normal";
        this.apply(operator, range, null);
        return "done";
      }
      case "D":
      case "X":
      case "Y": {
        this.mode = "normal";
        this.apply(
          key === "Y" ? "y" : "d",
          { start: getLineStart(text, from), end: to, isLinewise: true },
          null,
        );
        return "done";
      }
      case "~":
      case "u":
      case "U": {
        const [start, end] = isLinewise
          ? [range.start, getLineEnd(text, to)]
          : [range.start, range.end];
        const part = text.slice(start, end);
        const changed =
          key === "~" ? toggleCase(part) : key === "u" ? part.toLowerCase() : part.toUpperCase();
        this.replace(start, end, changed);
        finish(start);
        return "done";
      }
      case "p":
      case "P": {
        const [start, end] = isLinewise
          ? [range.start, Math.min(getLineEnd(text, to) + 1, text.length)]
          : [range.start, range.end];
        void this.readClipboard().then((register) => {
          const pasted =
            isLinewise && !register.text.endsWith("\n") ? `${register.text}\n` : register.text;
          this.replace(start, end, pasted);
          this.head = start;
          this.setMode("normal");
        });
        return "done";
      }
      case "i":
      case "a": {
        if (rest.length === 0) {
          return "pending";
        }
        const object = findTextObject(text, this.head, key, rest[0]!);
        if (object !== null && object.end > object.start) {
          this.anchor = object.start;
          this.head = object.end - 1;
          this.mode = "visual";
        }
        return "done";
      }
    }
    const target = this.findTarget(key, rest, count, false);
    if (target === "pending") {
      return "pending";
    }
    if (target !== null) {
      this.moveTo(key, target);
    }
    return "done";
  }

  /** Deletes, changes, yanks, or indents a range. */
  private apply(
    operator: string,
    { end, isLinewise, start }: { start: number; end: number; isLinewise: boolean },
    keys: string[] | null,
  ): void {
    const text = this.input.value;
    if (isLinewise) {
      // The range runs from the start of its first line to anywhere on its last
      const lastLineEnd = getLineEnd(text, end);
      const lines = text.slice(start, lastLineEnd);
      if (operator === "y") {
        this.yank(`${lines}\n`, true);
        this.head = Math.min(this.head, start);
        this.setMode("normal");
      } else if (operator === "d") {
        this.yank(`${lines}\n`, true);
        // The last line takes the line break before it, since there isn't one after it
        const [from, to] =
          lastLineEnd < text.length
            ? [start, lastLineEnd + 1]
            : [Math.max(start - 1, 0), lastLineEnd];
        this.replace(from, to, "");
        const value = this.input.value;
        this.head = getFirstNonBlank(value, getLineStart(value, Math.min(from, value.length)));
        this.setMode("normal");
      } else if (operator === "c") {
        this.yank(`${lines}\n`, true);
        const indent = getIndent(text, start);
        this.replace(start, lastLineEnd, indent);
        this.enterInsert(start + indent.length, keys);
      } else {
        const changed = lines
          .split("\n")
          .map((line) =>
            line === ""
              ? line
              : operator === ">"
                ? INDENT + line
                : line.replace(new RegExp(`^ {1,${INDENT.length}}|^\\t`), ""),
          )
          .join("\n");
        this.replace(start, lastLineEnd, changed);
        this.head = getFirstNonBlank(this.input.value, start);
        this.setMode("normal");
      }
      return;
    }
    const part = text.slice(start, end);
    if (operator === "y") {
      this.yank(part, false);
      this.head = start;
      this.setMode("normal");
    } else if (operator === "d" || operator === "c") {
      this.yank(part, false);
      this.replace(start, end, "");
      if (operator === "c") {
        this.enterInsert(start, keys);
      } else {
        this.head = start;
        this.setMode("normal");
      }
    } else {
      // Indenting part of a line indents the lines it's on
      this.apply(operator, { start: getLineStart(text, start), end, isLinewise: true }, keys);
    }
  }

  /** Moves the cursor, or the moving end of the selection in visual mode. */
  private moveTo(key: string, { position }: Target): void {
    if (!"jk".includes(key) && !["<Down>", "<Up>"].includes(key)) {
      this.column = null;
    }
    this.head = this.mode === "normal" ? this.clamp(position) : position;
  }

  /** Repeats the last change, including what was typed after it. */
  private repeat(): void {
    const change = this.lastChange;
    if (change === null) {
      return;
    }
    this.isReplaying = true;
    try {
      this.run(change.keys);
      if (this.mode === "insert") {
        if (change.inserted) {
          this.replace(this.input.selectionStart, this.input.selectionStart, change.inserted);
        }
        this.leaveInsert();
      }
    } finally {
      this.isReplaying = false;
    }
  }

  // Motions

  /** Finds where a motion goes, or returns "pending" if it needs another key, like f does. */
  private findTarget(
    key: string,
    rest: string[],
    count: number | null,
    isForOperator: boolean,
    position = this.head,
  ): Target | "pending" | null {
    const times = count ?? 1;
    const text = this.input.value;
    const lineStart = getLineStart(text, position);
    const lineEnd = getLineEnd(text, position);
    const repeatMotion = (move: (from: number) => number) => {
      let next = position;
      for (let step = 0; step < times; step++) {
        next = move(next);
      }
      return next;
    };
    switch (key) {
      case "h":
      case "<Left>":
      case "<BS>":
        return { position: Math.max(lineStart, position - times), kind: "exclusive" };
      case "l":
      case "<Right>":
      case " ": {
        // An operator can reach the end of the line, as in x on the last character
        const last = isForOperator ? lineEnd : Math.max(lineStart, lineEnd - 1);
        return { position: Math.min(last, position + times), kind: "exclusive" };
      }
      case "j":
      case "k":
      case "<Down>":
      case "<Up>": {
        const direction = key === "j" || key === "<Down>" ? 1 : -1;
        this.column ??= position - lineStart;
        const target = moveLines(text, position, direction * times);
        const targetStart = getLineStart(text, target);
        const targetEnd = getLineEnd(text, target);
        return {
          position: Math.min(targetStart + this.column, Math.max(targetStart, targetEnd - 1)),
          kind: "linewise",
        };
      }
      case "w":
      case "W":
        return {
          position: repeatMotion((from) => findNextWord(text, from, key === "W")),
          kind: "exclusive",
        };
      case "b":
      case "B":
        return {
          position: repeatMotion((from) => findPreviousWord(text, from, key === "B")),
          kind: "exclusive",
        };
      case "e":
      case "E":
        return {
          position: repeatMotion((from) => findWordEnd(text, from, key === "E")),
          kind: "inclusive",
        };
      case "0":
      case "<Home>":
        return { position: lineStart, kind: "exclusive" };
      case "^":
        return { position: getFirstNonBlank(text, lineStart), kind: "exclusive" };
      case "$":
      case "<End>": {
        const lastLine = moveLines(text, position, times - 1);
        const lastStart = getLineStart(text, lastLine);
        return { position: Math.max(getLineEnd(text, lastLine) - 1, lastStart), kind: "inclusive" };
      }
      case "+":
      case "<CR>":
      case "-": {
        const target = moveLines(text, position, (key === "-" ? -1 : 1) * times);
        return { position: getFirstNonBlank(text, getLineStart(text, target)), kind: "linewise" };
      }
      case "G": {
        const lineCount = getLineCount(text);
        const line = count === null ? lineCount : Math.min(count, lineCount);
        return { position: getFirstNonBlank(text, getLineOffset(text, line)), kind: "linewise" };
      }
      case "g":
        if (rest.length === 0) {
          return "pending";
        }
        if (rest[0] === "g") {
          const line = count ?? 1;
          return { position: getFirstNonBlank(text, getLineOffset(text, line)), kind: "linewise" };
        }
        return null;
      case "}":
        return {
          position: repeatMotion((from) => findParagraph(text, from, 1)),
          kind: "exclusive",
        };
      case "{":
        return {
          position: repeatMotion((from) => findParagraph(text, from, -1)),
          kind: "exclusive",
        };
      case "%": {
        const match = findMatchingBracket(text, position);
        return match === null ? null : { position: match, kind: "inclusive" };
      }
      case "f":
      case "F":
      case "t":
      case "T": {
        if (rest.length === 0) {
          return "pending";
        }
        this.lastFind = { key, char: rest[0]! };
        return this.find(key, rest[0]!, times);
      }
      case ";":
      case ",": {
        if (this.lastFind === null) {
          return null;
        }
        const { char, key: findKey } = this.lastFind;
        const reversed: Record<string, string> = { f: "F", F: "f", t: "T", T: "t" };
        return this.find(key === ";" ? findKey : reversed[findKey]!, char, times);
      }
      // Other commands do nothing, though the keys after them are still part of them
      case "/":
      case "?":
      case ":":
        return rest.at(-1) === "<CR>" ? null : "pending";
      case "R":
        // Everything until Escape
        return "pending";
      default:
        return /^["'`@[\]mqrZ]$/.test(key) && rest.length === 0 ? "pending" : null;
    }
  }

  /** Finds a character on the cursor's line, for f, F, t, and T. */
  private find(key: string, char: string, times: number): Target | null {
    const text = this.input.value;
    const position = this.head;
    const lineStart = getLineStart(text, position);
    const lineEnd = getLineEnd(text, position);
    const isForward = key === "f" || key === "t";
    const isBefore = key === "t" || key === "T";
    let found = position;
    for (let step = 0; step < times; step++) {
      const from = isForward ? found + 1 : found - 1;
      const next = isForward ? text.indexOf(char, from) : text.lastIndexOf(char, from);
      if (next === -1 || next >= lineEnd || next < lineStart) {
        return null;
      }
      found = next;
    }
    const target = isBefore ? found + (isForward ? -1 : 1) : found;
    return { position: target, kind: isForward ? "inclusive" : "exclusive" };
  }

  // Text

  /** Forgets what can be undone, since the text has been replaced some other way. */
  reset(): void {
    this.undoStates = [];
    this.redoStates = [];
  }

  /** Saves the text from before the current command, the first time that it changes it. */
  private saveUndoState(): void {
    if (this.savedCommand !== this.commandCount) {
      this.savedCommand = this.commandCount;
      this.undoStates.push(this.before);
      this.redoStates = [];
    }
  }

  /** Puts back text from before or after a change, changing only the part that's different. */
  private restore({ head, text }: TextState): void {
    const current = this.input.value;
    let start = 0;
    while (start < current.length && start < text.length && current[start] === text[start]) {
      start++;
    }
    let end = 0;
    while (
      end < current.length - start &&
      end < text.length - start &&
      current[current.length - 1 - end] === text[text.length - 1 - end]
    ) {
      end++;
    }
    this.edit(start, current.length - end, text.slice(start, text.length - end));
    this.head = head;
    this.setMode("normal");
  }

  /** Replaces text the way typing would, so that the slide follows it. */
  private replace(start: number, end: number, text: string): void {
    this.saveUndoState();
    this.edit(start, end, text);
  }

  private edit(start: number, end: number, text: string): void {
    // Lines change, so j and k start again from where the cursor is
    this.column = null;
    this.input.setSelectionRange(start, end);
    if (text === "") {
      if (end > start) {
        document.execCommand("delete");
      }
    } else {
      document.execCommand("insertText", false, text);
    }
  }

  private yank(text: string, isLinewise: boolean): void {
    this.register = { text, isLinewise };
    void navigator.clipboard?.writeText(text).catch(() => {});
  }

  /** Reads what to paste, which is what was last copied anywhere, if the browser allows it. */
  private async readClipboard(): Promise<Register> {
    try {
      const text = await navigator.clipboard.readText();
      if (text === this.register.text || text === "") {
        return this.register;
      }
      return { text, isLinewise: text.endsWith("\n") };
    } catch {
      return this.register;
    }
  }

  private async paste(isAfter: boolean, times: number): Promise<void> {
    const { isLinewise, text } = await this.readClipboard();
    if (text === "") {
      return;
    }
    const value = this.input.value;
    const position = Math.min(this.head, value.length);
    if (isLinewise) {
      const lines = (text.endsWith("\n") ? text : `${text}\n`).repeat(times);
      if (isAfter) {
        const lineEnd = getLineEnd(value, position);
        // After the last line, the break goes first
        this.replace(lineEnd, lineEnd, `\n${lines.slice(0, -1)}`);
        this.head = getFirstNonBlank(this.input.value, lineEnd + 1);
      } else {
        const lineStart = getLineStart(value, position);
        this.replace(lineStart, lineStart, lines);
        this.head = getFirstNonBlank(this.input.value, lineStart);
      }
    } else {
      const isEmptyLine = value[position] === "\n" || position >= value.length;
      const at = isAfter && !isEmptyLine ? position + 1 : position;
      this.replace(at, at, text.repeat(times));
      this.head = at + text.length * times - 1;
    }
    this.setMode("normal");
  }
}

/** Names a key the way the commands above do, or returns null for ones that aren't commands. */
function getKeyName(event: KeyboardEvent): string | null {
  const special: Record<string, string> = {
    ArrowLeft: "<Left>",
    ArrowRight: "<Right>",
    ArrowUp: "<Up>",
    ArrowDown: "<Down>",
    Backspace: "<BS>",
    Enter: "<CR>",
    Home: "<Home>",
    End: "<End>",
    Escape: "<Esc>",
    Tab: "<Tab>",
  };
  if (event.ctrlKey) {
    return event.key.length === 1 ? `<C-${event.key.toLowerCase()}>` : null;
  }
  if (event.key in special) {
    return special[event.key]!;
  }
  return event.key.length === 1 ? event.key : null;
}

function readLeadingCount(keys: string[]): { count: number | null; length: number } {
  let digits = "";
  for (const key of keys) {
    if (!/^[0-9]$/.test(key) || (digits === "" && key === "0")) {
      break;
    }
    digits += key;
  }
  return { count: digits === "" ? null : Number(digits), length: digits.length };
}

function getLineStart(text: string, position: number): number {
  return text.lastIndexOf("\n", position - 1) + 1;
}

/** Returns where a line's line break is, or the end of the text for the last line. */
function getLineEnd(text: string, position: number): number {
  const end = text.indexOf("\n", position);
  return end === -1 ? text.length : end;
}

/** Counts lines as Vim does, where a line break at the end finishes the last line. */
/** Returns which line a position is on, counting from 1. */
function getLineNumber(text: string, position: number): number {
  let line = 1;
  for (let index = text.indexOf("\n"); index !== -1 && index < position;) {
    line++;
    index = text.indexOf("\n", index + 1);
  }
  return line;
}

function getLineCount(text: string): number {
  const count = text.split("\n").length;
  return text.endsWith("\n") ? count - 1 : count;
}

/** Returns where a line starts, counting from 1. */
function getLineOffset(text: string, line: number): number {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const next = text.indexOf("\n", offset);
    if (next === -1) {
      break;
    }
    offset = next + 1;
  }
  return offset;
}

/** Returns the start of the line some number of lines away, or the first or last line. */
function moveLines(text: string, position: number, lines: number): number {
  let lineStart = getLineStart(text, position);
  for (let step = 0; step < Math.abs(lines); step++) {
    if (lines > 0) {
      const end = text.indexOf("\n", lineStart);
      if (end === -1 || end === text.length - 1) {
        break;
      }
      lineStart = end + 1;
    } else {
      if (lineStart === 0) {
        break;
      }
      lineStart = getLineStart(text, lineStart - 1);
    }
  }
  return lineStart;
}

function getFirstNonBlank(text: string, lineStart: number): number {
  let position = lineStart;
  while (position < text.length && (text[position] === " " || text[position] === "\t")) {
    position++;
  }
  return position;
}

function getIndent(text: string, lineStart: number): string {
  return text.slice(lineStart, getFirstNonBlank(text, lineStart));
}

type CharClass = "space" | "word" | "punctuation";

function getClass(char: string | undefined, isBig: boolean): CharClass {
  if (char === undefined || /\s/.test(char)) {
    return "space";
  }
  return isBig || /[\w$]/.test(char) ? "word" : "punctuation";
}

function findNextWord(text: string, from: number, isBig: boolean): number {
  let position = from;
  const charClass = getClass(text[position], isBig);
  if (charClass !== "space") {
    while (position < text.length && getClass(text[position], isBig) === charClass) {
      position++;
    }
  }
  while (position < text.length && getClass(text[position], isBig) === "space") {
    // An empty line counts as a word
    if (text[position] === "\n" && text[position + 1] === "\n") {
      return position + 1;
    }
    position++;
  }
  return position;
}

function findPreviousWord(text: string, from: number, isBig: boolean): number {
  let position = from - 1;
  while (position > 0 && getClass(text[position], isBig) === "space") {
    if (text[position] === "\n" && text[position - 1] === "\n") {
      return position;
    }
    position--;
  }
  const charClass = getClass(text[position], isBig);
  while (position > 0 && getClass(text[position - 1], isBig) === charClass) {
    position--;
  }
  return Math.max(position, 0);
}

function findWordEnd(text: string, from: number, isBig: boolean): number {
  let position = from + 1;
  while (position < text.length && getClass(text[position], isBig) === "space") {
    position++;
  }
  const charClass = getClass(text[position], isBig);
  while (position + 1 < text.length && getClass(text[position + 1], isBig) === charClass) {
    position++;
  }
  return Math.min(position, Math.max(text.length - 1, 0));
}

/** Finds the next or previous blank line, for { and }. */
function findParagraph(text: string, from: number, direction: 1 | -1): number {
  let lineStart = getLineStart(text, from);
  const isBlank = (start: number) => text.slice(start, getLineEnd(text, start)).trim() === "";
  // Leaves the blank lines that the cursor is in first
  while (true) {
    const next = moveLines(text, lineStart, direction);
    if (next === lineStart) {
      return direction === 1 ? text.length : 0;
    }
    lineStart = next;
    if (isBlank(lineStart) && !isBlank(moveLines(text, lineStart, -direction))) {
      return lineStart;
    }
  }
}

const BRACKETS: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };
const CLOSING: Record<string, string> = { ")": "(", "]": "[", "}": "{", ">": "<" };

function findMatchingBracket(text: string, from: number): number | null {
  const lineEnd = getLineEnd(text, from);
  let position = from;
  while (position < lineEnd && !"()[]{}".includes(text[position]!)) {
    position++;
  }
  const char = text[position];
  if (char === undefined || !"()[]{}".includes(char)) {
    return null;
  }
  const isOpen = char in BRACKETS;
  const other = isOpen ? BRACKETS[char]! : CLOSING[char]!;
  let depth = 0;
  for (let index = position; index >= 0 && index < text.length; index += isOpen ? 1 : -1) {
    if (text[index] === char) {
      depth++;
    } else if (text[index] === other && --depth === 0) {
      return index;
    }
  }
  return null;
}

/** Finds a text object like iw, a", or i(, around a position. */
function findTextObject(
  text: string,
  position: number,
  kind: string,
  object: string,
): { start: number; end: number } | null {
  const isInner = kind === "i";
  if (object === "w" || object === "W") {
    const isBig = object === "W";
    const charClass = getClass(text[position], isBig);
    let start = position;
    let end = position;
    while (
      start > 0 &&
      getClass(text[start - 1], isBig) === charClass &&
      text[start - 1] !== "\n"
    ) {
      start--;
    }
    while (end < text.length && getClass(text[end], isBig) === charClass && text[end] !== "\n") {
      end++;
    }
    if (!isInner) {
      // Takes the spaces after the word, or else the ones before it
      let after = end;
      while (after < text.length && (text[after] === " " || text[after] === "\t")) {
        after++;
      }
      if (after > end) {
        end = after;
      } else {
        while (start > 0 && (text[start - 1] === " " || text[start - 1] === "\t")) {
          start--;
        }
      }
    }
    return { start, end };
  }
  if (`"'\``.includes(object)) {
    const lineStart = getLineStart(text, position);
    const lineEnd = getLineEnd(text, position);
    const line = text.slice(lineStart, lineEnd);
    const quotes = [...line].flatMap((char, index) => (char === object ? [lineStart + index] : []));
    // The pair around the cursor, or else the next one on the line
    for (let index = 0; index + 1 < quotes.length; index += 2) {
      const [open, close] = [quotes[index]!, quotes[index + 1]!];
      if (close >= position) {
        return isInner ? { start: open + 1, end: close } : { start: open, end: close + 1 };
      }
    }
    return null;
  }
  const aliases: Record<string, string> = {
    b: "(",
    B: "{",
    ")": "(",
    "]": "[",
    "}": "{",
    ">": "<",
  };
  const open = aliases[object] ?? object;
  const close = BRACKETS[open];
  if (close === undefined) {
    return null;
  }
  let depth = 0;
  let start = -1;
  for (let index = position; index >= 0; index--) {
    if (text[index] === close && index !== position) {
      depth++;
    } else if (text[index] === open) {
      if (depth === 0) {
        start = index;
        break;
      }
      depth--;
    }
  }
  if (start === -1) {
    return null;
  }
  depth = 0;
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === open) {
      depth++;
    } else if (text[index] === close) {
      if (depth === 0) {
        return isInner ? { start: start + 1, end: index } : { start, end: index + 1 };
      }
      depth--;
    }
  }
  return null;
}

function toggleCase(text: string): string {
  return [...text]
    .map((char) => (char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase()))
    .join("");
}
