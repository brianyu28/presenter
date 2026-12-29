import type { LinearGradient, TextContent, TextParagraph, TextUnit } from "presenter";

import { Expression, TEXT_CONTENT } from "../../shared/protocol";
import { isPlainFormat } from "../text/numberText";
import { areEqual, ENUMS, getHexString, isColor, isGradient } from "../values";

type TextLineCode = Extract<Expression, { kind: "text" }>["lines"][number];

/** Code for a value, and the names that it needs from `presenter`. */
interface ValueCode {
  readonly text: string;
  readonly imports: string[];
}

const FONT_WEIGHT_NAMES = new Map([
  [100, "THIN"],
  [200, "EXTRA_LIGHT"],
  [300, "LIGHT"],
  [400, "NORMAL"],
  [500, "MEDIUM"],
  [600, "SEMI_BOLD"],
  [700, "BOLD"],
  [800, "EXTRA_BOLD"],
  [900, "BLACK"],
]);

/** Returns code for a property's value, or null if there isn't a way to write it. */
export function getValueCode(key: string, value: unknown): ValueCode | null {
  if (isColor(value)) {
    return { text: `Color("${getHexString(value)}")`, imports: ["Color"] };
  }
  if (isGradient(value)) {
    return getGradientCode(value);
  }
  const { name, values } = ENUMS[key] ?? {};
  if (name !== undefined && typeof value === "string" && values?.includes(value)) {
    const constant = value.replaceAll("-", "_").toUpperCase();
    return { text: `${name}.${constant}`, imports: [name] };
  }
  if (typeof value === "number") {
    const weight = key === "fontWeight" ? FONT_WEIGHT_NAMES.get(value) : undefined;
    if (weight !== undefined) {
      return { text: `FontWeight.${weight}`, imports: ["FontWeight"] };
    }
    return Number.isFinite(value) ? { text: String(value), imports: [] } : null;
  }
  if ((key === "text" || key === TEXT_CONTENT) && Array.isArray(value)) {
    return getTextCode(value as Exclude<TextContent, string>, null);
  }
  if (key === "latex" && typeof value === "string") {
    return { text: getLatexCode(value), imports: [] };
  }
  // Links to web addresses are strings, and ones to slides are objects
  const isSlideLink = key === "link" && typeof value === "object" && value !== null;
  if (isSlideLink || (key === "format" && isPlainFormat(value))) {
    return { text: getRecordCode(value), imports: [] };
  }
  return value === null || ["string", "boolean"].includes(typeof value)
    ? { text: JSON.stringify(value), imports: [] }
    : null;
}

/** Returns code for a gradient, without what's the same as it is by default. */
function getGradientCode({ angle, colors, stops }: LinearGradient): ValueCode {
  const options = [
    ...(angle === 0 ? [] : [`angle: ${angle}`]),
    `colors: [${colors.map((color) => `Color("${getHexString(color)}")`).join(", ")}]`,
    ...(stops === null ? [] : [`stops: [${stops.join(", ")}]`]),
  ];
  return {
    text: `LinearGradient({ ${options.join(", ")} })`,
    imports: ["Color", "LinearGradient"],
  };
}

/** Returns code for an object of plain values, like a number format's options or a slide to link to. */
function getRecordCode(record: object): string {
  const entries = Object.entries(record).map(
    ([name, value]) =>
      `${/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)}: ${JSON.stringify(value)}`,
  );
  return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
}

/**
 * Returns code for LaTeX, which is written as a raw string when it has backslashes, so that they
 * don't need to be doubled. A raw string can't have a backtick or `${` in it, which LaTeX rarely
 * uses, so those are written as an ordinary string instead.
 */
export function getLatexCode(latex: string): string {
  return latex.includes("\\") && !/`|\$\{|\\$/.test(latex)
    ? `String.raw\`${latex}\``
    : JSON.stringify(latex);
}

/**
 * Returns code for the content of a text object, where parts of it can have their own styles. If
 * there's code for the content that it had before, then anything that's still the same is written
 * like it was there, such as `Theme.Color.RED`.
 */
export function getTextCode(
  content: Exclude<TextContent, string>,
  previous: { content: unknown; lines: readonly TextLineCode[] } | null,
): ValueCode | null {
  const known = previous === null ? [] : getKnownCode(previous.content, previous.lines);
  const imports = new Set<string>();
  let isPossible = true;

  const getCode = (key: string, value: unknown): string => {
    const text = known.find((code) => code.key === key && areEqual(code.value, value))?.text;
    if (text !== undefined) {
      return text;
    }
    const code = getValueCode(key, value);
    isPossible &&= code !== null;
    code?.imports.forEach((name) => imports.add(name));
    return code?.text ?? "";
  };
  const getPropertiesCode = (key: string, props: object): string => {
    const text = known.find((code) => code.key === key && areEqual(code.value, props))?.text;
    const properties = Object.entries(props).map(([name, value]) => {
      const code = name === "marker" ? getUnitCode(value as TextUnit) : getCode(name, value);
      return name === code ? name : `${name}: ${code}`;
    });
    return text ?? `{ ${properties.join(", ")} }`;
  };
  const getUnitCode = (unit: TextUnit | string | null): string => {
    if (typeof unit === "string" || unit === null) {
      return JSON.stringify(unit);
    }
    imports.add("TextUnit");
    const { text, ...style } = unit;
    return `TextUnit(${JSON.stringify(text)}, ${getPropertiesCode("style", style)})`;
  };

  const lines = content.map((line) => {
    const { units, ...paragraph } = Array.isArray(line) ? { units: line } : line;
    const unitsCode = `[${units.map(getUnitCode).join(", ")}]`;
    if (Array.isArray(line)) {
      return unitsCode;
    }
    imports.add("TextParagraph");
    // Paragraphs can be a string, when they're all in the style of their text object
    const [onlyUnit] = units;
    const contentCode =
      units.length === 1 && typeof onlyUnit === "string" ? JSON.stringify(onlyUnit) : unitsCode;
    return `TextParagraph(${contentCode}, ${getPropertiesCode("paragraph", paragraph)})`;
  });
  const text = lines.length < 2 ? `[${lines.join()}]` : `[\n  ${lines.join(",\n  ")},\n]`;
  return isPossible ? { text, imports: [...imports] } : null;
}

/** Matches the code for text with the values that it gave. */
function getKnownCode(
  content: unknown,
  lines: readonly TextLineCode[],
): { key: string; value: unknown; text: string }[] {
  if (!Array.isArray(content) || content.length !== lines.length) {
    return [];
  }
  return lines.flatMap(({ props, units: unitCodes }, lineIndex) => {
    const line = content[lineIndex] as TextParagraph | (TextUnit | string)[];
    const { units, ...paragraph } = Array.isArray(line) ? { units: line } : line;
    const unitsCode = unitCodes.flatMap((code, index) => {
      const unit = units[index];
      if (code === null || unit === undefined || typeof unit === "string") {
        return [];
      }
      const { text: _, ...style } = unit;
      return [
        { key: "style", value: style, text: code.text },
        ...Object.entries(code.properties).map(([key, text]) => ({
          key,
          value: (style as Record<string, unknown>)[key],
          text,
        })),
      ];
    });
    return props === null
      ? unitsCode
      : [{ key: "paragraph", value: paragraph, text: props }, ...unitsCode];
  });
}

// What code means, from its text

/** Constants from Presenter.js itself, which can be replaced without losing any meaning. */
const PRESENTER_CONSTANT = new RegExp(
  `^(Color\\(|(Color|FontWeight|${Object.values(ENUMS)
    .map(({ name }) => name)
    .join("|")})\\.[A-Z_]+$)`,
);

/** Matches a gradient that only has colors from Presenter.js itself, and numbers. */
const PLAIN_GRADIENT =
  /^LinearGradient\(\{(\s|,|(angle|colors|stops):|\[|\]|-?\d+(\.\d+)?\b|null|Color(\([^()]*\)|\.[A-Z_]+))*\}\)$/;

/** Whether code is a constant from Presenter.js, like `Anchor.CENTER` or `Color("#fff")`. */
export function isPresenterConstant(code: string): boolean {
  return PRESENTER_CONSTANT.test(code) || PLAIN_GRADIENT.test(code);
}

/** Whether code is only a number, like `40`, rather than something calculated. */
export function isNumberCode(code: string): boolean {
  return /^-?[\d._]+$/.test(code);
}

/** Whether code is only a value, so there's nothing about it that the value doesn't show. */
export function isPlainCode(code: string): boolean {
  return (
    (/^["'\d\-[]/.test(code) && !code.includes("(")) ||
    /^[A-Z]\w*\.[A-Z_]+$/.test(code) ||
    PLAIN_GRADIENT.test(code) ||
    /^(true|false|null|Color\([^()]*\)|\{[^(){}]*\})$/.test(code) ||
    // LaTeX, which keeps its backslashes as they're written
    (/^String\.raw`[^`]*`$/.test(code) && !code.includes("${"))
  );
}
