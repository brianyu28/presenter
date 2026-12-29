import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import type { PropertySource } from "../edits/planEdit";
import { createElement } from "../interface/dom";
import { getObjectKind, OMITTED_KEYS } from "../session/objectKinds";
import { getPathKey } from "../session/objects";
import { getStyledText, getTextContent, replaceString, TextRange } from "../text/styledText";
import { createBulletFields } from "./bulletFields";
import { createField, getPropertyLabel, groupProperties, makeScrubbable } from "./inspector";
import {
  getNumberStep,
  getTypedValue,
  getValueFromTyped,
  isNumberText,
  isPercentFormat,
} from "../text/numberText";
import { createFormatInput } from "./formatInput";
import { createCodeHint } from "./panelParts";
import { createPropertyInput } from "./propertyInput";
import { isPlainCode } from "../edits/valueCode";
import { getThreeApi } from "../three/threeApi";
import { isColor, isGradient } from "../values";

/** Properties that aren't about how an object looks. */
const HIDDEN_KEYS = new Set(["objectType", "description"]);
const FIRST_KEYS = [
  "text",
  "value",
  "format",
  "latex",
  "x",
  "y",
  "startX",
  "startY",
  "endX",
  "endY",
  "width",
  "height",
];

/** Shows an object's properties, to change them. */
export class ObjectProperties {
  /** Where the cursor was in the selected object's text field, to put it back */
  private textCursor: { readonly pathKey: string; readonly range: TextRange } | null = null;

  constructor(private readonly editor: Editor) {}

  /** Creates sections for an object's properties, with the ones that are rarely changed hidden. */
  createSections(object: SlideObject): HTMLElement[] {
    const { session, source } = this.editor;
    // Before Presenter.js 0.20, which added outlines too, objects didn't have links
    const { MatchTransition, Outline } = session?.runtime.library ?? {};
    const state = {
      ...(MatchTransition && { key: null }),
      ...(Outline && { link: null }),
      ...source.getEditedState(object),
    };
    // Text that shows a number has a format for it instead of its text
    const isNumber = isNumberText(object.objectType, state);
    const shownKeys = isNumber ? NUMBER_TEXT_KEYS : PLAIN_TEXT_KEYS;
    const properties = Object.entries(state)
      .filter(
        ([key, value]) =>
          !HIDDEN_KEYS.has(key) &&
          !isUnusedByLine(state, key) &&
          !isUnusedByMark(state, key) &&
          (object.objectType !== "Text" || shownKeys[key] !== false) &&
          (isSimpleValue(key, value, object.objectType) || shownKeys[key] === true),
      )
      .sort(([a], [b]) => getKeyOrder(a) - getKeyOrder(b));
    // Text's first argument is where its number would go, but that doesn't make it set
    const isSetInCode = (key: string) =>
      !(key === "value" && !isNumber) && source.getSource(object, key).text !== null;
    // Most text doesn't show a number, so its field is out of the way until it's needed
    const isMinorHere = (key: string) => key === "value" && !isNumber;
    const groups = groupProperties(object.objectType, properties, isSetInCode, isMinorHere);

    const createFields = (entries: [string, unknown][]) =>
      createElement(
        "div",
        { className: "fields" },
        entries.flatMap(([key, value]) => {
          const field = this.createField(object, key, value);
          const textarea = field.querySelector("textarea");
          return key === "text" && textarea !== null
            ? [field, this.createBulletFields(object, value, textarea)]
            : [field];
        }),
      );
    return [
      ...this.createLockInfo(properties.map(([key]) => source.getSource(object, key))),
      ...groups.map(({ isMinor, main, minor, name }) => {
        const contents = [
          main.length > 0 && createFields(main),
          minor.length > 0 &&
            createElement("details", { className: "more" }, [
              createElement("summary", {}, [`More ${name.toLowerCase()} properties`]),
              createFields(minor),
            ]),
        ];
        return isMinor
          ? createElement("details", { className: "group" }, [
              createElement("summary", {}, [name]),
              ...contents,
            ])
          : createElement("section", { className: "group" }, [
              createElement("h3", {}, [name]),
              ...contents,
            ]);
      }),
    ];
  }

  /**
   * Creates fields for the bullets of the lines that the cursor is on in an object's text field.
   * The cursor stays where it was when the panel is drawn again, so the fields stay the same.
   */
  private createBulletFields(
    object: SlideObject,
    value: unknown,
    textarea: HTMLTextAreaElement,
  ): HTMLElement {
    const { propertyEdits, selection, source } = this.editor;
    const styledText = getStyledText(value)!;
    const pathKey = selection.main === null ? "" : getPathKey(selection.main.path);
    const cursor = this.textCursor;
    if (cursor?.pathKey === pathKey && cursor.range.end <= textarea.value.length) {
      textarea.setSelectionRange(cursor.range.start, cursor.range.end);
    } else {
      textarea.setSelectionRange(0, 0);
    }
    return createBulletFields({
      textarea,
      getText: () => replaceString(styledText, textarea.value),
      fontSize: Number(source.getEditedState(object)["fontSize"]) || 100,
      isLocked: textarea.disabled,
      onChange: (text) => void propertyEdits.change({ text: getTextContent(text, value) }),
      onCursorMove: (range) => (this.textCursor = { pathKey, range }),
    });
  }

  /** Says which library an object's locked properties come from, if any are. */
  private createLockInfo(sources: PropertySource[]): HTMLElement[] {
    const locks = sources.flatMap(({ lock }) => lock ?? []);
    const lock = locks.find(({ isEditable }) => isEditable) ?? locks[0];
    if (lock === undefined) {
      return [];
    }
    const { header, source } = this.editor;
    return [
      createElement("p", { className: "lock" }, [
        `Some properties are set by shared code in ${lock.library}.`,
        lock.isEditable && !source.isEditingSharedCode && header.createSharedCodeButton(),
      ]),
    ];
  }

  /** Creates a choice of a model's clips, which are the animations made for it in Blender. */
  private createClipInput(object: SlideObject, value: unknown): HTMLElement | null {
    const src = (object as { src?: unknown }).src;
    const names =
      typeof src === "string" ? (getThreeApi(this.editor)?.getModelClipNames(src) ?? []) : [];
    if (names.length === 0 && value === null) {
      return createElement("span", { className: "complex" }, ["This model has no clips"]);
    }
    const choices = [
      null,
      ...names,
      ...(typeof value === "string" && !names.includes(value) ? [value] : []),
    ];
    const select = createElement(
      "select",
      {
        onchange: () => {
          const choice = select.value === "" ? null : select.value;
          if (choice !== value) {
            void this.editor.propertyEdits.change({ clip: choice });
          }
        },
      },
      choices.map((choice) =>
        createElement("option", { value: choice ?? "", selected: choice === value }, [
          choice ?? "None",
        ]),
      ),
    );
    return select;
  }

  private createField(object: SlideObject, key: string, value: unknown): HTMLElement {
    const { preview, propertyEdits, source, styles } = this.editor;
    const { holder, isNew } = source.getTarget(object, key);
    const { choice, site, text } = source.getSource(object, key);
    // Text can only change where the code already has it, rather than as a new option
    const isLocked = key === "text" ? !source.canChangeText(object) : choice === null;
    const isText = object.objectType === "Text";
    // A text's number is typed how its format shows it, like 85 for 0.85 in a percentage
    const isNumber = isText && key === "value";
    const format = isNumber ? source.getEditedState(object)["format"] : null;
    const shownValue = isNumber && typeof value === "number" ? getTypedValue(value, format) : value;
    const getValue = (typed: unknown) =>
      isNumber && typeof typed === "number" ? getValueFromTyped(typed, format) : typed;
    const onChange = (newValue: unknown) =>
      isNumber
        ? propertyEdits.changeTextValue(getValue(newValue) as number | null)
        : propertyEdits.change({ [key]: newValue });
    const input =
      (key === "clip" ? this.createClipInput(object, value) : null) ??
      (isText && key === "format"
        ? createFormatInput(value, (newFormat) => propertyEdits.changeTextFormat(newFormat))
        : null) ??
      createPropertyInput(key, shownValue, onChange, () => styles.getColors(), object.objectType) ??
      createElement("span", { className: "complex" }, ["Edit in code"]);
    input.setAttribute("aria-label", key);
    for (const control of [input, ...input.querySelectorAll("button, input, select")]) {
      if (isLocked) {
        control.setAttribute("disabled", "");
      }
    }

    const info =
      (site === null ? undefined : source.infos.get(site)) ??
      (holder.isAnimation ? source.getLocations(holder.source)[0] : undefined);
    const code = holder.isAnimation ? `Animated: ${text ?? info?.callee ?? ""}` : text;
    const field = createField({
      key,
      ...(isNumber && isPercentFormat(format) && { label: "Value (%)" }),
      ...(isOffset(source.getEditedState(object), key) && {
        label: `${getPropertyLabel(key)} offset`,
      }),
      input,
      // Only values that an animation already sets are outlined, rather than every one it could
      isAnimated: holder.isAnimation && !isNew,
      isLocked,
      hint: !isNew && code !== null && !isPlainCode(code) && createCodeHint(code, info),
    });
    const label = field.querySelector("label");
    if (input instanceof HTMLInputElement && input.type === "number" && label !== null) {
      makeScrubbable(
        label,
        input,
        key,
        (newValue) => {
          const { main } = this.editor.selection;
          if (main !== null && !this.editor.edits.isBusy) {
            preview.show({ object: main.object, values: { [key]: getValue(newValue) } });
          }
        },
        (newValue) => propertyEdits.change({ [key]: getValue(newValue) }),
        () => preview.clear(),
        typeof shownValue === "number" && isNumber ? getNumberStep(shownValue) : undefined,
      );
    }
    return field;
  }
}

/**
 * Properties of text objects that are shown (true) or hidden (false) when it shows a number, or
 * when it shows its text, beyond the ones that are shown for any object.
 */
const NUMBER_TEXT_KEYS: Readonly<Record<string, boolean>> = {
  text: false,
  value: true,
  format: true,
};
const PLAIN_TEXT_KEYS: Readonly<Record<string, boolean>> = { value: true, format: false };

/** Properties that are often null, which still have fields */
const OPTIONAL_KEYS = new Set([...OMITTED_KEYS, "clip", "dashGap", "maxWidth", "shadowFloorY"]);

/** Whether a value can be shown in the panel, as opposed to something like a list of objects. */
function isSimpleValue(key: string, value: unknown, objectType: string): boolean {
  return (
    (OPTIONAL_KEYS.has(key) && value === null) ||
    // Like the size of text or a group, which fits what's in it when it doesn't have one
    (value === null && getObjectKind({ objectType }).emptyLabels?.[key] !== undefined) ||
    key === "text" ||
    ["string", "number", "boolean"].includes(typeof value) ||
    isColor(value) ||
    isGradient(value)
  );
}

/** Whether a property is how far an end of a line is from where it attaches to an object. */
function isOffset({ from, to }: Record<string, unknown>, key: string): boolean {
  return (/^start[XY]$/.test(key) && from != null) || (/^end[XY]$/.test(key) && to != null);
}

/** Whether a property doesn't matter for a line, given what it's attached to and how it gets there. */
function isUnusedByLine(
  { from, points, route, to }: Record<string, unknown>,
  key: string,
): boolean {
  const isStraight = route === "straight";
  const hasCorners = route === "elbow" || (isStraight && (points as unknown[]).length > 0);
  return (
    (route !== undefined && key === "cornerRadius" && !hasCorners) ||
    (isStraight && (key === "startAngle" || key === "endAngle")) ||
    (key === "fromAnchor" && from === null) ||
    (key === "toAnchor" && to === null) ||
    (key === "gap" && from === null && to === null)
  );
}

/** Whether a property of an outline or spotlight doesn't matter, given whether it's around anything. */
function isUnusedByMark({ around }: Record<string, unknown>, key: string): boolean {
  return (
    around !== undefined &&
    (around === null ? ["gap", "gapX", "gapY"] : ["x", "y", "width", "height", "anchor"]).includes(
      key,
    )
  );
}

function getKeyOrder(key: string): number {
  const index = FIRST_KEYS.indexOf(key);
  return index === -1 ? FIRST_KEYS.length : index;
}
