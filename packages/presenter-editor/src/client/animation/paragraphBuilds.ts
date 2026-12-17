import type { SlideObject } from "presenter";

import type { BuildItem, Change, HistoryState, ListItem } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { getPropertySource, getRemoval, INPUT_SETTINGS, planEdit } from "../edits/planEdit";
import { findItem } from "../session/lists";
import type { ObjectAnimation } from "../session/objects";
import type { SelectedObject } from "../session/Selection";
import { getParagraphTexts } from "../text/styledText";
import { getParts } from "./animations";

/**
 * Sends a change to a text's paragraphs, along with other changes to the code, like the text's own.
 */
export type ParagraphBuildPlan = (changes: Change[]) => Promise<HistoryState>;

/** A change to a text's paragraphs, at one place in it. */
interface ParagraphChange {
  readonly index: number;
  /** How many paragraphs were added, or removed if it's negative */
  readonly count: number;
}

/** An animation that changes how many paragraphs show. */
interface Step {
  readonly animation: ObjectAnimation;
  readonly buildIndex: number;
  readonly partIndex: number;
  /** The only paragraph that the animation shows, if it shows one more than before */
  readonly shownParagraph: number | null;
  readonly value: number | null;
}

/**
 * Plans how a text's builds change along with its paragraphs, or returns null if they don't need
 * to, or can't be changed here. Its sources need to be loaded.
 *
 * When there's a build that shows only the paragraph before new ones, or only the one after them,
 * each new paragraph gets a build of its own, like it, right after the paragraph before it. Every
 * other count of paragraphs moves along so that the same paragraphs show in the same builds.
 *
 * When paragraphs are removed, so are the animations that showed only them. An animation that
 * changes anything else too keeps its other changes, and other animations in the same build stay
 * where they are, so taking a bullet away never changes what else happens when.
 */
export async function planParagraphBuilds(
  editor: Editor,
  selected: SelectedObject,
  oldContent: unknown,
  newContent: unknown,
): Promise<ParagraphBuildPlan | null> {
  const { slide } = editor;
  const change = getParagraphChange(oldContent, newContent);
  if (slide === null || change === null) {
    return null;
  }
  const { object } = selected;
  const initial = (object as unknown as Record<string, unknown>)["paragraphs"];
  const initialCount = typeof initial === "number" ? initial : null;
  const steps = getSteps(editor, object, initialCount, getParagraphTexts(oldContent).length);
  if (steps.length === 0) {
    return null;
  }
  const { count, index } = change;
  const move = (value: number | null) =>
    value === null || value <= index ? value : Math.max(index, value + count);
  const isRemoved = (paragraph: number | null) =>
    paragraph !== null && paragraph >= index && paragraph < index - count;

  const changes: Change[] = [];
  // The object's own count, for paragraphs that show from the start
  if (initialCount !== null && move(initialCount) !== initialCount) {
    const edit = editor.propertyEdits.planOwnEdit(object, { paragraphs: move(initialCount) });
    if (edit === null) {
      return null;
    }
    changes.push(...edit.changes);
  }
  const removed: Step[] = [];
  for (const step of steps) {
    const source = getSource(editor, step.animation);
    if (isRemoved(step.shownParagraph)) {
      if (Object.keys(step.animation.props).length === 1) {
        removed.push(step);
        continue;
      }
      // Anything else that the animation changes stays
      const removal = source.text === null ? null : getRemoval(source, source.text);
      if (removal === null) {
        return null;
      }
      changes.push(removal);
    } else if (move(step.value) !== step.value) {
      const target = {
        key: "paragraphs",
        value: move(step.value),
        currentValue: step.value,
        source,
      };
      const plan = planEdit(editor.session!.runtime, [target], INPUT_SETTINGS);
      if (plan === null || plan.edit.subject !== "") {
        return null;
      }
      changes.push(...plan.edit.changes);
    }
  }
  const withChanges =
    (send: (allChanges: Change[]) => Promise<HistoryState>): ParagraphBuildPlan =>
    (textChanges) =>
      send([...textChanges, ...changes]);
  const editOnly = changes.length === 0 ? null : withChanges(api.edit);

  if (count < 0) {
    const animations = removed.map((step) => findStep(editor, step));
    if (!animations.every((animation) => animation !== null)) {
      return null;
    }
    return animations.length === 0
      ? editOnly
      : withChanges((allChanges) => api.removeAnimations({ animations, changes: allChanges }));
  }

  // New paragraphs each get a build, after the one that shows the paragraph before them
  const previous = steps.find(({ shownParagraph }) => shownParagraph === index - 1);
  const next = steps.find(({ shownParagraph }) => shownParagraph === index);
  const like = previous ?? next;
  const call = like && editor.build.getAnimationCall(like.animation);
  const [slideCall] = await editor.source.loadSlideCalls(slide);
  if (!call || slideCall === undefined) {
    return editOnly;
  }
  const afterIndex = previous === undefined ? like.buildIndex - 1 : previous.buildIndex;
  const after = afterIndex === 0 ? null : editor.build.getBuild(afterIndex);
  if (after === null && afterIndex !== 0) {
    return null;
  }
  const [first, ...later] = Array.from({ length: count }, (_, offset) => [
    { key: "paragraphs", text: String(index + offset + 1) },
  ]);
  return withChanges((allChanges) =>
    api.addAnimation({
      slide: slideCall.id,
      animation: {
        type: "Animate",
        object: editor.source.getReference(selected),
        properties: first!,
        laterBuilds: later,
        like: call.id,
        imports: [],
      },
      place: { type: "build", after: after?.item ?? null },
      changes: allChanges,
    }),
  );
}

/** Returns where paragraphs were added or removed, or null if there are as many as before. */
function getParagraphChange(oldContent: unknown, newContent: unknown): ParagraphChange | null {
  const before = getParagraphTexts(oldContent);
  const after = getParagraphTexts(newContent);
  const count = after.length - before.length;
  if (count === 0) {
    return null;
  }
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) {
    start++;
  }
  let end = 0;
  while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) {
    end++;
  }
  // Paragraphs that changed and that are still there come first, like a line that's split in two
  return { index: (count > 0 ? before.length : after.length) - end, count };
}

/** Returns the animations that change how many of an object's paragraphs show, in order. */
function getSteps(
  editor: Editor,
  object: SlideObject,
  initial: number | null,
  paragraphCount: number,
): Step[] {
  const steps: Step[] = [];
  let shown = initial ?? paragraphCount;
  editor.slide!.animations.forEach((build, buildIndex) => {
    getParts(build).forEach((animation, partIndex) => {
      if (!("object" in animation) || animation.object !== object) {
        return;
      }
      const props = animation.props as Record<string, unknown>;
      if (!("paragraphs" in props)) {
        return;
      }
      const value = typeof props["paragraphs"] === "number" ? props["paragraphs"] : null;
      const shownParagraph = value === shown + 1 ? shown : null;
      steps.push({ animation, buildIndex: buildIndex + 1, partIndex, shownParagraph, value });
      shown = value ?? paragraphCount;
    });
  });
  return steps;
}

function getSource(editor: Editor, animation: ObjectAnimation) {
  const { session, source } = editor;
  return getPropertySource(
    session!.runtime,
    source.traces.get(animation)?.["paragraphs"],
    { source: animation, props: animation.props as Record<string, unknown>, isAnimation: true },
    "paragraphs",
    source.isEditingSharedCode,
  );
}

/** Returns the code for an animation, or null if it can't be removed without removing others. */
function findStep(
  editor: Editor,
  { animation, buildIndex, partIndex }: Step,
): { build: BuildItem; part: ListItem | null } | null {
  const build = editor.build.getBuild(buildIndex);
  if (
    build === null ||
    build.found.count > 1 ||
    editor.build.getAnimationCall(animation) === null
  ) {
    return null;
  }
  const { isList, item } = build;
  const parts = getParts(editor.slide!.animations[buildIndex - 1]);
  if (parts.length === 1) {
    return { build: { item, isList }, part: null };
  }
  const part = findItem(editor.session!.runtime, parts, partIndex, true);
  // A list that's in a function or a loop could be part of other builds too
  return part !== null && part.count === 1 && part.parentSite === item.list
    ? { build: { item, isList }, part: part.item }
    : null;
}
