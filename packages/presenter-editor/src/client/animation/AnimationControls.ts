import {
  getAnimationTimings,
  getPresentationTimeline,
  getSlideTransitionDuration,
  type SlideObject,
} from "presenter";

import type {
  ComponentCall,
  ComponentOption,
  NewAnimation,
  SimpleAnimation,
  SiteId,
  ContentInterpolatorName,
} from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { Child, createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import { createMenuButton } from "../interface/menu";
import { createLocationButton, createTitle } from "../panel/panelParts";
import { findPart } from "../session/lists";
import { getHeldValue, getHolder } from "../session/objects";
import type { SelectedObject } from "../session/Selection";
import { getParagraphTexts } from "../text/styledText";
import { AnimationChoice, createChangeChoice, CreatorTiming } from "./AnimationEdits";
import {
  Animation,
  EASING_CHOICES,
  getEasingMember,
  getPartText,
  getParts,
  getContentInterpolator,
} from "./animations";
import { ANIMATION_FUNCTIONS, ARRAY_METHOD } from "./CurrentBuild";
import { createEasingPicker } from "./easingPicker";
import { Timeline, TimelineBuild, TimelinePart, TimelineVideo, Timing } from "./Timeline";
import { getBuildStart } from "./video";

/** How long new pauses are, in milliseconds */
const DEFAULT_PAUSE = 500;

/** What functions that take an animation's options accept, but that aren't about how it looks. */
const MINOR_ANIMATION_KEYS = new Set(["isKey", "notes", "reveals", "shortcut", "type"]);

/** The timeline, and the panel's section about the selected animation. */
export class AnimationControls {
  readonly timeline = new Timeline({
    addBuildButton: createMenuButton(
      [createIcon("plus")],
      "Add a build after this one",
      (close) => this.createMenu(true, close),
      "icon-button add-build",
    ),
    addPartButton: createMenuButton(
      [createIcon("plus"), "Animation"],
      "Add an animation that happens in this build",
      (close) => this.createMenu(false, close),
      "add-part",
    ),
    onSelectBuild: (index) => this.editor.navigation.goToBuild(index),
    onSelectPart: (index) => this.editor.build.choosePart(this.getPartIndex(index)),
    onMoveBuild: (from, to) => void this.editor.animations.moveBuild(from, to),
    onMovePart: (from, to) =>
      void this.editor.animations.movePart(this.getPartIndex(from), this.getPartIndex(to)),
    onMovePartToBuild: (index, buildIndex) =>
      void this.editor.animations.movePartToBuild(this.getPartIndex(index), buildIndex),
    onChangeTiming: (index, timing) => {
      const partIndex = this.getPartIndex(index);
      const creator = this.getCreatorTiming(partIndex);
      void (creator === null
        ? this.editor.animations.changeTiming(partIndex, timing)
        : this.editor.animations.changeCreatorTiming(partIndex, creator, timing));
    },
    onPlay: () =>
      this.editor.audio.isVideo
        ? this.editor.playback.togglePlaying()
        : this.editor.playback.playBuild(),
    onChangeLayout: ({ height, isVisible }) =>
      void this.editor.settings.save({
        ...(height !== undefined && { timelineHeight: height }),
        ...(isVisible !== undefined && { showTimeline: isVisible }),
      }),
    onSeek: (time) => this.editor.playback.seek(time),
    onChangeSlideDuration: (duration, keepLaterSlides) =>
      void this.editor.slideEdits.changeDuration(duration, keepLaterSlides),
    onSeekVideo: (videoTime) => this.editor.playback.seekVideo(videoTime),
    onRemoveMarker: (videoTime) => {
      this.editor.audio.removeMarker(videoTime);
      this.updateTimeline();
    },
  });

  /** The calls that create animations and have their own options, for the session they're from */
  private creatorCalls = new Map<SiteId, ComponentCall | null>();
  private creatorSession: unknown = null;

  constructor(private readonly editor: Editor) {}

  /** Returns where a group of animations that the timeline shows as one starts. */
  private getPartIndex(groupIndex: number): number {
    return this.editor.build.partGroups[groupIndex]!.startIndex;
  }

  updateTimeline(): void {
    const slide = this.editor.slide;
    if (slide === null) {
      return;
    }
    const builds = slide.animations.map((build, index): TimelineBuild => {
      const session = this.editor.session;
      const parts = getParts(build);
      const item = session && Array.isArray(build) && findPart(session.runtime, build, 0);
      const count = item ? item.count : parts.length;
      const { label, name } = this.editor.build.describeAnimations(parts.slice(0, count));
      const extra = parts.length > count ? ` +${parts.length - count}` : "";
      return {
        label: getPartText({ label, name }) + extra,
        canMove: this.editor.build.getBuild(index + 1)?.found.count === 1,
      };
    });
    const schedule = getAnimationTimings(
      slide.animations[this.editor.position.buildIndex - 1] ?? [],
    );
    const parts = this.editor.build.partGroups.map(({ count, startIndex }): TimelinePart => {
      const scheduled = schedule.slice(startIndex, startIndex + count);
      const { animation, startTime } = scheduled[0]!;
      const { type } = animation;
      const canTime = count === 1 && this.editor.build.getAnimationCall(animation) !== null;
      const creator = canTime ? null : this.getCreatorTiming(startIndex);
      const start = Math.min(...scheduled.map((part) => part.changeTime));
      const end = Math.max(...scheduled.map((part) => part.endTime));
      return {
        ...this.editor.build.describeAnimations(scheduled.map((part) => part.animation)),
        base: startTime,
        start,
        end,
        kind: start === end ? "change" : count === 1 && type === "Pause" ? "pause" : "animation",
        timings: creator
          ? creator.duration === null
            ? ["delay"]
            : ["duration", "delay"]
          : !canTime
            ? []
            : type === "Animate"
              ? ["duration", "delay"]
              : type === "Pause"
                ? ["duration"]
                : type === "Update" && "delay" in animation
                  ? ["delay"]
                  : [],
        canMove: this.editor.build.getEditablePart(startIndex) !== null,
      };
    });
    const { position, session } = this.editor;
    this.timeline.setVideo(this.getVideo());
    this.timeline.setTransition(
      session !== null && getSlideTransitionDuration(session.presentation, position.slideIndex) > 0,
    );
    const activeIndex = this.editor.build.partGroups.findIndex(
      ({ count, startIndex }) =>
        this.editor.build.activePartIndex !== null &&
        this.editor.build.activePartIndex >= startIndex &&
        this.editor.build.activePartIndex < startIndex + count,
    );
    this.timeline.update(
      builds,
      this.editor.position.buildIndex,
      parts,
      activeIndex === -1 ? null : activeIndex,
    );
  }

  /**
   * Returns the call that creates part of the current build, along with anything else in its
   * group, if it's a function with options for when its animations happen, like a library's
   * `behavior(character, { delay, duration })`. Options are loaded the first time, and the timeline is
   * updated once they're known.
   */
  private getCreatorTiming(partIndex: number): CreatorTiming | null {
    const { build, session, source } = this.editor;
    const animation = build.parts[partIndex];
    if (animation === undefined || build.getAnimationCall(animation) !== null) {
      return null;
    }
    const creator = source
      .getLocations(animation)
      .find(({ callee, library }) => library === null && !ARRAY_METHOD.test(callee));
    if (creator === undefined || creator.callee === "Slide") {
      return null;
    }
    if (this.creatorSession !== session) {
      this.creatorSession = session;
      this.creatorCalls = new Map();
    }
    const calls = this.creatorCalls;
    if (!calls.has(creator.id)) {
      calls.set(creator.id, null);
      void source.loadComponentCalls([creator]).then(([call]) => {
        if (call !== undefined && calls === this.creatorCalls) {
          calls.set(creator.id, call);
          this.updateTimeline();
        }
      });
      return null;
    }
    const call = calls.get(creator.id) ?? null;
    const delay = call && findTimingOption(call, "delay");
    if (!call || !delay) {
      return null;
    }
    const { count, startIndex } = build.getPartGroup(partIndex);
    const delays = build.parts
      .slice(startIndex, startIndex + count)
      .map((part) => ("delay" in part ? part.delay : 0));
    const stagger = ANIMATION_FUNCTIONS.has(call.name) ? delays.at(-1)! - delays[0]! : 0;
    return { call, delay, duration: findTimingOption(call, "duration"), stagger };
  }

  /** What the timeline shows about the slide's place in the video, if it's a video. */
  private getVideo(): TimelineVideo | null {
    const { audio, position, session, slide } = this.editor;
    if (!audio.isVideo || session === null || slide === null) {
      return null;
    }
    const { slides } = getPresentationTimeline(session.presentation);
    const { start, end } = slides[position.slideIndex] ?? { start: 0, end: 0 };
    return {
      slideStart: start,
      slideDuration: end - start,
      buildOffset: getBuildStart(session.presentation, position.slideIndex, position.buildIndex),
      waveform: audio.waveform,
      audioStart: audio.soundtrack?.start ?? null,
      markers: audio.markers,
      slideIndex: position.slideIndex,
    };
  }

  private createMenu(isNewBuild: boolean, close: () => void): Child[] {
    const selection = this.editor.selection.main;
    const createList = (title: string, choices: AnimationChoice[]) =>
      createElement("section", {}, [
        createElement("h3", {}, [title]),
        createElement(
          "ul",
          {},
          choices.map((choice) =>
            createElement("li", {}, [
              createElement(
                "button",
                {
                  title: choice.title,
                  onclick: () => {
                    close();
                    void this.editor.animations.add(choice, isNewBuild);
                  },
                },
                [choice.name],
              ),
            ]),
          ),
        ),
      ]);
    const pause: AnimationChoice = {
      name: "Pause",
      title: "Wait before whatever comes next",
      startKey: null,
      create: () => ({ type: "Pause", duration: DEFAULT_PAUSE }),
    };
    const pauseList = isNewBuild ? [] : [createList("Timing", [pause])];
    if (selection === null) {
      return [createElement("p", {}, ["Select an object to animate it."]), ...pauseList];
    }

    const { object } = selection;
    const simple = (
      type: Extract<NewAnimation["type"], SimpleAnimation>,
      name: string,
      title: string,
    ): AnimationChoice => ({
      name,
      title,
      startKey: type === "Draw" ? "drawn" : type === "FadeIn" || type === "Show" ? "opacity" : null,
      create: (reference) => ({ type, object: reference }),
    });
    const complete = (name: string, title: string, key: string, text: string): AnimationChoice => ({
      name,
      title,
      startKey: key,
      create: (reference) => ({
        type: "Animate",
        object: reference,
        properties: [{ key, text }],
        imports: [],
      }),
    });
    const methods = createElement("div");
    void this.addMethodChoices(selection, methods, createList);
    return [
      createElement("p", {}, [this.editor.source.getLabel(object)]),
      createList("Appear", [
        simple("FadeIn", "Fade in", "Fade in gradually"),
        simple("Show", "Show", "Appear all at once"),
        ...("drawn" in object
          ? [
              this.editor.build.canRevealObjects
                ? simple("Draw", "Draw", "Draw the outline")
                : complete("Draw", "Draw the outline", "drawn", "1"),
            ]
          : []),
        ...(object.objectType === "Text"
          ? [complete("Type", "Show one letter at a time", "length", "null")]
          : []),
        ...this.getParagraphChoices(object, isNewBuild),
      ]),
      createList("Change", [createChangeChoice([])]),
      ...(object.objectType === "Video"
        ? [
            createList("Video", [
              simple("PlayVideo", "Play", "Play the video from where it is"),
              simple("PauseVideo", "Pause", "Pause the video"),
            ]),
          ]
        : []),
      createList("Disappear", [
        simple("FadeOut", "Fade out", "Fade out gradually"),
        simple("Hide", "Hide", "Disappear all at once"),
      ]),
      methods,
      ...pauseList,
    ];
  }

  /** Returns choices that show a text's paragraphs one at a time, if it has more to show. */
  private getParagraphChoices(object: SlideObject, isNewBuild: boolean): AnimationChoice[] {
    // Text from versions of Presenter.js before `paragraphs` was introduced doesn't have it
    if (object.objectType !== "Text" || !("paragraphs" in object) || this.editor.slide === null) {
      return [];
    }
    const key = "paragraphs";
    const count = getParagraphTexts(
      this.editor.source.getShownContent(object as unknown as Record<string, unknown>),
    ).length;
    const { buildIndex } = this.editor.position;
    const { isAnimation, props } = getHolder(this.editor.slide, buildIndex, object, key);
    const value = props[key];
    // Text that starts out with all of its paragraphs is hidden first, like objects that fade in
    const isHiddenFirst = !isAnimation && value === null;
    const shown = isHiddenFirst ? 0 : typeof value === "number" ? Math.floor(value) : count;
    if (shown >= count) {
      return [];
    }

    const choose = (name: string, title: string, counts: number[]): AnimationChoice => ({
      name,
      title,
      startKey: isHiddenFirst ? key : null,
      create: (reference) => ({
        type: "Animate",
        object: reference,
        properties: [{ key, text: String(counts[0]) }],
        laterBuilds: counts.slice(1).map((later) => [{ key, text: String(later) }]),
        // Bullets usually appear all at once, rather than fading in
        isInstant: true,
        imports: [],
      }),
    });
    const next = shown + 1;
    const remaining = Array.from({ length: count - shown }, (_, index) => next + index);
    return [
      choose("Next paragraph", `Show paragraph ${next}`, [next]),
      ...(isNewBuild && remaining.length > 1
        ? [
            choose(
              "Each paragraph",
              `Show paragraphs ${next} to ${count}, each in a build of its own`,
              remaining,
            ),
          ]
        : []),
    ];
  }

  /** Adds a component's own animations to a menu, and behaviors from libraries that suit it. */
  private async addMethodChoices(
    selection: SelectedObject,
    element: HTMLElement,
    createList: (title: string, choices: AnimationChoice[]) => HTMLElement,
  ): Promise<void> {
    const call = await this.editor.source.loadSlideTarget(this.editor.slide!);
    if (call === undefined) {
      return;
    }
    try {
      const object = this.editor.source.getReference(selection);
      const methods = await api.getAnimationMethods({ slide: call.id, object });
      const libraries = [...new Set(methods.map(({ library }) => library))];
      element.replaceChildren(
        ...libraries.map((library) =>
          createList(
            library === null ? "From this component" : `From ${library}`,
            methods
              .filter((method) => method.library === library)
              .map(({ description, name }) => ({
                name,
                title: description,
                startKey: null,
                create: (): NewAnimation => ({ type: "method", object, name }),
              })),
          ),
        ),
      );
    } catch (error) {
      // Everything else in the menu still works
      console.warn(error);
    }
  }

  /** Lists what can be changed about the part of the build that's selected. */
  async createSection(): Promise<HTMLElement[]> {
    const animation = this.editor.build.activeAnimation;
    const partIndex = this.editor.build.activePartIndex;
    if (animation === null || partIndex === null) {
      return [];
    }
    const { buildIndex } = this.editor.position;
    const call = this.editor.build.getAnimationCall(animation);
    const locations = this.editor.source
      .getLocations(animation)
      .filter(({ library }) => library === null);
    // Other code that creates animations can have its own options, like a component's functions
    const creators = locations.filter(({ callee }) => !ARRAY_METHOD.test(callee));
    const otherCalls =
      call === null ? await this.editor.source.loadComponentCalls(creators.slice(0, 1)) : [];
    const location = call ?? locations[0];
    const isWholeBuild = this.editor.build.partGroups.length === 1;
    const part = isWholeBuild ? null : this.editor.build.getEditablePart(partIndex);
    const canRemove = isWholeBuild
      ? this.editor.build.getBuild(buildIndex) !== null
      : part !== null;
    const group = this.editor.build.getPartGroup(partIndex);
    const { name } = this.editor.build.describeAnimations(
      this.editor.build.parts.slice(group.startIndex, group.startIndex + group.count),
    );
    const isChanging = this.editor.build.changedAnimation !== null;
    const canChange =
      "object" in animation &&
      animation.object === this.editor.selection.main?.object &&
      this.editor.build.canChangeProperties(animation);
    return [
      createTitle(`${name} in build ${buildIndex}`, [
        {
          icon: "joinPreviousBuild",
          title: "Join previous build, so that this happens along with it",
          onClick: () => void this.editor.animations.joinPreviousBuild(),
          isEnabled: buildIndex > 1 && this.editor.build.getBuild(buildIndex)?.found.count === 1,
        },
        {
          icon: "moveToNewBuild",
          title: "Move to new build, after this one",
          onClick: () => void this.editor.animations.movePartToBuild(partIndex, null),
          isEnabled: part !== null,
        },
        {
          icon: "trash",
          title:
            part !== null && part.count > 1 ? `Remove all ${part.count}` : "Remove this animation",
          onClick: () => void this.editor.animations.remove(partIndex),
          isEnabled: canRemove,
        },
      ]),
      ...(location === undefined ? [] : [createLocationButton(location)]),
      ...(call === null ? [] : [this.createTimingList(animation, partIndex)]),
      ...otherCalls.flatMap((otherCall) => {
        const options = otherCall.options.filter(
          (option) => !MINOR_ANIMATION_KEYS.has(option.name),
        );
        return this.editor.propertiesPanel.options.createSections({
          call: { ...otherCall, options },
          getOwner: () => this.editor.build.activeAnimation,
          heading: `${otherCall.name} options`,
          getOrder: () => 0,
        });
      }),
      ...(canChange ? [this.createTargetChooser(isChanging)] : []),
    ];
  }

  /** Lets changes to the selected object go to the current build, or to how the object starts. */
  private createTargetChooser(isChanging: boolean): HTMLElement {
    const createTab = (label: string, isOn: boolean) =>
      createElement(
        "button",
        {
          ariaPressed: String(isOn),
          onclick: () => isOn || this.editor.build.setChangingOriginal(isChanging),
        },
        [label],
      );
    return createElement("div", { className: "tabs change-target", role: "group" }, [
      createTab("Change this build", isChanging),
      createTab("Change start state", !isChanging),
    ]);
  }

  private createTimingList(animation: Animation, partIndex: number): HTMLElement {
    const createRow = (name: string, title: string, input: HTMLElement) => {
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      input.setAttribute("aria-label", label);
      return [createElement("dt", { title }, [label]), createElement("dd", { title }, [input])];
    };
    const createTimeInput = (key: Timing["key"], value: number) => {
      const input = createElement("input", {
        type: "number",
        min: "0",
        step: "any",
        value: String(value),
        onchange: () => {
          const newValue = input.valueAsNumber;
          if (newValue >= 0 && newValue !== value) {
            void this.editor.animations.changeTiming(partIndex, { key, value: newValue });
          }
        },
      });
      return input;
    };
    const rows: HTMLElement[] = [];
    if (animation.type !== "Update") {
      const { duration } = animation;
      rows.push(...createRow("duration", "In milliseconds", createTimeInput("duration", duration)));
    }
    if (animation.type === "Animate") {
      const { block, delay, easing } = animation;
      const member = getEasingMember(easing);
      const select = createEasingPicker(
        EASING_CHOICES,
        member,
        (chosen) =>
          void this.editor.animations.setOption(
            partIndex,
            "easing",
            `Easing.${chosen}`,
            ["Easing"],
            (changed) => changed.type === "Animate" && getEasingMember(changed.easing) === chosen,
          ),
      );
      const checkbox = createElement("input", {
        type: "checkbox",
        checked: block,
        onchange: () =>
          void this.editor.animations.setOption(
            partIndex,
            "block",
            String(checkbox.checked),
            [],
            (changed) => changed.type === "Animate" && changed.block === checkbox.checked,
          ),
      });
      const call = this.editor.build.getAnimationCall(animation)!;
      const isCopied = (this.editor.session!.runtime.callCounts.get(call.id) ?? 1) > 1;
      const contentInput = this.createContentChangeInput(animation, partIndex);
      rows.push(
        // Copies often have a different delay each, which changing them all would lose
        ...(isCopied ? [] : createRow("delay", "In milliseconds", createTimeInput("delay", delay))),
        ...createRow("easing", "How the speed changes", select),
        ...(contentInput === null
          ? []
          : animation.object.objectType === "Equation"
            ? createRow("equation", "How the equation changes", contentInput)
            : createRow("text", "How the text changes", contentInput)),
        ...createRow("wait", "Finish this before starting whatever comes next", checkbox),
      );
    }
    return createElement("dl", {}, rows);
  }

  /**
   * Creates a choice of how an animation that changes text or an equation does it. Returns null if
   * the animation doesn't change what either one shows.
   */
  private createContentChangeInput(animation: Animation, partIndex: number): HTMLElement | null {
    const choices = this.getContentChoices(animation);
    if (choices === null) {
      return null;
    }
    const current = getContentInterpolator(animation);
    if (current === "custom") {
      return createElement(
        "select",
        {
          disabled: true,
          title: "This animation has an interpolator of its own, so it can only be changed in code",
        },
        [createElement("option", { selected: true }, ["Custom"])],
      );
    }
    const select = createElement(
      "select",
      {
        onchange: () => {
          const choice = choices[select.selectedIndex];
          if (choice !== undefined && choice.value !== current) {
            void this.editor.animations.setContentInterpolator(partIndex, choice.value);
          }
        },
      },
      choices.map(({ name, title, value }) =>
        createElement("option", { selected: value === current, title }, [name]),
      ),
    );
    return select;
  }

  /**
   * Returns the ways that an animation can change what an object shows, starting with the usual one.
   * Text fades from the old text to the new, or is erased and typed, or changes all at once. Numbers
   * count instead of fading. The parts that equations share move, or else they fade too.
   */
  private getContentChoices(animation: Animation): ContentChoice[] | null {
    const { position, slide } = this.editor;
    if (animation.type !== "Animate" || slide === null) {
      return null;
    }
    const { object } = animation;
    const props = animation.props as Record<string, unknown>;
    if (object.objectType === "Equation" && "latex" in props) {
      return [
        { value: null, name: "Match", title: "Move the parts that both equations have" },
        { value: "fadeEquation", name: "Fade", title: "Fade the old equation out and the new in" },
      ];
    }
    if (object.objectType !== "Text" || !("text" in props || "value" in props)) {
      return null;
    }
    const before = getHeldValue(
      getHolder(slide, position.buildIndex - 1, object, "value"),
      "value",
    );
    const isCounting = typeof props["value"] === "number" && typeof before === "number";
    return [
      isCounting
        ? { value: null, name: "Count", title: "Count from one number to the other" }
        : { value: null, name: "Fade", title: "Fade the old text out and the new text in" },
      { value: "retypeText", name: "Retype", title: "Erase what changes, then type the rest" },
      { value: "switchText", name: "Instant", title: "Change the text as soon as this starts" },
    ];
  }
}

/** A way for an animation to change what an object shows. */
interface ContentChoice {
  /** The interpolator that does it, or null for how animations usually do */
  readonly value: ContentInterpolatorName | null;
  readonly name: string;
  readonly title: string;
}

/**
 * Returns an option that says when a function's animations happen, if it's a number that the
 * timeline can set: one that isn't set yet, or is set to a number. Code like `delay: start + 200`
 * is left for the code.
 */
function findTimingOption(call: ComponentCall, key: "delay" | "duration"): ComponentOption | null {
  const option = call.options.find(
    ({ name, path, type }) => name === key && path.length === 2 && type.kind === "number",
  );
  const text = option?.text ?? null;
  const isNumber = text === null || /^\d+(\.\d+)?$/.test(text.trim());
  return option !== undefined && isNumber ? option : null;
}
