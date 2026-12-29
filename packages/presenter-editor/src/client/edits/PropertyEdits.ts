import type { NumberFormat, SlideObject, TextContent } from "presenter";

import { planParagraphBuilds } from "../animation/paragraphBuilds";
import { FRAME_TOLERANCE, getBuildStart } from "../animation/video";
import { api } from "../api";
import { Edge, getAlignment, getDistribution } from "../canvas/alignment";
import { getMovement } from "../canvas/handles";
import type { Bounds, Point } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { OMITTED_KEYS } from "../session/objectKinds";
import { getAnimations, getHeldValue, getHolder, getObjectAtPath } from "../session/objects";
import type { Session } from "../session/PresentationFrame";
import type { SelectedObject } from "../session/Selection";
import { getTextValue, isPercentFormat, simplifyFormat } from "../text/numberText";
import { areEqual, shiftDecimal, simplifyNumber } from "../values";
import {
  CALCULATED_SETTINGS,
  DRAG_SETTINGS,
  EditSettings,
  getPropertySource,
  INPUT_SETTINGS,
  planEdit,
  PlannedEdit,
  PropertySource,
  Target,
} from "./planEdit";
import {
  getContentTargets,
  getFormatTargets,
  getUnusedFormatTargets,
  isPlainNumber,
  TEXT_KEYS,
  TextHolder,
} from "./textTargets";
import { getValueCode } from "./valueCode";

/** New values for an object's properties, by their names. */
export type PropertyValues = Record<string, unknown>;

interface ObjectChange {
  readonly selected: SelectedObject;
  readonly values: PropertyValues;
}

type Plan = NonNullable<ReturnType<typeof planEdit>>;

/** How different a property can be from what an edit was meant to change it to. */
const EXPECTED_TOLERANCE = 0.01;
/** The smallest movement that does anything, in pixels on the canvas. */
const MINIMUM_MOVEMENT = 0.5;

/** Changes the properties of what's selected, affecting as little else as possible. */
export class PropertyEdits {
  constructor(private readonly editor: Editor) {}

  /** Changes the selected object to have values that were typed or chosen. */
  change(values: PropertyValues): void {
    void this.editor.edits.run(() => this.changeSelected([values], INPUT_SETTINGS), {
      key: `change ${Object.keys(values).join()}`,
    });
  }

  /**
   * Changes the number that the selected text shows. Text that doesn't show one yet becomes a
   * number, like `Text(85)`, and clearing the number turns it back into text that says what the
   * number did, in whatever gives it the number, like an animation.
   */
  changeTextValue(value: number | null): void {
    const { selection, source } = this.editor;
    const object = selection.main?.object;
    if (object === undefined) {
      return;
    }
    const state = source.getEditedState(object);
    if (value !== null) {
      this.change({ value });
    } else if (getTextValue(state) !== null) {
      this.change({ text: source.getShownContent(state), value: null });
    }
  }

  /**
   * Changes how the selected text writes its number. A number like 85 is meant as 85% when its
   * format becomes a percentage, which is 0.85 in the code, so it's divided by 100 in the same edit.
   */
  changeTextFormat(format: NumberFormat | null): void {
    const { edits, messages, selection, source } = this.editor;
    const object = selection.main?.object;
    if (object === undefined) {
      return;
    }
    void edits.run(
      async () => {
        await source.loadSources([object]);
        const state = source.getEditedState(object);
        const value = getTextValue(state);
        const isPercent = isPercentFormat(format) && !isPercentFormat(state["format"]);
        const scaled = isPercent ? this.getScaledHolders(object) : [];
        const isScaled = value !== null && scaled !== null && scaled.length > 0;
        const didChange = await this.changeSelected(
          [{ format, ...(isScaled && { value: shiftDecimal(value, -2) }) }],
          INPUT_SETTINGS,
        );
        if (didChange && scaled === null) {
          messages.showNote(
            "This number couldn’t be divided by 100 here. As a percentage, 1 is 100%.",
          );
        }
      },
      { key: "change format" },
    );
  }

  /**
   * Returns what gives a text object the numbers that become 100 times as large when its format
   * becomes a percentage, if they need to be divided to make up for it. There aren't any if they
   * could be fractions already, since none is more than 1. Returns null if they need to be divided
   * but some of them can't be, like ones that come from other code.
   */
  private getScaledHolders(object: SlideObject): TextHolder[] | null {
    const { slide, source } = this.editor;
    const context = source.getTextContext();
    const { holder } = source.getFormatHolder(object);
    const animations = getAnimations(slide!, object);
    // The format stays the same until an animation changes it
    const later = holder.isAnimation
      ? animations.slice(animations.findIndex((animation) => animation === holder.source) + 1)
      : animations;
    const end = later.findIndex(({ props }) => "format" in props);
    const holders = [
      holder,
      ...(end === -1 ? later : later.slice(0, end)).map((animation) => ({
        source: animation,
        props: animation.props as Record<string, unknown>,
        isAnimation: true,
      })),
    ]
      .filter(({ props }) => getTextValue(props) !== null)
      .map((other) => source.getTextHolder(other));
    const current = getTextValue(source.getEditedState(object));
    // An animation that only sets a format is for a number from before it, in another format
    const isEarlier = holder.isAnimation && getTextValue(holder.props) === null;
    const numbers = holders.map((other) => getTextValue(other.holder.props)!);
    if (
      [...numbers, ...(isEarlier ? [current ?? 0] : [])].every((number) => Math.abs(number) <= 1)
    ) {
      return [];
    }
    const canScale = !isEarlier && holders.every((other) => isPlainNumber(context, other));
    return canScale ? holders : null;
  }

  align(edge: Edge): Promise<void> {
    return this.moveSelected((boxes) => getAlignment(boxes, edge));
  }

  distribute(axis: "x" | "y"): Promise<void> {
    return this.moveSelected((boxes) => getDistribution(boxes, axis));
  }

  // Actions for the edit queue

  /**
   * Changes each selected object, starting with the main one, as a single edit. Returns whether
   * they were changed.
   */
  async changeSelected(values: PropertyValues[], settings: EditSettings): Promise<boolean> {
    const changes = this.editor.selection
      .getAll()
      .map((selected, index) => ({ selected, values: values[index] ?? {} }))
      .filter((change) => Object.keys(change.values).length > 0);
    if (changes.length === 0 || this.editor.agents.isLocked()) {
      return false;
    }
    const { propertiesPanel, preview, source } = this.editor;
    // Shows the change right away, since working out how to make it takes a moment
    preview.show(...changes.map(({ selected, values }) => ({ object: selected.object, values })));
    let didChange = false;
    try {
      await source.loadSources(changes.map(({ selected }) => selected.object));
      const [first] = changes;
      didChange =
        changes.length === 1 && first!.selected === this.editor.selection.main
          ? await this.changeOne(first!, settings)
          : await this.changeSeveral(changes, settings);
    } finally {
      if (!didChange) {
        preview.clear();
        void propertiesPanel.update();
      }
    }
    return didChange;
  }

  /** Changes only what's selected, as part of the last edit, if that's possible. */
  async amendSelected(values: PropertyValues[]): Promise<void> {
    const { edits, selection, source } = this.editor;
    const selections = selection.getAll();
    await source.loadSources(selections.map(({ object }) => object));
    const planned = selections.flatMap((selected, index) => {
      const { edit } = this.planOwnParts(selected.object, values[index] ?? {});
      return edit === null || edit.changes.length === 0 ? [] : [{ selected, edit }];
    });
    if (planned.length > 0) {
      await edits.send(() => api.amendEdit(planned.flatMap(({ edit }) => edit.changes)), {
        isCorrect: this.createCheck(planned),
      });
    }
  }

  /**
   * Plans a change to an object itself, rather than to an animation or to anything that it shares,
   * or returns null if that isn't possible. Its sources need to be loaded.
   */
  planOwnEdit(object: SlideObject, values: PropertyValues): PlannedEdit | null {
    const { session, source } = this.editor;
    const props = object as unknown as Record<string, unknown>;
    // An object that doesn't have a key or link doesn't need anything to clear it
    const entries = Object.entries(values).filter(
      ([key, value]) => !OMITTED_KEYS.has(key) || value !== null || props[key] != null,
    );
    const targets = entries.map(([key, value]): Target => ({
      key,
      value,
      isCleared: OMITTED_KEYS.has(key) && value === null,
      // Properties that hide an object are optional, and are 1 when all of it is showing
      currentValue: props[key] ?? 1,
      source: getPropertySource(
        session!.runtime,
        source.traces.get(object)?.[key],
        { source: object, props, isAnimation: false },
        key,
        source.isEditingSharedCode,
      ),
    }));
    const plan = planEdit(session!.runtime, targets, CALCULATED_SETTINGS);
    return [plan?.edit, plan?.alternative].find((option) => option?.subject === "") ?? null;
  }

  /**
   * Plans as much of a change to an object itself as it can, leaving out properties that come from
   * code that it shares, like the body of a function that made it. Its sources need to be loaded.
   */
  planOwnParts(
    object: SlideObject,
    values: PropertyValues,
  ): { edit: PlannedEdit | null; skipped: string[] } {
    const edit = this.planOwnEdit(object, values);
    if (edit !== null) {
      return { edit, skipped: [] };
    }
    const keys = Object.keys(values);
    const own = keys.filter((key) => this.planOwnEdit(object, { [key]: values[key] }) !== null);
    const ownValues = Object.fromEntries(own.map((key) => [key, values[key]]));
    return {
      edit: own.length === 0 ? null : this.planOwnEdit(object, ownValues),
      skipped: keys.filter((key) => !own.includes(key)),
    };
  }

  /** Changes one object, and offers other ways to change it. Returns whether it was changed. */
  private async changeOne(change: ObjectChange, settings: EditSettings): Promise<boolean> {
    const { edits } = this.editor;
    const { selected } = change;
    const { plan, targets } = this.plan(change, settings);
    if (plan === null) {
      this.showLock(
        selected.object,
        targets.map(({ source }) => source),
      );
      return false;
    }
    const users = await this.getUsers(plan.edit);
    const canAnimate = this.canAnimate(change);
    // Builds that show a text's paragraphs one at a time keep doing that for new ones
    const sendWithBuilds =
      "text" in change.values && selected.object.objectType === "Text"
        ? await planParagraphBuilds(
            this.editor,
            selected,
            this.editor.preview.withoutPreview(
              () => this.editor.source.getTarget(selected.object, "text").currentValue,
            ),
            change.values["text"],
          )
        : null;
    const send = sendWithBuilds ?? api.edit;
    const didSucceed = await edits.send(() => send(plan.edit.changes), {
      isCorrect: this.createCheck([{ selected, edit: plan.edit }], this.getCheckedBuild()),
    });
    if (didSucceed) {
      this.describeEdit(change, plan, users, settings, canAnimate);
    }
    return didSucceed;
  }

  /** Changes several objects, which are undone all together. Returns whether they were changed. */
  private async changeSeveral(
    originalChanges: ObjectChange[],
    settings: EditSettings,
  ): Promise<boolean> {
    const { edits, messages, source } = this.editor;
    const { changes, followed } = await this.allowForFollowers(originalChanges);
    const planned: { selected: SelectedObject; edit: PlannedEdit }[] = [];
    for (const [index, change] of changes.entries()) {
      const { plan } = this.plan(change, settings);
      if (plan === null) {
        const label = source.getLabel(change.selected.object);
        messages.showNote(`${label} can’t be changed here, so nothing was.`);
        return false;
      }
      // Each object's own code changes, rather than anything that they share
      const ownEdit = [plan.edit, plan.alternative].find((option) => option?.subject === "");
      const edit = ownEdit ?? plan.edit;
      // An object that follows another one ends up moving as much as that one, too
      const expected = { ...edit.expected };
      for (const [key, amount] of Object.entries(followed[index] ?? {})) {
        if (typeof expected[key] === "number") {
          expected[key] += amount;
        }
      }
      planned.push({ selected: change.selected, edit: { ...edit, expected } });
    }
    const codeChanges = planned.flatMap(({ edit }) => edit.changes);
    const replaced = codeChanges.flatMap((change) =>
      change.type === "replace" ? [`${change.module}:${change.start}`] : [],
    );
    if (new Set(replaced).size < replaced.length) {
      messages.showNote(
        "These objects get their positions from the same code, so they can’t be changed separately.",
      );
      return false;
    }
    return edits.send(() => api.edit(codeChanges), {
      isCorrect: this.createCheck(planned, this.getCheckedBuild()),
    });
  }

  /**
   * Allows for objects that are placed relative to others that are changing too, like a label with
   * `x: box.x + 300`, which moves along with the box by itself. Returns the changes that are left
   * to make, and how much each property moves because of another object.
   */
  private async allowForFollowers(
    changes: ObjectChange[],
  ): Promise<{ changes: ObjectChange[]; followed: Record<string, number>[] }> {
    const { preview, selection, source } = this.editor;
    const texts = changes.map(({ selected, values }) =>
      Object.keys(values).map((key) => source.getSource(selected.object, key).text),
    );
    const followed = changes.map(() => ({}) as Record<string, number>);
    if (!texts.flat().some((text) => text !== null && /^[\w$]+\.\w+\b/.test(text))) {
      return { changes, followed };
    }
    const names = await Promise.all(
      changes.map(async ({ selected }) => {
        const found = selection.findItem(selected);
        return found === null ? null : await source.getItemName(found.item);
      }),
    );
    const adjusted = changes.map((change, index): ObjectChange => {
      const values = { ...change.values };
      for (const [key, value] of Object.entries(change.values)) {
        const text = source.getSource(change.selected.object, key).text ?? "";
        // Only code that adds to the other value moves as much as it does
        const match = /^([\w$]+)\.(\w+)\s*(?:[+-][^*/]*)?$/.exec(text);
        const leader = match === null ? undefined : changes[names.indexOf(match[1]!)];
        const leaderValue = leader?.values[match?.[2] ?? ""];
        if (leader === undefined || leader === change || typeof leaderValue !== "number") {
          continue;
        }
        const current = preview.withoutPreview(
          () => source.getTarget(leader.selected.object, match![2]!).currentValue,
        );
        const amount = leaderValue - Number(current);
        values[key] = Number(value) - amount;
        followed[index]![key] = amount;
      }
      return { ...change, values };
    });
    return { changes: adjusted, followed };
  }

  /** Moves each selected object by an amount on the canvas that depends on where they all are. */
  private moveSelected(getMovements: (boxes: Bounds[]) => Point[]): Promise<void> {
    return this.editor.edits.run(async () => {
      const { messages, selection, session, source, stage } = this.editor;
      const objects = selection.getAll().map(({ object }) => object);
      const boxes = objects.flatMap((object) => session?.hitTester.getBounds(object) ?? []);
      if (boxes.length !== objects.length || boxes.length < 2) {
        return;
      }
      const movements = getMovements(boxes);
      const values = objects.map((object, index): PropertyValues => {
        const transform = stage.getDrawing(object)?.transform;
        const movement = movements[index]!;
        if (transform === undefined || Math.hypot(movement.x, movement.y) < MINIMUM_MOVEMENT) {
          return {};
        }
        const { a, b, c, d } = transform;
        const { x, y } = new DOMMatrix([a, b, c, d, 0, 0]).inverse().transformPoint(movement);
        return Object.fromEntries(
          Object.entries(getMovement(source.getEditedState(object), objects)).map(
            ([key, getValue]) => [key, getValue(x, y, false)],
          ),
        );
      });
      if (values.every((other) => Object.keys(other).length === 0)) {
        messages.showNote("They’re already lined up.");
      } else {
        await this.changeSelected(values, DRAG_SETTINGS);
      }
    });
  }

  private plan({ selected, values }: ObjectChange, settings: EditSettings) {
    const { preview, session, source } = this.editor;
    const { object } = selected;
    // Code needs to be compared with the values that it gives
    const isText = object.objectType === "Text";
    const targets = preview.withoutPreview(() => [
      ...(isText ? this.getTextTargets(object, values) : []),
      ...Object.entries(values)
        .filter(([key]) => !isText || !TEXT_KEYS.has(key))
        .map(([key, value]): Target => ({
          key,
          value,
          currentValue: source.getTarget(object, key).currentValue,
          isCleared: OMITTED_KEYS.has(key) && value === null,
          source: source.getSource(object, key),
        })),
    ]);
    const plan = planEdit(session!.runtime, targets, settings);
    if (plan === null || !isText) {
      return { targets, plan };
    }
    // What a text object shows is planned by where it is in the code, but checked by its properties
    const textValues = Object.entries(values).filter(([key]) => TEXT_KEYS.has(key));
    const withTextValues = (edit: PlannedEdit): PlannedEdit => ({
      ...edit,
      expected: {
        ...Object.fromEntries(Object.entries(edit.expected).filter(([key]) => key in values)),
        ...Object.fromEntries(textValues),
      },
    });
    return {
      targets,
      plan: {
        edit: withTextValues(plan.edit),
        alternative: plan.alternative && withTextValues(plan.alternative),
      },
    };
  }

  /** Returns what to change for what a text object shows, and how it writes its number. */
  private getTextTargets(object: SlideObject, values: PropertyValues): Target[] {
    const { source } = this.editor;
    const context = source.getTextContext();
    const targets: Target[] = [];
    const { format, text, value } = values;
    const isNumber = typeof value === "number";
    if (isNumber || text !== undefined) {
      const holder = source.getContentHolder(object, isNumber);
      const wasNumber = getTextValue(holder.holder.props) !== null;
      const content = getContentTargets(context, holder, isNumber ? value : (text as TextContent));
      targets.push(...content);
      const isNumberLater = getAnimations(this.editor.slide!, object).some(
        (animation) =>
          animation !== holder.holder.source &&
          getTextValue(animation.props as Record<string, unknown>) !== null,
      );
      if (!isNumber && wasNumber && !holder.holder.isAnimation && !isNumberLater) {
        const formatHolder = source.getFormatHolder(object);
        targets.push(...getUnusedFormatTargets(context, formatHolder, content[0]!.source));
      }
    }
    if (format !== undefined) {
      const formatHolder = source.getFormatHolder(object);
      targets.push(...getFormatTargets(context, formatHolder, format as NumberFormat | null));
      if (isNumber) {
        // The format was given along with a number to divide it for a percentage, like any others
        const { holder } = source.getContentHolder(object, true);
        const others = (this.getScaledHolders(object) ?? []).filter(
          (other) => other.holder.source !== holder.source,
        );
        targets.push(
          ...others.flatMap((other) =>
            getContentTargets(context, other, shiftDecimal(getTextValue(other.holder.props)!, -2)),
          ),
        );
      }
    }
    return targets;
  }

  /** Returns the build that an edit's values are checked at, which is the start if that's what changed. */
  private getCheckedBuild(): number {
    const { build, position } = this.editor;
    return build.isChangingStart ? 0 : position.buildIndex;
  }

  /** Returns what checks that edits gave objects the values that they were meant to have. */
  private createCheck(
    planned: { selected: SelectedObject; edit: PlannedEdit }[],
    buildIndex = 0,
  ): ({ presentation }: Session) => boolean {
    return ({ presentation }) =>
      planned.every(({ edit, selected: { path } }) => {
        const slide = presentation.slides[path.slideIndex];
        const object = getObjectAtPath(presentation, path);
        return (
          slide !== undefined &&
          object !== null &&
          Object.entries(edit.expected).every(([key, value]) =>
            isExpected(
              key,
              getHeldValue(getHolder(slide, buildIndex, object, key), key),
              value,
              object.objectType,
            ),
          )
        );
      });
  }

  // Messages

  /** Says anything about an edit that isn't clear from the slide, like if other things changed. */
  private describeEdit(
    { selected, values }: ObjectChange,
    { alternative, edit }: Plan,
    users: string[],
    { isExact = false, isMovement = false, tolerance }: EditSettings,
    canAnimate: boolean,
  ): void {
    const { animations, messages, position } = this.editor;
    const verb = isMovement ? "Moved" : "Changed";
    const sentences = [
      edit.subject !== "" &&
        `${edit.items.length > 0 ? "Changed" : verb} ${edit.subject}${getUsageText(users)}.`,
      edit.replacedCode !== null && `Replaced “${edit.replacedCode}” with a fixed value.`,
    ].filter((sentence) => sentence !== false);
    if (sentences.length === 0 && alternative === null && !canAnimate) {
      return;
    }
    const scope = canAnimate ? "this from the start of the slide" : "only this object";
    // Values are as round in an animation as they were in the edit
    const animatedValues = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        typeof value === "number" && !isExact
          ? simplifyNumber(value, Math.min(tolerance, 0.5))
          : value,
      ]),
    );
    messages.showNote(
      sentences.join(" ") || `${verb} ${scope}.`,
      alternative !== null && this.createAlternativeButton(selected, alternative),
      canAnimate &&
        createElement("button", { onclick: () => void animations.animateInstead(animatedValues) }, [
          `Animate in build ${position.buildIndex} instead`,
        ]),
    );
    messages.describeNote(users.join("\n"));
  }

  /**
   * Whether a change to the slide itself could have been meant for the current build instead. In a
   * video, a change with the playhead at the build's start is for how the slide starts.
   */
  private canAnimate({ selected, values }: ObjectChange): boolean {
    const { audio, build, playback, position, session, source } = this.editor;
    const isAtStart =
      audio.isVideo &&
      session !== null &&
      (playback.cursor ?? 0) <=
        getBuildStart(session.presentation, position.slideIndex, position.buildIndex) +
          FRAME_TOLERANCE;
    return (
      position.buildIndex > 0 &&
      !isAtStart &&
      !build.isChangingOriginal &&
      Object.entries(values).every(
        ([key, value]) =>
          !source.getTarget(selected.object, key).holder.isAnimation &&
          getValueCode(key, value) !== null,
      )
    );
  }

  /** Creates a button that replaces the edit that was just made with a different one. */
  private createAlternativeButton(selected: SelectedObject, edit: PlannedEdit): HTMLElement {
    const { edits, messages, position } = this.editor;
    const replace = async () => {
      const users = await this.getUsers(edit);
      const didSucceed = await edits.send(() => api.replaceEdit(edit.changes), {
        isCorrect: this.createCheck([{ selected, edit }], position.buildIndex),
      });
      if (didSucceed) {
        messages.showNote(`Changed ${edit.subject}${getUsageText(users)}.`);
      }
    };
    return createElement("button", { onclick: () => void edits.run(replace) }, [
      `Change ${edit.subject} instead`,
    ]);
  }

  /** Returns the presentations that are affected by what an edit changes in libraries. */
  private async getUsers({ items }: PlannedEdit): Promise<string[]> {
    const users = await Promise.all(items.map(({ module, name }) => api.getUsers(module, name)));
    return [...new Set(users.flat())].sort();
  }

  /** Explains why an object can't be changed, and offers what can be done about it. */
  showLock(object: SlideObject, sources: PropertySource[], reason?: string): void {
    const { header, messages, source } = this.editor;
    const lock = sources.find((other) => other.lock !== null)?.lock;
    const location = source.getLocation(object);
    messages.showNote(
      lock
        ? `This comes from shared code in ${lock.library}${lock.isEditable ? "." : ", which can’t be changed here."}`
        : (reason ?? "The code for this cannot be edited visually."),
      lock?.isEditable === true && header.createSharedCodeButton(),
      location !== undefined &&
        createElement("button", { onclick: () => void api.openInEditor(location) }, ["Open code"]),
    );
  }
}

function getUsageText(users: string[]): string {
  return users.length === 0
    ? ""
    : `, which ${users.length === 1 ? "1 presentation uses" : `${users.length} presentations use`}`;
}

/** Whether a property has the value that it was meant to have after an edit. */
function isExpected(key: string, actual: unknown, expected: unknown, objectType: string): boolean {
  if (objectType === "Text" && key === "format") {
    // Options that are left out are the same as ones that are written with their defaults
    return areEqual(simplifyFormat(actual), simplifyFormat(expected));
  }
  const isNumber = objectType === "Text" && key === "value" && typeof expected === "number";
  // The number that a text shows is never rounded to be simpler
  const tolerance = isNumber ? 1e-9 * Math.max(1, Math.abs(expected)) : EXPECTED_TOLERANCE;
  return areEqual(actual, expected, tolerance);
}
