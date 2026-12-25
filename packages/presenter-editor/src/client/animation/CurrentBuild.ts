import type { SlideObject } from "presenter";

import type { BuildItem, SiteInfo } from "../../shared/protocol";
import type { Editor } from "../editor";
import { findItem, findPart, FoundItem } from "../session/lists";
import { findAncestry, ObjectAnimation } from "../session/objects";
import { Animation, getAnimationName, getParts } from "./animations";

/** One of a slide's builds, and the code for it. */
export interface FoundBuild extends BuildItem {
  readonly found: FoundItem;
}

/** Animations in a build that the same piece of code creates, which is usually only one. */
interface PartGroup {
  readonly startIndex: number;
  readonly count: number;
}

/** Presenter.js's functions that create animations. */
export const ANIMATION_FUNCTIONS = new Set([
  "Animate",
  "Update",
  "Draw",
  "FadeIn",
  "FadeOut",
  "Show",
  "Hide",
  "Pause",
]);

/** Functions that only combine animations which other code creates. */
export const ARRAY_METHOD = /\.(concat|filter|flat|flatMap|map|slice)$/;

/** The build that's showing, and the code for it. */
export class CurrentBuild {
  /** The part of the current build that's selected, which changes can go to */
  activePartIndex: number | null = null;
  /** Whether changes go to the slide itself, even if there's an animation that they could go to */
  isChangingOriginal = false;

  constructor(private readonly editor: Editor) {}

  /**
   * Whether the presentation's version of Presenter.js has `Draw`, and hides objects by itself until
   * `Draw` or `FadeIn` shows them.
   */
  get canRevealObjects(): boolean {
    return this.editor.session?.runtime.library?.Draw !== undefined;
  }

  /** Whether objects are hidden by themselves until a `Show`, which is newer than for `FadeIn`. */
  get canShowRevealObjects(): boolean {
    const library = this.editor.session?.runtime.library;
    return (
      library?.Show !== undefined &&
      library.Rectangle !== undefined &&
      library.Show(library.Rectangle()).reveals !== undefined
    );
  }

  /** What happens in the current build. */
  get parts(): Animation[] {
    return getParts(this.editor.slide?.animations[this.editor.position.buildIndex - 1]);
  }

  get activeAnimation(): Animation | null {
    return this.activePartIndex === null ? null : (this.parts[this.activePartIndex] ?? null);
  }

  /** The animation that changes to the selected object go to, if they aren't to the slide itself. */
  get changedAnimation(): ObjectAnimation | null {
    const { activeAnimation, isChangingOriginal } = this;
    return !isChangingOriginal &&
      activeAnimation !== null &&
      "object" in activeAnimation &&
      activeAnimation.object === this.editor.selection.main?.object &&
      this.canChangeProperties(activeAnimation)
      ? activeAnimation
      : null;
  }

  /**
   * Whether changes to the selected object go to how it starts, though the part of the current
   * build that's selected changes it. Its start is then what's outlined, and what's dragged.
   */
  get isChangingStart(): boolean {
    const { activeAnimation, isChangingOriginal } = this;
    return (
      isChangingOriginal &&
      activeAnimation !== null &&
      "object" in activeAnimation &&
      activeAnimation.object === this.editor.selection.main?.object &&
      this.canChangeProperties(activeAnimation)
    );
  }

  /** Returns which part of the current build changes to an object should go to, if any. */
  getPartIndex(object: SlideObject | null): number | null {
    const isForObject = (animation: Animation | null) =>
      animation !== null && "object" in animation && animation.object === object;
    if (isForObject(this.activeAnimation)) {
      return this.activePartIndex;
    }
    const index = this.parts.findIndex(
      (animation) => isForObject(animation) && this.canChangeProperties(animation),
    );
    return index === -1 ? null : index;
  }

  /** Returns the call to one of Presenter.js's functions that creates an animation, if it's ours. */
  getAnimationCall(animation: Animation): SiteInfo | null {
    const call = this.editor.source
      .getLocations(animation)
      .find(({ library }) => library !== "presenter");
    const frames = this.editor.session?.runtime.framesByObject.get(animation) ?? [];
    const isResult = frames.some(({ result, site }) => site === call?.id && result === "");
    return call?.library === null && isResult && ANIMATION_FUNCTIONS.has(getFunctionName(call))
      ? call
      : null;
  }

  /** Whether an animation says which properties it changes, unlike something like `FadeIn`. */
  canChangeProperties(animation: Animation): boolean {
    const call = this.getAnimationCall(animation);
    return call !== null && ["Animate", "Update"].includes(getFunctionName(call));
  }

  getBuild(buildIndex: number): FoundBuild | null {
    const session = this.editor.session;
    const slide = this.editor.slide;
    const build = slide?.animations[buildIndex - 1];
    const found =
      session && slide && findItem(session.runtime, slide.animations, buildIndex - 1, true);
    return build === undefined || !found
      ? null
      : { found, item: found.item, isList: Array.isArray(build) };
  }

  /** Returns the code for part of the current build, or null if it's created along with others. */
  getPart(partIndex: number): FoundItem | null {
    const session = this.editor.session;
    const build = this.editor.slide?.animations[this.editor.position.buildIndex - 1];
    return session && Array.isArray(build) ? findPart(session.runtime, build, partIndex) : null;
  }

  /** Returns the code for part of the current build if it can be moved or removed on its own. */
  getEditablePart(partIndex: number): FoundItem | null {
    const build = this.getBuild(this.editor.position.buildIndex);
    const part = this.getPart(partIndex);
    // A list that's in a function or a loop could be part of other builds too
    const isInBuild = build !== null && part?.parentSite === build.item.list;
    return isInBuild ? part : null;
  }

  /** The current build's animations, along with any others that the same code creates. */
  get partGroups(): PartGroup[] {
    const groups: PartGroup[] = [];
    const { length } = this.parts;
    for (let startIndex = 0; startIndex < length;) {
      const count = this.getPart(startIndex)?.count ?? length - startIndex;
      groups.push({ startIndex, count });
      startIndex += count;
    }
    return groups;
  }

  getPartGroup(partIndex: number): PartGroup {
    return this.partGroups.findLast(({ startIndex }) => startIndex <= partIndex)!;
  }

  /** Returns names for what some animations do and what they're for. */
  describeAnimations(animations: Animation[]): { name: string; label: string } {
    const first = animations.find(({ type }) => type !== "Pause") ?? animations[0];
    if (first === undefined) {
      return { name: "Empty", label: "" };
    }
    const objects = new Set(
      animations.flatMap((animation) => ("object" in animation ? [animation.object] : [])),
    );
    const call = this.editor.source.getLocations(first).find(({ library }) => library === null);
    const [, component, method] = /^(.+)\.(\w+)$/.exec(call?.callee ?? "") ?? [];
    const isMethod = method !== undefined && !ARRAY_METHOD.test(call!.callee);
    if (animations.length > 1 && isMethod && !ANIMATION_FUNCTIONS.has(method)) {
      return { name: method, label: component! };
    }
    if (call?.callee === "Sequence") {
      return { name: "Sequence", label: `${objects.size} objects` };
    }
    const label =
      objects.size > 1
        ? `${objects.size} objects`
        : "object" in first
          ? this.editor.source.getLabel(first.object)
          : "";
    return { name: getAnimationName(first), label };
  }

  /** Selects part of the current build from something like the timeline. */
  choosePart(partIndex: number): void {
    void this.editor.edits.run(() => this.selectPart(partIndex));
  }

  /** Selects part of the current build, along with the object that it's for. */
  selectPart(partIndex: number): void {
    const { selection, slide } = this.editor;
    const animation = this.parts[partIndex];
    this.isChangingOriginal = false;
    if (animation?.type === "Pause") {
      selection.select(selection.main?.object ?? null, selection.main?.parents, partIndex);
      return;
    }
    const { count } = this.getPartGroup(partIndex);
    const fullAncestry = animation && slide && findAncestry(slide.objects, animation.object);
    // The same code usually animates several parts of a component, so this selects all of it
    const ancestry = count > 1 ? fullAncestry?.slice(0, 1) : fullAncestry;
    selection.select(ancestry?.at(-1) ?? null, ancestry?.slice(0, -1) ?? [], partIndex);
  }

  /** Sets whether changes go to the slide itself instead of to the current build. */
  setChangingOriginal(isChangingOriginal: boolean): void {
    this.isChangingOriginal = isChangingOriginal;
    this.editor.overlay.showSelection();
    void this.editor.propertiesPanel.update();
  }
}

function getFunctionName({ callee }: SiteInfo): string {
  return callee.split(".").at(-1)!;
}
