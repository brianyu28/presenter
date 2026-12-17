import { createElement } from "../interface/dom";
import {
  changeBullets,
  getLevel,
  getParagraphs,
  getStep,
  hasMarker,
  Paragraph,
  setSpaceBefore,
  StyledText,
  TextRange,
  toggleBullets,
} from "../text/styledText";
import { createField } from "./inspector";

interface BulletFieldsProps {
  readonly textarea: HTMLTextAreaElement;
  /** The text as it is in the text field, including anything that hasn't been saved yet */
  readonly getText: () => StyledText;
  readonly fontSize: number;
  readonly isLocked: boolean;
  readonly onChange: (text: StyledText) => void;
  /** Called when the cursor moves, so that it can be put back after the panel is drawn again */
  readonly onCursorMove: (range: TextRange) => void;
}

/**
 * Creates fields for the bullets and spacing of the lines that the cursor is on in a text field,
 * which change as the cursor moves.
 */
export function createBulletFields({
  fontSize,
  getText,
  isLocked,
  onChange,
  onCursorMove,
  textarea,
}: BulletFieldsProps): HTMLElement {
  const container = createElement("div", { className: "fields bullet-fields" });
  const getRange = (): TextRange => ({
    start: textarea.selectionStart,
    end: textarea.selectionEnd,
  });
  const change = (edit: (text: StyledText, range: TextRange) => StyledText) =>
    onChange(edit(getText(), getRange()));

  let shownKey = "";
  const update = () => {
    const range = getRange();
    onCursorMove(range);
    const text = getText();
    const paragraphs = getParagraphs(text, range);
    // Fields are only drawn again when they'd be different, so that typing in them isn't interrupted
    const key = JSON.stringify([paragraphs, text.length]);
    if (key === shownKey) {
      return;
    }
    shownKey = key;
    container.replaceChildren(
      ...createFields(paragraphs, text.length > 1, {
        toggle: () => change((current, at) => toggleBullets(current, at, fontSize)),
        setBullets: (changes) => change((current, at) => changeBullets(current, at, changes)),
        setSpaceBefore: (space) => change((current, at) => setSpaceBefore(current, at, space)),
      }),
    );
    for (const control of container.querySelectorAll("input")) {
      control.disabled = isLocked;
    }
  };
  for (const type of ["select", "keyup", "click", "input", "focus"]) {
    textarea.addEventListener(type, update);
  }
  update();
  return container;
}

interface Actions {
  readonly toggle: () => void;
  readonly setBullets: (changes: Parameters<typeof changeBullets>[2]) => void;
  readonly setSpaceBefore: (space: number) => void;
}

function createFields(
  paragraphs: (Paragraph | null)[],
  hasSeveralLines: boolean,
  { setBullets, setSpaceBefore: setSpace, toggle }: Actions,
): HTMLElement[] {
  const bullets = paragraphs.filter(
    (paragraph): paragraph is Paragraph => paragraph !== null && hasMarker(paragraph),
  );
  const checkbox = createElement("input", {
    type: "checkbox",
    checked: bullets.length === paragraphs.length,
    indeterminate: bullets.length > 0 && bullets.length < paragraphs.length,
    onchange: toggle,
  });
  const fields = [createBulletField("bulletedList", checkbox)];

  if (bullets.length > 0) {
    const markers = bullets.map(({ marker }) =>
      typeof marker === "string" ? marker : (marker?.text ?? ""),
    );
    const markerInput = createElement("input", {
      value: getShared(markers) ?? "",
      placeholder: "Mixed",
      onchange: () => {
        if (markerInput.value !== "") {
          setBullets({ marker: markerInput.value });
        }
      },
    });
    fields.push(
      createBulletField("marker", markerInput),
      createBulletField(
        "level",
        // Levels start at 1, like in other editors
        createNumberInput(
          bullets.map((paragraph) => getLevel(paragraph) + 1),
          1,
          (level) => setBullets({ level: Math.round(level) - 1 }),
        ),
      ),
      createBulletField(
        "indent",
        createNumberInput(bullets.map(getStep), 0, (indent) => setBullets({ indent })),
      ),
    );
  }
  if (hasSeveralLines) {
    fields.push(
      createBulletField(
        "spaceBefore",
        createNumberInput(
          paragraphs.map((paragraph) => paragraph?.spaceBefore ?? 0),
          0,
          setSpace,
        ),
      ),
    );
  }
  return fields;
}

function createBulletField(key: string, input: HTMLElement): HTMLElement {
  input.ariaLabel = key;
  return createField({ key, input, hint: null, isAnimated: false, isLocked: false, isWide: false });
}

function createNumberInput(
  values: number[],
  min: number,
  onChange: (value: number) => void,
): HTMLInputElement {
  const shared = getShared(values);
  const input = createElement("input", {
    type: "number",
    min: String(min),
    step: "any",
    value: shared === null ? "" : String(shared),
    placeholder: "Mixed",
    onchange: () => {
      if (input.value !== "" && input.valueAsNumber >= min) {
        onChange(input.valueAsNumber);
      }
    },
  });
  return input;
}

/** Returns the value that all of some values are, or null if they're different. */
function getShared<T>(values: T[]): T | null {
  const [first = null, ...others] = values;
  return others.every((value) => value === first) ? first : null;
}
