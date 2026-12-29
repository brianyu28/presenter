import { Color } from "../types/Color";
import { TextContent } from "../types/TextContent";
import { TextParagraph } from "../types/TextParagraph";
import { TextUnit } from "../types/TextUnit";

/** Text content as paragraphs of styled units, which is the same text in a form that's easy to change. */
function getParagraphs(content: TextContent): TextParagraph[] {
  const paragraphs =
    typeof content === "string" ? content.split(/\r?\n/).map((line) => [line]) : content;
  return paragraphs.map((paragraph) => {
    const { units, marker, ...layout } = Array.isArray(paragraph)
      ? TextParagraph(paragraph)
      : paragraph;
    return {
      ...layout,
      marker: marker === null ? null : getUnit(marker),
      units: units.map(getUnit),
    };
  });
}

const getUnit = (unit: TextUnit | string): TextUnit =>
  typeof unit === "string" ? { text: unit } : unit;

/** Returns whether two pieces of text content look the same, wherever their links go. */
export function isSameTextContent(a: TextContent, b: TextContent): boolean {
  const getLook = (content: TextContent) =>
    JSON.stringify(getParagraphs(content), (key, value: unknown) =>
      key === "link" ? undefined : value,
    );
  return a === b || getLook(a) === getLook(b);
}

/** Returns text content with every character `opacity` times as opaque, using `color` where unset. */
export function fadeTextContent(content: TextContent, opacity: number, color: Color): TextContent {
  const fade = (unit: TextUnit): TextUnit => {
    const unitColor = unit.color ?? color;
    return { ...unit, color: { ...unitColor, alpha: unitColor.alpha * opacity } };
  };
  return getParagraphs(content).map((paragraph) => ({
    ...paragraph,
    marker: paragraph.marker === null ? null : fade(paragraph.marker as TextUnit),
    units: paragraph.units.map((unit) => fade(unit as TextUnit)),
  }));
}

/**
 * Returns the content partway through fading from one text to another: the old text fades out over
 * the first half, then the new text fades in.
 */
export function crossfadeTextContent(
  from: TextContent,
  to: TextContent,
  proportion: number,
  color: Color,
): TextContent {
  return proportion < 0.5
    ? fadeTextContent(from, 1 - proportion * 2, color)
    : fadeTextContent(to, proportion * 2 - 1, color);
}

let segmenter: Intl.Segmenter | null = null;

/** Splits text into characters as people see them, so that emoji are typed and erased whole. */
function splitCharacters(text: string): string[] {
  if (typeof Intl.Segmenter === "undefined") {
    return Array.from(text);
  }
  segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

const isNewline = (character: string) => /^[\r\n]+$/.test(character);

/** Characters of text content in order, with a `null` between paragraphs. Newlines aren't counted. */
function getCharacters(content: TextContent): (string | null)[] {
  return getParagraphs(content).flatMap((paragraph, index) => [
    ...(index > 0 ? [null] : []),
    ...(paragraph.units as TextUnit[])
      .flatMap((unit) => splitCharacters(unit.text))
      .filter((character) => !isNewline(character)),
  ]);
}

/**
 * Returns the first `count` characters of text content, not counting newlines. Paragraphs after the
 * last character are left out.
 */
function sliceTextContent(content: TextContent, count: number): TextContent {
  let remaining = count;
  const slice = (text: string): string => {
    let result = "";
    for (const character of splitCharacters(text)) {
      if (remaining <= 0) {
        break;
      }
      result += character;
      remaining -= isNewline(character) ? 0 : 1;
    }
    return result;
  };
  if (typeof content === "string") {
    return slice(content);
  }

  const paragraphs: TextParagraph[] = [];
  for (const paragraph of getParagraphs(content)) {
    if (paragraphs.length > 0 && remaining <= 0) {
      break;
    }
    const units = (paragraph.units as TextUnit[]).map((unit) => ({
      ...unit,
      text: slice(unit.text),
    }));
    paragraphs.push({ ...paragraph, units });
  }
  return paragraphs;
}

/**
 * Returns the content partway through retyping one text as another: the old text is erased back to
 * where the two texts start to differ, and then the rest of the new text is typed.
 */
export function retypeTextContent(
  from: TextContent,
  to: TextContent,
  proportion: number,
): TextContent {
  const fromCharacters = getCharacters(from);
  const toCharacters = getCharacters(to);
  let shared = 0;
  while (
    shared < fromCharacters.length &&
    shared < toCharacters.length &&
    fromCharacters[shared] === toCharacters[shared]
  ) {
    shared++;
  }
  // Lengths count characters, not the breaks between paragraphs
  const countOf = (characters: (string | null)[], end: number) =>
    characters.slice(0, end).filter((character) => character !== null).length;
  const kept = countOf(fromCharacters, shared);
  const erased = countOf(fromCharacters, fromCharacters.length) - kept;
  const typed = countOf(toCharacters, toCharacters.length) - kept;
  if (erased + typed === 0) {
    return to;
  }

  // Erasing and typing each take time in proportion to how many characters they change
  const steps = (erased + typed) * proportion;
  return steps < erased
    ? sliceTextContent(from, kept + erased - Math.floor(steps))
    : sliceTextContent(to, kept + Math.floor(steps - erased));
}
