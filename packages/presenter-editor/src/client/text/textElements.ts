import { createElement } from "../interface/dom";
import { getHexString } from "../values";
import {
  getString,
  joinTexts,
  StyleChanges,
  StyledLine,
  StyledText,
  TextRange,
  TextStyle,
} from "./styledText";

// How Presenter.js draws subscripts and superscripts, in proportion to the font size
const SCRIPT_SCALE = 0.7;
const SCRIPT_SHIFT = 0.3;

/**
 * Creates an element for each line of some text, which look like they do on the slide. They have
 * their styles as data too, so that they can be read again after the browser has changed them.
 */
export function createLineElements(
  text: StyledText,
  baseStyle: TextStyle,
  scale: number,
): HTMLElement[] {
  return text.map(({ paragraph, runs }, lineIndex) => {
    const spans = runs.map(({ style, text: runText }) => {
      const span = createElement("span", {}, [runText]);
      span.dataset["style"] = JSON.stringify(style);
      setTextStyle(span, { ...baseStyle, ...style }, scale);
      return span;
    });
    // An empty line needs something in it to have a height
    const line = createElement("div", {}, spans.length === 0 ? [createElement("br")] : spans);
    const fontSizes = runs.map(({ style }) => style.fontSize ?? baseStyle.fontSize);
    line.style.fontSize = `${(runs.length === 0 ? baseStyle.fontSize : Math.max(...fontSizes)) * scale}px`;
    if (paragraph !== null) {
      const { indent, marker, markerIndent, spaceBefore } = paragraph;
      line.dataset["paragraph"] = JSON.stringify(paragraph);
      line.dataset["marker"] = typeof marker === "string" ? marker : (marker?.text ?? "");
      line.style.paddingLeft = `${indent * scale}px`;
      line.style.marginTop = lineIndex === 0 ? "" : `${spaceBefore * scale}px`;
      line.style.setProperty("--marker-indent", `${markerIndent * scale}px`);
    }
    return line;
  });
}

export function setTextStyle({ style }: HTMLElement, textStyle: TextStyle, scale: number): void {
  const { color, fontFamily, fontSize, fontStyle, fontWeight, letterSpacing } = textStyle;
  const isScript = textStyle.superscript || textStyle.subscript;
  const size = fontSize * scale * (isScript ? SCRIPT_SCALE : 1);
  style.color = getHexString(color);
  style.fontFamily = fontFamily;
  style.fontSize = `${size}px`;
  style.fontStyle = fontStyle;
  style.fontVariantLigatures = textStyle.ligatures ? "common-ligatures" : "no-common-ligatures";
  style.fontWeight = String(fontWeight);
  style.letterSpacing = `${((letterSpacing ?? 1) - 1) * size}px`;
  const lines = [textStyle.underline && "underline", textStyle.strikethrough && "line-through"];
  style.textDecoration = lines.filter(Boolean).join(" ");
  if (isScript) {
    const shift = fontSize * scale * SCRIPT_SHIFT;
    style.verticalAlign = `${textStyle.superscript ? shift : -shift}px`;
    // Like on the slide, moving these doesn't make their line any taller
    style.lineHeight = "0";
  }
}

/** Reads the text in an element, which the browser could have changed in ways of its own. */
export function readText(container: HTMLElement): StyledText {
  const lines: StyledLine[] = [{ runs: [], paragraph: null }];
  let isLineOpen = true;
  const startLine = (paragraph: StyledLine["paragraph"]) => {
    if (isLineOpen && lines.at(-1)!.runs.length === 0) {
      lines.pop();
    }
    lines.push({ runs: [], paragraph });
    isLineOpen = true;
  };
  const visit = (node: Node, style: StyleChanges) => {
    if (node instanceof Text) {
      if (!isLineOpen) {
        startLine(null);
      }
      const parts = node.data.split("\n");
      parts.forEach((part, index) => {
        if (index > 0) {
          lines.push({ runs: [], paragraph: lines.at(-1)!.paragraph });
        }
        const run = [{ runs: part === "" ? [] : [{ text: part, style }], paragraph: null }];
        lines.push(...joinTexts([[lines.pop()!], run]));
      });
    } else if (node instanceof HTMLBRElement) {
      // One at the end of a line is only there to give it a height
      if (node.nextSibling !== null) {
        lines.push({ runs: [], paragraph: lines.at(-1)!.paragraph });
      }
    } else if (node instanceof HTMLElement) {
      const isBlock = node instanceof HTMLDivElement || node instanceof HTMLParagraphElement;
      if (isBlock) {
        const { paragraph } = node.dataset;
        startLine(paragraph === undefined ? null : JSON.parse(paragraph));
      }
      const ownStyle = node.dataset["style"];
      const childStyle = ownStyle === undefined ? style : (JSON.parse(ownStyle) as StyleChanges);
      node.childNodes.forEach((child) => visit(child, childStyle));
      if (isBlock) {
        isLineOpen = false;
      }
    }
  };
  container.childNodes.forEach((child) => visit(child, {}));
  return lines;
}

// Selections

/** Returns where a range is in an element's text, or null if it's somewhere else. */
export function getPositions(container: HTMLElement, range: AbstractRange): TextRange | null {
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return null;
  }
  const getPosition = (node: Node, offset: number) => {
    const before = document.createRange();
    before.setStart(container, 0);
    before.setEnd(node, offset);
    const wrapper = createElement("div");
    wrapper.append(before.cloneContents());
    // Places between lines count as the start of the next one
    const isBetweenLines = node === container && offset > 0 && offset < container.childNodes.length;
    return getString(readText(wrapper)).length + (isBetweenLines ? 1 : 0);
  };
  return {
    start: getPosition(range.startContainer, range.startOffset),
    end: getPosition(range.endContainer, range.endOffset),
  };
}

/** Returns the range for part of the text in elements that were created for it. */
export function createRange(container: HTMLElement, { end, start }: TextRange): Range {
  const getPoint = (position: number): [Node, number] => {
    let remaining = position;
    for (const line of container.children) {
      const length = line.textContent?.length ?? 0;
      if (remaining <= length) {
        for (const { firstChild } of line.children) {
          if (firstChild instanceof Text) {
            if (remaining <= firstChild.length) {
              return [firstChild, remaining];
            }
            remaining -= firstChild.length;
          }
        }
        return [line, 0];
      }
      remaining -= length + 1;
    }
    return [container, container.childNodes.length];
  };
  const range = document.createRange();
  range.setStart(...getPoint(start));
  range.setEnd(...getPoint(end));
  return range;
}
