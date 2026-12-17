import type { Slide } from "presenter";

import { areEqual } from "../values";

export type Build = Slide["animations"][number];
export type Animation = Exclude<Build, unknown[]>;

interface ScheduledPart {
  readonly animation: Animation;
  /** When the part starts if it doesn't have a delay, in milliseconds into the build */
  readonly base: number;
  /** When anything starts to change, after any delay */
  readonly start: number;
  readonly end: number;
}

/** Returns a build's animations as a list, even if there's only one. */
export function getParts(build: Build | undefined): Animation[] {
  return build === undefined ? [] : Array.isArray(build) ? build : [build];
}

/** Returns when each part of a build happens, in the same way that Presenter.js works it out. */
export function getSchedule(build: Build | undefined): ScheduledPart[] {
  let base = 0;
  return getParts(build).map((animation) => {
    const partBase = base;
    const start = base + (animation.type === "Animate" ? animation.delay : 0);
    const end = start + (animation.type === "Update" ? 0 : animation.duration);
    if (animation.type === "Pause" || (animation.type === "Animate" && animation.block)) {
      base = end;
    }
    return { animation, base: partBase, start, end };
  });
}

/** Returns how long a build takes, not including a pause at the end since nothing waits for it. */
export function getDuration(build: Build | undefined): number {
  const ends = getSchedule(build).map(({ animation, end }) =>
    animation.type === "Pause" ? 0 : end,
  );
  return Math.max(0, ...ends);
}

const POSITION = /^(x|y|startX|startY|endX|endY)$/;
const SIZE = /^(width|height|radius|scale)$/;

/** Describes what an animation does, like “Fade in”. */
export function getAnimationName(animation: Animation): string {
  if (animation.type === "Pause") {
    return "Pause";
  }
  const isInstant = animation.type === "Update";
  const props = animation.props as Record<string, unknown>;
  const keys = Object.keys(props);
  if (keys.length === 0) {
    return "Move or change";
  }
  if (keys.length === 1) {
    const [key = ""] = keys;
    const value = props[key];
    if (key === "opacity" && (value === 0 || value === 1)) {
      return isInstant ? (value === 1 ? "Show" : "Hide") : value === 1 ? "Fade in" : "Fade out";
    }
    if (key === "drawn" && (value === 0 || value === 1)) {
      return value === 1 ? "Draw" : "Undraw";
    }
    if (key === "length") {
      return "Type";
    }
    if (key === "paragraphs") {
      return getParagraphsName(value, isInstant);
    }
  }
  const verbs = [
    ...(keys.some((key) => POSITION.test(key)) ? ["Move"] : []),
    ...(keys.some((key) => SIZE.test(key)) ? ["Resize"] : []),
  ];
  const others = keys.filter((key) => !POSITION.test(key) && !SIZE.test(key)).map(getWords);
  const change = others.length > 2 ? `change ${others.length} properties` : others.join(", ");
  const text = [
    ...verbs,
    ...(change === "" ? [] : [verbs.length === 0 ? `Change ${change}` : change]),
  ]
    .join(", ")
    .replace("Change change", "Change");
  return isInstant ? `${text} at once` : text;
}

/** Describes showing some of a text's paragraphs, like “Fade in paragraph 2”. */
function getParagraphsName(value: unknown, isInstant: boolean): string {
  const verb = isInstant ? "Show" : "Fade in";
  if (value === null) {
    return `${verb} all paragraphs`;
  }
  if (value === 0) {
    return isInstant ? "Hide paragraphs" : "Fade out paragraphs";
  }
  return typeof value === "number" && Number.isInteger(value)
    ? `${verb} paragraph ${value}`
    : `${verb} paragraphs`;
}

function getWords(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
}

/** Names for the members of `Easing`, along with each one's progress partway through. */
const EASINGS: { readonly member: string; readonly name: string; readonly samples: number[] }[] = [
  { member: "LINEAR", name: "Constant speed", samples: [0.25, 0.75] },
  { member: "CUBIC", name: "Smooth", samples: [0.0625, 0.9375] },
  { member: "CUBIC_IN", name: "Speed up", samples: [0.015625, 0.421875] },
  { member: "CUBIC_OUT", name: "Slow down", samples: [0.578125, 0.984375] },
  { member: "BACK_IN_OUT", name: "Overshoot", samples: [0.0125, 0.9875] },
];

export const EASING_CHOICES: readonly { readonly member: string; readonly name: string }[] =
  EASINGS;

/** Returns which member of `Easing` a function is, or null if it's something else. */
export function getEasingMember(easing: (time: number) => number): string | null {
  // The presentation has its own copy of `Easing`, so functions can only be compared by using them
  const values = [easing(0.25), easing(0.75)];
  const match = EASINGS.find(({ samples }) =>
    samples.every((sample, index) => areEqual(sample, values[index], 1e-4)),
  );
  return match?.member ?? null;
}

/** Writes a time like `1.2s`. */
export function getTimeText(milliseconds: number): string {
  return `${Number((milliseconds / 1000).toFixed(2))}s`;
}
