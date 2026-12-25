import { getAnimationParts, type SlideObject } from "presenter";

import type {
  AnimationPlace,
  Change,
  ComponentCall,
  ComponentOption,
  HistoryState,
  ListItem,
  NewAnimation,
  ObjectReference,
  ContentInterpolatorName,
} from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { getPropertySource, getRemoval } from "../edits/planEdit";
import type { PropertyValues } from "../edits/PropertyEdits";
import { getHolder, getObjectAtPath } from "../session/objects";
import { getValueCode } from "../edits/valueCode";
import { areEqual, VISIBILITY_KEYS } from "../values";
import { Animation, getBaseAfter, getParts, getContentInterpolator } from "./animations";
import type { FoundBuild } from "./CurrentBuild";
import type { Timing } from "./Timeline";
import { getBuildStart } from "./video";

/**
 * The call in the presentation's code that creates some animations, like a library's `behavior(character)`,
 * and its options that say when they start and how long they last. A function that takes those
 * is expected to start its animations `delay` after the build does, and finish `duration` later.
 */
export interface CreatorTiming {
  readonly call: ComponentCall;
  readonly delay: ComponentOption;
  readonly duration: ComponentOption | null;
  /** How long after the first animation the last one starts, if the duration is only for each one */
  readonly stagger: number;
}

/** A kind of animation to choose from. */
export interface AnimationChoice {
  readonly name: string;
  readonly title: string;
  /** A property that has to start at zero for the animation to do anything */
  readonly startKey: string | null;
  readonly create: (object: ObjectReference) => NewAnimation;
}

/** Changes a slide's animations. */
export class AnimationEdits {
  constructor(private readonly editor: Editor) {}

  add(choice: AnimationChoice, isNewBuild: boolean): Promise<void> {
    return this.editor.edits.run(() => this.insert(choice, isNewBuild));
  }

  /** Undoes the last change to an object, and makes it in the current build instead. */
  animateInstead(values: PropertyValues): Promise<void> {
    return this.editor.edits.run(async () => {
      const didUndo = await this.editor.edits.send(api.undo, { isCorrect: () => true });
      if (didUndo) {
        // Animating to text replaces a number by itself
        const properties = Object.entries(values).filter(
          ([key, value]) => !(key === "value" && value === null && "text" in values),
        );
        await this.insert(createChangeChoice(properties), false);
      }
    });
  }

  /** Removes part of the current build, or all of it if there isn't an index. */
  remove(partIndex: number | null): Promise<void> {
    return this.editor.edits.run(async () => {
      const { build, edits, messages, position, slide } = this.editor;
      const { buildIndex, slideIndex } = position;
      const current = build.getBuild(buildIndex);
      const isWholeBuild = build.partGroups.length === 1;
      const part = partIndex === null || isWholeBuild ? null : build.getEditablePart(partIndex);
      if (slide === null || buildIndex === 0) {
        return;
      }
      if (current === null || (part === null && partIndex !== null && !isWholeBuild)) {
        messages.showNote("This is created by other code, so it can’t be removed here.");
        return;
      }
      const { found, isList, item } = current;
      const removed =
        part === null
          ? getAnimationParts(
              slide.animations.slice(found.startIndex, found.startIndex + found.count),
            )
          : build.parts.slice(part.startIndex, part.startIndex + part.count);
      const changes = await this.planEnd(removed);
      const partCount = getAnimationParts(slide.animations).length - removed.length;
      const didSucceed = await edits.send(
        () =>
          api.removeAnimations({
            animations: [{ build: { item, isList }, part: part?.item ?? null }],
            changes,
          }),
        {
          isCorrect: ({ presentation }) =>
            getAnimationParts(presentation.slides[slideIndex]!.animations).length === partCount,
          position: { slideIndex, buildIndex: part === null ? found.startIndex : buildIndex },
          partIndex: null,
        },
      );
      if (didSucceed && (part ?? found).count > 1) {
        messages.showNote(`Removed ${removed.length} animations that the same code creates.`);
      }
    });
  }

  moveBuild(from: number, to: number): Promise<void> {
    return this.editor.edits.run(async () => {
      const build = this.editor.build.getBuild(from);
      const target = this.editor.build.getBuild(to);
      if (build === null || target === null || build.item.index === target.item.index) {
        return;
      }
      const { count, startIndex } = target.found;
      const buildIndex = (to > from ? startIndex + count - build.found.count : startIndex) + 1;
      await this.rearrange(() => api.moveItem(build.item, target.item.index), buildIndex, null);
    });
  }

  movePart(from: number, to: number): Promise<void> {
    return this.editor.edits.run(async () => {
      const { build, position } = this.editor;
      build.selectPart(from);
      const part = build.getEditablePart(from);
      const target = build.getEditablePart(to);
      if (part === null || target === null || part.item.index === target.item.index) {
        return;
      }
      const partIndex =
        to > from ? target.startIndex + target.count - part.count : target.startIndex;
      await this.rearrange(
        () => api.moveItem(part.item, target.item.index),
        position.buildIndex,
        partIndex,
      );
    });
  }

  /** Moves part of the current build to the end of another one, or to a new one after this. */
  movePartToBuild(partIndex: number, buildIndex: number | null): Promise<void> {
    return this.editor.edits.run(async () => {
      const { build, messages, position } = this.editor;
      build.selectPart(partIndex);
      const current = build.getBuild(position.buildIndex);
      const isWholeBuild = build.partGroups.length === 1;
      const part = isWholeBuild ? null : build.getEditablePart(partIndex);
      if (current === null || (part === null && (!isWholeBuild || buildIndex === null))) {
        messages.showNote(
          isWholeBuild
            ? "This is already in a build of its own."
            : "This is created along with other animations, so it can only be moved in the code.",
        );
      } else if (buildIndex === null) {
        const place: AnimationPlace = { type: "build", after: current.item };
        await this.moveAnimation(current, part!.item, place, position.buildIndex + 1, 0);
      } else {
        await this.moveToBuild(current, part?.item ?? null, buildIndex);
      }
    });
  }

  joinPreviousBuild(): Promise<void> {
    return this.editor.edits.run(async () => {
      const { buildIndex } = this.editor.position;
      const build = this.editor.build.getBuild(buildIndex);
      if (build !== null) {
        await this.moveToBuild(build, null, buildIndex - 1);
      }
    });
  }

  changeTiming(partIndex: number, { key, value }: Timing): Promise<void> {
    return this.setOption(partIndex, key, String(value), [], (animation) =>
      areEqual((animation as unknown as Record<string, unknown>)[key], value),
    );
  }

  /** Changes when the animations that a function creates happen, through its options. */
  changeCreatorTiming(
    partIndex: number,
    { call, delay, duration, stagger }: CreatorTiming,
    { key, value }: Timing,
  ): Promise<void> {
    const option = key === "delay" ? delay : duration;
    if (option === null) {
      return Promise.resolve();
    }
    return this.editor.edits.run(async () => {
      const { build, edits, messages, playback, session } = this.editor;
      build.selectPart(partIndex);
      const copyCount = session!.runtime.callCounts.get(call.site) ?? 1;
      const didSucceed = await edits.send(
        () =>
          api.setOption({
            site: call.site,
            path: option.path,
            value: key === "duration" ? Math.max(value - stagger, 0) : value,
          }),
        // Only the function knows what its options do, so this can only check that it still works
        { isCorrect: () => true, partIndex },
      );
      if (!didSucceed) {
        return;
      }
      if (copyCount > 1) {
        messages.showNote(`Changed all ${copyCount} animations that use this code.`);
      }
      playback.playBuild();
    });
  }

  /** Changes an option of part of the current build, given code for its value. */
  setOption(
    partIndex: number,
    key: string,
    text: string,
    imports: string[],
    isCorrect: (animation: Animation) => boolean,
  ): Promise<void> {
    return this.editor.edits.run(async () => {
      const { build, edits, messages, playback, position, session } = this.editor;
      build.selectPart(partIndex);
      const animation = build.parts[partIndex];
      const call = animation && build.getAnimationCall(animation);
      if (!call) {
        return;
      }
      const { buildIndex, slideIndex } = position;
      const copyCount = session!.runtime.callCounts.get(call.id) ?? 1;
      const didSucceed = await edits.send(
        () => api.setAnimationOption({ site: call.id, key, text, imports }),
        {
          isCorrect: ({ presentation }) => {
            const parts = getParts(presentation.slides[slideIndex]!.animations[buildIndex - 1]);
            const changed = parts[partIndex];
            return changed !== undefined && isCorrect(changed);
          },
          partIndex,
        },
      );
      if (!didSucceed) {
        return;
      }
      if (copyCount > 1) {
        messages.showNote(`Changed all ${copyCount} animations that use this code.`);
      }
      playback.playBuild();
    });
  }

  /**
   * Changes how part of the current build changes text or an equation: in the usual way, or with one
   * of Presenter.js's interpolators for them.
   */
  setContentInterpolator(
    partIndex: number,
    interpolator: ContentInterpolatorName | null,
  ): Promise<void> {
    return this.editor.edits.run(async () => {
      const { build, edits, messages, playback, position, session } = this.editor;
      build.selectPart(partIndex);
      const animation = build.parts[partIndex];
      const call = animation && build.getAnimationCall(animation);
      if (!call) {
        return;
      }
      const { buildIndex, slideIndex } = position;
      const copyCount = session!.runtime.callCounts.get(call.id) ?? 1;
      const didSucceed = await edits.send(
        () => api.setContentInterpolator({ site: call.id, interpolator }),
        {
          isCorrect: ({ presentation }) => {
            const parts = getParts(presentation.slides[slideIndex]!.animations[buildIndex - 1]);
            const changed = parts[partIndex];
            return changed !== undefined && getContentInterpolator(changed) === interpolator;
          },
          partIndex,
        },
      );
      if (!didSucceed) {
        return;
      }
      if (copyCount > 1) {
        messages.showNote(`Changed all ${copyCount} animations that use this code.`);
      }
      playback.playBuild();
    });
  }

  // Parts of the actions above, for when it's already their turn

  private async insert(choice: AnimationChoice, isNewBuild: boolean): Promise<void> {
    const { build, edits, messages, playback, position, selection, slide, source } = this.editor;
    const { main } = selection;
    if (slide === null) {
      return;
    }
    const call = await source.loadSlideTarget(slide);
    if (main !== null) {
      await source.loadSources([main.object]);
    }
    const target = this.getPlace(isNewBuild);
    if (call === undefined || target === null) {
      messages.showNote(
        "This slide’s animations are created by other code, so they can’t be changed here.",
      );
      return;
    }

    const { startKey } = choice;
    const { buildIndex, partIndex, place } = target;
    const animation = choice.create(
      main === null ? { calls: [], item: null } : source.getReference(main),
    );
    const isRevealed =
      animation.type === "Show"
        ? build.canShowRevealObjects
        : build.canRevealObjects && (animation.type === "FadeIn" || animation.type === "Draw");
    const start =
      startKey === null || main === null
        ? null
        : this.planStart(main.object, startKey, buildIndex, isRevealed);
    const { slideIndex } = position;
    const partCount = getAnimationParts(slide.animations).length;
    const delay = this.getDelayAtPlayhead(animation, isNewBuild, buildIndex, partIndex);
    const didSucceed = await edits.send(
      () =>
        api.addAnimation({
          slide: call.id,
          animation,
          place,
          changes: start?.changes ?? [],
          ...(delay !== null && { delay }),
        }),
      {
        isCorrect: ({ presentation }) => {
          const object = main && getObjectAtPath(presentation, main.path);
          return (
            getAnimationParts(presentation.slides[slideIndex]!.animations).length > partCount &&
            (!start?.changes || (object as Record<string, unknown> | null)?.[startKey!] === 0)
          );
        },
        position: { slideIndex, buildIndex },
        partIndex,
        // A function can return no animations, like a move to where something already is
        ...(animation.type === "method" && {
          failure: `${animation.name} didn’t add any animations as it is, so it was undone. Add it in the code with its options set instead.`,
        }),
      },
    );
    if (!didSucceed) {
      return;
    }
    const { activeAnimation } = build;
    const isEmpty =
      activeAnimation !== null &&
      "props" in activeAnimation &&
      Object.keys(activeAnimation.props).length === 0;
    if (start !== null && start.changes === null) {
      messages.showNote(
        "This object is already visible, and shares its code with others, so it couldn’t be hidden beforehand.",
      );
    } else if (isEmpty) {
      messages.showNote(
        `Now move, resize, or change this object to how it should be after build ${buildIndex}.`,
      );
    }
    playback.playBuild();
  }

  /**
   * In a video, a new part of a build starts at the playhead, so returns how long it waits after the
   * parts before it to start there. Returns null for it to start as usual, which pauses always do.
   * Other functions that return animations only use it if they take a `delay` option.
   */
  private getDelayAtPlayhead(
    animation: NewAnimation,
    isNewBuild: boolean,
    buildIndex: number,
    partIndex: number,
  ): number | null {
    const { audio, playback, position, session, slide } = this.editor;
    const { cursor } = playback;
    if (
      !audio.isVideo ||
      isNewBuild ||
      cursor === null ||
      session === null ||
      slide === null ||
      animation.type === "Pause"
    ) {
      return null;
    }
    const base = getBaseAfter(slide.animations[buildIndex - 1], partIndex);
    return Math.max(
      0,
      Math.round(
        cursor - getBuildStart(session.presentation, position.slideIndex, buildIndex) - base,
      ),
    );
  }

  /** Returns where a new animation goes, and where it'll be, or null if there isn't anywhere. */
  private getPlace(
    isNewBuild: boolean,
  ): { place: AnimationPlace; buildIndex: number; partIndex: number } | null {
    const { build } = this.editor;
    const { buildIndex } = this.editor.position;
    if (isNewBuild && buildIndex === 0) {
      return { place: { type: "build", after: null }, buildIndex: 1, partIndex: 0 };
    }
    const current = build.getBuild(buildIndex);
    if (current === null || (!isNewBuild && current.found.count > 1)) {
      return null;
    }
    const { found, isList, item } = current;
    if (isNewBuild) {
      const place: AnimationPlace = { type: "build", after: item };
      return { place, buildIndex: found.startIndex + found.count + 1, partIndex: 0 };
    }
    const after =
      build.activePartIndex === null ? null : build.getEditablePart(build.activePartIndex);
    return {
      place: { type: "part", build: { item, isList }, after: after?.item ?? null },
      buildIndex,
      partIndex: after === null ? build.parts.length : after.startIndex + after.count,
    };
  }

  /**
   * Works out how to make an object start out hidden, so that an animation can show it. Returns
   * null if it's hidden already, if the animation hides it until then by itself, or if an earlier
   * animation changes whether it is. There aren't any changes if it can't be hidden without hiding
   * others too.
   */
  private planStart(
    object: SlideObject,
    key: string,
    buildIndex: number,
    isRevealed: boolean,
  ): { changes: Change[] | null } | null {
    const { propertyEdits, slide } = this.editor;
    const isAnimated = getHolder(slide!, buildIndex - 1, object, key).isAnimation;
    const value = (object as unknown as Record<string, unknown>)[key];
    if (isAnimated || value === 0 || (isRevealed && value === 1)) {
      return null;
    }
    return { changes: propertyEdits.planOwnEdit(object, { [key]: 0 })?.changes ?? null };
  }

  /** Returns changes that show objects again if nothing is left to show them. */
  private async planEnd(removed: Animation[]): Promise<Change[]> {
    const { session, slide, source } = this.editor;
    const remaining = getAnimationParts(slide!.animations).filter(
      (animation) => !removed.includes(animation),
    );
    // The same code can be for several objects, and only needs to change once
    const changes = new Map<string, Change>();
    for (const animation of removed) {
      if (!("object" in animation)) {
        continue;
      }
      const { object } = animation;
      const props = object as unknown as Record<string, unknown>;
      const isShownLater = (key: string) =>
        remaining.some(
          (other) =>
            "object" in other &&
            other.object === object &&
            key in other.props &&
            (other.props as Record<string, unknown>)[key] !== 0,
        );
      const keys = VISIBILITY_KEYS.filter(
        (key) => key in animation.props && props[key] === 0 && !isShownLater(key),
      );
      if (keys.length > 0) {
        await source.loadSources([object]);
      }
      for (const key of keys) {
        const keySource = getPropertySource(
          session!.runtime,
          source.traces.get(object)?.[key],
          { source: object, props, isAnimation: false },
          key,
          false,
        );
        const removal = getRemoval(keySource, "0");
        if (removal !== null) {
          changes.set(JSON.stringify(removal), removal);
        }
      }
    }
    return [...changes.values()];
  }

  /** Moves part of the current build to the end of another one, or all of it if it's null. */
  private async moveToBuild(
    build: FoundBuild,
    part: ListItem | null,
    buildIndex: number,
  ): Promise<void> {
    const { messages, position, slide } = this.editor;
    const target = this.editor.build.getBuild(buildIndex);
    if (target === null || target.found.count > 1 || build.found.count > 1) {
      messages.showNote("These builds are created by other code, so they can’t be combined here.");
      return;
    }
    const { isList, item } = target;
    const place: AnimationPlace = { type: "part", build: { item, isList }, after: null };
    // The build goes away if there's nothing left in it
    const isRemoved = part === null && buildIndex > position.buildIndex;
    const partIndex = getParts(slide!.animations[buildIndex - 1]).length;
    await this.moveAnimation(build, part, place, buildIndex - (isRemoved ? 1 : 0), partIndex);
  }

  private async moveAnimation(
    { isList, item }: FoundBuild,
    part: ListItem | null,
    place: AnimationPlace,
    buildIndex: number,
    partIndex: number,
  ): Promise<void> {
    const call = await this.editor.source.loadSlideTarget(this.editor.slide!);
    if (call !== undefined) {
      await this.rearrange(
        () => api.moveAnimation({ slide: call.id, build: { item, isList }, part, place }),
        buildIndex,
        partIndex,
      );
    }
  }

  /** Changes the order of animations, or which builds they're in, and then shows one of them. */
  private async rearrange(
    request: () => Promise<HistoryState>,
    buildIndex: number,
    partIndex: number | null,
  ): Promise<void> {
    const { slideIndex } = this.editor.position;
    const partCount = getAnimationParts(this.editor.slide!.animations).length;
    await this.editor.edits.send(request, {
      isCorrect: ({ presentation }) =>
        getAnimationParts(presentation.slides[slideIndex]!.animations).length === partCount,
      position: { slideIndex, buildIndex },
      partIndex,
    });
  }
}

/** Creates a choice that changes an object to have some values, or any that are chosen later. */
export function createChangeChoice(properties: [key: string, value: unknown][]): AnimationChoice {
  const codes = properties.flatMap(([key, value]) => {
    const code = getValueCode(key, value);
    return code ? [{ key, ...code }] : [];
  });
  return {
    name: "Move or change",
    title: "Change this object’s position, size, color, or anything else about it",
    startKey: null,
    create: (reference) => ({
      type: "Animate",
      object: reference,
      properties: codes.map(({ key, text }) => ({ key, text })),
      imports: codes.flatMap(({ imports }) => imports),
    }),
  };
}
