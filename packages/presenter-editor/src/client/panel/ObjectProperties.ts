import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import type { PropertySource } from "../edits/planEdit";
import { createElement } from "../interface/dom";
import { createField, groupProperties, makeScrubbable } from "./inspector";
import { createCodeHint } from "./panelParts";
import { createPropertyInput } from "./propertyInput";

/** Properties that aren't about how an object looks. */
const HIDDEN_KEYS = new Set(["objectType", "description"]);
const FIRST_KEYS = ["text", "x", "y", "startX", "startY", "endX", "endY", "width", "height"];

/** Shows an object's properties, to change them. */
export class ObjectProperties {
  constructor(private readonly editor: Editor) {}

  /** Creates sections for an object's properties, with the ones that are rarely changed hidden. */
  createSections(object: SlideObject): HTMLElement[] {
    const { source } = this.editor;
    const properties = Object.entries(source.getCurrentState(object))
      .filter(([key, value]) => !HIDDEN_KEYS.has(key) && isSimpleValue(key, value))
      .sort(([a], [b]) => getKeyOrder(a) - getKeyOrder(b));
    const isSetInCode = (key: string) => source.getSource(object, key).text !== null;
    const groups = groupProperties(object.objectType, properties, isSetInCode);

    const createFields = (entries: [string, unknown][]) =>
      createElement(
        "div",
        { className: "fields" },
        entries.map(([key, value]) => this.createField(object, key, value)),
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

  private createField(object: SlideObject, key: string, value: unknown): HTMLElement {
    const { preview, properties, source, styles } = this.editor;
    const { holder, isNew } = source.getTarget(object, key);
    const { choice, site, text } = source.getSource(object, key);
    const isLocked = choice === null;
    const input =
      createPropertyInput(
        key,
        value,
        (newValue) => properties.change({ [key]: newValue }),
        () => styles.getColors(),
      ) ?? createElement("span", { className: "complex" }, ["Edit in code"]);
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
      isAnimated: holder.isAnimation,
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
        (newValue) => properties.change({ [key]: newValue }),
        () => preview.clear(),
      );
    }
    return field;
  }
}

/** Whether code is only a value, so there's nothing about it that the value doesn't show. */
function isPlainCode(code: string): boolean {
  return (
    (/^["'\d\-[]/.test(code) && !code.includes("(")) ||
    /^[A-Z]\w*\.[A-Z_]+$/.test(code) ||
    /^(true|false|null|Color\([^()]*\)|\{[^(){}]*\})$/.test(code)
  );
}

/** Whether a value can be shown in the panel, as opposed to something like a list of objects. */
function isSimpleValue(key: string, value: unknown): boolean {
  return (
    key === "text" ||
    ["string", "number", "boolean"].includes(typeof value) ||
    (typeof value === "object" && value !== null && "red" in value)
  );
}

function getKeyOrder(key: string): number {
  const index = FIRST_KEYS.indexOf(key);
  return index === -1 ? FIRST_KEYS.length : index;
}
