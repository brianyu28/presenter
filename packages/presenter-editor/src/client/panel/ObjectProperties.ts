import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import type { PropertySource } from "../edits/planEdit";
import { createElement } from "../interface/dom";
import { getPathKey } from "../session/objects";
import { getStyledText, getTextContent, replaceString, TextRange } from "../text/styledText";
import { createBulletFields } from "./bulletFields";
import { createField, groupProperties, makeScrubbable } from "./inspector";
import { createCodeHint } from "./panelParts";
import { createPropertyInput } from "./propertyInput";
import { isPlainCode } from "../edits/valueCode";
import { getThreeApi } from "../three/threeApi";

/** Properties that aren't about how an object looks. */
const HIDDEN_KEYS = new Set(["objectType", "description"]);
const FIRST_KEYS = [
  "text",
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
    const { source } = this.editor;
    const properties = Object.entries(source.getEditedState(object))
      .filter(
        ([key, value]) => !HIDDEN_KEYS.has(key) && isSimpleValue(key, value, object.objectType),
      )
      .sort(([a], [b]) => getKeyOrder(a) - getKeyOrder(b));
    const isSetInCode = (key: string) => source.getSource(object, key).text !== null;
    const groups = groupProperties(object.objectType, properties, isSetInCode);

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
    const input =
      (key === "clip" ? this.createClipInput(object, value) : null) ??
      createPropertyInput(
        key,
        value,
        (newValue) => propertyEdits.change({ [key]: newValue }),
        () => styles.getColors(),
        object.objectType,
      ) ??
      createElement("span", { className: "complex" }, ["Edit in code"]);
    input.setAttribute("aria-label", key);
    for (const control of [input, ...input.querySelectorAll("button, input, select")]) {
      control.toggleAttribute("disabled", isLocked);
    }

    const info =
      (site === null ? undefined : source.infos.get(site)) ??
      (holder.isAnimation ? source.getLocations(holder.source)[0] : undefined);
    const code = holder.isAnimation ? `Animated: ${text ?? info?.callee ?? ""}` : text;
    const field = createField({
      key,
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
            preview.show({ object: main.object, values: { [key]: newValue } });
          }
        },
        (newValue) => propertyEdits.change({ [key]: newValue }),
        () => preview.clear(),
      );
    }
    return field;
  }
}

/** Properties of 3D objects that are often null, which still have fields */
const OPTIONAL_KEYS = new Set(["clip", "shadowFloorY"]);

/** Whether a value can be shown in the panel, as opposed to something like a list of objects. */
function isSimpleValue(key: string, value: unknown, objectType: string): boolean {
  return (
    (OPTIONAL_KEYS.has(key) && value === null) ||
    // Text's box fits its text when it doesn't have a size
    (objectType === "Text" && (key === "width" || key === "height") && value === null) ||
    key === "text" ||
    ["string", "number", "boolean"].includes(typeof value) ||
    (typeof value === "object" && value !== null && "red" in value)
  );
}

function getKeyOrder(key: string): number {
  const index = FIRST_KEYS.indexOf(key);
  return index === -1 ? FIRST_KEYS.length : index;
}
