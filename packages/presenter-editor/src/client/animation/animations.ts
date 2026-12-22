import type { Interpolator, Slide } from "presenter";

import type { ContentInterpolatorName } from "../../shared/protocol";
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
    // Older versions of Presenter.js don't have delays for changes that happen at once
    const delay = animation.type === "Pause" ? 0 : ((animation as { delay?: number }).delay ?? 0);
    const start = base + delay;
    const end = start + (animation.type === "Update" ? 0 : animation.duration);
    if (isWaitedFor(animation)) {
      base = end;
    }
    return { animation, base: partBase, start, end };
  });
}

/** Whether the parts of a build after an animation wait for it to end before they start. */
function isWaitedFor(animation: Animation): boolean {
  return animation.type === "Pause" || (animation.type === "Animate" && animation.block);
}

/**
 * Returns when a part added after some of a build's parts would start without a delay, in
 * milliseconds into the build. That's when the last of them that's waited for ends.
 */
export function getBaseAfter(build: Build | undefined, partCount: number): number {
  const previous = getSchedule(build)[partCount - 1];
  return previous === undefined
    ? 0
    : isWaitedFor(previous.animation)
      ? previous.end
      : previous.base;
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

/** Writes a time in a video like a clock does, like `1:05.25`. */
export function getClockText(milliseconds: number): string {
  const hundredths = Math.max(Math.round(milliseconds / 10), 0);
  const minutes = Math.floor(hundredths / 6000);
  const seconds = (hundredths % 6000) / 100;
  return `${minutes}:${seconds.toFixed(2).padStart(5, "0")}`;
}

/** Writes what an animation is and does, like “Fade in – Title”. */
export function getPartText({ label, name }: { label: string; name: string }): string {
  return label === "" ? name : `${name} – ${label}`;
}

/**
 * Returns which of Presenter.js's interpolators for text and equations an animation uses, null if it
 * changes them as usual, or "custom" if it has one of its own. The presentation has its own copies of
 * them, so they're told apart by what they do.
 */
export function getContentInterpolator(
  animation: Animation,
): ContentInterpolatorName | "custom" | null {
  const interpolators = (animation as { interpolators?: Interpolator<unknown>[] | null })
    .interpolators;
  try {
    if (animation.type === "Animate" && animation.object.objectType === "Equation") {
      const equationInterpolator = interpolators?.find(({ check }) => check("a", "latex"));
      return equationInterpolator === undefined
        ? null
        : "equationChange" in equationInterpolator
          ? "fadeEquation"
          : "custom";
    }
    const interpolator = interpolators?.find(({ check }) => check("abcd", "text"));
    if (interpolator === undefined) {
      return null;
    }
    // Retyping erases back to "ab" and then types, while switching changes at once
    const halfway = interpolator.interpolate("abcd", "abxy", 0.5, "text");
    const start = interpolator.interpolate("abcd", "abxy", 0, "text");
    return halfway === "ab"
      ? "retypeText"
      : halfway === "abxy" && start === "abcd"
        ? "switchText"
        : "custom";
  } catch {
    return "custom";
  }
}
