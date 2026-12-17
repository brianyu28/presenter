import { ExportConfig } from "../types/ExportConfig";

export const IMAGE_FORMATS = ["png", "jpeg", "webp", "svg"] as const;

export function getImageFormat(format: string): NonNullable<ExportConfig["imageFormat"]> {
  const imageFormat = IMAGE_FORMATS.find((name) => name === format.replace(/^jpg$/, "jpeg"));
  if (imageFormat === undefined) {
    throw new Error(`--format must be one of ${IMAGE_FORMATS.join(", ")}.`);
  }
  return imageFormat;
}

/** Reads rates like 30, 29.97, or 30000/1001. */
export function getFramesPerSecond(value: string): number {
  const [numerator = "", denominator = "1", ...rest] = value.split("/");
  if (rest.length > 0) {
    throw new Error("--fps must be a number or a fraction, such as 30, 29.97, or 30000/1001.");
  }
  return getPositiveNumber("--fps", numerator) / getPositiveNumber("--fps", denominator);
}

/** Reads slide numbers like `2,5-7`, and returns their indices. */
export function getSlideIndices(value: string): number[] {
  const indices = new Set<number>();
  for (const part of value.split(",")) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    const first = Number(match?.[1]);
    const last = Number(match?.[2] ?? match?.[1]);
    if (match === null || first < 1 || last < first) {
      throw new Error("--slides must be slide numbers or ranges, such as 3 or 2,5-7.");
    }
    for (let number = first; number <= last; number++) {
      indices.add(number - 1);
    }
  }
  return [...indices].sort((a, b) => a - b);
}

/** Reads a time like `83`, `1:23.5`, or `1:01:23`, and returns it in milliseconds. */
export function getTime(option: string, value: string): number {
  const parts = value.split(":").map(Number);
  if (parts.length > 3 || parts.some((part) => !(part >= 0 && part < Infinity))) {
    throw new Error(`${option} must be a time in seconds or minutes, such as 83 or 1:23.5.`);
  }
  return Math.round(parts.reduce((total, part) => total * 60 + part, 0) * 1000);
}

export function getPositiveNumber(option: string, value: string): number {
  const number = Number(value);
  if (!(number > 0 && number < Infinity)) {
    throw new Error(`${option} must be a positive number.`);
  }
  return number;
}
